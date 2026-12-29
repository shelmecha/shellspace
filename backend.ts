import { Database } from "bun:sqlite"
import { realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, resolve } from "node:path"
import {
  changed, checkBody, checkFolder, checkFolderColor, ConflictError, databasePath, listFolders, listNotes, makeStoreFolder, mutateStore, runStore,
} from "./herdr/mods/shellspace/store.mjs"
import type { Folder, Note, Pin } from "./herdr/mods/shellspace/store.mjs"
import { copyTextToClipboard, openFolder, openLink, revealInExplorer } from "./windows"
export { browse } from "./windows"
export { ConflictError, databasePath }
export type { Folder, Note, Pin }

type Snapshot = ReturnType<typeof runStore>
type ExternalAction = { op: "open-link", url: string } | { op: "open", path: string } | { op: "reveal-file", path: string } | { op: "copy-path", path: string }
type Change =
  | { op: "folder", path: string, name?: string, color?: string | null, prior?: Folder }
  | { op: "remove-folder", prior: Folder }
  | { op: "note", folder: number | null, body: string, color: number, prior?: Note, size?: { width: number, height: number } }
  | { op: "remove-note", folder: number | null, prior: Note }
  | { op: "resize", prior: Note, width: number, height: number }
  // The rest is shared with Herdr and lives in store.mjs.
  | { op: "pin-file", path: string, name?: string }
  | { op: "pin-files", paths: string[] }
  | { op: "unpin", target: string }
  | { op: "rename-pin", target: string, name: string }
  | { op: "pin-place", key: string, anchor: string, after: boolean }
  | { op: "note-pin", id: number, pinned: boolean }
  | { op: "note-place", id: number, anchor: number, after: boolean }
  | { op: "note-move", id: number, folder: number | null }

// A drag or a pin in the other version must not block an open edit, so these leave out its columns.
const priorFolder = "SELECT id,name,path FROM folders WHERE id=?"
const priorNote = "SELECT id,body,color,folder_id,width,height FROM notes LEFT JOIN note_sizes ON note_sizes.note_id = notes.id WHERE id=?"

export function readBoard(root?: string): { folders: Folder[], notes: Note[] } {
  const db = new Database(databasePath(root), { readonly: true, strict: true })
  // One transaction, so a note never names a folder that is missing from the list.
  try { return db.transaction(() => ({ folders: listFolders(db), notes: listNotes(db) })).deferred() }
  finally { db.close() }
}

function saveFolder(db: Database, data: Extract<Change, {op:"folder"}>): number {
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

function mutate(db: Database, data: Change): { saved?: number, savedKey?: string } {
  // Compare the complete original row under the write lock, including size and board.
  if ("prior" in data && data.prior) {
    const stored = db.query(data.op.endsWith("folder") ? priorFolder : priorNote).get(data.prior.id)
    const prior: Record<string, unknown> = data.prior
    // A new color in the other version does not block the text either; the note then keeps that color.
    if (!stored || Object.entries(stored).some(([key, value]) => prior[key] !== value && (key !== "color" || data.op !== "note")))
      throw new ConflictError(changed)
  }
  switch (data.op) {
    case "folder": {
      const id = saveFolder(db, data)
      // An unchanged choice keeps a newer color from the other version.
      if (data.color !== undefined && data.color !== (data.prior?.color ?? null)) {
        checkFolderColor(data.color)
        db.run("UPDATE folders SET color=? WHERE id=?", [data.color, id])
      }
      return { saved: id }
    }
    case "remove-folder":
      db.run("DELETE FROM folders WHERE id=?", [data.prior.id])
      return {}
    case "note": {
      checkBody(data.body)
      let id = data.prior?.id
      if (data.prior) {
        if (data.prior.folder_id !== data.folder) throw new ConflictError(changed)
        db.run("UPDATE notes SET body=? WHERE id=?", [data.body,data.prior.id])
        if (data.color !== data.prior.color) db.run("UPDATE notes SET color=? WHERE id=?", [data.color,data.prior.id])
      } else {
        checkFolder(db, data.folder)
        id = Number(db.run("INSERT INTO notes(folder_id,body,color) VALUES(?,?,?)",
          [data.folder,data.body,data.color]).lastInsertRowid)
      }
      if (data.size) saveSize(db, id!, data.size)
      return { saved: id }
    }
    case "remove-note":
      if (data.prior.folder_id !== data.folder) throw new Error(changed)
      db.run("DELETE FROM notes WHERE id=?", [data.prior.id])
      return {}
    case "resize": return { saved: saveSize(db, data.prior.id, data) }
    default: return mutateStore(db, data)
  }
}

export function request(input: object, testRoot?: string): Snapshot {
  if (process.env.NODE_ENV === "test" && !testRoot) throw new Error("Tests require an isolated store")
  const data = input as { op: "load" } | ExternalAction | Change
  if (data.op === "open" || data.op === "reveal-file" || data.op === "copy-path") {
    const action = { open: openFolder, "reveal-file": revealInExplorer, "copy-path": copyTextToClipboard }
    action[data.op](data.path)
    return { folders: [], notes: [], pins: [], saved: null }
  }
  if (data.op === "open-link") {
    openLink(data.url)
    return { folders: [], notes: [], pins: [], saved: null }
  }
  const file = databasePath(testRoot)
  makeStoreFolder(file)
  const db = new Database(file, {create:true, readwrite:true, strict:true})
  try { return runStore(db, dirname(file), data.op === "load" ? null : () => mutate(db, data)) }
  finally { db.close() }
}
