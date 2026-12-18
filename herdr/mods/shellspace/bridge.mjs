import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const flags = { list: "--pins-list", add: "--pins-add", remove: "--pins-remove", rename: "--pins-rename", reveal: "--reveal" };
let rawArgs = process.argv.slice(2);
let explicitRoot;
if (rawArgs[0] === "--data-root") {
  explicitRoot = rawArgs[1];
  rawArgs = rawArgs.slice(2);
}
const [command, ...args] = rawArgs;
const exe = fileURLToPath(new URL("./Shellspace.exe", import.meta.url));

function pathStat(path) {
  try {
    if (path && !path.includes("\0")) return statSync(path, { throwIfNoEntry: false });
  } catch { /* Unreachable paths remain pinned. */ }
}

const revealScript = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ShellspaceReveal {
  [DllImport("ole32.dll")]
  static extern int CoInitializeEx(IntPtr reserved, uint flags);
  [DllImport("ole32.dll")]
  static extern void CoUninitialize();
  [DllImport("shell32.dll", ExactSpelling=true, CharSet=CharSet.Unicode)]
  static extern IntPtr ILCreateFromPathW(string path);
  [DllImport("shell32.dll")]
  static extern void ILFree(IntPtr pidl);
  [DllImport("shell32.dll")]
  static extern int SHOpenFolderAndSelectItems(IntPtr pidl, uint count, IntPtr children, uint flags);
  [DllImport("shell32.dll", ExactSpelling=true, CharSet=CharSet.Unicode)]
  static extern IntPtr ShellExecuteW(IntPtr hwnd, string verb, string path, string parameters, string directory, int show);
  public static void OpenFolder(string path) {
    if (ShellExecuteW(IntPtr.Zero, "open", path, null, null, 1).ToInt64() <= 32)
      throw new InvalidOperationException("Could not open folder in File Explorer.");
  }
  public static void Select(string path) {
    int status = CoInitializeEx(IntPtr.Zero, 6);
    if (status != 0 && status != 1 && status != unchecked((int)0x80010106))
      Marshal.ThrowExceptionForHR(status);
    try {
      IntPtr pidl = ILCreateFromPathW(path);
      if (pidl == IntPtr.Zero) throw new InvalidOperationException("Could not resolve file in File Explorer.");
      try {
        int hr = SHOpenFolderAndSelectItems(pidl, 0, IntPtr.Zero, 0);
        if (hr < 0) Marshal.ThrowExceptionForHR(hr);
      } finally { ILFree(pidl); }
    } finally { if (status == 0 || status == 1) CoUninitialize(); }
  }
}
'@
if ($env:SHELLSPACE_REVEAL_FOLDER -eq '1') {
  [ShellspaceReveal]::OpenFolder($env:SHELLSPACE_REVEAL_PATH)
} else {
  [ShellspaceReveal]::Select($env:SHELLSPACE_REVEAL_PATH)
}
`;

function reveal(path) {
  const stat = pathStat(path);
  const directory = stat?.isDirectory();
  if (!directory && !stat?.isFile()) throw new Error("File unavailable. It may have been moved or deleted.");
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw new Error("Windows system folder unavailable.");
  const result = spawnSync(join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), [
    "-NoProfile", "-NonInteractive", "-Sta", "-EncodedCommand", Buffer.from(revealScript, "utf16le").toString("base64"),
  ], { env: { ...process.env, SHELLSPACE_REVEAL_PATH: resolve(path), SHELLSPACE_REVEAL_FOLDER: directory ? "1" : "0" }, encoding: "utf8", windowsHide: true, timeout: 20000 });
  if (result.error || result.status !== 0) throw new Error(directory ? "Could not open folder in File Explorer." : "Could not reveal file in File Explorer.");
  return { ok: true };
}

function pinFiles(db, paths) {
  const insert = { folders: db.prepare("INSERT INTO folders(path,canonical,name) VALUES(?,?,?)"), pinned_files: db.prepare("INSERT INTO pinned_files(path,canonical,name) VALUES(?,?,?)") };
  let saved, savedKey;
  for (const picked of paths) {
    const raw = picked.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
    if (!raw) continue;
    const path = resolve(raw.replace(/^~(?=[\\/]|$)/, () => homedir()));
    const stat = pathStat(path);
    const directory = stat?.isDirectory();
    if (!directory && !stat?.isFile()) continue;
    let canonical;
    try { canonical = realpathSync.native(path).toLowerCase(); } catch { continue; }
    const table = directory ? "folders" : "pinned_files";
    saved = db.prepare(`SELECT id FROM ${table} WHERE canonical=?`).get(canonical)?.id
      ?? Number(insert[table].run(path, canonical, basename(path) || path).lastInsertRowid);
    savedKey = (directory ? "folder:" : "file:") + saved;
  }
  if (saved === undefined) throw new Error("Choose an existing file or folder.");
  return { saved, savedKey };
}

// Folders live only in `folders`; legacy folder rows in `pinned_files` move over idempotently.
function migratePins(db) {
  const moving = db.prepare("SELECT id,path,canonical,name FROM pinned_files").all().filter(row =>
    pathStat(row.path)?.isDirectory() || db.prepare("SELECT 1 FROM folders WHERE canonical=?").get(row.canonical));
  if (!moving.length) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of moving) {
      db.prepare("INSERT INTO folders(path,canonical,name) VALUES(?,?,?) ON CONFLICT(canonical) DO NOTHING").run(row.path, row.canonical, row.name);
      db.prepare("DELETE FROM pinned_files WHERE id=?").run(row.id);
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}

function pinTarget(target, bareFolder) {
  const match = /^(?:(folder|file):)?(\d+)$/.exec(String(target).trim());
  const id = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(id) || id < 1) throw new Error("Invalid pin ID.");
  return { table: (match[1] ?? (bareFolder ? "folder" : "file")) === "folder" ? "folders" : "pinned_files", id, explicit: match[1] };
}

async function fallback() {
  if (command === "reveal") return reveal(args[0]);
  const root = explicitRoot || process.env.SHELLSPACE_DATA_ROOT || process.env.LOCALAPPDATA;
  if (!root || !isAbsolute(root)) throw new Error("Shellspace needs a local AppData folder.");
  const file = join(root, "Shellspace", "shellspace.sqlite3");
  const { DatabaseSync } = await import("node:sqlite");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout=1000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;");
    // Initialize the full board schema so a bridge-created profile is also a valid backup source.
    db.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL,
        canonical TEXT UNIQUE NOT NULL, name TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
        body TEXT NOT NULL, color INTEGER NOT NULL CHECK(color BETWEEN 0 AND 3)
      );
      CREATE TABLE IF NOT EXISTS note_sizes (
        note_id INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        width INTEGER NOT NULL CHECK(width > 0), height INTEGER NOT NULL CHECK(height > 0)
      );
      CREATE TABLE IF NOT EXISTS pinned_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL,
        canonical TEXT UNIQUE NOT NULL, name TEXT NOT NULL
      );
    `);
    migratePins(db);
    db.exec(command === "list" ? "BEGIN" : "BEGIN IMMEDIATE");
    let rows, saved, savedKey;
    try {
      if (command === "add") ({ saved, savedKey } = pinFiles(db, args));
      if (command === "remove") {
        const { table, id } = pinTarget(args[0]);
        db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
      }
      if (command === "rename") {
        const { id, explicit } = pinTarget(args[0], true);
        const name = args[1].trim();
        if (explicit === "file") throw new Error("Only folders can be renamed.");
        if (!name) throw new Error("Enter a name.");
        if (!db.prepare("SELECT 1 FROM folders WHERE id=?").get(id)) throw new Error("Folder not found.");
        db.prepare("UPDATE folders SET name=? WHERE id=?").run(name, id);
      }
      rows = [
        ...db.prepare("SELECT f.id,f.name,f.path,COUNT(notes.id) AS noteCount FROM folders f LEFT JOIN notes ON notes.folder_id=f.id GROUP BY f.id ORDER BY f.id DESC").all().map(row => ({ ...row, kind: "folder" })),
        ...db.prepare("SELECT id,name,path,0 AS noteCount FROM pinned_files ORDER BY id DESC").all().map(row => ({ ...row, kind: "file" })),
      ];
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    const pins = rows.map(row => {
      const stat = pathStat(row.path);
      const exists = row.kind === "folder" ? stat?.isDirectory() === true : stat?.isFile() === true;
      return { id: Number(row.id), key: row.kind + ":" + row.id, name: row.name, path: row.path, exists, kind: row.kind, noteCount: Number(row.noteCount) };
    });
    return { ok: true, pins, ...(command === "add" ? { saved, savedKey } : {}) };
  } finally { db.close(); }
}

try {
  if (explicitRoot !== undefined && (!explicitRoot.trim() || explicitRoot.startsWith("--")))
    throw new Error("Invalid Shellspace data root.");
  if (!Object.hasOwn(flags, command) || (command === "list" && args.length) ||
      ((command === "remove" || command === "reveal") && args.length !== 1) || (command === "rename" && args.length !== 2))
    throw new Error("Invalid Shellspace command.");
  if (existsSync(exe)) {
    const prefix = explicitRoot ? ["--data-root", explicitRoot] : [];
    const child = spawnSync(exe, [...prefix, flags[command], ...args], { encoding: "utf8", windowsHide: true, timeout: 22000 });
    if (child.error) throw child.error;
    if (child.status !== 0) process.exitCode = 1;
    const payload = JSON.parse(child.stdout);
    console.log(JSON.stringify(payload));
  } else {
    console.log(JSON.stringify(await fallback()));
  }
} catch (e) {
  process.exitCode = 1;
  console.log(JSON.stringify({ ok: false, error: e.message }));
}
