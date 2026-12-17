param(
  [string]$InstallDir = "$env:LOCALAPPDATA\Shellspace\explorer",
  [switch]$SkipAppx
)

$ErrorActionPreference = 'Stop'
$InstallDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDir)
$dist = Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'
$assets = Join-Path $dist 'explorer'
$exe = Join-Path $dist 'Shellspace.exe'
if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Run npm run build to create dist/Shellspace.exe.' }
$files = @('ShellspaceExplorer.dll', 'ShellspacePin.exe', 'AppxManifest.xml', 'shellspace.ico',
           'StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png')
foreach ($file in $files) {
  if (!(Test-Path -LiteralPath (Join-Path $assets $file) -PathType Leaf)) {
    & (Join-Path $PSScriptRoot 'build.ps1')
    break
  }
}
if ($InstallDir.TrimEnd('\') -ieq $assets) { throw 'Choose an install directory outside dist/explorer.' }

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item -LiteralPath $exe -Destination $InstallDir -Force
foreach ($file in $files) {
  Copy-Item -LiteralPath (Join-Path $assets $file) -Destination $InstallDir -Force
}

foreach ($type in @('Directory', 'Directory\Background', '*')) {
  $verb = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\Classes\$type\shell\Shellspace")
  try {
    $verb.SetValue('MUIVerb', 'Save to Shellspace')
    $verb.SetValue('Icon', (Join-Path $InstallDir 'shellspace.ico'))
    $argument = if ($type -eq '*') { '%1' } else { '%V' }
    $command = $verb.CreateSubKey('command')
    try { $command.SetValue('', ('"{0}" "{1}"' -f (Join-Path $InstallDir 'ShellspacePin.exe'), $argument)) }
    finally { $command.Dispose() }
  } finally { $verb.Dispose() }
}
Write-Output 'Installed Save to Shellspace under Show more options.'

if (!$SkipAppx) {
  try {
    Get-AppxPackage -Name 'Shellspace.Explorer' | Remove-AppxPackage -ErrorAction Stop
    Add-AppxPackage -Register (Join-Path $InstallDir 'AppxManifest.xml') -ExternalLocation $InstallDir -ErrorAction Stop
    Write-Output 'Registered Save to Shellspace for the Windows 11 context menu.'
  } catch {
    Write-Warning ("Windows could not register the modern menu. The classic menu is available. " +
      "Check Developer Mode and package registration requirements. " + $_.Exception.Message)
  }
}
