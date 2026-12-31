import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { CFunction, JSCallback, dlopen, ptr, read, toArrayBuffer, type Pointer } from "bun:ffi"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { inflateSync } from "node:zlib"

const clsid = "7B3A9D51-4E9C-4E6A-9D55-2F84C6E10A42"
const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const DLL = resolve("dist/explorer/ShellspaceExplorer.dll")
const helper = resolve("dist/explorer/ShellspacePin.exe")
const EXE = resolve("dist/Shellspace.exe")

const runNativeProbe = process.argv[2] === "--exercise-native"
if (!runNativeProbe) test("generates PNG logos, a four-size ICO and a parsed sparse Appx manifest", () => {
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
    expect(ico.subarray(0, 6)).toEqual(Buffer.from([0, 0, 1, 0, 4, 0]))
    for (const [entry, size] of [[6, 256], [22, 48], [38, 32], [54, 16]]) {
      // An icon file writes 256 as 0.
      expect([ico[entry], ico[entry + 1]]).toEqual([size % 256, size % 256])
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
const writePointer = (dest: Pointer, value: Pointer | bigint | 0) => {
  new BigUint64Array(toArrayBuffer(dest, 0, 8))[0] = BigInt(value || 0)
}
const release = (object: Pointer) => {
  const fn = CFunction({ ptr: method(object, 2), args: ["ptr"], returns: "u32" })
  try { fn(object) } finally { fn.close() }
}
function assertHr(hr: number, operation: string) {
  if (hr < 0) throw new Error(operation + " HRESULT 0x" + (hr >>> 0).toString(16))
}

function makeComObject(slots: Record<number, JSCallback>, size = 16) {
  const vtable = new BigUint64Array(size)
  for (const [slot, cb] of Object.entries(slots)) vtable[Number(slot)] = BigInt(cb.ptr!)
  const instance = Buffer.alloc(8)
  instance.writeBigUInt64LE(BigInt(ptr(vtable)), 0)
  return { pointer: ptr(instance), vtable, instance }
}

// Windows can hold a DLL or program for a moment after its process exits.
async function removeWhenReleased(dir: string) {
  for (let attempt = 1; ; attempt++) {
    try { return rmSync(dir, { recursive: true, force: true }) }
    catch (error) {
      if (attempt === 40) throw error
      await Bun.sleep(250)
    }
  }
}

const addRef = (object: Pointer) => {
  const fn = CFunction({ ptr: method(object, 1), args: ["ptr"], returns: "u32" })
  try { return fn(object) } finally { fn.close() }
}

function exerciseNative(dir: string) {
  const folder = join(dir, "Folder 雪 & [test]")
  const file = join(folder, "File 雪 & 'test'.txt")
  const bgDirect = join(dir, "Background direct 雪")
  const bgPersist = join(dir, "Background persist & [pidl]")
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
    ILCreateFromPathW: { args: ["ptr"], returns: "ptr" },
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
    const getIcon = CFunction({ ptr: method(command, 4), args: ["ptr", "ptr", "ptr"], returns: "i32" })
    const getState = CFunction({ ptr: method(command, 7), args: ["ptr", "ptr", "i32", "ptr"], returns: "i32" })
    const invoke = CFunction({ ptr: method(command, 8), args: ["ptr", "ptr", "ptr"], returns: "i32" })
    try {
      const expected = wide("Save to Shellspace")
      assertHr(getTitle(command, null, ptr(out)), "GetTitle")
      const title = outputPointer(out)
      try { expect(Buffer.from(toArrayBuffer(title, 0, expected.length))).toEqual(expected) }
      finally { ole.symbols.CoTaskMemFree(title) }

      const expectedIcon = wide(join(dir, "shellspace.ico") + ",0")
      assertHr(getIcon(command, null, ptr(out)), "GetIcon")
      const iconPath = outputPointer(out)
      try { expect(Buffer.from(toArrayBuffer(iconPath, 0, expectedIcon.length))).toEqual(expectedIcon) }
      finally { ole.symbols.CoTaskMemFree(iconPath) }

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

      // Exercise IObjectWithSite + Directory\Background across both IFolderView::GetFolder(IShellItem)
      // and the IPersistFolder2::GetCurFolder PIDL fallback.
      const iidUnknown = guid("00000000-0000-0000-C000-000000000046")
      const iidObjectWithSite = guid("FC4801A3-2BA9-11CF-A229-00AA003D7352")
      const iidServiceProvider = guid("6D5140C1-7436-11CE-8034-00AA006009FA")
      const iidShellBrowser = guid("000214E2-0000-0000-C000-000000000046")
      const iidShellView = guid("000214E3-0000-0000-C000-000000000046")
      const iidFolderView = guid("CDE725B0-CCC9-4519-917E-325D72FAB4CE")
      const iidPersistFolder2 = guid("1AC3D9F0-175C-11D1-95BE-00609797EA4F")
      const iidShellItem = guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")
      const sidTopLevelBrowser = guid("4C96BE40-915C-11CF-99D3-00AA004AE837")
      const E_NOINTERFACE = -2147467262

      const qiCommand = CFunction({ ptr: method(command, 0), args: ["ptr", "ptr", "ptr"], returns: "i32" })
      assertHr(qiCommand(command, ptr(iidObjectWithSite), ptr(out)), "QI(IObjectWithSite)")
      qiCommand.close()
      const withSite = outputPointer(out)
      const setSite = CFunction({ ptr: method(withSite, 3), args: ["ptr", "ptr"], returns: "i32" })
      const getSite = CFunction({ ptr: method(withSite, 4), args: ["ptr", "ptr", "ptr"], returns: "i32" })

      assertHr(shell.symbols.SHCreateItemFromParsingName(ptr(wide(bgDirect)), null, ptr(iidShellItem), ptr(out)),
        "SHCreateItemFromParsingName(bgDirect)")
      const bgDirectItem = outputPointer(out)
      let usePersistFallback = false
      const callbacks: JSCallback[] = []
      const keepAlive: unknown[] = []
      const cb = (fn: (...args: any[]) => any, args: any[], returns: any = "i32") => {
        const handle = new JSCallback(fn, { args, returns })
        callbacks.push(handle)
        return handle
      }
      const refCount = cb(() => 1, ["ptr"], "u32")
      const sameGuid = (iidPtr: Pointer, target: Buffer) => Buffer.from(toArrayBuffer(iidPtr, 0, 16)).equals(target)

      const persistObj = makeComObject({
        0: cb((self: Pointer, iid: Pointer, res: Pointer) => {
          if (sameGuid(iid, iidUnknown) || sameGuid(iid, iidPersistFolder2)) {
            writePointer(res, self)
            return 0
          }
          writePointer(res, 0)
          return E_NOINTERFACE
        }, ["ptr", "ptr", "ptr"]),
        1: refCount,
        2: refCount,
        5: cb((_self: Pointer, pidlOut: Pointer) => {
          const pidl = shell.symbols.ILCreateFromPathW(ptr(wide(bgPersist)))
          writePointer(pidlOut, pidl ?? 0)
          return pidl ? 0 : -2147467259
        }, ["ptr", "ptr"]),
      }, 8)

      const folderViewObj = makeComObject({
        0: cb((self: Pointer, iid: Pointer, res: Pointer) => {
          if (sameGuid(iid, iidUnknown) || sameGuid(iid, iidFolderView) || sameGuid(iid, iidShellView)) {
            writePointer(res, self)
            return 0
          }
          writePointer(res, 0)
          return E_NOINTERFACE
        }, ["ptr", "ptr", "ptr"]),
        1: refCount,
        2: refCount,
        5: cb((_self: Pointer, iid: Pointer, res: Pointer) => {
          if (!usePersistFallback && sameGuid(iid, iidShellItem)) {
            addRef(bgDirectItem)
            writePointer(res, bgDirectItem)
            return 0
          }
          if (usePersistFallback && sameGuid(iid, iidPersistFolder2)) {
            writePointer(res, persistObj.pointer)
            return 0
          }
          writePointer(res, 0)
          return E_NOINTERFACE
        }, ["ptr", "ptr", "ptr"]),
      }, 16)

      const browserObj = makeComObject({
        0: cb((self: Pointer, iid: Pointer, res: Pointer) => {
          if (sameGuid(iid, iidUnknown) || sameGuid(iid, iidShellBrowser)) {
            writePointer(res, self)
            return 0
          }
          writePointer(res, 0)
          return E_NOINTERFACE
        }, ["ptr", "ptr", "ptr"]),
        1: refCount,
        2: refCount,
        15: cb((_self: Pointer, viewOut: Pointer) => {
          writePointer(viewOut, folderViewObj.pointer)
          return 0
        }, ["ptr", "ptr"]),
      }, 18)

      const siteObj = makeComObject({
        0: cb((self: Pointer, iid: Pointer, res: Pointer) => {
          if (sameGuid(iid, iidUnknown) || sameGuid(iid, iidServiceProvider)) {
            writePointer(res, self)
            return 0
          }
          writePointer(res, 0)
          return E_NOINTERFACE
        }, ["ptr", "ptr", "ptr"]),
        1: refCount,
        2: refCount,
        3: cb((_self: Pointer, sid: Pointer, iid: Pointer, res: Pointer) => {
          if (sameGuid(sid, sidTopLevelBrowser) && sameGuid(iid, iidShellBrowser)) {
            writePointer(res, browserObj.pointer)
            return 0
          }
          writePointer(res, 0)
          return E_NOINTERFACE
        }, ["ptr", "ptr", "ptr", "ptr"]),
      }, 8)
      keepAlive.push(persistObj, folderViewObj, browserObj, siteObj)

      try {
        assertHr(setSite(withSite, siteObj.pointer), "SetSite")
        assertHr(getSite(withSite, ptr(iidServiceProvider), ptr(out)), "GetSite")
        expect(outputPointer(out)).toBe(siteObj.pointer)

        assertHr(invoke(command, null, null), "Invoke(Directory\\Background direct)")
        usePersistFallback = true
        assertHr(invoke(command, null, null), "Invoke(Directory\\Background IPersistFolder2)")
      } finally {
        setSite(withSite, null)
        getSite.close()
        setSite.close()
        release(withSite)
        release(bgDirectItem)
        for (const handle of callbacks) handle.close()
      }
    } finally {
      invoke.close()
      getState.close()
      getIcon.close()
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
      expect(db.query("SELECT path FROM pinned_files ORDER BY id").all()).toEqual([
        { path: file },
      ])
      expect(db.query("SELECT path FROM folders ORDER BY id").all()).toEqual([
        { path: folder }, { path: bgDirect }, { path: bgPersist }, { path: classicFolder },
      ])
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
  async () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "shellspace-com-")))
    try {
      const folder = join(dir, "Folder 雪 & [test]")
      mkdirSync(folder)
      mkdirSync(join(dir, "Background direct 雪"))
      mkdirSync(join(dir, "Background persist & [pidl]"))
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
    } finally { await removeWhenReleased(dir) }
  },
  30000,
)
