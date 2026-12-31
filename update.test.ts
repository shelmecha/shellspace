import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createTestRenderer } from "@opentui/core/testing"
import { mount } from "./main"
import { version } from "./package.json"
import { clearOld, findRelease, install, newer, updateStep, watchUpdates } from "./update"

const system = join(process.env.SystemRoot!, "System32")
const page = "https://github.com/shelmecha/shellspace/releases/download/v9.0.0/"
let tmp = ""
let zip: Buffer
let digest = ""

/** A stand-in program that prints 9.0.0, packed like a release. */
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "Shellspace update 雪 & "))
  const files = join(tmp, "release")
  mkdirSync(files)
  writeFileSync(join(files, "app.cs"), 'class A { static void Main() { System.Console.WriteLine("9.0.0"); } }')
  execFileSync(join(process.env.SystemRoot!, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    ["/nologo", "/out:Shellspace.exe", "app.cs"], { cwd: files })
  for (const name of ["README.md", "CHANGELOG.md", "LICENSE.txt", "THIRD-PARTY-NOTICES.txt", "SHA256SUMS.txt"]) writeFileSync(join(files, name), "new")
  mkdirSync(join(files, "herdr", "mods", "shellspace"), { recursive: true })
  writeFileSync(join(files, "herdr", "mods", "shellspace", "main.js"), "new")
  // Records what it was asked to do instead of touching Herdr.
  writeFileSync(join(files, "herdr", "install.ps1"), "param([string]$HerdrAppHome, [switch]$Show)\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'installed.txt'), $HerdrAppHome)\n[IO.File]::WriteAllText((Join-Path $HerdrAppHome 'drawer.txt'), \"9.0.0 $Show\")\nWrite-Output 'Click the + in Herdr.'\n")
  writeFileSync(join(files, "herdr", "uninstall.ps1"), "param([string]$HerdrAppHome)\nRemove-Item (Join-Path $HerdrAppHome 'drawer.txt')\n")
  execFileSync(join(system, "tar.exe"), ["-a", "-cf", "../app.zip", ...readdirSync(files).filter(name => name !== "app.cs")], { cwd: files })
  zip = readFileSync(join(tmp, "app.zip"))
  digest = createHash("sha256").update(zip).digest("hex")
}, 30_000)
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

const answer = (over = {}, asset = {}) => ({
  tag_name: "v9.0.0", ...over,
  assets: [{ name: "Shellspace-9.0.0-windows-x64.zip", browser_download_url: page + "Shellspace-9.0.0-windows-x64.zip", digest: "sha256:" + digest, ...asset }],
})
const gets = (body: unknown) => async () => Response.json(body)
const release = () => ({ version: "9.0.0", url: page + "Shellspace-9.0.0-windows-x64.zip", sha256: digest })
const sends = async () => new Response(new Uint8Array(zip))

function program(name: string, fromZip = true) {
  const dir = join(tmp, name)
  mkdirSync(dir)
  writeFileSync(join(dir, "Shellspace.exe"), "old program")
  writeFileSync(join(dir, "README.md"), "old")
  if (fromZip) writeFileSync(join(dir, "SHA256SUMS.txt"), "old")
  return join(dir, "Shellspace.exe")
}

describe("finding a new version", () => {
  test("compares release numbers", () => {
    expect(newer("0.2.1", "0.2.0")).toBe(true)
    expect(newer("0.10.0", "0.9.9")).toBe(true)
    expect(newer("0.2.0", "0.2.0-beta.3")).toBe(true)
    expect(newer("0.2.0", "0.2.0")).toBe(false)
    expect(newer("0.1.9", "0.2.0")).toBe(false)
    expect(newer("0.3.0-beta.1", "0.2.0")).toBe(false)
    expect(newer("latest", "0.2.0")).toBe(false)
  })

  test("returns the Windows download of a newer release", async () => {
    expect(await findRelease("0.2.0", gets(answer()))).toEqual(release())
  })

  test("stays quiet when nothing can be offered", async () => {
    expect(await findRelease("9.0.0", gets(answer()))).toBeNull()
    expect(await findRelease("0.2.0", async () => { throw new Error("offline") })).toBeNull()
    expect(await findRelease("0.2.0", async () => new Response("", { status: 404 }))).toBeNull()
    expect(await findRelease("0.2.0", gets({}))).toBeNull()
    expect(await findRelease("0.2.0", gets(answer({}, { digest: undefined })))).toBeNull()
    expect(await findRelease("0.2.0", gets(answer({}, { browser_download_url: "https://example.com/a.zip" })))).toBeNull()
  })
})

describe("putting it in place", () => {
  test("replaces the program and its guide, and clears the old one at the next start", async () => {
    const exe = program("Fresh 雪 & folder")
    await install(release(), exe, sends)
    expect(execFileSync(exe, { encoding: "utf8" }).trim()).toBe("9.0.0")
    expect(readFileSync(join(exe, "..", "README.md"), "utf8")).toBe("new")
    const names = () => readdirSync(join(exe, "..")).sort()
    expect(names().filter(name => /^Shellspace\.old-\d+\.exe$/.test(name))).toHaveLength(1)
    clearOld(exe)
    expect(names()).toEqual(["CHANGELOG.md", "LICENSE.txt", "README.md", "SHA256SUMS.txt", "Shellspace.exe", "THIRD-PARTY-NOTICES.txt"])
  }, 30_000)

  test("leaves other files alone when the program is not in the ZIP's folder", async () => {
    const exe = program("tools", false)
    await install(release(), exe, sends)
    expect(readFileSync(join(exe, "..", "README.md"), "utf8")).toBe("old")
    expect(existsSync(join(exe, "..", "LICENSE.txt"))).toBe(false)
  }, 30_000)

  test("brings the drawer's files along and clears the earlier ones", async () => {
    const exe = program("drawer"), herdr = join(exe, "..", "herdr")
    mkdirSync(join(herdr, "mods", "shellspace"), { recursive: true })
    writeFileSync(join(herdr, "mods", "shellspace", "gone.js"), "old")
    writeFileSync(join(herdr, "installed.txt"), "C:\\Herdr")
    await install(release(), exe, sends)
    expect(readdirSync(join(herdr, "mods", "shellspace"))).toEqual(["main.js"])
    expect(readFileSync(join(herdr, "installed.txt"), "utf8")).toBe("C:\\Herdr")
  }, 30_000)

  test("keeps the old version after a damaged download, a wrong version or a lost connection", async () => {
    const exe = program("kept")
    const attempts = [
      () => install({ ...release(), sha256: "0".repeat(64) }, exe, sends),
      () => install({ ...release(), version: "9.0.1" }, exe, sends),
      () => install(release(), exe, async () => { throw new Error("offline") }),
      () => install(release(), exe, async () => new Response("", { status: 500 })),
    ]
    for (const attempt of attempts) expect(await attempt().then(() => "installed", () => "refused")).toBe("refused")
    expect(readFileSync(exe, "utf8")).toBe("old program")
    expect(readdirSync(join(exe, "..")).sort()).toEqual(["README.md", "SHA256SUMS.txt", "Shellspace.exe"])
  }, 30_000)
})

describe("installing with one line", () => {
  const shells = ["powershell.exe", ...(Bun.which("pwsh.exe") ? ["pwsh.exe"] : [])]
  // The real script, pointed at a stand-in for GitHub, a temporary folder and its own registry key.
  for (const shell of shells) for (const herdr of [false, true]) test(`installs, updates and removes in ${shell}${herdr ? " with the drawer" : ""}`, async () => {
    const home = join(tmp, "Home " + shell + herdr), herdrHome = join(home, "Herdr"), menu = join(home, "Menu"), data = join(home, "Local", "Shellspace")
    mkdirSync(menu, { recursive: true })
    // Never the Herdr of the person who runs the tests. The program only has to exist.
    mkdirSync(join(herdrHome, "layouts"), { recursive: true })
    if (herdr) writeFileSync(join(herdrHome, "layouts", "main.json"), "{}")
    writeFileSync(join(home, "herdr-app.exe"), "")
    mkdirSync(data, { recursive: true })
    writeFileSync(join(data, "shellspace.sqlite3"), "notes")
    const key = "HKCU\\Software\\ShellspaceTest-" + process.pid + herdr
    const reg = (...args: string[]) => execFileSync(join(system, "reg.exe"), args, { encoding: "utf8", stdio: "pipe" })
    const userPath = () => reg("query", key + "\\Environment", "/v", "Path").match(/REG_\w+ +.*/)![0]
    let damaged = false
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: request => {
      const at = new URL(request.url)
      if (at.pathname !== "/latest") return new Response(new Uint8Array(damaged ? zip.subarray(9) : zip), { headers: { "Content-Type": "application/octet-stream" } })
      return Response.json(answer({}, { browser_download_url: at.origin + "/app.zip", size: zip.length }))
    } })
    const adapt = (text: string) => {
      for (const [from, to] of [["'HKCU:'", `'${key.replace("HKCU", "HKCU:")}'`], ["[Environment]::GetFolderPath('Programs')", `'${menu}'`]]) {
        expect(text).toContain(from)
        text = text.replaceAll(from, to)
      }
      return text.replace("https://api.github.com/repos/shelmecha/shellspace/releases/latest", server.url + "latest")
        .replace("Start-Process $exe", "Start-Process $exe -WindowStyle Hidden")
    }
    const run = async (args: string[]) => {
      const child = Bun.spawn([shell, "-NoProfile", "-ExecutionPolicy", "Bypass", ...args], {
        cwd: home, stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true,
        env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")), LOCALAPPDATA: join(home, "Local"), TEMP: home, TMP: home,
          HERDR_APP_HOME: herdrHome, SHELLSPACE_HERDR: "yes", PATH: home + ";" + process.env.PATH },
      })
      const text = await new Response(child.stdout).text() + await new Response(child.stderr).text()
      return { text, code: await child.exited }
    }
    writeFileSync(join(home, "get.ps1"), "\ufeff" + adapt(readFileSync("get.ps1", "utf8")))
    const get = () => run(["-Command", "Get-Content -Raw -LiteralPath .\\get.ps1 | Invoke-Expression"])
    const app = join(home, "Local", "Programs", "Shellspace"), exe = join(app, "Shellspace.exe")
    try {
      reg("add", key + "\\Environment", "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", "%USERPROFILE%\\tools;C:\\Other;")

      damaged = true
      expect((await get()).text).toContain("The download is damaged")
      expect(existsSync(app)).toBe(false)
      damaged = false

      const first = await get()
      expect(first.text).toContain("Shellspace 9.0.0 is installed")
      if (herdr) expect(first.text).toContain("Click the + in Herdr.")
      expect(existsSync(join(herdrHome, "drawer.txt"))).toBe(herdr)
      expect(execFileSync(exe, { encoding: "utf8" }).trim()).toBe("9.0.0")
      expect(existsSync(join(menu, "Shellspace.lnk"))).toBe(true)
      expect(userPath()).toBe("REG_EXPAND_SZ    %USERPROFILE%\\tools;C:\\Other;" + realpathSync.native(app))
      expect(reg("query", key + "\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Shellspace")).toContain("uninstall.ps1")

      writeFileSync(join(app, "README.md"), "previous version")
      expect((await get()).text).toContain("is installed")
      expect(readFileSync(join(app, "README.md"), "utf8")).toBe("new")
      expect(userPath().split(realpathSync.native(app))).toHaveLength(2)
      expect(readdirSync(app).filter(name => name.includes(".old-"))).toEqual([])
      expect(readdirSync(home).filter(name => name.startsWith("shellspace-"))).toEqual([])

      const uninstall = join(app, "uninstall.ps1")
      writeFileSync(uninstall, "\ufeff" + readFileSync(uninstall, "utf8"))
      expect(await run(["-File", uninstall])).toEqual({ text: "", code: 0 })
      expect(existsSync(app)).toBe(false)
      expect(existsSync(join(herdrHome, "drawer.txt"))).toBe(false)
      expect(existsSync(join(menu, "Shellspace.lnk"))).toBe(false)
      expect(userPath()).toBe("REG_EXPAND_SZ    %USERPROFILE%\\tools;C:\\Other")
      expect(() => reg("query", key + "\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Shellspace")).toThrow()
      expect(readFileSync(join(data, "shellspace.sqlite3"), "utf8")).toBe("notes")
    } finally {
      server.stop(true)
      try { reg("delete", key, "/f") } catch { /* It was never made. */ }
    }
  }, 60_000)
})

describe("asking", () => {
  async function screen(name: string, run: (t: Awaited<ReturnType<typeof createTestRenderer>>, tick: () => Promise<string>, exe: string, root: string, asked: () => number) => Promise<void>, size = { width: 80, height: 24 }) {
    const exe = program(name)
    const root = join(tmp, name + " profile")
    mkdirSync(join(root, "Shellspace"), { recursive: true })
    const t = await createTestRenderer(size)
    try {
      let asked = 0
      const app = mount(t.renderer, () => ({ folders: [], notes: [], saved: null }))
      const updates = watchUpdates(app, root, exe, async url => {
        if (url.includes("api.github.com")) { asked++; return Response.json(answer()) }
        return new Response(new Uint8Array(zip))
      })
      const tick = async () => {
        updates.tick()
        await Bun.sleep(20)
        updates.tick()
        await t.flush()
        return t.captureCharFrame()
      }
      await run(t, tick, exe, root, () => asked)
    } finally { await t.dispose() }
  }

  for (const size of [{ width: 60, height: 20 }, { width: 120, height: 35 }]) {
    test(`downloads after one press at ${size.width} columns`, () => screen("press " + size.width, async (t, tick, exe) => {
      const question = await tick()
      expect(question).toContain("There's a new version. Download it?")
      expect(question).toContain("Download Ctrl+S")
      expect(question).toContain("Later Esc")
      expect(readFileSync(exe, "utf8")).toBe("old program")
      t.mockInput.pressKey("s", { ctrl: true })
      await t.flush()
      expect(await tick()).toContain("Downloading version 9.0.0. You can keep working.")
      for (let i = 0; i < 200 && !(await tick()).includes("is ready"); i++) await Bun.sleep(50)
      expect(t.captureCharFrame()).toContain("Version 9.0.0 is ready. Reopen Shellspace to use it.")
      expect(execFileSync(exe, { encoding: "utf8" }).trim()).toBe("9.0.0")
    }, size), 30_000)
  }

  test("Later stays quiet for a day, also after a restart", () => screen("later", async (t, tick, exe, root, asked) => {
    expect(await tick()).toContain("Download it?")
    t.mockInput.pressKey("ESCAPE")
    await Bun.sleep(100)
    expect(await tick()).not.toContain("Download it?")
    expect(asked()).toBe(1)
    const file = join(root, "Shellspace", "update.json")
    let questions = 0
    const app = { offerUpdate: () => { questions++; return true }, say: () => true }
    const restart = async () => {
      const updates = watchUpdates(app, root, exe, gets(answer()))
      updates.tick()
      await Bun.sleep(20)
      updates.tick()
    }
    await restart()
    expect(questions).toBe(0)
    writeFileSync(file, JSON.stringify({ later: Date.now() - 25 * 60 * 60 * 1000 }))
    await restart()
    expect(questions).toBe(1)
    expect(readFileSync(exe, "utf8")).toBe("old program")
  }), 30_000)

  test("waits until a note is finished", () => screen("writing", async (t, tick) => {
    t.mockInput.pressKey("n")
    await t.flush()
    await t.mockInput.typeText("Half a thought")
    expect(await tick()).not.toContain("Download it?")
    expect(t.captureCharFrame()).toContain("Half a thought")
    t.mockInput.pressKey("ESCAPE")
    await Bun.sleep(100)
    expect(await tick()).toContain("Download it?")
  }), 30_000)

  test("closing stops a download and leaves nothing behind", () => screen("closed", async (t, tick, exe, root) => {
    let press = () => {}
    let stopped = false
    const updates = watchUpdates({ offerUpdate: (_, download) => { press = download; return true }, say: () => true }, root, exe,
      async (url, { signal }) => url.includes("api.github.com") ? Response.json(answer())
        : new Promise((_, reject) => signal!.addEventListener("abort", () => { stopped = true; reject(new Error("closed")) })))
    updates.tick()
    await Bun.sleep(20)
    updates.tick()
    press()
    expect(readdirSync(join(exe, "..")).some(name => name.startsWith(".shellspace-update-"))).toBe(true)
    updates.stop()
    await Bun.sleep(50)
    expect(stopped).toBe(true)
    expect(readFileSync(exe, "utf8")).toBe("old program")
    expect(readdirSync(join(exe, "..")).sort()).toEqual(["README.md", "SHA256SUMS.txt", "Shellspace.exe"])
  }), 30_000)

  test("a source checkout never asks", () => {
    const updates = watchUpdates({ offerUpdate: () => { throw new Error("asked") }, say: () => true }, tmp, undefined, () => { throw new Error("looked") })
    updates.tick()
  })
})

describe("the drawer's update", () => {
  const profile = (name: string) => {
    const root = join(tmp, name + " profile")
    mkdirSync(join(root, "Shellspace"), { recursive: true })
    return root
  }

  test("looks once a day, remembers what it found and stays quiet after Later", async () => {
    const root = profile("step"), file = join(root, "Shellspace", "update.json")
    let looked = 0
    const get = async () => { looked++; return Response.json(answer()) }
    const check = () => updateStep("check", root, "C:\\Shellspace.exe", get)
    expect(await check()).toEqual({ current: version, version: "9.0.0" })
    expect(await check()).toEqual({ current: version, version: "9.0.0" })
    expect(looked).toBe(1)
    writeFileSync(file, JSON.stringify({ checked: Date.now(), found: version }))
    expect(await check()).toEqual({ current: version, version: null })
    await updateStep("later", root)
    expect(await check()).toEqual({ current: version, version: null })
    expect(looked).toBe(1)
    writeFileSync(file, JSON.stringify({ later: Date.now() - 25 * 60 * 60 * 1000 }))
    expect(await check()).toEqual({ current: version, version: "9.0.0" })
    expect(await updateStep("check", profile("checkout"), "", get)).toEqual({ current: version, version: null })
  })

  test("looks again within the day after no internet", async () => {
    const root = profile("offline"), file = join(root, "Shellspace", "update.json")
    expect(await updateStep("check", root, "C:\\Shellspace.exe", async () => { throw new Error("offline") })).toEqual({ current: version, version: null })
    writeFileSync(file, JSON.stringify({ checked: Date.now() - 61 * 60 * 1000, found: null }))
    expect(await updateStep("check", root, "C:\\Shellspace.exe", gets(answer()))).toEqual({ current: version, version: "9.0.0" })
  })

  test("installs the program first and the drawer when asked", async () => {
    const root = profile("both"), exe = program("both"), herdr = join(exe, "..", "herdr"), home = join(tmp, "Herdr 雪 & home")
    mkdirSync(herdr)
    mkdirSync(home)
    writeFileSync(join(herdr, "installed.txt"), home)
    const get = async (url: string) => url.includes("api.github.com") ? Response.json(answer()) : new Response(new Uint8Array(zip))
    expect(await updateStep("install", root, exe, get)).toEqual({ version: "9.0.0" })
    expect(execFileSync(exe, { encoding: "utf8" }).trim()).toBe("9.0.0")
    expect(existsSync(join(home, "drawer.txt"))).toBe(false)
    expect(await updateStep("drawer", root, exe)).toEqual({})
    expect(readFileSync(join(home, "drawer.txt"), "utf8")).toBe("9.0.0 False")
    expect(await updateStep("install", root, exe, async () => { throw new Error("offline") }).catch(error => error.message)).toContain("No new version found")
    expect(await updateStep("anything", root, exe).catch(error => error.message)).toContain("Invalid arguments")
  }, 30_000)
})
