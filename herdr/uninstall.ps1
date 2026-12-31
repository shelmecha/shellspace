param(
  [string]$HerdrAppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } elseif ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME 'herdr-app' } else { Join-Path $HOME '.config\herdr-app' })
)

# Takes the drawer out of Herdr and gives the + beside Spaces its own job back. Notes, layouts and other mods stay.
$ErrorActionPreference = 'Stop'
$program = Join-Path (Split-Path -Parent $PSScriptRoot) 'Shellspace.exe'
$packaged = Test-Path -LiteralPath $program -PathType Leaf
$node = if ($packaged) { $program } else { (Get-Command node -CommandType Application | Select-Object -First 1).Source }
$side = Join-Path $HerdrAppHome 'mods\sheet-side-editor\main.js'
if (Test-Path -LiteralPath $side -PathType Leaf) {
  $previous = $env:BUN_BE_BUN
  try {
    if ($packaged) { $env:BUN_BE_BUN = '1' }
    & $node (Join-Path $PSScriptRoot 'patch-herdr.mjs') unpatch-side $side
    if ($LASTEXITCODE -ne 0) { throw 'Shellspace could not change the + in Herdr back.' }
  } finally { $env:BUN_BE_BUN = $previous }
}
$drawer = Join-Path $HerdrAppHome 'mods\shellspace'
if (Test-Path -LiteralPath $drawer) { Remove-Item -LiteralPath $drawer -Recurse -Force }
Remove-Item -LiteralPath (Join-Path $PSScriptRoot 'installed.txt') -Force -ErrorAction SilentlyContinue
Write-Output 'Removed Shellspace from Herdr.'
