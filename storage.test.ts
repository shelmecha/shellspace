import { afterEach, beforeEach, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { databasePath, readBoard, request } from "./backend"
import { boardAction, folderColors, runStore } from "./herdr/mods/shellspace/store.mjs"
import { pinColors } from "./herdr/mods/shellspace/pins.js"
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
  expect(first.notes[0]).toEqual({id:11,folder_id:7,body:"昔",color:2,pinned:0,width:null,height:null})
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
    { id: folder!, key: "folder:" + folder, path: project, name: "Studio", exists: true, kind: "folder", noteCount: 1, color: null },
    { id: 1, key: "file:1", path: pin, name: "日本語, 🥝 & 'file'.txt", exists: true, kind: "file", noteCount: 0, color: null },
  ])
  expect(restored.notes[1]).toMatchObject({body:"First\n雪",color:3,width:32,height:8,folder_id:folder})
}, 20000) // Includes two durable snapshots and checks on both sides of each copy.

test("a backup first saves text that a closed drawer left, or says that it could not", () => {
  const id = send({op:"note-add",folder:null,body:"orig",color:0}).saved!
  const home = dirname(databasePath(root))
  writeFileSync(join(home, "closing-1.json"), JSON.stringify([{op:"note-edit",id,body:"typed in the drawer",was:"orig"}]))
  writeFileSync(join(home, "closing-2.json"), "{ half")
  const lock = new Database(databasePath(root))
  try {
    lock.exec("BEGIN IMMEDIATE")
    expect(()=>copyBoard("--backup",backup,root)).toThrow("still waiting to be saved")
    expect(existsSync(backup)).toBeFalse()
    lock.exec("ROLLBACK")
  } finally { lock.close() }
  copyBoard("--backup",backup,root)
  const other = join(root,"New profile")
  copyBoard("--restore",backup,other)
  expect(request({op:"load"},other).notes.map(note => note.body)).toEqual(["typed in the drawer"])
}, 20000)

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
  expect(saved.pins).toEqual([{ id: saved.saved!, key: "file:" + saved.saved, name, path: first, exists: true, kind: "file", noteCount: 0, color: null }])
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
  expect(send({op:"unpin",target:saved.savedKey}).pins.map(pin => pin.path)).toEqual([project, second])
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
  expect(loaded.folders).toEqual([{ id: 1, name: "Legacy alias", path: project, color: null }])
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

const add = (body: string, folder: number | null = null) => send({op:"note-add",folder,body,color:0}).saved!
const bodies = () => load().notes.map(note => note.body).join("")

test("changes from a closed drawer wait in their file and are saved once, before the next command's own change", () => {
  const { folders:[folder] } = send({op:"folder",name:"Work",path:project})
  const id = add("first", folder.id)
  const home = dirname(databasePath(root))
  const leave = (name: string, ...actions: object[]) =>
    writeFileSync(join(home, "closing-" + name + ".json"), JSON.stringify(actions))
  const left = () => readdirSync(home).filter(name => name.startsWith("closing-"))
  const pinned = () => load().notes.filter(note => note.pinned > 0).map(note => note.body)
  // A change to something that is gone is dropped, and the rest of the file is still saved.
  leave("1", {op:"note-pin",id:99,pinned:true}, {op:"pin-file",path:join(home, "gone")}, {op:"note-edit",id,body:"edited",was:"first"},
    {op:"note-pin",id,pinned:true}, {op:"folder-color",key:"folder:" + folder.id,color:"blue"})
  leave("2", {op:"note-add",folder:folder.id,body:"new",color:1})
  writeFileSync(join(home, "closing-3.json"), "[{ half")
  const lock = new Database(databasePath(root))
  try {
    lock.exec("BEGIN IMMEDIATE")
    expect(load().notes.map(note => note.body)).toEqual(["first"])
    expect(left()).toHaveLength(3)
    lock.exec("ROLLBACK")
  } finally { lock.close() }
  expect(send({op:"note-pin",id,pinned:false}).folders).toMatchObject([{ color:"blue" }])
  expect(pinned()).toEqual([])
  send({op:"unpin",target:"folder:" + folder.id})
  expect(load().notes.map(({ body, folder_id }) => [body, folder_id])).toEqual([["new", null], ["edited", null]])
  expect(left()).toEqual(["closing-3.json"])
  // Text that cannot be saved stays in its file.
  leave("0", {op:"note-add",folder:null,body:"odd",color:9})
  expect(load().notes).toHaveLength(2)
  expect(left()).toEqual(["closing-0.json", "closing-3.json"])
  leave("4", {op:"note-add",folder:folder.id,body:"late",color:1})
  leave("5", {op:"note-edit",id,body:"other",was:"older"})
  expect(load().notes.map(({ body, folder_id }) => [body, folder_id])).toEqual([["other", null], ["late", null], ["new", null], ["edited", null]])
}, 20000)

test("a closing drawer hands over its changes in one command, also while the board is busy", () => {
  const id = add("first")
  const home = dirname(databasePath(root))
  const left = () => readdirSync(home).filter(name => name.startsWith("closing-"))
  const close = (...actions: object[]) => boardAction(JSON.stringify({op:"closed",actions}), root)
  const lock = new Database(databasePath(root))
  try {
    lock.exec("BEGIN IMMEDIATE")
    expect(close({op:"note-pin",id,pinned:true}, {op:"note-edit",id,body:"second",was:"first"})).toBeNull()
    expect(load().notes).toMatchObject([{ body:"first", pinned:0 }])
    expect(left()).toHaveLength(1)
    lock.exec("ROLLBACK")
  } finally { lock.close() }
  expect(load().notes).toMatchObject([{ id, body:"second", pinned:1 }])
  expect(left()).toEqual([])

  // The first save of a new note can be done already, with the same text or with less of it.
  const again = {op:"note-add",folder:null,color:2,after:id}
  add("new")
  // An older note with the same text is another note.
  for (const [was, body] of [["new", "new"], ["new", "new, longer"], ["second", "second"]]) {
    close({ ...again, was, body })
    load()
  }
  expect(load().notes.map(({ body, color }) => [body, color])).toEqual([["second", 0], ["second", 2], ["new, longer", 2]])
  expect(() => boardAction(`{"op":"closed"}`, root)).toThrow("Invalid board action.")
}, 20000)

test("drawer draft revisions do not overwrite same-text notes or lose newer drafts", () => {
  const other = add("identical")
  const draft = {op:"note-add", folder:null, color:1, keep:true, draft:"drawer-a", was:"identical"}
  const first = {...draft, revision:1, body:"identical"}
  const latest = {...draft, revision:2, body:"typed during save"}
  const id = send(latest).saved!
  expect(send(first).saved).toBe(id)
  expect(load().notes.map(({id, body}) => [id, body])).toEqual([
    [id, "typed during save"], [other, "identical"],
  ])

  send({op:"note-edit", id, was:latest.body, body:"changed in the terminal"})
  const conflict = {...draft, revision:3, was:latest.body, body:"more text in the drawer"}
  const copy = send(conflict).saved!
  expect(copy).not.toBe(id)
  expect(send(conflict).saved).toBe(copy)
  expect(send(latest).saved).toBe(copy)
  expect(load().notes.map(({id, body}) => [id, body])).toEqual([
    [copy, "more text in the drawer"], [id, "changed in the terminal"], [other, "identical"],
  ])
})

test.each([false, true])("closed drawer replay survives an interruption around COMMIT (committed: %p)", (committed) => {
  load()
  const home = dirname(databasePath(root))
  const name = "closing-interrupted.json"
  const pending = join(home, name)
  writeFileSync(pending, JSON.stringify([{op:"note-add",folder:null,body:"close-time draft",color:0}]))
  const db = new Database(databasePath(root))
  try {
    let interrupt = true
    const interrupted = {
      query: db.query.bind(db),
      exec(sql: string) {
        if (interrupt && sql === "COMMIT") {
          interrupt = false
          if (committed) db.exec(sql)
          throw new Error("Interrupted around journal commit")
        }
        return db.exec(sql)
      },
    }
    expect(runStore(interrupted, home, null).notes.map(note => note.body)).toEqual(committed ? ["close-time draft"] : [])
    expect(existsSync(pending)).toBeTrue()
    expect(runStore(db, home, null).notes.map(note => note.body)).toEqual(["close-time draft"])
    expect(existsSync(pending)).toBeFalse()
    expect(db.query("SELECT name FROM closed_drawer_receipts").all()).toEqual([])
  } finally { db.close() }
})

test("notes keep one order: new on top, the newest pin first, and an unpinned note returns to its place", () => {
  const [a, b, c] = ["a", "b", "c"].map(body => add(body))
  expect(bodies()).toBe("cba")
  send({op:"note-place",id:c,anchor:a,after:true})
  expect(bodies()).toBe("bac")
  add("d")
  expect(bodies()).toBe("dbac")
  send({op:"note-pin",id:a,pinned:true})
  expect(bodies()).toBe("adbc")
  send({op:"note-pin",id:c,pinned:true})
  expect(bodies()).toBe("cadb")
  send({op:"note-place",id:c,anchor:a,after:true})
  expect(bodies()).toBe("acdb")
  send({op:"note-pin",id:b,pinned:true})
  expect(bodies()).toBe("bacd")
  send({op:"note-place",id:b,anchor:c,after:true})
  expect(bodies()).toBe("acbd")
  for (const id of [a, b, c]) send({op:"note-pin",id,pinned:false})
  expect(bodies()).toBe("dbac")
  expect(readBoard(root)).toEqual({ folders: load().folders, notes: load().notes })
  expect(() => send({op:"note-place",id:c,anchor:c,after:true})).toThrow("F5")
  expect(() => send({op:"note-place",id:c,anchor:99,after:true})).toThrow("F5")
  expect(() => send({op:"note-place",id:99,anchor:c,after:true})).toThrow("F5")
})

test("a folder edit sets, keeps and clears its color", () => {
  const [plain] = send({op:"folder",path:project,name:"Work",color:"green"}).folders
  expect(plain).toMatchObject({ name:"Work", color:"green" })
  const edit = (color:unknown, prior = plain) => send({op:"folder",path:project,name:"Work",color,prior}).folders[0].color
  // Herdr picked a color while the form was open: saving without a new choice keeps it.
  send({op:"folder-color",key:"folder:" + plain.id,color:"blue"})
  expect(edit("green")).toBe("blue")
  expect(edit("red")).toBe("red")
  expect(() => edit("teal")).toThrow("Unknown folder color")
  expect(load().pins[0].color).toBe("red")
  expect(edit(null, load().folders[0])).toBeNull()
})

test("a pin, move or drag in one version never blocks or loses an edit in the other", () => {
  const folder = send({op:"folder",path:project}).folders[0]
  const id = add("first", folder.id)
  const second = add("second", folder.id)
  const prior = load().notes.find(note => note.id === id)!
  send({op:"note-pin",id,pinned:true})
  send({op:"note-place",id,anchor:second,after:false})
  send({op:"folder-color",key:"folder:" + folder.id,color:"blue"})
  const edited = send({op:"note",folder:folder.id,body:"from cmd",color:2,prior})
  expect(edited.notes[0]).toMatchObject({ id, body:"from cmd", color:2, pinned:1 })
  expect(send({op:"folder",path:project,name:"Renamed",prior:folder}).folders[0]).toMatchObject({ name:"Renamed", color:"blue" })

  // Herdr's edit started from the old text: it must fail and leave the newer text alone.
  expect(() => send({op:"note-edit",id,body:"from herdr",was:"first"})).toThrow("F5")
  expect(() => send({op:"note-delete",id,was:"first"})).toThrow("F5")
  expect(load().notes[0].body).toBe("from cmd")
  expect(send({op:"note-edit",id,body:"from cmd",was:"first"}).notes[0].body).toBe("from cmd")
  send({op:"note-color",id,color:3})
  expect(send({op:"note-edit",id,body:"both",was:"from cmd"}).notes[0]).toMatchObject({ body:"both", color:3 })
  expect(send({op:"note-move",id,folder:null}).notes[0]).toMatchObject({ folder_id:null, pinned:1 })
  expect(() => send({op:"note",folder:folder.id,body:"stale",color:2,prior:edited.notes[0]})).toThrow("F5")
  // A new color in Herdr does not block an open cmd edit. It stays, unless the edit chose a color too.
  const [open] = send({op:"load"}).notes
  send({op:"note-color",id,color:1})
  const recolored = send({op:"note",folder:null,body:"text only",color:open.color,prior:open}).notes[0]
  expect(recolored).toMatchObject({ body:"text only", color:1 })
  send({op:"note-color",id,color:3})
  expect(send({op:"note",folder:null,body:"both",color:0,prior:recolored}).notes[0]).toMatchObject({ body:"both", color:0 })
  expect(send({op:"note-delete",id,was:"both"}).notes.map(note => note.id)).toEqual([second])
  for (const op of ["note-edit", "note-color", "note-pin", "note-move", "note-delete"])
    expect(() => send({op,id,body:"x",was:"both",color:1,pinned:true,folder:null})).toThrow("deleted")
})

test("keeps drawer text as a new Global note when its note changed or is gone", () => {
  const { folders:[folder] } = send({op:"folder",name:"Work",path:root})
  const id = send({op:"note-add",folder:folder.id,body:"first",color:2}).saved
  expect(send({op:"note-edit",id,body:"saved",was:"first",keep:true})).toMatchObject({ saved:id, notes:[{ body:"saved" }] })
  const kept = send({op:"note-edit",id,body:"drawer",was:"first",keep:true})
  expect(kept.notes).toHaveLength(2)
  expect(kept.notes.find(note => note.id === id)).toMatchObject({ body:"saved", folder_id:folder.id })
  expect(kept.notes.find(note => note.id === kept.saved)).toMatchObject({ body:"drawer", folder_id:null, color:2 })
  send({op:"note-delete",id,was:"saved"})
  expect(send({op:"note-edit",id,body:"late",was:"saved",keep:true}).notes[0]).toMatchObject({ body:"late", folder_id:null, color:0 })
})

test("rejects incomplete or invalid board changes", () => {
  const id = add("kept")
  expect(() => send({op:"note-add",folder:null,body:"  ",color:0})).toThrow("Write")
  expect(() => send({op:"note-add",folder:null,body:"x",color:4})).toThrow("color")
  expect(() => send({op:"note-add",folder:99,body:"x",color:0})).toThrow("Folder removed")
  expect(() => send({op:"note-add",body:"x",color:0})).toThrow("Folder removed")
  expect(() => send({op:"note-edit",id,body:"",was:"kept"})).toThrow("Write")
  expect(() => send({op:"note-move",id,folder:99})).toThrow("Folder removed")
  expect(() => send({op:"note-color",id,color:"0"})).toThrow("color")
  expect(() => send({op:"constructor"})).toThrow("Unknown action")
  expect(load().notes).toHaveLength(1)
  expect(() => boardAction("[]", root)).toThrow("Invalid board action")
  expect(() => boardAction("{", root)).toThrow("Invalid board action")
  expect(() => boardAction("draft-../x.json", root)).toThrow("Invalid board action")
  const draft = join(dirname(databasePath(root)), "draft-1.json")
  writeFileSync(draft, JSON.stringify({ op:"note-add", body:"雪\n\"quoted\"" }))
  expect(boardAction("draft-1.json", root)).toEqual({ op:"note-add", body:"雪\n\"quoted\"" })
  expect(existsSync(draft)).toBeFalse()
})

test("folders and files share one order and the folder colors, which backups keep", () => {
  const file = join(project, "a.txt")
  writeFileSync(file, "")
  const other = join(root, "Other")
  mkdirSync(other)
  send({op:"pin-files",paths:[project, other, file]})
  const keys = () => load().pins.map(pin => pin.key)
  expect(keys()).toEqual(["folder:2", "folder:1", "file:1"])
  send({op:"pin-place",key:"file:1",anchor:"folder:2",after:false})
  expect(keys()).toEqual(["file:1", "folder:2", "folder:1"])
  send({op:"pin-place",key:"folder:2",anchor:"folder:1",after:true})
  expect(load().folders.map(folder => folder.id)).toEqual([1, 2])
  expect(folderColors).toEqual(Object.keys(pinColors))
  for (const color of folderColors) expect(send({op:"folder-color",key:"folder:1",color}).folders[0].color).toBe(color)
  expect(() => send({op:"folder-color",key:"folder:1",color:"#fff"})).toThrow("Unknown folder color")
  expect(() => send({op:"folder-color",key:"file:1",color:"red"})).toThrow("Only folders")
  expect(() => send({op:"pin-place",key:"file:1",anchor:"file:9",after:true})).toThrow("F5")

  add("n")
  send({op:"note-pin",id:1,pinned:true})
  const expected = load()
  copyBoard("--backup", backup, root)
  const restored = join(root, "Restored")
  copyBoard("--restore", backup, restored)
  expect(request({op:"load"}, restored)).toEqual(expected)
  expect(send({op:"folder-color",key:"folder:1",color:null}).folders[0].color).toBeNull()
}, 20000)

test("Herdr's earlier order and colors fill an untouched board once", () => {
  const other = join(root, "Other")
  mkdirSync(other)
  send({op:"pin-files",paths:[project, other]})
  const look = { op:"look-import", order:["folder:1","folder:9","folder:1","folder:2"], colors:{"folder:2":"green","folder:9":"red","folder:1":"nope"} }
  const imported = send(look)
  expect(imported.folders.map(({ id, color }) => [id, color])).toEqual([[1, null], [2, "green"]])
  expect(send({ ...look, order:["folder:2","folder:1"], colors:{"folder:2":"red"} }).pins).toEqual(imported.pins)
})

test("Herdr's earlier colors still come over after a reorder in the terminal", () => {
  const other = join(root, "Other")
  mkdirSync(other)
  send({op:"pin-files",paths:[project, other]})
  send({op:"pin-place",key:"folder:1",anchor:"folder:2",after:false})
  send({op:"folder-color",key:"folder:1",color:"blue"})
  const imported = send({op:"look-import",order:["folder:2","folder:1"],colors:{"folder:1":"red","folder:2":"green"}})
  expect(imported.pins.map(({ key, color }) => [key, color])).toEqual([["folder:1", "blue"], ["folder:2", "green"]])
})
