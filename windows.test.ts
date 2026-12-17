import { afterAll, afterEach, expect, spyOn, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { basename, isAbsolute, join } from "node:path"
import { browse, openFolder, startPowerShell } from "./windows"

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
