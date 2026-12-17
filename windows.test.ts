import { afterAll, afterEach, expect, spyOn, test } from "bun:test"
import { dlopen } from "bun:ffi"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, isAbsolute, join } from "node:path"
import { browse, copyTextToClipboard, openFolder, readTextFromClipboard, revealInExplorer, startPowerShell, type ClipboardDriver } from "./windows"

const root = mkdtempSync(join(tmpdir(), "shellspace-windows-test-"))
const folder = join(root, "日本語 🥝 & [test] ' " + String.fromCharCode(96) + "$(read-as-text)")
const absent = join(root, "missing")
mkdirSync(folder)

const realSpawn = Bun.spawn.bind(Bun)
let restoreSpawn: (() => void) | undefined
afterEach(() => restoreSpawn?.())
afterAll(() => rmSync(root, { force: true, recursive: true }))

test("passes the literal favorite as the terminal working directory through CreateProcessW", async () => {
  const probe = "$path = (Get-Location).ProviderPath\n"
    + "[IO.File]::WriteAllText([IO.Path]::Combine($path, 'probe.tmp'), $path)\n"
    + "[IO.File]::Move([IO.Path]::Combine($path, 'probe.tmp'), [IO.Path]::Combine($path, 'probe.txt'))"
  const script = Buffer.from(probe, "utf16le").toString("base64")
  startPowerShell(folder, "-NoLogo -NoProfile -NonInteractive -EncodedCommand " + script, false)
  const result = join(folder, "probe.txt")
  const deadline = Date.now() + 10000
  while (!existsSync(result) && Date.now() < deadline) await Bun.sleep(25)
  expect(existsSync(result)).toBe(true)
  // PowerShell expands the runner's 8.3 TEMP alias. Keep the user folder literal.
  const actual = readFileSync(result, "utf8")
  expect(basename(actual)).toBe(basename(folder))
  expect(realpathSync.native(actual)).toBe(realpathSync.native(folder))
}, 15000)

test("reports missing or invalid favorites before spawning a terminal", () => {
  expect(() => openFolder(absent)).toThrow("Folder unavailable")
  expect(() => openFolder(folder + "\0suffix")).toThrow("Folder unavailable")
})

test("allocates real Win32 HGLOBAL UTF-16LE clipboard buffers without clobbering the user clipboard", () => {
  const path = String.raw`C:\Temp\日本語, 🥝 & [pin] 'file'.txt`
  expect(() => copyTextToClipboard(path + "\0")).toThrow("null characters")
  const kernel = dlopen("kernel32.dll", {
    GlobalFree: { args: ["ptr"], returns: "ptr" },
  })
  let storedHandle: Parameters<ClipboardDriver["SetClipboardData"]>[1] = null
  let openAttempts = 0
  let failSet = false
  let destroyed = 0
  const releaseStored = () => {
    if (storedHandle) {
      kernel.symbols.GlobalFree(storedHandle as never)
      storedHandle = null
    }
  }
  const driver: ClipboardDriver = {
    CreateWindowExW: () => 1n,
    DestroyWindow: () => { destroyed++; return 1 },
    OpenClipboard: () => (++openAttempts === 1 ? 0 : 1),
    CloseClipboard: () => 1,
    EmptyClipboard: () => { releaseStored(); return 1 },
    SetClipboardData: (format, handle) => {
      expect(format).toBe(13)
      if (failSet) return null
      storedHandle = handle
      return handle
    },
    IsClipboardFormatAvailable: (format) => (format === 13 && storedHandle ? 1 : 0),
    GetClipboardData: (format) => (format === 13 ? storedHandle : null),
  }
  try {
    expect(readTextFromClipboard(driver)).toBeNull()
    copyTextToClipboard(path, driver)
    expect(openAttempts).toBeGreaterThanOrEqual(2)
    expect(destroyed).toBe(1)
    expect(readTextFromClipboard(driver)).toBe(path)
    copyTextToClipboard("", driver)
    expect(readTextFromClipboard(driver)).toBe("")
    failSet = true
    expect(() => copyTextToClipboard("cleanup-on-fail", driver)).toThrow("Could not write")
    expect(storedHandle).toBeNull()
  } finally {
    releaseStored()
    kernel.close()
  }

  // On dedicated CI runners, also exercise the live user32 clipboard round-trip.
  if (process.env.CI === "true") {
    copyTextToClipboard(path)
    expect(readTextFromClipboard()).toBe(path)
  }
})

test("creates and frees Explorer PIDLs for literal file paths", () => {
  const file = join(folder, "日本語, 🥝 & [pin] 'file'.txt")
  writeFileSync(file, "")
  let called = 0
  revealInExplorer(file, pidl => {
    expect(pidl).toBeTruthy()
    called++
    return 0
  })
  expect(called).toBe(1)
  expect(() => revealInExplorer(file, () => -2147467259)).toThrow("HRESULT -2147467259")
  for (const path of [absent, file + "\0suffix"]) {
    expect(() => revealInExplorer(path, () => { throw new Error("Unexpected PIDL") })).toThrow("File unavailable")
  }
})

test("opens a pinned directory directly and checks the ShellExecute result", () => {
  const select = () => { throw new Error("Unexpected PIDL") }
  revealInExplorer(folder, select, path => {
    expect(path).toBe(folder)
    return 33n
  })
  expect(() => revealInExplorer(folder, select, () => 32)).toThrow("Could not open folder in File Explorer.")
})

function runPickerProbe(replaceDialogCall: string): void {
  const spawnSpy = spyOn(Bun, "spawn").mockImplementation(((args: string[], options: Bun.SpawnOptions.OptionsObject<"ignore", "pipe", "ignore">) => {
    expect(isAbsolute(args[0])).toBe(true)
    expect(options.windowsHide).toBe(true)
    const codeIndex = args.indexOf("-EncodedCommand") + 1
    expect(codeIndex).toBeGreaterThan(0)
    const script = Buffer.from(args[codeIndex], "base64").toString("utf16le")
    expect(script).not.toContain(folder)
    const dialogCall = "$dialog.ShowDialog()"
    expect(script).toContain(dialogCall)
    return realSpawn(
      [...args.slice(0, codeIndex), Buffer.from(script.replace(dialogCall, replaceDialogCall), "utf16le").toString("base64")],
      options,
    )
  }) as typeof Bun.spawn)
  restoreSpawn = () => spawnSpy.mockRestore()
}

test("reads the picker's UTF-8 selection and starts in the literal favorite", async () => {
  runPickerProbe("[System.Windows.Forms.DialogResult]::OK")
  expect(await browse(folder)).toBe(folder)
}, 15000)

test("starts in the home directory if the requested initial folder is unavailable", async () => {
  runPickerProbe("[System.Windows.Forms.DialogResult]::OK")
  expect(await browse(absent)).toBe(homedir())
}, 15000)

test("distinguishes picker cancellation from failure", async () => {
  runPickerProbe("[System.Windows.Forms.DialogResult]::Cancel")
  expect(await browse(folder)).toBeNull()
  restoreSpawn?.()
  runPickerProbe("$(& { throw 'synthetic dialog error' })")
  await expect(browse(folder)).rejects.toThrow("Browse unavailable")
}, 30000)
