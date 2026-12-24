import { dlopen, ptr } from "bun:ffi"
import { statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

const directoryUnavailable = "Folder unavailable. Edit the favorite to update its path."
const pickerUnavailable = "Browse unavailable. Paste the folder path instead."

function pathStat(path: string) {
  try {
    if (path && !path.includes("\0")) return statSync(path, { throwIfNoEntry: false })
  } catch { /* Treat unreachable paths as unavailable. */ }
}

export function isFile(path: string): boolean {
  return pathStat(path)?.isFile() === true
}

export function isDirectory(path: string): boolean {
  return pathStat(path)?.isDirectory() === true
}

function shellOpen(target: string): bigint {
  const shell = dlopen("shell32.dll", {
    ShellExecuteW: { args: ["ptr", "ptr", "ptr", "ptr", "ptr", "i32"], returns: "i64" },
  })
  try {
    const verb = wide("open")
    const file = wide(target)
    return shell.symbols.ShellExecuteW(null, ptr(verb), ptr(file), null, null, 1)
  } finally { shell.close() }
}

/** Opens a web address in the default browser. Windows would run anything else, so only web addresses pass. */
export function openLink(url: string, open: (url: string) => number | bigint = shellOpen): void {
  if (!/^https?:\/\/[^\s"<>\0]+$/i.test(url) || open(url) <= 32) throw new Error("Could not open the link.")
}

export function revealInExplorer(
  path: string,
  selectItems?: (pidl: NonNullable<ReturnType<typeof ptr>> | bigint) => number,
  openDirectory: (path: string) => number | bigint = shellOpen,
): void {
  const stat = pathStat(path)
  if (stat?.isDirectory()) {
    if (openDirectory(resolve(path)) <= 32) throw new Error("Could not open folder in File Explorer.")
    return
  }
  if (!stat?.isFile()) throw new Error("File unavailable. It may have been moved or deleted.")
  const ole = dlopen("ole32.dll", {
    CoInitializeEx: { args: ["ptr", "u32"], returns: "i32" },
    CoUninitialize: { args: [], returns: "void" },
  })
  try {
    const status = ole.symbols.CoInitializeEx(null, 0x2 | 0x4)
    if (status !== 0 && status !== 1 && status !== -2147417850)
      throw new Error(`Could not initialize Explorer integration (HRESULT ${status}).`)
    try {
      const shell = dlopen("shell32.dll", {
        ILCreateFromPathW: { args: ["ptr"], returns: "ptr" },
        ILFree: { args: ["ptr"], returns: "void" },
        SHOpenFolderAndSelectItems: { args: ["ptr", "u32", "ptr", "u32"], returns: "i32" },
      })
      try {
        const filename = wide(resolve(path))
        const pidl = shell.symbols.ILCreateFromPathW(ptr(filename))
        if (!pidl) throw new Error("Could not resolve file in File Explorer.")
        try {
          const hr = selectItems ? selectItems(pidl) : shell.symbols.SHOpenFolderAndSelectItems(pidl, 0, null, 0)
          if (hr < 0) throw new Error(`Could not reveal file in File Explorer (HRESULT ${hr}).`)
        } finally { shell.symbols.ILFree(pidl) }
      } finally { shell.close() }
    } finally {
      if (status === 0 || status === 1) ole.symbols.CoUninitialize()
    }
  } finally { ole.close() }
}

const unicodeText = 13
function userClipboard() {
  return dlopen("user32.dll", {
    OpenClipboard: { args: ["ptr"], returns: "i32" },
    CloseClipboard: { args: [], returns: "i32" },
    EmptyClipboard: { args: [], returns: "i32" },
    SetClipboardData: { args: ["u32", "ptr"], returns: "ptr" },
    GetClipboardData: { args: ["u32"], returns: "ptr" },
    IsClipboardFormatAvailable: { args: ["u32"], returns: "i32" },
    CreateWindowExW: {
      args: ["u32", "ptr", "ptr", "u32", "i32", "i32", "i32", "i32", "ptr", "ptr", "ptr", "ptr"],
      returns: "ptr",
    },
    DestroyWindow: { args: ["ptr"], returns: "i32" },
  })
}

function clipboardMemory() {
  return dlopen("kernel32.dll", {
    GlobalAlloc: { args: ["u32", "usize"], returns: "ptr" },
    GlobalLock: { args: ["ptr"], returns: "ptr" },
    GlobalUnlock: { args: ["ptr"], returns: "i32" },
    GlobalFree: { args: ["ptr"], returns: "ptr" },
    GlobalSize: { args: ["ptr"], returns: "usize" },
    RtlMoveMemory: { args: ["ptr", "ptr", "usize"], returns: "void" },
  })
}

type ClipboardPointer = ReturnType<typeof ptr> | bigint | null
export type ClipboardDriver = {
  OpenClipboard: (owner: ClipboardPointer) => number
  CloseClipboard: () => number
  EmptyClipboard: () => number
  SetClipboardData: (format: number, handle: ClipboardPointer) => ClipboardPointer
  GetClipboardData: (format: number) => ClipboardPointer
  IsClipboardFormatAvailable: (format: number) => number
  CreateWindowExW: (
    exStyle: number, className: ClipboardPointer, windowName: ClipboardPointer, style: number,
    x: number, y: number, width: number, height: number,
    parent: ClipboardPointer, menu: ClipboardPointer, instance: ClipboardPointer, param: ClipboardPointer,
  ) => ClipboardPointer
  DestroyWindow: (owner: ClipboardPointer) => number
}

function openClipboard(api: ClipboardDriver, owner: ClipboardPointer) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (api.OpenClipboard(owner)) return
    if (attempt < 4) Bun.sleepSync(15)
  }
  throw new Error("Could not open the Windows clipboard.")
}

export function copyTextToClipboard(text: string, driver?: ClipboardDriver): void {
  if (text.includes("\0")) throw new Error("Clipboard text cannot contain null characters.")
  const user = driver ? null : userClipboard()
  try {
    const api = driver ?? (user!.symbols as unknown as ClipboardDriver)
    // EmptyClipboard needs an owning window before SetClipboardData. Use a hidden control.
    const windowClass = wide("STATIC")
    const owner = api.CreateWindowExW(0, ptr(windowClass), null, 0, 0, 0, 0, 0, null, null, null, null)
    if (!owner) throw new Error("Could not create a Windows clipboard owner.")
    try {
      const kernel = clipboardMemory()
      try {
        const mem = kernel.symbols
        const bytes = wide(text)
        const handle = mem.GlobalAlloc(0x0002, bytes.length)
        if (!handle) throw new Error("Could not allocate Windows clipboard memory.")
        let transferred = false
        try {
          const address = mem.GlobalLock(handle)
          if (!address) throw new Error("Could not lock Windows clipboard memory.")
          try { mem.RtlMoveMemory(address, ptr(bytes), bytes.length) }
          finally { mem.GlobalUnlock(handle) }
          openClipboard(api, owner)
          try {
            transferred = Boolean(api.EmptyClipboard() && api.SetClipboardData(unicodeText, handle))
            if (!transferred) throw new Error("Could not write the Windows clipboard.")
          } finally { api.CloseClipboard() }
        } finally {
          if (!transferred) mem.GlobalFree(handle)
        }
      } finally { kernel.close() }
    } finally { api.DestroyWindow(owner) }
  } finally { user?.close() }
}

export function readTextFromClipboard(driver?: ClipboardDriver): string | null {
  const user = driver ? null : userClipboard()
  try {
    const api = driver ?? (user!.symbols as unknown as ClipboardDriver)
    openClipboard(api, null)
    try {
      if (!api.IsClipboardFormatAvailable(unicodeText)) return null
      const handle = api.GetClipboardData(unicodeText)
      if (!handle) throw new Error("Could not read the Windows clipboard.")
      const kernel = clipboardMemory()
      try {
        const mem = kernel.symbols
        const address = mem.GlobalLock(handle)
        if (!address) throw new Error("Could not lock Windows clipboard memory.")
        try {
          const size = Number(mem.GlobalSize(handle))
          const bytes = Buffer.alloc(size - size % 2)
          if (!bytes.length) return ""
          mem.RtlMoveMemory(ptr(bytes), address, bytes.length)
          let end = 0
          while (end < bytes.length && bytes.readUInt16LE(end) !== 0) end += 2
          return bytes.toString("utf16le", 0, end)
        } finally { mem.GlobalUnlock(handle) }
      } finally { kernel.close() }
    } finally { api.CloseClipboard() }
  } finally { user?.close() }
}



function systemPowerShell(): string {
  const root = process.env.SystemRoot
  if (!root || !isAbsolute(root)) throw new Error("Windows system folder unavailable.")
  return join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
}

function terminalPowerShell(): string {
  const programFiles = process.env.ProgramW6432 || process.env.ProgramFiles
  if (programFiles && isAbsolute(programFiles)) {
    const pwsh = join(programFiles, "PowerShell", "7", "pwsh.exe")
    if (statSync(pwsh, { throwIfNoEntry: false })?.isFile()) return pwsh
  }
  return systemPowerShell()
}

// Windows x64 sizes for STARTUPINFOW and PROCESS_INFORMATION.
const startupInfoSize = 104
const processInformationSize = 24
const createNewConsole = 0x00000010
const createNoWindow = 0x08000000

function wide(text: string): Buffer {
  return Buffer.from(text + "\0", "utf16le")
}

// Parameters are fixed PowerShell switches and, in tests, a static encoded script.
export function startPowerShell(path: string, parameters: string, newConsole: boolean): void {
  if (!isDirectory(path)) throw new Error(directoryUnavailable)
  const executable = terminalPowerShell()
  const directory = resolve(path)
  const kernel = dlopen("kernel32.dll", {
    CreateProcessW: {
      args: ["ptr", "ptr", "ptr", "ptr", "i32", "u32", "ptr", "ptr", "ptr", "ptr"],
      returns: "i32",
    },
    GetLastError: { args: [], returns: "u32" },
    CloseHandle: { args: ["ptr"], returns: "i32" },
  })
  try {
    const application = wide(executable)
    const command = wide('"' + executable + '" ' + parameters)
    const workingDirectory = wide(directory)
    const startupInfo = Buffer.alloc(startupInfoSize)
    startupInfo.writeUInt32LE(startupInfoSize)
    const processInformation = Buffer.alloc(processInformationSize)
    const { CreateProcessW, GetLastError, CloseHandle } = kernel.symbols

    // Pass the folder only as lpCurrentDirectory.
    const flags = newConsole ? createNewConsole : createNoWindow
    if (!CreateProcessW(ptr(application), ptr(command), null, null, 0, flags,
      null, ptr(workingDirectory), ptr(startupInfo), ptr(processInformation))) {
      const code = GetLastError()
      if (!isDirectory(path)) throw new Error(directoryUnavailable)
      throw new Error(`Could not open PowerShell (Windows error ${code}).`)
    }
    CloseHandle(processInformation.readBigUInt64LE(0))
    CloseHandle(processInformation.readBigUInt64LE(8))
  } finally {
    kernel.close()
  }
}

export function openFolder(path: string): void {
  startPowerShell(path, "-NoLogo", true)
}

const pickerScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = [System.Windows.Forms.FolderBrowserDialog]::new()
try {
  $dialog.SelectedPath = $env:SHELLSPACE_PICKER_DIRECTORY
  $dialog.ShowNewFolderButton = $false
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($dialog.SelectedPath)
    exit 0
  }
  exit 2
} finally {
  $dialog.Dispose()
}
`

export async function browse(path: string): Promise<string | null> {
  try {
    const executable = systemPowerShell()
    const selectedDirectory = isDirectory(path) ? resolve(path) : homedir()
    const script = Buffer.from(pickerScript, "utf16le").toString("base64")
    const child = Bun.spawn([executable, "-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-EncodedCommand", script], {
      cwd: dirname(executable),
      env: { ...process.env, SHELLSPACE_PICKER_DIRECTORY: selectedDirectory },
      windowsHide: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    })
    const [exitCode, selected] = await Promise.all([child.exited, new Response(child.stdout).text()])
    if (exitCode === 2) return null
    if (exitCode === 0 && selected) return selected
  } catch {
    throw new Error(pickerUnavailable)
  }
  throw new Error(pickerUnavailable)
}
