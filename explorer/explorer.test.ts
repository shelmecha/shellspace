import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { CFunction, dlopen, ptr, read, toArrayBuffer, type Pointer } from "bun:ffi"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { inflateSync } from "node:zlib"

const clsid = "7B3A9D51-4E9C-4E6A-9D55-2F84C6E10A42"
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const DLL = resolve("dist/explorer/ShellspaceExplorer.dll")
const helper = resolve("dist/explorer/ShellspacePin.exe")
const EXE = resolve("dist/Shellspace.exe")

const runNativeProbe = process.argv[2] === "--exercise-native"
if (!runNativeProbe) test("generates PNG logos, a two-size ICO and a parsed sparse Appx manifest", () => {
  const dir = mkdtempSync(join(tmpdir(), "shellspace-assets-"))
  try {
    execFileSync("node", [resolve("explorer/make-assets.mjs"), dir], { windowsHide: true })
    function checkPng(png: Buffer, size: number) {
      expect(png.subarray(0, 8)).toEqual(pngMagic)
      expect(png.readUInt32BE(16)).toBe(size)
      expect(png.readUInt32BE(20)).toBe(size)
      const idat = png.indexOf("IDAT")
      expect(idat).toBeGreaterThan(8)
      expect(inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4))).length).toBe(size * (size * 4 + 1))
    }
    for (const [name, size] of [["StoreLogo.png", 50], ["Square44x44Logo.png", 44], ["Square150x150Logo.png", 150]] as const) {
      checkPng(readFileSync(join(dir, name)), size)
    }
    const ico = readFileSync(join(dir, "shellspace.ico"))
    expect(ico.subarray(0, 6)).toEqual(Buffer.from([0, 0, 1, 0, 2, 0]))
    for (const [entry, size] of [[6, 32], [22, 16]]) {
      expect([ico[entry], ico[entry + 1]]).toEqual([size, size])
      const offset = ico.readUInt32LE(entry + 12)
      checkPng(ico.subarray(offset, offset + ico.readUInt32LE(entry + 8)), size)
    }
    const manifest = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "[xml]$xml = Get-Content -LiteralPath $env:SHELLSPACE_TEST_MANIFEST -Raw; " +
      "$ext = $xml.Package.Applications.Application.Extensions; " +
      "@{ clsid = $ext.Extension.ComServer.SurrogateServer.Class.Id; " +
      "types = @($ext.Extension.FileExplorerContextMenus.ItemType | ForEach-Object { $_.Type }); " +
      "verbs = @($ext.Extension.FileExplorerContextMenus.ItemType | ForEach-Object { $_.Verb.Clsid }); " +
      "external = $xml.Package.Properties.AllowExternalContent } | ConvertTo-Json -Compress",
    ], { env: { ...process.env, SHELLSPACE_TEST_MANIFEST: join(dir, "AppxManifest.xml") }, windowsHide: true, encoding: "utf8" }))
    expect(manifest).toEqual({ clsid, types: ["Directory", "Directory\\Background", "*"], verbs: [clsid, clsid, clsid], external: "true" })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

function guid(value: string): Buffer {
  const [head, middle, next, ...tail] = value.split("-")
  const bytes = Buffer.alloc(16)
  bytes.writeUInt32LE(parseInt(head, 16))
  bytes.writeUInt16LE(parseInt(middle, 16), 4)
  bytes.writeUInt16LE(parseInt(next, 16), 6)
  Buffer.from(tail.join(""), "hex").copy(bytes, 8)
  return bytes
}

const wide = (value: string) => Buffer.from(value + "\0", "utf16le")
const method = (object: Pointer, index: number) => read.ptr(read.ptr(object), index * 8) as Pointer
const outputPointer = (buffer: Buffer) => read.ptr(ptr(buffer)) as Pointer
const release = (object: Pointer) => {
  const fn = CFunction({ ptr: method(object, 2), args: ["ptr"], returns: "u32" })
  try { fn(object) } finally { fn.close() }
}
function assertHr(hr: number, operation: string) {
  if (hr < 0) throw new Error(operation + " HRESULT 0x" + (hr >>> 0).toString(16))
}

function exerciseNative(dir: string) {
  const folder = join(dir, "Folder 雪 & [test]")
  const file = join(folder, "File 雪 & 'test'.txt")
  const profile = process.env.SHELLSPACE_DATA_ROOT!
  const copiedDll = join(dir, "ShellspaceExplorer.dll")

  const dll = dlopen(copiedDll, {
    DllGetClassObject: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
    DllCanUnloadNow: { args: [], returns: "i32" },
  })
  const ole = dlopen("ole32.dll", {
    CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
    CoUninitialize: { args: [], returns: "void" },
    CoTaskMemFree: { args: ["ptr"], returns: "void" },
  })
  const shell = dlopen("shell32.dll", {
    SHCreateItemFromParsingName: { args: ["ptr", "ptr", "ptr", "ptr"], returns: "i32" },
    SHCreateShellItemArrayFromShellItem: { args: ["ptr", "ptr", "ptr"], returns: "i32" },
  })
  let initialized = false
  let factory: Pointer | undefined
  let command: Pointer | undefined
  try {
    const init = ole.symbols.CoInitializeEx(null, 2)
    if (init !== -2147417850) {
      assertHr(init, "CoInitializeEx")
      initialized = true
    }

    const out = Buffer.alloc(8)
    assertHr(dll.symbols.DllGetClassObject(ptr(guid(clsid)), ptr(guid("00000001-0000-0000-C000-000000000046")), ptr(out)),
      "DllGetClassObject")
    factory = outputPointer(out)
    const create = CFunction({ ptr: method(factory, 3), args: ["ptr", "ptr", "ptr", "ptr"], returns: "i32" })
    try {
      assertHr(create(factory, null, ptr(guid("A08CE4D0-FA25-44AB-B57C-C7B1C323E0B9")), ptr(out)), "CreateInstance")
      command = outputPointer(out)
    } finally { create.close() }
    expect(dll.symbols.DllCanUnloadNow()).toBe(1)

    const getTitle = CFunction({ ptr: method(command, 3), args: ["ptr", "ptr", "ptr"], returns: "i32" })
    const getState = CFunction({ ptr: method(command, 7), args: ["ptr", "ptr", "i32", "ptr"], returns: "i32" })
    const invoke = CFunction({ ptr: method(command, 8), args: ["ptr", "ptr", "ptr"], returns: "i32" })
    try {
      const expected = wide("Save to Shellspace")
      assertHr(getTitle(command, null, ptr(out)), "GetTitle")
      const title = outputPointer(out)
      try { expect(Buffer.from(toArrayBuffer(title, 0, expected.length))).toEqual(expected) }
      finally { ole.symbols.CoTaskMemFree(title) }

      const state = Buffer.alloc(4, 0xff)
      assertHr(getState(command, null, 0, ptr(state)), "GetState")
      expect(state.readUInt32LE()).toBe(0)
      for (const path of [folder, file]) {
        assertHr(shell.symbols.SHCreateItemFromParsingName(ptr(wide(path)), null,
          ptr(guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")), ptr(out)), "SHCreateItemFromParsingName")
        const item = outputPointer(out)
        try {
          assertHr(shell.symbols.SHCreateShellItemArrayFromShellItem(item,
            ptr(guid("B63EA76D-1F85-456F-A19C-48159EFA858B")), ptr(out)), "SHCreateShellItemArrayFromShellItem")
          const selection = outputPointer(out)
          try { assertHr(invoke(command, selection, null), "Invoke") }
          finally { release(selection) }
        } finally { release(item) }
      }
    } finally {
      invoke.close()
      getState.close()
      getTitle.close()
    }
    release(command)
    command = undefined
    release(factory)
    factory = undefined
    expect(dll.symbols.DllCanUnloadNow()).toBe(0)

    const classicFolder = join(dir, "Classic folder & test")
    mkdirSync(classicFolder)
    const classic = spawnSync(join(dir, "ShellspacePin.exe"), ['"' + classicFolder + '\\"'], {
      windowsVerbatimArguments: true, windowsHide: true, timeout: 8000,
      env: { ...process.env, NODE_ENV: "production", SHELLSPACE_DATA_ROOT: profile, SHELLSPACE_EXPLORER_SYNC: "1" },
    })
    if (classic.error) throw classic.error
    expect(classic.status).toBe(0)
    const db = new Database(join(profile, "Shellspace", "shellspace.sqlite3"), { readonly: true })
    try {
      expect(db.query("SELECT path FROM pinned_files ORDER BY id").all()).toEqual([{ path: folder }, { path: file }, { path: classicFolder }])
      expect(db.query("SELECT path FROM folders ORDER BY id").all()).toEqual([{ path: folder }, { path: classicFolder }])
    } finally { db.close() }
  } finally {
    if (command) release(command)
    if (factory) release(factory)
    if (initialized) ole.symbols.CoUninitialize()
    shell.close()
    ole.close()
    dll.close()
  }
}

if (runNativeProbe) exerciseNative(process.argv[3])
else test.skipIf(process.platform !== "win32" || !existsSync(DLL) || !existsSync(EXE))(
  "Explorer COM invocation and classic helper save items and add folders to Favorites",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "shellspace-com-"))
    try {
      const folder = join(dir, "Folder 雪 & [test]")
      mkdirSync(folder)
      writeFileSync(join(folder, "File 雪 & 'test'.txt"), "test")
      copyFileSync(DLL, join(dir, "ShellspaceExplorer.dll"))
      copyFileSync(EXE, join(dir, "Shellspace.exe"))
      copyFileSync(helper, join(dir, "ShellspacePin.exe"))
      // Let the isolated process exit before deleting its loaded Explorer DLL.
      execFileSync(process.execPath, [import.meta.path, "--exercise-native", dir], {
        env: { ...process.env, NODE_ENV: "production", SHELLSPACE_DATA_ROOT: join(dir, "Isolated profile"),
          SHELLSPACE_EXPLORER_SYNC: "1" },
        windowsHide: true, encoding: "utf8", timeout: 15000,
      })
    } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
  },
  20000,
)
