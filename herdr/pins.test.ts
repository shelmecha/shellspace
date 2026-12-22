import { expect, test } from "bun:test"
import {
  computePinRows,
  isFolderPinned,
  lookKey,
  movePin,
  normalizePinPath,
  parseLook,
  parsePinsCache,
  pinKey,
  resolveActiveSpaceFolder,
  serializePinsCache,
  sortPins, typedPath,
} from "./mods/shellspace/pins.js"

const pin = (
  id: number,
  path: string,
  name = "file.txt",
  exists = true,
  kind: "folder" | "file" = "file",
  noteCount = 0,
) => ({ id, key: `${kind}:${id}`, path, name, exists, kind, noteCount })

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

test("shows disk folder basename for aliased folders and disambiguates collisions", () => {
  const pins = [
    pin(1, "C:\\Users\\Dev\\shellspace", "Notes App", true, "folder", 3),
    pin(2, "C:\\work\\alpha\\repo", "Client", true, "folder", 0),
    pin(3, "C:\\work\\beta\\repo", "Client", true, "folder", 1),
    pin(4, "C:\\home\\DOCS", "docs", true, "folder", 0),
    pin(5, "C:\\", "System", true, "folder", 0),
    pin(6, "D:\\top\\", "Top Alias", true, "folder", 0),
  ]
  const rows = computePinRows(pins, "C:\\home")
  expect(rows.map(row => row.hint)).toEqual([
    "shellspace",
    "alpha\\repo",
    "beta\\repo",
    "~",
    "C:\\",
    "top",
  ])
})

test("cache preserves key and noteCount, avoids folder/file id collisions, and tolerates legacy records", () => {
  const folder = pin(1, "C:\\docs", "docs", true, "folder", 4)
  const file = pin(1, "C:\\docs\\file.txt", "file.txt", false, "file", 0)
  const roundTrip = parsePinsCache(serializePinsCache([folder, file]))
  expect(roundTrip).toEqual([folder, file])
  expect(computePinRows(roundTrip).map(row => row.key)).toEqual(["folder:1", "file:1"])

  // Legacy cached entries without key or noteCount still parse and deduplicate cleanly by synthesized key.
  const legacyFolder = { id: 2, name: "work", path: "C:\\work", exists: true, kind: "folder" }
  const legacyFile = { id: 2, name: "todo.md", path: "C:\\work\\todo.md", exists: true }
  expect(parsePinsCache(JSON.stringify([legacyFolder, legacyFile, legacyFolder]))).toEqual([
    { id: 2, key: "folder:2", name: "work", path: "C:\\work", exists: true, kind: "folder", noteCount: 0 },
    { id: 2, key: "file:2", name: "todo.md", path: "C:\\work\\todo.md", exists: true, kind: "file", noteCount: 0 },
  ])

  expect(parsePinsCache(JSON.stringify([
    file,
    file,
    null,
    { ...file, id: 0 },
    { ...file, path: "bad\0path" },
    { ...folder, noteCount: -3 },
  ]))).toEqual([
    file,
    { ...folder, noteCount: 0 },
  ])
  for (const raw of [null, "", "bad json", "{}"]) expect(parsePinsCache(raw)).toEqual([])
  expect(pinKey(folder)).toBe("folder:1")
  expect(pinKey({ id: 7, kind: "folder" })).toBe("folder:7")
})

test("resolves active local space folder with pane cwd fallback and detects pinned folders", () => {
  expect(resolveActiveSpaceFolder(
    [{ id: "s1", active: true, machine: null, folder: "C:\\repo\\app", tabs: [] }],
    [],
  )).toEqual({ available: true, path: "C:\\repo\\app", isRemote: false })

  expect(resolveActiveSpaceFolder(
    [{ id: "s1", active: true, machine: null, folder: "", tabs: [{ id: "t1", active: true }] }],
    [
      { tab: "t1", focused: false, cwd: "C:\\first" },
      { tab: "t1", focused: true, cwd: "C:\\focused" },
    ],
  )).toEqual({ available: true, path: "C:\\focused", isRemote: false })

  expect(resolveActiveSpaceFolder(
    [{ id: "s1", active: true, machine: "devbox", folder: "/home/dev/app", tabs: [{ id: "t1", active: true }] }],
    [{ tab: "t1", focused: true, cwd: "/home/dev/app" }],
  )).toEqual({ available: false, path: "", isRemote: true })

  expect(resolveActiveSpaceFolder([], [])).toEqual({ available: false, path: "", isRemote: false })

  const pins = [
    pin(1, "C:\\Repo\\App\\", "App", true, "folder", 0),
    pin(1, "C:\\Repo\\App\\README.md", "README.md", true, "file", 0),
  ]
  expect(normalizePinPath("c:/repo/app/")).toBe("c:\\repo\\app")
  expect(normalizePinPath("C:/")).toBe("c:\\")
  expect(isFolderPinned(pins, "c:/repo/app")).toBe(true)
  expect(isFolderPinned(pins, "C:\\Repo\\App\\README.md")).toBe(false)
  expect(isFolderPinned(pins, "C:\\Repo\\Other")).toBe(false)
})

test("headless main.ts CLI and Node bridge share SQLite pins and report errors cleanly", async () => {
  const { existsSync, mkdirSync, mkdtempSync, rmdirSync, rmSync, unlinkSync, writeFileSync } = await import("node:fs")
  const { tmpdir } = await import("node:os")
  const { join, resolve } = await import("node:path")
  const { spawnSync } = await import("node:child_process")

  const dir = mkdtempSync(join(tmpdir(), "shellspace-cli-pins-"))
  const localBun = resolve("node_modules/@oven/bun-windows-x64/bin/bun.exe")
  const bunExe = existsSync(localBun) ? localBun : process.execPath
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
    expect(added.body.savedKey).toBe("file:1")
    expect(added.body.pins).toHaveLength(1)
    expect(added.body.pins[0]).toMatchObject({
      key: "file:1",
      name: "--weird, file 雪 & '1'.txt",
      path: fileA,
      exists: true,
      kind: "file",
      noteCount: 0,
    })

    const viaBridge = runCli(process.execPath.endsWith("bun.exe") ? "node" : process.execPath, [
      "--experimental-sqlite", bridgeMjs, "--data-root", dir, "add", fileA, fileB, folder,
    ])
    expect(viaBridge.status).toBe(0)
    expect(viaBridge.body.savedKey).toBe("folder:1")
    expect(viaBridge.body.pins).toHaveLength(3)
    expect(viaBridge.body.pins[0]).toMatchObject({
      key: "folder:1",
      path: folder,
      kind: "folder",
      exists: true,
      noteCount: 0,
    })
    const { Database } = await import("bun:sqlite")
    const db = new Database(join(dir, "Shellspace", "shellspace.sqlite3"), { readonly: true })
    try { expect(db.query("SELECT path FROM folders").all()).toEqual([{ path: folder }]) }
    finally { db.close() }

    const renamed = runCli("node", [
      "--experimental-sqlite", bridgeMjs, "--data-root", dir, "rename", "folder:1", "Workspace Alias",
    ])
    expect(renamed.status).toBe(0)
    expect(renamed.body.pins[0]).toMatchObject({ key: "folder:1", name: "Workspace Alias", kind: "folder" })

    rmdirSync(folder)
    unlinkSync(fileA)
    const listed = runCli("node", ["--experimental-sqlite", bridgeMjs, "--data-root", dir, "list"])
    expect(listed.status).toBe(0)
    expect(listed.body.pins.find((p: { path: string }) => p.path === fileA)?.exists).toBe(false)
    expect(listed.body.pins[0]).toMatchObject({
      key: "folder:1",
      name: "Workspace Alias",
      path: folder,
      kind: "folder",
      exists: false,
      noteCount: 0,
    })

    const missingReveal = runCli(bunExe, [mainTs, "--data-root", dir, "--reveal", fileA])
    expect(missingReveal.status).toBe(1)
    expect(missingReveal.body.ok).toBe(false)
    expect(missingReveal.body.error).toContain("File unavailable")

    const removed = runCli(bunExe, [mainTs, "--data-root", dir, "--pins-remove", added.body.savedKey])
    expect(removed.status).toBe(0)
    expect(removed.body.pins).toHaveLength(2)

    const removedFolder = runCli("node", [
      "--experimental-sqlite", bridgeMjs, "--data-root", dir, "remove", "folder:1",
    ])
    expect(removedFolder.status).toBe(0)
    expect(removedFolder.body.pins).toHaveLength(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 20000)

test("keeps the dragged order and colours by path, with new pins on top", () => {
  const a = pin(1, "C:\\A", "A", true, "folder"), b = pin(2, "C:\\B", "B", true, "folder"), c = pin(3, "C:\\C", "C", true, "folder")
  const keys = [a, b, c].map(lookKey)
  expect(movePin(keys, keys[2], keys[0])).toEqual([keys[2], keys[0], keys[1]])
  expect(movePin(keys, keys[0], keys[2])).toEqual([keys[1], keys[2], keys[0]])
  expect(movePin(keys, "gone", keys[0])).toEqual(keys)
  expect(sortPins([a, b, c], [keys[2], keys[0]])).toEqual([b, c, a])
  expect(sortPins([a, b, c], [])).toEqual([a, b, c])
  expect(lookKey({ ...a, id: 9, name: "Renamed", path: "c:/a/" })).toBe(keys[0])
  expect(parseLook({ order: ["x", 1], colors: { x: "blue", y: "toString" } })).toEqual({ order: ["x"], colors: { x: "blue" } })
  expect(parseLook("broken")).toEqual({ order: [], colors: {} })
  expect(parseLook(null)).toEqual({ order: [], colors: {} })
})

test("typed paths must be full paths and may be quoted", () => {
  expect(typedPath('  "C:\\Studio & Design" ')).toBe("C:\\Studio & Design")
  for (const path of ["D:/work", "~", "~\\Documents", "\\\\server\\share"]) expect(typedPath(path)).toBe(path)
  for (const path of ["", "//Windows", "\\\\server\\", "Documents", "C:", "\\folder", "--data-root", "%USERPROFILE%"]) expect(typedPath(path)).toBeNull()
})
