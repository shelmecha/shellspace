// The one Shellspace store. The terminal app (Bun) and the Herdr bridge (Node) both import it.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/** @typedef {{ id: number, name: string, path: string, color: string | null }} Folder */
/** @typedef {{ id: number, body: string, color: number, pinned: number, folder_id: number | null, width: number | null, height: number | null }} Note */
/** @typedef {{ id: number, key: string, name: string, path: string, exists: boolean, kind: "file" | "folder", noteCount: number, color: string | null }} Pin */
/** @typedef {{ op: string, [name: string]: any }} StoreAction */

export const changed = "Changed in another window. Cancel and refresh with F5.";
export class ConflictError extends Error {}

// The names of `pinColors` in pins.js, which holds the actual colors.
export const folderColors = ["red", "orange", "yellow", "green", "blue", "purple", "pink"];

// Bun closes its cached `query` statements with the database, so Windows can release the file. Node only has `prepare`.
/** @param {any} db @param {string} text @returns {any} */
const q = (db, text) => db.query ? db.query(text) : db.prepare(text);

// Compatible with every earlier store. Older versions ignore the added columns.
const schema = `
  CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL,
    canonical TEXT UNIQUE NOT NULL, name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
    body TEXT NOT NULL, color INTEGER NOT NULL CHECK(color BETWEEN 0 AND 3)
  );
  CREATE TABLE IF NOT EXISTS note_sizes (
    note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
    width INTEGER NOT NULL CHECK(width > 0), height INTEGER NOT NULL CHECK(height > 0)
  );
  CREATE TABLE IF NOT EXISTS pinned_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL,
    canonical TEXT UNIQUE NOT NULL, name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS closed_drawer_receipts (
    name TEXT PRIMARY KEY NOT NULL
  );
`;
const added = [
  ["folders", "position", "INTEGER"],
  ["folders", "color", "TEXT"],
  ["notes", "pinned", "INTEGER NOT NULL DEFAULT 0"],
  ["notes", "position", "INTEGER"],
  ["notes", "drawer_draft", "TEXT"],
  ["notes", "drawer_revision", "INTEGER"],
  ["pinned_files", "position", "INTEGER"],
];

/** @param {string} [root] */
export function databasePath(root = process.env.SHELLSPACE_DATA_ROOT || process.env.LOCALAPPDATA) {
  if (!root || !isAbsolute(root)) throw new Error("Shellspace needs a local AppData folder.");
  return join(root, "Shellspace", "shellspace.sqlite3");
}

/** @template T @param {any} db @param {"DEFERRED" | "IMMEDIATE"} mode @param {() => T} job @returns {T} */
function transaction(db, mode, job) {
  db.exec("BEGIN " + mode);
  try {
    const result = job();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    // A failed statement can end the transaction itself.
    try { db.exec("ROLLBACK"); } catch { /* Keep the first error. */ }
    throw error;
  }
}

/** @param {string} path */
function pathStat(path) {
  try {
    if (path && !path.includes("\0")) return statSync(path, { throwIfNoEntry: false });
  } catch { /* Unreachable paths remain pinned. */ }
}

/** @param {any} db */
function prepare(db) {
  db.exec("PRAGMA busy_timeout=1000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;");
  db.exec(schema);
  const missing = () => added.filter(([table, column]) =>
    !q(db, "SELECT 1 FROM pragma_table_info(?) WHERE name=?").get(table, column));
  if (missing().length) transaction(db, "IMMEDIATE", () => {
    // Another window may have added them while this one waited.
    for (const [table, column, type] of missing()) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  });
  // Folders live only in `folders`; `pinned_files` holds files. Legacy folder rows move over idempotently.
  // Missing paths stay put unless they are already a folder.
  const moving = q(db, "SELECT id,path,canonical,name FROM pinned_files").all().filter((/** @type {any} */ row) =>
    pathStat(row.path)?.isDirectory() || q(db, "SELECT 1 FROM folders WHERE canonical=?").get(row.canonical));
  if (moving.length) transaction(db, "IMMEDIATE", () => {
    for (const row of moving) {
      q(db, "INSERT INTO folders(path,canonical,name) VALUES(?,?,?) ON CONFLICT(canonical) DO NOTHING")
        .run(row.path, row.canonical, row.name);
      q(db, "DELETE FROM pinned_files WHERE id=?").run(row.id);
    }
  });
}

// Whatever was never dragged stays on top, newest first. The rest follows the saved order.
const placed = "position IS NOT NULL, position";
// `pinned` is 0 or a rank: the note that was pinned last has the highest and comes first.
const noteOrder = `pinned DESC, ${placed}, id DESC`;

/** @param {any} db @returns {Note[]} */
export const listNotes = db => q(db, "SELECT id,body,color,pinned,folder_id,width,height FROM notes " +
  `LEFT JOIN note_sizes ON note_sizes.note_id=notes.id ORDER BY ${noteOrder}`).all();

/** @param {any} db @returns {Folder[]} */
export const listFolders = db => q(db, `SELECT id,name,path,color FROM folders ORDER BY ${placed}, id DESC`).all();

/** @param {any} db @returns {Omit<Pin, "exists">[]} */
const listPins = db => q(db, `SELECT kind || ':' || id AS key, id, name, path, kind, noteCount, color FROM (
    SELECT 'folder' AS kind, id, name, path, color, position,
      (SELECT COUNT(*) FROM notes WHERE folder_id=folders.id) AS noteCount FROM folders
    UNION ALL SELECT 'file', id, name, path, NULL, position, 0 FROM pinned_files
  ) ORDER BY ${placed}, kind DESC, id DESC`).all();

/** @param {string} target @param {"file" | "folder"} bare what an ID without a kind means */
function pinTarget(target, bare) {
  const match = /^(?:(folder|file):)?(\d+)$/.exec(String(target).trim());
  const id = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(id) || id < 1) throw new Error("Invalid pin ID.");
  const kind = match[1] ?? bare;
  return { table: kind === "folder" ? "folders" : "pinned_files", id, key: kind + ":" + id };
}

/** @param {any} db @param {string[]} paths @param {boolean} single @param {string} [alias] */
function addPins(db, paths, single, alias) {
  let saved, savedKey;
  for (const picked of paths) {
    const raw = picked.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
    if (!raw) continue;
    const path = resolve(raw.replace(/^~(?=[\\/]|$)/, () => homedir()));
    const stat = pathStat(path);
    const directory = stat?.isDirectory();
    if (!directory && !stat?.isFile()) continue;
    let canonical;
    try { canonical = realpathSync.native(path).toLowerCase(); } catch { continue; }
    const table = directory ? "folders" : "pinned_files";
    const prior = q(db, `SELECT id FROM ${table} WHERE canonical=?`).get(canonical);
    if (prior && single && !directory) throw new Error("This file is already pinned.");
    saved = prior ? Number(prior.id) : Number(q(db, `INSERT INTO ${table}(path,canonical,name) VALUES(?,?,?)`)
      .run(path, canonical, alias?.trim() || basename(path) || path).lastInsertRowid);
    savedKey = (directory ? "folder:" : "file:") + saved;
  }
  if (saved === undefined) throw new Error("Choose an existing file or folder.");
  return { saved, savedKey };
}

/** @param {any} db @param {unknown} id @returns {{ id: number, body: string }} */
function storedNote(db, id) {
  const note = Number.isSafeInteger(id) ? q(db, "SELECT id,body FROM notes WHERE id=?").get(id) : null;
  if (!note) throw new ConflictError("This note was deleted in another window.");
  return note;
}

/** @param {any} db @param {unknown} folder */
export function checkFolder(db, folder) {
  if (folder !== null && !(Number.isSafeInteger(folder) && q(db, "SELECT 1 FROM folders WHERE id=?").get(folder)))
    throw new ConflictError("Folder removed. Cancel and refresh with F5.");
}

/** @param {unknown} body */
export function checkBody(body) {
  if (typeof body !== "string" || !body.trim()) throw new Error("Write something first.");
}

/** @param {unknown} color */
function checkPaper(color) {
  if (![0, 1, 2, 3].includes(/** @type {number} */ (color))) throw new Error("Unknown note color.");
}

/** @param {string | null} color */
export function checkFolderColor(color) {
  if (color !== null && !folderColors.includes(color)) throw new Error("Unknown folder color.");
}

/** @template T @param {T[]} keys @param {T} key @param {T} anchor @param {boolean} after */
function arrange(keys, key, anchor, after) {
  const rest = keys.filter(value => value !== key);
  const at = rest.indexOf(anchor);
  if (rest.length === keys.length || at < 0) throw new ConflictError(changed);
  rest.splice(at + (after ? 1 : 0), 0, key);
  return rest;
}

/** @param {any} db @param {string[]} keys */
function placePins(db, keys) {
  keys.forEach((key, index) => {
    const { table, id } = pinTarget(key, "file");
    q(db, `UPDATE ${table} SET position=? WHERE id=?`).run(index, id);
  });
}

/** @type {Record<string, (db: any, data: any) => { saved?: number, savedKey?: string } | void>} */
const actions = {
  "pin-file": (db, { path, name }) => addPins(db, [path], true, name),
  "pin-files": (db, { paths }) => addPins(db, paths, false),
  "unpin": (db, data) => {
    const { table, id } = pinTarget(data.target, "file");
    q(db, `DELETE FROM ${table} WHERE id=?`).run(id);
  },
  "rename-pin": (db, data) => {
    const { table, id, key } = pinTarget(data.target, "folder");
    if (table !== "folders") throw new Error("Only folders can be renamed.");
    const name = data.name.trim();
    if (!name) throw new Error("Enter a name.");
    if (!q(db, "SELECT 1 FROM folders WHERE id=?").get(id)) throw new Error("Folder not found.");
    q(db, "UPDATE folders SET name=? WHERE id=?").run(name, id);
    return { saved: id, savedKey: key };
  },
  "pin-place": (db, { key, anchor, after }) =>
    placePins(db, arrange(listPins(db).map(pin => pin.key), key, anchor, after)),
  "folder-color": (db, { key, color }) => {
    const { table, id } = pinTarget(key, "folder");
    if (table !== "folders") throw new Error("Only folders have a color.");
    checkFolderColor(color);
    q(db, "UPDATE folders SET color=? WHERE id=?").run(color, id);
  },
  // Herdr kept its own order and colors before both versions shared them. They never replace a shared choice.
  "look-import": (db, { order, colors }) => {
    const keys = listPins(db).map(pin => pin.key);
    if (!q(db, "SELECT 1 FROM folders WHERE position IS NOT NULL UNION ALL SELECT 1 FROM pinned_files WHERE position IS NOT NULL").get())
      placePins(db, [...new Set(/** @type {string[]} */ (order))].filter(key => keys.includes(key)));
    for (const [key, color] of Object.entries(colors)) {
      if (keys.includes(key) && key.startsWith("folder:") && folderColors.includes(color))
        q(db, "UPDATE folders SET color=? WHERE id=? AND color IS NULL").run(color, pinTarget(key, "folder").id);
    }
  },
  // With `keep`, a note whose folder is gone becomes a Global note, as the folder's other notes did.
  // A newer revision of a drawer draft can reach the store before its earlier attempt.
  "note-add": (db, { folder, body, color, keep, draft, revision, after, was = body }) => {
    checkBody(body);
    checkPaper(color);
    if (draft !== undefined) {
      if (typeof draft !== "string" || !/^[\w-]{1,100}$/.test(draft) || !Number.isSafeInteger(revision) || revision < 1)
        throw new Error("Invalid drawer draft.");
      const made = q(db, "SELECT id,body,drawer_revision FROM notes WHERE drawer_draft=?").get(draft);
      if (made) {
        if (revision <= made.drawer_revision) return { saved: Number(made.id) };
        if ([was, body].includes(made.body)) {
          q(db, "UPDATE notes SET body=?,color=?,drawer_revision=? WHERE id=?").run(body, color, revision, made.id);
          return { saved: Number(made.id) };
        }
        if (!keep) throw new ConflictError(changed);
        // Keep the other window's text. Future retries find the Global copy.
        folder = null;
        q(db, "UPDATE notes SET drawer_draft=NULL,drawer_revision=NULL WHERE id=?").run(made.id);
      }
    } else if (after !== undefined) {
      // A journal written by an older drawer may still use text and an ID as its retry key.
      const made = q(db, "SELECT id FROM notes WHERE drawer_draft IS NULL AND id>? AND body IN (?,?)").get(after, was, body);
      if (made) {
        q(db, "UPDATE notes SET body=?,color=? WHERE id=?").run(body, color, made.id);
        return { saved: Number(made.id) };
      }
    }
    try { checkFolder(db, folder); } catch (error) {
      if (!keep) throw error;
      folder = null;
    }
    return { saved: Number(q(db, "INSERT INTO notes(folder_id,body,color,drawer_draft,drawer_revision) VALUES(?,?,?,?,?)")
      .run(folder, body, color, draft ?? null, draft === undefined ? null : revision).lastInsertRowid) };
  },
  // `was` is the text the edit started from, so a pin, color, move or resize elsewhere does not block it.
  // With `keep`, a conflict saves the text as a new Global note: the drawer is already gone and cannot ask.
  "note-edit": (db, { id, body, was, keep }) => {
    checkBody(body);
    try {
      if (![was, body].includes(storedNote(db, id).body)) throw new ConflictError(changed);
    } catch (error) {
      if (!keep || !(error instanceof ConflictError)) throw error;
      return { saved: Number(q(db, "INSERT INTO notes(folder_id,body,color) VALUES(NULL,?,COALESCE((SELECT color FROM notes WHERE id=?),0))")
        .run(body, id).lastInsertRowid) };
    }
    q(db, "UPDATE notes SET body=? WHERE id=?").run(body, id);
    return { saved: id };
  },
  "note-color": (db, { id, color }) => {
    checkPaper(color);
    storedNote(db, id);
    q(db, "UPDATE notes SET color=? WHERE id=?").run(color, id);
    return { saved: id };
  },
  "note-pin": (db, { id, pinned }) => {
    storedNote(db, id);
    q(db, `UPDATE notes SET pinned=${pinned ? "(SELECT MAX(pinned)+1 FROM notes)" : "0"} WHERE id=?`).run(id);
    return { saved: id };
  },
  "note-place": (db, { id, anchor, after }) => {
    const ids = (/** @type {string} */ rows) => q(db, "SELECT id FROM notes " + rows).all().map((/** @type {any} */ row) => row.id);
    const top = ids("WHERE pinned>0 ORDER BY " + noteOrder);
    // Pinned notes trade ranks, so each one still returns to its own place when it is unpinned.
    if (top.includes(id) && top.includes(anchor)) arrange(top, id, anchor, after).forEach((value, index) =>
      q(db, "UPDATE notes SET pinned=? WHERE id=?").run(top.length - index, value));
    else arrange(ids(`ORDER BY ${placed}, id DESC`), id, anchor, after).forEach((value, index) =>
      q(db, "UPDATE notes SET position=? WHERE id=?").run(index, value));
    return { saved: id };
  },
  "note-move": (db, { id, folder }) => {
    storedNote(db, id);
    checkFolder(db, folder);
    q(db, "UPDATE notes SET folder_id=? WHERE id=?").run(folder, id);
    return { saved: id };
  },
  "note-delete": (db, { id, was }) => {
    if (storedNote(db, id).body !== was) throw new ConflictError(changed);
    q(db, "DELETE FROM notes WHERE id=?").run(id);
  },
};

/** @param {any} db @param {StoreAction} data */
export function mutateStore(db, data) {
  if (!Object.hasOwn(actions, data.op)) throw new Error("Unknown action.");
  return actions[data.op](db, data) ?? {};
}

// A drawer that closes leaves its unfinished changes in a `closing-` file, and the next command of either version saves
// them before its own change. Commit the changes and their receipt together, then remove the file.
// An interruption before commit leaves the file ready to retry. After commit, the receipt prevents replay.
export const closedText = /^closing-[\w-]+\.json$/;
/** @param {any} db @param {string} folder */
function saveClosed(db, folder) {
  for (const name of readdirSync(folder)) {
    if (!closedText.test(name)) continue;
    const file = join(folder, name);
    try {
      transaction(db, "IMMEDIATE", () => {
        if (q(db, "SELECT 1 FROM closed_drawer_receipts WHERE name=?").get(name)) return;
        for (const action of JSON.parse(readFileSync(file, "utf8"))) {
          try { mutateStore(db, { ...action, keep: true }); } catch (error) {
            // Nobody can answer any more, so a change to something that is gone is dropped. Note text never is.
            if (action.op === "note-add" || action.op === "note-edit") throw error;
          }
        }
        q(db, "INSERT INTO closed_drawer_receipts(name) VALUES(?)").run(name);
      });
      rmSync(file, { force: true });
    } catch { /* Retry on the next board command. */ }
  }
  for (const { name } of q(db, "SELECT name FROM closed_drawer_receipts").all()) {
    if (existsSync(join(folder, name))) continue;
    try { q(db, "DELETE FROM closed_drawer_receipts WHERE name=?").run(name); }
    catch { /* A busy board can clean up the receipt later. */ }
  }
}

// Runs one change, or none, and returns the whole board as it is right after it.
/**
 * @param {any} db @param {string} folder where the database is
 * @param {(() => { saved?: number | null, savedKey?: string }) | null} change
 * @returns {{ folders: Folder[], notes: Note[], pins: Pin[], saved: number | null, savedKey?: string }}
 */
export function runStore(db, folder, change) {
  try {
    prepare(db);
    saveClosed(db, folder);
    const board = transaction(db, change ? "IMMEDIATE" : "DEFERRED", () => {
      const { saved = null, savedKey } = change?.() ?? {};
      return { saved, ...(savedKey ? { savedKey } : {}), folders: listFolders(db), notes: listNotes(db), pins: listPins(db) };
    });
    // Slow or unreachable paths must not hold the lock.
    return { ...board, pins: board.pins.map(pin => {
      const stat = pathStat(pin.path);
      return { ...pin, exists: (pin.kind === "folder" ? stat?.isDirectory() : stat?.isFile()) === true };
    }) };
  } catch (error) {
    const { code, errcode } = /** @type {{ code?: string, errcode?: number }} */ (error);
    if (code === "SQLITE_BUSY" || errcode === 5) throw new Error("Board busy. Try again shortly.");
    throw error;
  }
}

// The Herdr drawer sends note text in a `draft-` file beside the database: a command line is too short for a long note.
/** @param {string | undefined} input @param {string} [root] @returns {StoreAction | null} */
export function boardAction(input, root) {
  if (input === undefined) return null;
  let text = input;
  if (/^draft-[\w-]+\.json$/.test(input)) {
    const file = join(dirname(databasePath(root)), input);
    text = readFileSync(file, "utf8");
    rmSync(file, { force: true });
  }
  let action;
  try { action = JSON.parse(text); } catch { /* Reported below. */ }
  if (typeof action?.op !== "string") throw new Error("Invalid board action.");
  if (action.op !== "closed") return action;
  if (!Array.isArray(action.actions)) throw new Error("Invalid board action.");
  // The file comes first, so the changes outlive a busy board. Reading the board then saves them.
  const file = databasePath(root);
  makeStoreFolder(file);
  writeFileSync(join(dirname(file), `closing-${Date.now()}-${process.pid}.json`), JSON.stringify(action.actions), { flag: "wx" });
  return null;
}

// `folder` tells the drawer where to write its text files.
/** @param {ReturnType<typeof runStore>} board @param {string} [root] */
export const boardPayload = ({ pins, notes, saved }, root) => ({
  drawerSaveVersion: 1, folder: dirname(databasePath(root)), pins, saved, notes: notes.map(({ id, body, color, folder_id, pinned }) => ({ id, body, color, folder: folder_id, pinned: pinned > 0 })),
});

/** @param {unknown} error */
export const failure = error => ({
  ok: false, error: error instanceof Error ? error.message : String(error), ...(error instanceof ConflictError ? { conflict: true } : {}),
});

/** @param {string} file */
export const makeStoreFolder = file => mkdirSync(dirname(file), { recursive: true });
