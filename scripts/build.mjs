import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import pkg from "../package.json" with { type: "json" }
import lock from "../package-lock.json" with { type: "json" }

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Use Windows x64 to package Shellspace.")
if (process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME !== "v" + pkg.version)
  throw new Error("The tag must match package.json.")
const dist = resolve("dist")
mkdirSync(dist, {recursive:true})
const rehearsal = mkdtempSync(join(dist, "stage-"))
const stage = join(rehearsal, "payload")
const name = "Shellspace-" + pkg.version + "-windows-x64.zip"
const archive = join(rehearsal, name)
const bun = resolve("node_modules/@oven/bun-windows-x64/bin/bun.exe")
const tar = join(process.env.SystemRoot, "System32", "tar.exe")
const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex")

function notices() {
  const entries = ["Shellspace | Runtime dependency notices", "Bun " + pkg.dependencies["@oven/bun-windows-x64"],
    "https://github.com/oven-sh/bun", readFileSync("licenses/Bun-1.4.5.md","utf8"),
    readFileSync("licenses/LGPL-2.0.txt", "utf8"), readFileSync("licenses/REBUILD.md", "utf8")]
  for (const [dir, entry] of Object.entries(lock.packages)) {
    if (!dir || entry.dev || entry.os && !entry.os.includes("win32") || entry.cpu && !entry.cpu.includes("x64")) continue
    const files = readdirSync(dir).filter(file => /^(license|patents|notice|authors|ffmpeg-source)/i.test(file)).sort()
    if (!files.length && dir !== "node_modules/@oven/bun-windows-x64")
      throw new Error("Missing runtime license in " + dir)
    for (const file of files) {
      entries.push([dir.slice("node_modules/".length), entry.version, file].join(" "), readFileSync(join(dir,file),"utf8"))
    }
  }
  return entries.join("\n\n")
}

try {
  mkdirSync(stage)
  const exe = join(stage, "Shellspace.exe")
  const assets = join(rehearsal, "assets")
  execFileSync(process.execPath, ["explorer/make-assets.mjs", assets])
  execFileSync(bun, ["build", "--compile", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig",
    "--windows-title", "Shellspace", "--windows-version", pkg.version.split("-")[0] + "." + (pkg.version.match(/-beta\.(\d+)$/)?.[1] ?? "0"),
    "--windows-icon", join(assets, "shellspace.ico"), "--windows-description", "Favorite folders and sticky notes", "main.ts", "--outfile", exe], {stdio:"inherit"})
  // The portable build ships the offline guide instead of the GitHub tour.
  copyFileSync("docs/guide.md", join(stage,"README.md"))
  copyFileSync("LICENSE", join(stage,"LICENSE.txt"))
  copyFileSync("CHANGELOG.md", join(stage,"CHANGELOG.md"))
  mkdirSync(join(stage, "docs"))
  copyFileSync("docs/board.png", join(stage,"docs","board.png"))
  // The optional drawer for Herdr. Its installer finds Shellspace.exe one folder up.
  for (const file of ["install.ps1", "uninstall.ps1", "patch-herdr.mjs"]) cpSync(join("herdr", file), join(stage, "herdr", file))
  cpSync("herdr/mods", join(stage, "herdr", "mods"), {recursive:true, filter:file => !/(\.d\.ts|jsconfig\.json|\.exe)$/.test(file)})
  writeFileSync(join(stage,"THIRD-PARTY-NOTICES.txt"), notices())
  writeFileSync(join(stage,"SHA256SUMS.txt"), hash(exe) + "  Shellspace.exe\n")
  execFileSync(tar, ["-a", "-cf", "../" + name, ...readdirSync(stage).sort()], {cwd:stage})
  writeFileSync(archive + ".sha256", hash(archive) + "  " + name + "\n")
  copyFileSync(exe, join(dist,"Shellspace.exe"))
  copyFileSync("get.ps1", join(dist,"get.ps1"))
  // Native integration tests need the new executable. Keep the ZIP private until all checks pass.
  if (process.argv.includes("--release")) {
    execFileSync(process.execPath, [process.env.npm_execpath, "test"], {stdio:"inherit"})
    execFileSync(process.execPath, ["scripts/verify-release.mjs", rehearsal], {stdio:"inherit"})
  }
  renameSync(archive, join(dist, name))
  renameSync(archive + ".sha256", join(dist, name + ".sha256"))
  console.log(join(dist, name))
} finally {
  rmSync(rehearsal, {recursive:true, force:true})
}
