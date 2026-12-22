import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { Database } from "bun:sqlite"

const bun = resolve("node_modules/@oven/bun-windows-x64/bin/bun.exe")
const main = resolve("main.ts")
const bridge = resolve("herdr/mods/shellspace/bridge.mjs")

test("short CLI commands and the Node bridge share one folder store", () => {
  const dir = mkdtempSync(join(tmpdir(), "shellspace-cli-"))
  const folder = join(dir, "Pinned & folder")
  const other = join(dir, "Other")
  const file = join(dir, "notes 雪.txt")
  mkdirSync(folder)
  mkdirSync(other)
  writeFileSync(file, "x")
  const cli = (...args: string[]) => {
    const res = spawnSync(bun, [main, "--data-root", dir, ...args], { encoding: "utf8", windowsHide: true })
    return { status: res.status, out: res.stdout, err: res.stderr }
  }
  const json = (...args: string[]) => JSON.parse(cli(...args).out)
  const node = (...args: string[]) => {
    const res = spawnSync("node", ["--experimental-sqlite", bridge, "--data-root", dir, ...args], { encoding: "utf8", windowsHide: true })
    return { status: res.status, body: JSON.parse(res.stdout) }
  }
  try {
    expect(cli("ls").out).toContain("Nothing pinned")
    const pinned = cli("pin", folder, file, join(dir, "missing"))
    expect(pinned.status).toBe(1)
    expect(pinned.out).toContain("Pinned folder folder:1  Pinned & folder")
    expect(pinned.out).toContain("Pinned file file:1  notes 雪.txt")
    expect(pinned.err).toContain("missing")

    // Bridge add of the same folder reuses the single folders row.
    const added = node("add", folder, other)
    expect(added.status).toBe(0)
    expect(added.body.savedKey).toBe("folder:2")
    expect(added.body.pins.map((p: { key: string }) => p.key)).toEqual(["folder:2", "folder:1", "file:1"])

    const renamed = node("rename", "folder:1", "  Studio ")
    expect(renamed.body.pins.find((p: { key: string }) => p.key === "folder:1").name).toBe("Studio")
    expect(node("rename", "file:1", "x").status).toBe(1)
    expect(json("--pins-rename", "folder:2", "Side").pins.find((p: { key: string }) => p.key === "folder:2").name).toBe("Side")

    const db = new Database(join(dir, "Shellspace", "shellspace.sqlite3"))
    db.run("INSERT INTO notes(folder_id,body,color) VALUES(1,'n',0)")
    db.close()
    const listed = cli("ls").out
    expect(listed).toContain("folder:1  Studio  " + folder + "  1 note")
    expect(listed).toContain("file:1  notes 雪.txt")
    expect(node("list").body.pins.find((p: { key: string }) => p.key === "folder:1").noteCount).toBe(1)

    // Both sides read and change one board: notes, pins, order and folder colors.
    const op = (action: object) => JSON.stringify(action)
    writeFileSync(join(dir, "Shellspace", "draft-1.json"), op({ op: "note-add", folder: null, body: "雪 \"long\"\n" + "x".repeat(40000), color: 2 }))
    const noted = json("--board", "draft-1.json")
    expect(noted.notes[0]).toMatchObject({ id: noted.saved, color: 2, folder: null, pinned: false })
    expect(noted.notes[0].body).toHaveLength(40009)
    expect(node("board", op({ op: "note-pin", id: 1, pinned: true })).body.notes.map((n: { id: number }) => n.id)).toEqual([1, 2])
    expect(json("--board", op({ op: "folder-color", key: "folder:1", color: "blue" })).pins[1].color).toBe("blue")
    expect(node("board", op({ op: "pin-place", key: "folder:1", anchor: "folder:2", after: false })).body.pins[0]).toMatchObject({ key: "folder:1", color: "blue" })
    expect(json("--board")).toEqual(node("board").body)
    const stale = op({ op: "note-edit", id: 1, body: "mine", was: "old" })
    const conflict = { ok: false, error: "Changed in another window. Cancel and refresh with F5.", conflict: true }
    expect(json("--board", stale)).toEqual(conflict)
    expect(node("board", stale)).toEqual({ status: 1, body: conflict })
    expect(json("--board", "{}")).toEqual({ ok: false, error: "Invalid board action." })
    expect(cli("--board", "{}", "x").status).toBe(1)
    expect(node("board", op({ op: "note-delete", id: 2, was: "older" })).status).toBe(1)
    expect(json("--board", op({ op: "note-place", id: 2, anchor: 1, after: false })).notes.map((n: { id: number }) => n.id)).toEqual([1, 2])

    expect(cli("unpin", "").status).toBe(1)
    expect(cli("unpin", "   ").status).toBe(1)
    expect(cli("unpin", "1").err).toContain("ambiguous")
    expect(cli("unpin", "nope").err).toContain("Nothing pinned")
    const unpinned = cli("unpin", folder)
    expect(unpinned.out).toContain("Unpinned folder:1")
    expect(unpinned.out).toContain("moved to Global")
    expect(cli("unpin", "file:1").status).toBe(0)
    expect(node("remove", "folder:2").body.pins).toEqual([])
    expect(json("--pins-list").pins).toEqual([])
    const check = new Database(join(dir, "Shellspace", "shellspace.sqlite3"), { readonly: true })
    expect(check.query("SELECT folder_id FROM notes").all()).toEqual([{ folder_id: null }, { folder_id: null }])
    check.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
}, 60000)
