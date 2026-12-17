import { Database } from "bun:sqlite"
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { databasePath } from "./backend"

function check(db: Database) {
  db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000;")
  const integrity = db.query("PRAGMA integrity_check").values()
  if (integrity.length !== 1 || integrity[0][0] !== "ok" || db.query("PRAGMA foreign_key_check").get())
    throw new Error("Database failed its integrity check.")
  const tables = db.query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").values().flat()
  if (!["folders,note_sizes,notes", "folders,note_sizes,notes,pinned_files"].includes(
      tables.filter(t => t !== "sqlite_sequence").join(",")) ||
      db.query("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view')").get())
    throw new Error("Expected a Shellspace backup. For an older board, open it in Shellspace first.")
  db.query("SELECT id,path,canonical,name FROM folders LIMIT 0").all()
  db.query("SELECT id,folder_id,body,color FROM notes LIMIT 0").all()
  db.query("SELECT note_id,width,height FROM note_sizes LIMIT 0").all()
  if (tables.includes("pinned_files")) db.query("SELECT id,path,canonical,name FROM pinned_files LIMIT 0").all()
}

// A SQLite snapshot includes committed WAL data. Never overwrite an existing file,
// even if another process creates the destination after the initial check.
export function copyBoard(mode: "--backup" | "--restore", path: string, root?: string) {
  const live = databasePath(root)
  const [source, target] = mode === "--backup" ? [live, resolve(path)] : [resolve(path), live]
  if (["", "-wal", "-shm", "-journal"].some(suffix => existsSync(target + suffix)))
    throw new Error(mode === "--backup" ? "Destination exists. Choose a new backup filename."
      : "A board already exists. Close Shellspace and move the entire Shellspace data folder aside first.")
  if (!existsSync(source)) throw new Error("Source database not found.")
  mkdirSync(dirname(target), { recursive:true })
  const tmp = mkdtempSync(join(dirname(target), ".shellspace-"))
  try {
    const snapshot = join(tmp, "snapshot.sqlite3")
    const db = new Database(source, { readonly:true })
    try {
      check(db)
      db.query("VACUUM INTO ?").run(snapshot)
    } finally { db.close() }
    const saved = new Database(snapshot, { readonly:true })
    try { check(saved) } finally { saved.close() }
    linkSync(snapshot, target)
    return target
  } finally { rmSync(tmp, {recursive:true, force:true}) }
}
