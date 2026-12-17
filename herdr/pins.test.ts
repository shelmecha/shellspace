import { expect, test } from "bun:test"
import { computePinRows, parsePinsCache, serializePinsCache } from "./mods/shellspace/pins.js"

const pin = (id: number, path: string, name = "file.txt", exists = true, kind = "file") => ({ id, path, name, exists, kind })

test("uses the shortest case-insensitive parent suffix and preserves row order", () => {
  const pins = [
    pin(1, "C:\\alpha\\docs\\file.txt"),
    pin(2, "C:\\beta\\DOCS\\FILE.TXT", "FILE.TXT", false),
    pin(3, "C:\\gamma\\docs\\other.txt", "other.txt"),
    pin(4, "D:\\alpha\\docs\\file.txt"),
    pin(5, "D:\\file.txt"),
    pin(6, "C:\\home\\other.md", "other.md"),
  ]
  const rows = computePinRows(pins, "c:/HOME/")
  expect(rows.map(row => row.hint)).toEqual(["C:\\alpha\\docs", "beta\\DOCS", "docs", "D:\\alpha\\docs", "D:\\", "~"])
  expect(rows.map(({ hint, ...row }) => row)).toEqual(pins)
})

test("cache rejects malformed records and retains valid missing pins", () => {
  const folder = pin(2, "C:\\docs", "docs", true, "folder")
  expect(computePinRows(parsePinsCache(serializePinsCache([folder])))[0].kind).toBe("folder")
  const missing = pin(1, "C:\\docs\\file.txt", "file.txt", false)
  expect(parsePinsCache(serializePinsCache([missing]))).toEqual([missing])
  expect(parsePinsCache(JSON.stringify([missing, missing, null, { ...missing, id: 0 }, { ...missing, path: "bad\0path" }]))).toEqual([missing])
  for (const raw of [null, "", "bad json", "{}"]) expect(parsePinsCache(raw)).toEqual([])
})

test("headless main.ts CLI and Node bridge share SQLite pins and report errors cleanly", async () => {
  const { mkdirSync, mkdtempSync, rmdirSync, rmSync, unlinkSync, writeFileSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join, resolve } = await import("node:path")
  const { spawnSync } = await import("node:child_process")

  const dir = mkdtempSync(join(tmpdir(), "shellspace-cli-pins-"))
  const bunExe = resolve("node_modules/@oven/bun-windows-x64/bin/bun.exe")
  const mainTs = resolve("main.ts")
  const bridgeMjs = resolve("herdr/mods/shellspace/bridge.mjs")
  const fileA = join(dir, "--weird, file 雪 & '1'.txt")
  const fileB = join(dir, "second.md")
  const folder = join(dir, "Pinned & folder")
  mkdirSync(folder)
  writeFileSync(fileA, "a")
  writeFileSync(fileB, "b")

  const runCli = (exe: string, args: string[]) => {
    const res = spawnSync(exe, args, { encoding: "utf8", windowsHide: true })
    return { status: res.status, body: JSON.parse(res.stdout) }
  }

  try {
    const added = runCli(bunExe, [mainTs, "--data-root", dir, "--pins-add", fileA])
    expect(added.status).toBe(0)
    expect(added.body.ok).toBe(true)
    expect(added.body.pins).toHaveLength(1)
    expect(added.body.pins[0]).toMatchObject({ name: "--weird, file 雪 & '1'.txt", path: fileA, exists: true })

    const viaBridge = runCli(process.execPath.endsWith("bun.exe") ? "node" : process.execPath, [
      "--experimental-sqlite", bridgeMjs, "--data-root", dir, "add", fileA, fileB, folder,
    ])
    expect(viaBridge.status).toBe(0)
    expect(viaBridge.body.pins).toHaveLength(3)
    expect(viaBridge.body.pins[0]).toMatchObject({ path: folder, kind: "folder", exists: true })
    const { Database } = await import("bun:sqlite")
    const db = new Database(join(dir, "Shellspace", "shellspace.sqlite3"), { readonly: true })
    try { expect(db.query("SELECT path FROM folders").all()).toEqual([{ path: folder }]) }
    finally { db.close() }
    rmdirSync(folder)

    unlinkSync(fileA)
    const listed = runCli("node", ["--experimental-sqlite", bridgeMjs, "--data-root", dir, "list"])
    expect(listed.status).toBe(0)
    expect(listed.body.pins.find((p: { path: string }) => p.path === fileA)?.exists).toBe(false)
    expect(listed.body.pins[0]).toMatchObject({ path: folder, kind: "file", exists: false })

    const missingReveal = runCli(bunExe, [mainTs, "--data-root", dir, "--reveal", fileA])
    expect(missingReveal.status).toBe(1)
    expect(missingReveal.body.ok).toBe(false)
    expect(missingReveal.body.error).toContain("File unavailable")

    const removed = runCli(bunExe, [mainTs, "--data-root", dir, "--pins-remove", String(added.body.saved)])
    expect(removed.status).toBe(0)
    expect(removed.body.pins).toHaveLength(2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 20000)
