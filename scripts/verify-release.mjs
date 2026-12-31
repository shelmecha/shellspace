import { strict as assert } from "node:assert"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import pkg from "../package.json" with { type: "json" }

const name = "Shellspace-" + pkg.version + "-windows-x64.zip"
const archive = resolve(process.argv[2] ?? "dist", name)
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex")
assert.equal(readFileSync(archive+".sha256","utf8").trim(), hash(archive) + "  " + name)
const tmp = mkdtempSync(join(tmpdir(), "Shellspace QA 雪 & "))
const system = join(process.env.SystemRoot,"System32")
const exe = join(tmp,"Shellspace.exe")
const first = join(tmp,"First profile")
const second = join(tmp,"Restored profile")
const dbPath = profile => join(profile,"Shellspace","shellspace.sqlite3")

function run(profile, args, expected = 0) {
  const result = spawnSync(exe, args, {cwd:tmp, encoding:"utf8", timeout:15000, windowsHide:true,
    env: {SystemRoot:process.env.SystemRoot, PATH:system, LOCALAPPDATA:profile,
      USERPROFILE:profile, APPDATA:profile, TEMP:tmp, TMP:tmp}})
  if (result.error) throw result.error
  assert.equal(result.status, expected, result.stderr || result.stdout || "Unexpected exit")
  return (result.stdout + result.stderr).trim()
}

try {
  // Windows tar can mangle non-ASCII path arguments. Pass the folder to CreateProcess instead.
  copyFileSync(archive, join(tmp,name))
  execFileSync(join(system,"tar.exe"), ["-xf",name], {cwd:tmp})
  unlinkSync(join(tmp,name))
  assert.deepEqual(readdirSync(tmp).sort(), [
    "CHANGELOG.md","LICENSE.txt","README.md","SHA256SUMS.txt","Shellspace.exe","THIRD-PARTY-NOTICES.txt","docs","herdr",
  ])
  assert.deepEqual(readdirSync(join(tmp,"docs")), ["board.png"])
  assert.deepEqual(readdirSync(join(tmp,"herdr")).sort(), ["install.ps1","mods","patch-herdr.mjs","uninstall.ps1"])
  assert.equal(hash(join(tmp,"herdr","mods","shellspace","main.js")),hash(resolve("herdr","mods","shellspace","main.js")))
  assert.equal(readdirSync(join(tmp,"herdr","mods","shellspace")).some(file => /\.exe$|\.d\.ts$/.test(file)), false)
  assert.equal(hash(join(tmp,"README.md")),hash(resolve("docs","guide.md")))
  assert.equal(hash(join(tmp,"LICENSE.txt")),hash(resolve("LICENSE")))
  assert.equal(hash(join(tmp,"CHANGELOG.md")),hash(resolve("CHANGELOG.md")))
  assert.equal(hash(join(tmp,"docs","board.png")),hash(resolve("docs","board.png")))
  const notices = readFileSync(join(tmp,"THIRD-PARTY-NOTICES.txt"),"utf8")
  for (const text of ["GNU LIBRARY GENERAL PUBLIC LICENSE", "GNU LESSER GENERAL PUBLIC LICENSE", "PATENTS-LIBWEBP", "AUTHORS-LIBWEBP", "FFMPEG-SOURCE.md", "MIT license terms for Bun", "sync-webkit-source", "Rebuild Shellspace with a modified runtime"]) {
    assert.ok(notices.includes(text), "Missing runtime notice: " + text)
  }
  assert.equal(hash(exe),hash(resolve("dist","Shellspace.exe")))
  assert.equal(readFileSync(join(tmp,"SHA256SUMS.txt"),"utf8").trim(), hash(exe) + "  Shellspace.exe")
  assert.equal(run(first, ["--version"]),pkg.version)
  assert.match(run(first, ["--help"]),/--restore/)
  assert.match(run(first, ["--backup"],1),/Invalid arguments/)
  // Use a separate fresh profile so the legacy migration fixture below stays independent.
  const fresh = join(tmp, "Fresh board")
  const board = (...args) => JSON.parse(run(fresh, ["--board", ...args]))
  assert.deepEqual(board().notes, [])
  const body = "Resume here 雪 & check links"
  const added = board(JSON.stringify({op:"note-add", folder:null, body, color:2}))
  assert.equal(added.ok, true)
  const reopened = board()
  assert.equal(reopened.notes.length, 1)
  assert.equal(reopened.notes[0].id, added.saved)
  assert.equal(reopened.notes[0].body, body)
  assert.equal(reopened.notes[0].color, 2)
  mkdirSync(join(first,"Shellspace"), {recursive:true})
  const seed = new DatabaseSync(dbPath(first))
  try {
    seed.exec(`
      CREATE TABLE folders(id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL,
        canonical TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
      CREATE TABLE notes(id INTEGER PRIMARY KEY AUTOINCREMENT, folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
        body TEXT NOT NULL, color INTEGER NOT NULL CHECK(color BETWEEN 0 AND 3));
      CREATE TABLE note_sizes(note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        width INTEGER NOT NULL CHECK(width>0), height INTEGER NOT NULL CHECK(height>0));
      INSERT INTO folders VALUES(1,'C:\\Demo','c:\\demo','Studio');
      INSERT INTO notes VALUES(2,1,'Design 雪',2);
      INSERT INTO note_sizes VALUES(2,28,7);
    `)
  } finally { seed.close() }
  const copy = join(tmp,"Save & restore.sqlite3")
  run(first, ["--backup",copy])
  run(first, ["--backup",copy],1)
  run(second, ["--restore",copy])
  run(second, ["--restore",copy],1)
  const saved = new DatabaseSync(dbPath(second),{readOnly:true})
  try {
    const row = saved.prepare("SELECT name,body,color,width,height FROM folders JOIN notes ON folders.id=folder_id JOIN note_sizes ON note_id=notes.id").get()
    assert.deepEqual({...row},{ name:"Studio",body:"Design 雪",color:2,width:28,height:7 })
  } finally { saved.close() }
  const pinnedSample = join(tmp, "README.md")
  const pinnedAdd = JSON.parse(run(second, ["--pins-add", pinnedSample]))
  assert.equal(pinnedAdd.ok, true)
  assert.equal(pinnedAdd.pins.length, 2)
  assert.equal(pinnedAdd.pins.some(p => p.kind === "folder" && p.name === "Studio" && p.noteCount === 1), true)
  assert.equal(pinnedAdd.pins.some(p => p.kind === "file" && p.path === pinnedSample), true)
  const pinnedList = JSON.parse(run(second, ["--pins-list"]))
  assert.equal(pinnedList.pins.length, 2)
  const pinnedRem = JSON.parse(run(second, ["--pins-remove", String(pinnedAdd.saved)]))
  assert.equal(pinnedRem.pins.length, 1)
  assert.equal(pinnedRem.pins[0].kind, "folder")
  console.log("ZIP integrity, fresh board reopen, migration, backup, restore, overwrite guards and pins passed.")
} finally {
  rmSync(tmp, {recursive:true,force:true,maxRetries:3})
}
