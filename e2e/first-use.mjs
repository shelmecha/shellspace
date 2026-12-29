// Drives the packaged app like a new user on a clean GitHub Windows machine.
// It writes a PowerShell profile to see where the opened window starts, so it runs only on GitHub Actions.
import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { TuiTest } from "@microsoft/tui-test"
import pkg from "../package.json" with { type: "json" }

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("Run this check on GitHub Actions. It changes the PowerShell profile.")

const root = realpathSync.native(mkdtempSync(join(tmpdir(), "shellspace-e2e-")))
const app = join(root, "app")
const project = join(root, "Studio & notes")
const opened = join(root, "opened.txt")
const system = join(process.env.SystemRoot, "System32")
const exe = join(app, "Shellspace.exe")
const env = { SHELLSPACE_DATA_ROOT: join(root, "data"), SHELLSPACE_E2E_OPENED: opened, PATH: system }
const reminder = "Resume here and check the links"

// The app opens PowerShell 7 when it is installed, otherwise Windows PowerShell. Watch both.
function trackOpenedFolder() {
  const shells = [
    join(process.env.ProgramFiles, "PowerShell", "7", "pwsh.exe"),
    join(system, "WindowsPowerShell", "v1.0", "powershell.exe"),
  ].filter(path => existsSync(path))
  return shells.map(shell => {
    const profile = execFileSync(shell, ["-NoProfile", "-Command", "$PROFILE"], { encoding: "utf8" }).trim()
    assert.ok(!existsSync(profile), "This machine already has a PowerShell profile.")
    mkdirSync(dirname(profile), { recursive: true })
    writeFileSync(profile, "if ($env:SHELLSPACE_E2E_OPENED) { [IO.File]::WriteAllText($env:SHELLSPACE_E2E_OPENED, (Get-Location).ProviderPath); exit }\n")
    return profile
  })
}

async function session(name, steps) {
  const terminal = TuiTest.ephemeral(name, { timeouts: { text: 15000, exit: 15000 } })
  try {
    await terminal.run(exe, [], { cols: 100, rows: 30, cwd: app, env })
    await terminal.getByText("Favorites").first().expect()
    await steps(terminal)
    await terminal.press("q")
    await terminal.waitExit()
    assert.equal((await terminal.state()).exited, 0)
    console.log("(pass) " + name)
  } catch (error) {
    console.error("(fail) " + name + "\n" + await terminal.text().catch(() => "No screen available."))
    throw error
  } finally { await terminal.closeQuiet() }
}

let profiles = []
try {
  mkdirSync(app)
  mkdirSync(project)
  execFileSync(join(system, "tar.exe"), ["-xf", resolve("dist", `Shellspace-${pkg.version}-windows-x64.zip`)], { cwd: app })
  profiles = trackOpenedFolder()

  await session("saves a folder and a note, then opens PowerShell in that folder", async terminal => {
    await terminal.press("f")
    await terminal.getByText("Paste a folder path").expect()
    await terminal.type(project)
    await terminal.press("Ctrl+S")
    await terminal.getByText("Add favorite").expect({ not: true })
    await terminal.press("n")
    await terminal.getByText("Type anything to remember").expect()
    await terminal.type(reminder)
    await terminal.press("Ctrl+S")
    await terminal.getByText("Esc Cancel").expect({ not: true })
    await terminal.press("o")
    for (let i = 0; i < 100 && !existsSync(opened); i++) await sleep(200)
    assert.ok(existsSync(opened), "PowerShell did not open.")
    await sleep(200)
    assert.equal(readFileSync(opened, "utf8"), project)
  })

  await session("finds the saved note again after a restart", async terminal => {
    assert.ok(!(await terminal.text()).includes("Resume here"), "The board should start on Global.")
    await terminal.press("j")
    await terminal.getByText("Resume here").first().expect()
  })

  const board = JSON.parse(execFileSync(exe, ["--board"], { env: { ...process.env, ...env }, encoding: "utf8" }))
  assert.equal(board.notes.length, 1)
  assert.equal(board.notes[0].body, reminder)
} finally {
  for (const profile of profiles) rmSync(profile, { force: true })
  // Windows can hold a closed program for a moment. This machine is thrown away after the run.
  try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }
  catch (error) { console.warn("Could not remove the test folder: " + error.message) }
}
