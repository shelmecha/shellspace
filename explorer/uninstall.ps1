param(
  [string]$InstallDir = "$env:LOCALAPPDATA\Shellspace\explorer",
  [switch]$Clean
)

$ErrorActionPreference = 'Stop'
Get-AppxPackage -Name 'Shellspace.Explorer' | Remove-AppxPackage -ErrorAction Stop
foreach ($type in @('Directory', 'Directory\Background', '*')) {
  [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree("Software\Classes\$type\shell\Shellspace", $false)
}
if ($Clean) {
  $InstallDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDir)
  # Remove the installed payload only. Preserve unrelated files and the SQLite profile.
  foreach ($file in @('Shellspace.exe', 'ShellspaceExplorer.dll', 'ShellspacePin.exe', 'AppxManifest.xml',
                      'shellspace.ico', 'StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png')) {
    $path = Join-Path $InstallDir $file
    if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
  }
}
Write-Output 'Removed the Shellspace File Explorer menus.'
