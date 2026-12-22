import { afterEach, beforeEach, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { databasePath, request } from "./backend"
import { copyBoard } from "./recovery"

let root: string
let project: string
let backup: string
const send = (data: object) => request(data, root)
const load = () => send({op:"load"})

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "Shellspace & 雪 ")))
  project = join(root, "Work [1] %TEMP%")
  mkdirSync(project)
  backup = join(root, "snapshot ' 1.sqlite3")
})
afterEach(() => rmSync(root, {recursive:true, force:true}))

test("opens a pre-resize board without dropping IDs, Unicode, links or the original favorite", () => {
  const file = databasePath(root)
  mkdirSync(dirname(file))
  const db = new Database(file)
  db.exec(`
    CREATE TABLE folders(id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL,
      canonical TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
    CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL, body TEXT NOT NULL,
      color INTEGER NOT NULL CHECK(color BETWEEN 0 AND 3));
    INSERT INTO folders VALUES(7,'C:\\Offline','c:\\offline','Archive');
    INSERT INTO notes VALUES(11,7,'昔',2);
  `)
  db.close()
  const first = load()
  expect(first.folders[0].id).toBe(7)
  expect(first.notes[0]).toEqual({id:11,folder_id:7,body:"昔",color:2,width:null,height:null})
  expect(send({op:"note", body:"next", color:1, folder:7}).saved).toBe(12)
  expect(load().notes[1]).toEqual(first.notes[0])
})

test("keeps paths literal, rejects duplicates and preserves an offline rename", () => {
  const prior = send({op:"folder",path:'"' + project + '"'}).folders[0]
  expect(prior.path).toBe(project)
  expect(()=>send({op:"folder",path:project.toUpperCase()})).toThrow("already")
  renameSync(project, project + "-offline")
  const renamed = send({op:"folder",path:project,name:"Away",prior}).folders[0]
  expect(renamed).toEqual({...prior,name:"Away"})
  expect(()=>send({op:"remove-folder",prior})).toThrow("F5")
  expect(()=>send({op:"open",path:project})).toThrow("unavailable")
  expect(()=>send({op:"folder",path:""})).toThrow("existing")
})

test("rejects stale edits and resizes, and moves notes and their sizes to Global on removal", () => {
  const favorite = send({op:"folder",path:project}).folders[0]
  const marker = join(project, "untouched.txt")
  writeFileSync(marker,"keep")
  const original = {op:"note",folder:favorite.id,body:"original",color:2}
  const prior = send(original).notes[0]
  const edited = send({...original,body:"saved",prior}).notes[0]
  expect(()=>send({...original,body:"stale",prior})).toThrow("F5")
  expect(()=>send({op:"resize",prior,width:14,height:4})).toThrow("F5")
  const resized = send({op:"resize",prior:edited,width:14,height:4}).notes[0]
  const moved = send({op:"remove-folder",prior:favorite})
  expect(moved.notes[0]).toEqual({...resized,folder_id:null})
  expect(readFileSync(marker,"utf8")).toBe("keep")
  expect(()=>send({...original,prior:resized})).toThrow("F5")
  expect(()=>send({op:"resize",prior:resized,width:18,height:7})).toThrow("F5")
  expect(()=>send({op:"remove-note",folder:favorite.id,prior:resized})).toThrow("F5")
  expect(()=>send(original)).toThrow("F5")
  expect(load().notes).toEqual(moved.notes)
})

test("failed and interrupted edits leave committed text intact", () => {
  const prior = send({op:"note",body:"Saved",folder:null,color:3}).notes[0]
  expect(()=>send({op:"note",body:"   ",folder:null,color:1,prior})).toThrow("Write")
  expect(()=>send({op:"note",body:"invalid",folder:null,color:4,prior})).toThrow()
  const db = new Database(databasePath(root))
  db.exec("BEGIN IMMEDIATE; UPDATE notes SET body='unfinished'")
  try {
    expect(load().notes[0]).toEqual(prior)
    expect(()=>send({op:"remove-note",folder:null,prior})).toThrow("busy")
  } finally { db.close() }
  expect(load().notes[0]).toEqual(prior)
})

test("a verified backup includes committed WAL changes and restores with no overwrite", () => {
  const pin = join(project, "日本語, 🥝 & 'file'.txt")
  writeFileSync(pin, "")
  send({op:"pin-file",path:pin})
  const folder = send({op:"folder",path:project,name:"Studio"}).saved
  const prior = send({op:"note",folder,body:"First\n雪",color:3}).notes[0]
  send({op:"resize",prior,width:32,height:8})
  const live = new Database(databasePath(root))
  try {
    live.exec("PRAGMA journal_mode=WAL; INSERT INTO notes(folder_id,body,color) VALUES(NULL,'global',0)")
    expect(existsSync(databasePath(root)+"-wal")).toBeTrue()
    expect(copyBoard("--backup",backup,root)).toBe(backup)
  } finally { live.close() }
  const expected = load()
  expect(()=>copyBoard("--backup",backup,root)).toThrow("exists")
  expect(()=>copyBoard("--restore",backup,root)).toThrow("exists")
  const other = join(root,"New profile")
  copyBoard("--restore",backup,other)
  const restored = request({op:"load"},other)
  expect(restored).toEqual(expected)
  expect(restored.notes).toHaveLength(2)
  expect(restored.pins).toEqual([
    { id: folder!, key: "folder:" + folder, path: project, name: "Studio", exists: true, kind: "folder", noteCount: 1 },
    { id: 1, key: "file:1", path: pin, name: "日本語, 🥝 & 'file'.txt", exists: true, kind: "file", noteCount: 0 },
  ])
  expect(restored.notes[1]).toMatchObject({body:"First\n雪",color:3,width:32,height:8,folder_id:folder})
}, 20000) // Includes two durable snapshots and checks on both sides of each copy.

test("corrupt inputs and unrelated databases cannot replace or create a board", () => {
  writeFileSync(backup, "broken database")
  expect(()=>copyBoard("--restore",backup,root)).toThrow()
  const other = join(root, "other.sqlite3")
  const db = new Database(other)
  db.exec("CREATE TABLE something (value TEXT)")
  db.close()
  expect(()=>copyBoard("--restore",other,root)).toThrow("Shellspace backup")
  expect(existsSync(databasePath(root))).toBeFalse()
  mkdirSync(dirname(databasePath(root)), {recursive:true})
  writeFileSync(databasePath(root), "broken database")
  expect(load).toThrow()
  expect(readFileSync(databasePath(root),"utf8")).toBe("broken database")
})

test("keeps literal paths, deduplicates batches and preserves missing files until unpinned", () => {
  const name = "日本語, 🥝 & [pin] 'file'.txt"
  const first = join(project, name)
  const second = join(project, "other.txt")
  writeFileSync(first, "")
  writeFileSync(second, "")
  const saved = send({op:"pin-file",path:'  "' + first + '"  '})
  expect(saved.pins).toEqual([{ id: saved.saved!, key: "file:" + saved.saved, name, path: first, exists: true, kind: "file", noteCount: 0 }])
  expect(() => send({op:"pin-file",path:first.toUpperCase()})).toThrow("already pinned")
  expect(() => send({op:"pin-files",paths:[first + "\0"]})).toThrow("Choose an existing file or folder.")
  const favorite = send({op:"folder",path:project,name:"Existing favorite"})
  const batch = send({op:"pin-files",paths:[first, project, second, first]})
  expect(batch.saved).toBe(saved.saved)
  expect(batch.pins.map(pin => pin.path)).toEqual([project, second, first])
  expect(batch.pins[0]).toMatchObject({ kind:"folder", exists:true })
  expect(batch.folders).toEqual(favorite.folders)
  renameSync(first, first + ".moved")
  rmSync(second)
  expect(load().pins.map(pin => pin.exists)).toEqual([true, false, false])
  expect(send({op:"unpin-file",id:saved.saved}).pins.map(pin => pin.path)).toEqual([project, second])
})

function seedLegacy(rows: [string, string][]) {
  send({op:"load"})
  const db = new Database(databasePath(root))
  try {
    for (const [path, name] of rows) db.run("INSERT INTO pinned_files(path,canonical,name) VALUES(?,?,?)", [path, path.toLowerCase(), name])
  } finally { db.close() }
}

test("folders are the single source: legacy folder rows migrate, missing rows stay, and migration is idempotent", () => {
  const file = join(project, "kept.txt")
  writeFileSync(file, "")
  const gone = join(project, "gone.txt")
  seedLegacy([[project, "Legacy alias"], [file, "kept.txt"], [gone, "gone.txt"]])
  const loaded = load()
  expect(loaded.folders).toEqual([{ id: 1, name: "Legacy alias", path: project }])
  expect(loaded.pins.map(pin => pin.key)).toEqual(["folder:1", "file:3", "file:2"])
  expect(load()).toEqual(loaded)
  const db = new Database(databasePath(root))
  try { expect(db.query("SELECT path FROM pinned_files ORDER BY id").all()).toEqual([{ path: file }, { path: gone }]) } finally { db.close() }
})

test("a pinned_files row whose canonical already exists in folders merges into the folder", () => {
  const favorite = send({op:"folder",path:project,name:"Favorite name"})
  seedLegacy([[project, "Duplicate"]])
  const after = load()
  expect(after.folders).toEqual(favorite.folders)
  expect(after.pins).toHaveLength(1)
})

test("pins report keys and note counts, unpin moves notes to Global, rename updates the folder", () => {
  const pinned = send({op:"pin-files",paths:[project]})
  expect(pinned.savedKey).toBe("folder:" + pinned.saved)
  expect(pinned.folders).toHaveLength(1)
  send({op:"note",folder:pinned.saved,body:"Attached",color:0})
  expect(load().pins[0]).toMatchObject({ key: "folder:" + pinned.saved, kind: "folder", noteCount: 1 })
  expect(send({op:"rename-pin",target:"folder:" + pinned.saved,name:"  Renamed  "}).pins[0].name).toBe("Renamed")
  expect(send({op:"rename-pin",target:String(pinned.saved),name:"Bare"}).folders[0].name).toBe("Bare")
  expect(() => send({op:"rename-pin",target:"folder:999",name:"x"})).toThrow("not found")
  expect(() => send({op:"rename-pin",target:"folder:" + pinned.saved,name:"  "})).toThrow()
  expect(() => send({op:"rename-pin",target:"file:1",name:"x"})).toThrow()
  const removed = send({op:"unpin",target:"folder:" + pinned.saved})
  expect(removed.pins).toEqual([])
  expect(removed.folders).toEqual([])
  expect(removed.notes[0]).toMatchObject({ body: "Attached", folder_id: null })
  expect(() => send({op:"unpin",target:"nope"})).toThrow("Invalid pin ID")
})


test("legacy beta backups restore before the pins migration", () => {
  send({op:"note",folder:null,body:"Legacy note",color:1})
  const db = new Database(databasePath(root))
  try { db.exec("DROP TABLE pinned_files") } finally { db.close() }
  copyBoard("--backup", backup, root)
  const other = join(root, "Legacy restore")
  copyBoard("--restore", backup, other)
  const restored = new Database(databasePath(other), {readonly:true})
  try {
    expect(restored.query("SELECT name FROM sqlite_schema WHERE name='pinned_files'").get()).toBeNull()
  } finally { restored.close() }
  expect(request({op:"load"}, other)).toMatchObject({ notes:[{ body:"Legacy note" }], pins:[] })
}, 20000)
