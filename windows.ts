import { dlopen, ptr } from "bun:ffi"
import { statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

const directoryUnavailable = "Folder unavailable. Edit the favorite to update its path."
const pickerUnavailable = "Browse unavailable. Paste the folder path instead."

function isDirectory(path: string): boolean {
  return Boolean(path && !path.includes("\0") && statSync(path, { throwIfNoEntry: false })?.isDirectory())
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
