import { Database } from "bun:sqlite"
import { mkdirSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import type { BoardState } from "./board"
import { copyTextToClipboard, isDirectory, isFile, openFolder, revealInExplorer } from "./windows"
export { browse } from "./windows"

type Folder = BoardState["folders"][number]
type Note = BoardState["notes"][number] & { folder_id: number | null }
export type PinnedFile = {
  id: number; key: string; name: string; path: string; exists: boolean; kind: "file" | "folder"; noteCount: number
}
type Snapshot = { folders: Folder[], notes: Note[], pins: PinnedFile[], saved: number | null, savedKey?: string }
type Out = { key?: string }
type ExternalAction = { op: "open", path: string } | { op: "reveal-file", path: string } | { op: "copy-path", path: string }
type Action =
  | { op: "load" }
  | ExternalAction
  | { op: "pin-file", path: string, name?: string }
  | { op: "pin-files", paths: string[] }
  | { op: "unpin-file", id: number }
  | { op: "unpin", target: string }
  | { op: "rename-pin", target: string, name: string }
  | { op: "folder", path: string, name?: string, prior?: Folder }
  | { op: "remove-folder", prior: Folder }
  | { op: "note", folder: number | null, body: string, color: number, prior?: Note, size?: { width: number, height: number } }
  | { op: "remove-note", folder: number | null, prior: Note }
  | { op: "resize", prior: Note, width: number, height: number }

// Compatible with both generations of the Python store. Older boards lack note_sizes.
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
`
// Folders live only in `folders`; `pinned_files` holds files. Legacy folder rows move over idempotently.
function migratePins(db: Database) {
  const rows = db.query<{ id: number, path: string, canonical: string, name: string }, []>(
    "SELECT id,path,canonical,name FROM pinned_files").all()
  const moving = rows.filter(row => {
    let dir = false
    try { dir = isDirectory(row.path) } catch { /* Missing paths stay put unless already a folder. */ }
    return dir || db.query("SELECT 1 FROM folders WHERE canonical=?").get(row.canonical)
  })
  if (!moving.length) return
  db.transaction(() => {
    for (const row of moving) {
      db.run("INSERT INTO folders(path,canonical,name) VALUES(?,?,?) ON CONFLICT(canonical) DO NOTHING",
        [row.path, row.canonical, row.name])
      db.run("DELETE FROM pinned_files WHERE id=?", [row.id])
    }
  }).immediate()
}
const folders = "SELECT id,name,path FROM folders"
const notes = "SELECT id,body,color,folder_id,width,height FROM notes LEFT JOIN note_sizes ON note_sizes.note_id = notes.id"
const changed = "Changed in another window. Cancel and refresh with F5."
export class ConflictError extends Error {}

export function databasePath(root = process.env.SHELLSPACE_DATA_ROOT || process.env.LOCALAPPDATA): string {
  if (!root || !isAbsolute(root)) throw new Error("Shellspace needs a local AppData folder.")
  return join(root, "Shellspace", "shellspace.sqlite3")
}

export function readFavorites(root?: string): Folder[] {
  const db = new Database(databasePath(root), { readonly: true, strict: true })
  try { return db.query<Folder, []>(folders + " ORDER BY id").all() }
  finally { db.close() }
}

function saveFolder(db: Database, data: Extract<Action, {op:"folder"}>): number {
  const raw = data.path.trim().replace(/^(["'])(.*)\1$/, "$2")
  if (!raw) throw new Error("Choose an existing folder.")
  const path = resolve(raw.replace(/^~(?=[\\/]|$)/, () => homedir()))
  const name = data.name?.trim() || basename(path) || path
  if (data.prior?.path === path) {
    // An offline favorite must still be renameable.
    db.run("UPDATE folders SET name=? WHERE id=?", [name, data.prior.id])
    return data.prior.id
  }
  let canonical: string
  try {
    if (!statSync(path).isDirectory()) throw new Error()
    canonical = realpathSync.native(path).toLowerCase()
  } catch { throw new Error("Choose an existing folder.") }
  if (db.query("SELECT 1 FROM folders WHERE canonical=? AND id<>?").get(canonical, data.prior?.id ?? -1))
    throw new Error("This folder is already a favorite.")
  if (data.prior) {
    db.run("UPDATE folders SET path=?,canonical=?,name=? WHERE id=?", [path, canonical, name, data.prior.id])
    return data.prior.id
  }
  return Number(db.run("INSERT INTO folders(path,canonical,name) VALUES(?,?,?)", [path,canonical,name]).lastInsertRowid)
}

function saveSize(db: Database, id: number, {width, height}: {width: number, height: number}) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0))
    throw new Error("Invalid note dimensions.")
  db.run("INSERT INTO note_sizes(note_id,width,height) VALUES(?,?,?) " +
    "ON CONFLICT(note_id) DO UPDATE SET width=excluded.width, height=excluded.height",
    [id, width, height])
  return id
}

function savePins(db: Database, data: Extract<Action, {op:"pin-file" | "pin-files"}>, out: Out): number {
  const single = data.op === "pin-file"
  let saved: number | undefined
  for (const picked of single ? [data.path] : data.paths) {
    const raw = picked.trim().replace(/^(["'"])([\s\S]*)\1$/, "$2")
    const path = resolve(raw.replace(/^~(?=[\\/]|$)/, () => homedir()))
    let canonical: string
    let directory: boolean
    try {
      if (!raw) continue
      directory = isDirectory(path)
      if (!directory && !isFile(path)) continue
      canonical = realpathSync.native(path).toLowerCase()
    } catch { continue }
    const table = directory ? "folders" : "pinned_files"
    const prior = db.query<{ id: number }, [string]>(`SELECT id FROM ${table} WHERE canonical=?`).get(canonical)
    const name = (single && data.name?.trim()) || basename(path) || path
    if (prior) {
      if (single && !directory) throw new Error("This file is already pinned.")
      saved = prior.id
    } else {
      saved = Number(db.run(`INSERT INTO ${table}(path,canonical,name) VALUES(?,?,?)`, [path,canonical,name]).lastInsertRowid)
    }
    out.key = (directory ? "folder:" : "file:") + saved
  }
  if (saved === undefined) throw new Error("Choose an existing file or folder.")
  return saved
}

function pinTarget(target: string): { table: "folders" | "pinned_files", id: number } {
  const match = /^(?:(folder|file):)?(\d+)$/.exec(target.trim())
  const id = Number(match?.[2])
  if (!match || !Number.isSafeInteger(id) || id < 1) throw new Error("Invalid pin ID.")
  return { table: match[1] === "folder" ? "folders" : "pinned_files", id }
}

function mutate(db: Database, data: Exclude<Action, {op:"load"} | ExternalAction>, out: Out): number | null {
  // Compare the complete original row under the write lock, including size and board.
  if ("prior" in data && data.prior) {
    const query = data.op.endsWith("folder") ? folders : notes
    const stored = db.query(query + " WHERE id=?").get(data.prior.id)
    const prior: Record<string, unknown> = data.prior
    if (!stored || Object.entries(stored).some(([key, value]) => prior[key] !== value)) throw new ConflictError(changed)
  }
  switch (data.op) {
    case "pin-file":
    case "pin-files": return savePins(db, data, out)
    case "unpin-file":
      db.run("DELETE FROM pinned_files WHERE id=?", [data.id])
      return null
    case "unpin": {
      const { table, id } = pinTarget(data.target)
      db.run(`DELETE FROM ${table} WHERE id=?`, [id])
      return null
    }
    case "rename-pin": {
      const target = data.target.trim()
      if (/^file:/.test(target)) throw new Error("Only folders can be renamed.")
      const { id } = pinTarget(/^\d+$/.test(target) ? "folder:" + target : target)
      const name = data.name.trim()
      if (!name) throw new Error("Enter a name.")
      if (!db.query("SELECT 1 FROM folders WHERE id=?").get(id)) throw new Error("Folder not found.")
      db.run("UPDATE folders SET name=? WHERE id=?", [name, id])
      out.key = "folder:" + id
      return id
    }
    case "folder": return saveFolder(db, data)
    case "remove-folder":
      db.run("DELETE FROM folders WHERE id=?", [data.prior.id])
      return null
    case "note": {
      if (!data.body.trim()) throw new Error("Write something first.")
      if (data.prior) {
        if (data.prior.folder_id !== data.folder) throw new ConflictError(changed)
        db.run("UPDATE notes SET body=?,color=? WHERE id=?", [data.body,data.color,data.prior.id])
        return data.size ? saveSize(db, data.prior.id, data.size) : data.prior.id
      }
      if (data.folder !== null && !db.query("SELECT 1 FROM folders WHERE id=?").get(data.folder))
        throw new ConflictError("Folder removed. Cancel and refresh with F5.")
      const id = Number(db.run("INSERT INTO notes(folder_id,body,color) VALUES(?,?,?)",
        [data.folder,data.body,data.color]).lastInsertRowid)
      return data.size ? saveSize(db, id, data.size) : id
    }
    case "remove-note":
      if (data.prior.folder_id !== data.folder) throw new Error(changed)
      db.run("DELETE FROM notes WHERE id=?", [data.prior.id])
      return null
    case "resize":
      return saveSize(db, data.prior.id, data)
    default: throw new Error("Unknown action.")
  }
}

export function request(input: object, testRoot?: string): Snapshot {
  if (process.env.NODE_ENV === "test" && !testRoot) throw new Error("Tests require an isolated store")
  const data = input as Action
  if (data.op === "open" || data.op === "reveal-file" || data.op === "copy-path") {
    const action = { open: openFolder, "reveal-file": revealInExplorer, "copy-path": copyTextToClipboard }
    action[data.op](data.path)
    return { folders: [], notes: [], pins: [], saved: null }
  }
  const file = databasePath(testRoot)
  mkdirSync(dirname(file), { recursive: true })
  const db = new Database(file, {create:true, readwrite:true, strict:true})
  try {
    db.exec("PRAGMA busy_timeout=1000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;")
    db.exec(schema)
    migratePins(db)
    const out: Out = {}
    const run = db.transaction(() => ({
      saved: data.op === "load" ? null : mutate(db, data, out),
      folders: db.query<Folder, []>(folders + " ORDER BY id").all(),
      notes: db.query<Note, []>(notes + " ORDER BY id DESC").all(),
      pins: [
        ...db.query<Omit<PinnedFile, "exists" | "kind" | "key">, []>(
          "SELECT f.id,f.name,f.path,COUNT(notes.id) AS noteCount FROM folders f " +
          "LEFT JOIN notes ON notes.folder_id=f.id GROUP BY f.id ORDER BY f.id DESC").all().map(p => ({ ...p, kind: "folder" as const })),
        ...db.query<Omit<PinnedFile, "exists" | "kind" | "key">, []>(
          "SELECT id,name,path,0 AS noteCount FROM pinned_files ORDER BY id DESC").all().map(p => ({ ...p, kind: "file" as const })),
      ],
    }))
    const snapshot = data.op === "load" ? run.deferred() : run.immediate()
    return { ...snapshot, ...(out.key ? { savedKey: out.key } : {}), pins: snapshot.pins.map(pin => {
      let stat: ReturnType<typeof statSync> | undefined
      try { stat = statSync(pin.path, { throwIfNoEntry: false }) } catch { /* Unreachable paths remain pinned. */ }
      const exists = pin.kind === "folder" ? stat?.isDirectory() === true : stat?.isFile() === true
      return { ...pin, key: pin.kind + ":" + pin.id, exists }
    }) }
  } catch (e) {
    if ((e as { code?: string }).code === "SQLITE_BUSY") throw new Error("Board busy. Try again shortly.")
    throw e
  } finally { db.close() }
}
