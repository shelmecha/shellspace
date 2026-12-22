import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { boardAction, boardPayload, databasePath, failure, makeStoreFolder, mutateStore, runStore } from "./store.mjs";

// Does in Node what Shellspace.exe does for the drawer, for when the installed one is missing or older.
const commands = ["list", "add", "remove", "rename", "reveal", "board"];
let rawArgs = process.argv.slice(2);
let explicitRoot;
if (rawArgs[0] === "--data-root") {
  explicitRoot = rawArgs[1];
  rawArgs = rawArgs.slice(2);
}
const [command, ...args] = rawArgs;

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
  let stat;
  try { stat = statSync(path, { throwIfNoEntry: false }); } catch { /* Reported below. */ }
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

async function answer() {
  if (command === "reveal") return reveal(args[0]);
  const file = databasePath(explicitRoot);
  const action = {
    list: () => null,
    add: () => ({ op: "pin-files", paths: args }),
    remove: () => ({ op: "unpin", target: args[0] }),
    rename: () => ({ op: "rename-pin", target: args[0], name: args[1] }),
    board: () => boardAction(args[0], explicitRoot),
  }[command]();
  const { DatabaseSync } = await import("node:sqlite");
  makeStoreFolder(file);
  const db = new DatabaseSync(file);
  try {
    const board = runStore(db, dirname(file), action && (() => mutateStore(db, action)));
    if (command === "board") return { ok: true, ...boardPayload(board, explicitRoot) };
    const { pins, saved, savedKey } = board;
    return { ok: true, pins, ...(command === "add" ? { saved, savedKey } : {}) };
  } finally { db.close(); }
}

try {
  if (explicitRoot !== undefined && (!explicitRoot.trim() || explicitRoot.startsWith("--")))
    throw new Error("Invalid Shellspace data root.");
  if (!commands.includes(command) || (command === "list" && args.length) ||
      ((command === "remove" || command === "reveal") && args.length !== 1) ||
      (command === "rename" && args.length !== 2) || (command === "board" && args.length > 1))
    throw new Error("Invalid Shellspace command.");
  const payload = await answer();
  if (payload.ok !== true) process.exitCode = 1;
  console.log(JSON.stringify(payload));
} catch (e) {
  process.exitCode = 1;
  console.log(JSON.stringify(failure(e)));
}
