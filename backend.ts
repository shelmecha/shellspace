import { Database } from "bun:sqlite"
import { mkdirSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import type { BoardState } from "./board"
import { openFolder } from "./windows"
export { browse } from "./windows"

type Folder = BoardState["folders"][number]
type Note = BoardState["notes"][number] & { folder_id: number | null }
type Snapshot = { folders: Folder[], notes: Note[], saved: number | null }
type Action =
  | { op: "load" }
  | { op: "open", path: string }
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
`
const folders = "SELECT id,name,path FROM folders"
const notes = "SELECT id,body,color,folder_id,width,height FROM notes LEFT JOIN note_sizes ON note_sizes.note_id = notes.id"
const changed = "Changed in another window. Cancel and refresh with F5."
export class ConflictError extends Error {}

export function databasePath(root = process.env.LOCALAPPDATA): string {
  if (!root || !isAbsolute(root)) throw new Error("Shellspace needs a local AppData folder.")
  return join(root, "Shellspace", "shellspace.sqlite3")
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

function mutate(db: Database, data: Exclude<Action, {op:"load" | "open"}>): number | null {
  // Compare the complete original row under the write lock, including size and board.
  if (data.prior) {
    const query = data.op.endsWith("folder") ? folders : notes
    const stored = db.query(query + " WHERE id=?").get(data.prior.id)
    const prior: Record<string, unknown> = data.prior
    if (!stored || Object.entries(stored).some(([key, value]) => prior[key] !== value)) throw new ConflictError(changed)
  }
  switch (data.op) {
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
  if (data.op === "open") {
    openFolder(data.path)
    return { folders: [], notes: [], saved: null }
  }
  const file = databasePath(testRoot)
  mkdirSync(dirname(file), { recursive: true })
  const db = new Database(file, {create:true, readwrite:true, strict:true})
  try {
    db.exec("PRAGMA busy_timeout=1000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;")
    db.exec(schema)
    const run = db.transaction(() => ({
      saved: data.op === "load" ? null : mutate(db, data),
      folders: db.query<Folder, []>(folders + " ORDER BY id").all(),
      notes: db.query<Note, []>(notes + " ORDER BY id DESC").all(),
    }))
    return data.op === "load" ? run.deferred() : run.immediate()
  } catch (e) {
    if ((e as { code?: string }).code === "SQLITE_BUSY") throw new Error("Board busy. Try again shortly.")
    throw e
  } finally { db.close() }
}
