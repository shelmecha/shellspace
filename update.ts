import { createHash } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { databasePath } from "./backend"
import { version } from "./package.json"

// GitHub leaves pre-releases out of "latest".
const latest = "https://api.github.com/repos/shelmecha/shellspace/releases/latest"
const downloadPage = "github.com/shelmecha/shellspace/releases"
const hour = 60 * 60 * 1000
const day = 24 * hour
const workPrefix = ".shellspace-update-"

export type Release = { version: string, url: string, sha256: string }
type Get = (url: string, options: RequestInit) => Promise<Response>

/** Release versions only. A pre-release of the same version is older than the release. */
export function newer(candidate: string, current: string) {
  const parts = (text: string) => text.match(/^(\d+)\.(\d+)\.(\d+)(-.+)?$/)
  const a = parts(candidate), b = parts(current)
  if (!a || !b || a[4]) return false
  for (const i of [1, 2, 3]) if (+a[i] !== +b[i]) return +a[i] > +b[i]
  return b[4] !== undefined
}

/** Null when there is nothing newer, no internet or an answer that makes no sense. */
export async function findRelease(current = version, get: Get = fetch): Promise<Release | null> {
  try {
    const answer = await get(latest, {
      headers: { "User-Agent": "Shellspace", Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10_000),
    })
    if (!answer.ok) return null
    const { tag_name, assets } = await answer.json() as { tag_name: string, assets: { name: string, browser_download_url: string, digest?: string }[] }
    const next = tag_name.replace(/^v/, "")
    const zip = assets.find(asset => asset.name === `Shellspace-${next}-windows-x64.zip`)
    const sha256 = zip?.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1]
    if (!newer(next, current) || !zip || !sha256 || !zip.browser_download_url.startsWith("https://github.com/shelmecha/shellspace/")) return null
    return { version: next, url: zip.browser_download_url, sha256 }
  } catch { return null }
}

/** Puts the new version where `exe` is. The running program keeps its old file until it closes. */
export async function install(release: Release, exe: string, get: Get = fetch) {
  const dir = dirname(exe)
  const work = mkdtempSync(join(dir, workPrefix))
  try {
    const answer = await get(release.url, { headers: { "User-Agent": "Shellspace" }, signal: AbortSignal.timeout(15 * 60_000) })
    if (!answer.ok) throw new Error("GitHub answered " + answer.status)
    const zip = new Uint8Array(await answer.arrayBuffer())
    if (createHash("sha256").update(zip).digest("hex") !== release.sha256) throw new Error("The download is damaged.")
    writeFileSync(join(work, "new.zip"), zip)
    const files = join(work, "files")
    mkdirSync(files)
    const command = async (args: string[], cwd: string) => {
      const child = Bun.spawn(args, { cwd, stdin: "ignore", stdout: "pipe", stderr: "ignore", windowsHide: true, timeout: 60_000 })
      const output = await new Response(child.stdout).text()
      if (await child.exited !== 0) throw new Error("The new version did not start.")
      return output.trim()
    }
    // Windows tar can mangle non-ASCII path arguments, so it only gets short ones.
    await command([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), "-xf", "..\\new.zip"], files)
    const fresh = join(files, "Shellspace.exe"), ready = join(work, "ready.exe")
    // Windows can hold a program for a moment after it ran, so an untouched copy goes in place.
    copyFileSync(fresh, ready)
    if (await command([fresh, "--version"], files) !== release.version) throw new Error("The new version did not start.")

    // Windows does not replace a running program, but it does let it move aside.
    const old = exe.replace(/\.exe$/i, "") + ".old-" + Date.now() + ".exe"
    renameSync(exe, old)
    try { renameSync(ready, exe) }
    catch (error) {
      renameSync(old, exe)
      throw error
    }
    // The guide and licenses follow only in a folder that came from the ZIP.
    if (existsSync(join(dir, "SHA256SUMS.txt"))) {
      for (const file of ["README.md", "CHANGELOG.md", "LICENSE.txt", "THIRD-PARTY-NOTICES.txt", "SHA256SUMS.txt"]) {
        try { copyFileSync(join(files, file), join(dir, file)) } catch { /* The program itself is already new. */ }
      }
    }
    // The drawer in Herdr comes from the same ZIP. It takes these files in when it closes.
    const drawer = join(dir, "herdr")
    if (existsSync(drawer)) try {
      rmSync(join(drawer, "mods"), { recursive: true, force: true })
      cpSync(join(files, "herdr"), drawer, { recursive: true })
    } catch { /* The earlier drawer works with the new program. */ }
  } finally {
    try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* The next start clears it. */ }
  }
}

/** Clears what earlier updates left. A file that is still in use stays for the next start. */
export function clearOld(exe: string) {
  const dir = dirname(exe)
  const old = basename(exe).replace(/\.exe$/i, "") + ".old-"
  let names: string[]
  try { names = readdirSync(dir) } catch { return }
  for (const name of names) {
    const left = name.startsWith(old) && /^\d+\.exe$/.test(name.slice(old.length))
    // Another window can be downloading right now.
    const stale = name.startsWith(workPrefix) && age(join(dir, name)) > day
    if (left || stale) try { rmSync(join(dir, name), { recursive: true, force: true }) } catch { /* In use. */ }
  }
}

function age(path: string) {
  try { return Date.now() - Bun.file(path).lastModified } catch { return 0 }
}

type Screen = {
  offerUpdate(version: string, download: () => void, later: () => void): boolean
  say(message: string): boolean
}

/** The packaged program's own path. A checkout updates with Git, so it has none. */
const packaged = import.meta.dir.includes("~BUN") ? process.execPath : ""
type Memory = { later?: number, checked?: number, found?: string | null }
const memoryFile = (root?: string) => join(dirname(databasePath(root)), "update.json")
function remembered(file: string): Memory {
  try { return JSON.parse(readFileSync(file, "utf8")) ?? {} } catch { return {} }
}
function remember(file: string, memory: Memory) {
  try { writeFileSync(file, JSON.stringify(memory) + "\n") } catch { /* It asks again at the next start. */ }
}
const quiet = (file: string) => Date.now() - Number(remembered(file).later) < day

/** For the drawer in Herdr, which asks the same question: `check`, `later`, `install` or `drawer`. */
export async function updateStep(step: string, root?: string, exe = packaged, get: Get = fetch) {
  const file = memoryFile(root)
  if (step === "later") {
    remember(file, { later: Date.now() })
    return {}
  }
  if (step === "check") {
    const answer = (found: string | null) => ({ current: version, version: found })
    if (!exe || quiet(file)) return answer(null)
    const { checked, found = null } = remembered(file)
    // The drawer opens many times a day. A failed look is repeated sooner.
    if (Date.now() - Number(checked) < (found ? day : hour)) return answer(found && newer(found, version) ? found : null)
    const next = (await findRelease(version, get))?.version ?? null
    remember(file, { checked: Date.now(), found: next })
    return answer(next)
  }
  if (step === "drawer" && exe) {
    const files = join(dirname(exe), "herdr")
    const child = Bun.spawn([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive",
      "-ExecutionPolicy", "Bypass", "-File", join(files, "install.ps1"), "-HerdrAppHome", readFileSync(join(files, "installed.txt"), "utf8")],
    { stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true, timeout: 120_000 })
    if (await child.exited !== 0) throw new Error("The drawer kept its earlier version.")
    return {}
  }
  if (step !== "install" || !exe) throw new Error("Invalid arguments. Run Shellspace --help.")
  clearOld(exe)
  const release = await findRelease(version, get)
  if (!release) throw new Error("No new version found. Check your internet connection.")
  await install(release, exe, get)
  return { version: release.version }
}

/** Asks once a day at most, and only a downloaded Shellspace.exe asks: a checkout updates with Git. */
export function watchUpdates(app: Screen, root?: string, exe = packaged, get: Get = fetch) {
  if (!exe) return { tick() {}, stop() {} }
  const closing = new AbortController()
  const fetchUntilClosed: Get = (url, options) => get(url, { ...options, signal: AbortSignal.any([closing.signal, options.signal!]) })
  const file = memoryFile(root)
  let release: Release | null = null
  let message = ""
  let working = false
  let checked = 0
  function later() {
    release = null
    checked = Date.now()
    remember(file, { later: checked })
  }
  async function download(next: Release) {
    release = null
    working = true
    message = `Downloading version ${next.version}. You can keep working.`
    try {
      await install(next, exe, fetchUntilClosed)
      message = `Version ${next.version} is ready. Reopen Shellspace to use it.`
    } catch {
      message = `Update failed: ${downloadPage}`
      working = false
      checked = Date.now()
    }
  }
  clearOld(exe)
  return {
    /** Quitting must not wait for a download. */
    stop() { closing.abort() },
    /** Runs every second or so. A question or message waits while someone writes or drags. */
    tick() {
      if (message && app.say(message)) message = ""
      if (working || message) return
      const next = release
      if (next) {
        if (app.offerUpdate(next.version, () => { void download(next) }, later)) release = null
        return
      }
      if (Date.now() - checked < day) return
      checked = Date.now()
      if (!quiet(file)) void findRelease(version, fetchUntilClosed).then(found => { release = found })
    },
  }
}
