param(
  [string]$HerdrAppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } elseif ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME 'herdr-app' } else { Join-Path $HOME '.config\herdr-app' }),
  # Shows the drawer's button right away: opens Herdr if needed, and switches from Herdr's own layout.
  [switch]$Show
)

$ErrorActionPreference = 'Stop'
$HerdrAppHome = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($HerdrAppHome)
$mods = Join-Path $HerdrAppHome 'mods'
New-Item -ItemType Directory -Force -Path $mods | Out-Null
if ([IO.Path]::GetFullPath($mods).TrimEnd('\', '/') -ieq [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'mods')).TrimEnd('\', '/')) {
  throw 'The destination must differ from the source mods directory.'
}
$exe = (Get-Command herdr-app -CommandType Application | Select-Object -First 1).Source
# Beside the installed program, the drawer uses that program and needs nothing else. A checkout uses Node.
$program = Join-Path (Split-Path -Parent $PSScriptRoot) 'Shellspace.exe'
$packaged = Test-Path -LiteralPath $program -PathType Leaf
$node = if ($packaged) { $program } else { (Get-Command node -CommandType Application | Select-Object -First 1).Source }
$sideEditor = Join-Path $mods 'sheet-side-editor'
$sideSource = if (Test-Path -LiteralPath $sideEditor -PathType Container) { $sideEditor } else { Join-Path $mods 'sheet-side' }
$tabsEditor = Join-Path $mods 'sheet-tabs-editor'
$layoutsDir = Join-Path $HerdrAppHome 'layouts'
$layout = Join-Path $layoutsDir 'main-editor.json'
$shippedMainLayout = Join-Path $layoutsDir 'main.json'
$layoutSource = if (Test-Path -LiteralPath $layout -PathType Leaf) { $layout } elseif (Test-Path -LiteralPath $shippedMainLayout -PathType Leaf) { $shippedMainLayout } else { $null }

function Sync-ModInPlace([string]$FromDir, [string]$ToDir) {
  # Sync in place without deleting $ToDir itself so Herdr's Windows folder watcher stays attached and hot-reloads live.
  New-Item -ItemType Directory -Force -Path $ToDir | Out-Null
  $SrcRelSet = @{}
  Get-ChildItem -LiteralPath $FromDir -Recurse -Force | ForEach-Object {
    $Rel = $_.FullName.Substring($FromDir.Length).TrimStart('\', '/')
    $SrcRelSet[$Rel.ToLowerInvariant()] = $true
    $Target = Join-Path $ToDir $Rel
    if ($_.PSIsContainer) {
      New-Item -ItemType Directory -Force -Path $Target | Out-Null
    } else {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Target) | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $Target -Force
    }
  }
  Get-ChildItem -LiteralPath $ToDir -Recurse -Force | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {
    $Rel = $_.FullName.Substring($ToDir.Length).TrimStart('\', '/')
    if (-not $SrcRelSet.ContainsKey($Rel.ToLowerInvariant()) -and $_.Name -notin @('herdr.d.ts', 'gpui-kit.d.ts')) {
      Remove-Item -LiteralPath $_.FullName -Recurse -Force
    }
  }
}

function Invoke-CheckedMod([string]$directory) {
  $previousHome = $env:HERDR_APP_HOME
  try {
    $env:HERDR_APP_HOME = $HerdrAppHome
    $out = & cmd /c "`"$exe`" check `"$directory`" 2>&1"
    if ($LASTEXITCODE -ne 0) {
      if ($out) { Write-Error ($out -join "`n") }
      throw "Herdr check failed for $directory."
    }
  } finally {
    $env:HERDR_APP_HOME = $previousHome
  }
  $types = Join-Path $directory 'gpui-kit.d.ts'
  if (Test-Path -LiteralPath $types) { Remove-Item -LiteralPath $types -Force -ErrorAction SilentlyContinue }
}

function Invoke-Patch([string]$kind, [string]$path) {
  # With this variable, the packaged program runs a script the way Node does.
  $previous = $env:BUN_BE_BUN
  try {
    if ($packaged) { $env:BUN_BE_BUN = '1' }
    & $node (Join-Path $PSScriptRoot 'patch-herdr.mjs') $kind $path
    if ($LASTEXITCODE -ne 0) { throw "Shellspace could not patch $kind." }
  } finally { $env:BUN_BE_BUN = $previous }
}

if (!(Test-Path -LiteralPath $sideSource -PathType Container)) {
  throw 'The target home needs a sheet-side-editor or sheet-side mod.'
}
if (!$layoutSource) {
  throw 'The target home needs layouts/main-editor.json or layouts/main.json.'
}

$stage = Join-Path $mods ('.shellspace-install-' + [Guid]::NewGuid().ToString('N'))
$stage = [IO.Path]::GetFullPath($stage)
if ([IO.Path]::GetDirectoryName($stage) -ine [IO.Path]::GetFullPath($mods)) { throw 'Invalid staging directory.' }
$names = [System.Collections.Generic.List[string]]::new()
$names.Add('shellspace')
$names.Add('sheet-side-editor')
$cleanLegacyTabs = (Test-Path -LiteralPath (Join-Path $tabsEditor 'main.js') -PathType Leaf) -and
  ((Get-Content -LiteralPath (Join-Path $tabsEditor 'main.js') -Raw) -match 'panel-shellspace|shellspaceWidth')
if ($cleanLegacyTabs) { $names.Add('sheet-tabs-editor') }

$hadExisting = @{}
$touched = @{}
$layoutBackup = Join-Path $stage 'main-editor.original.json'
$layoutTouched = $false
$committed = $false
New-Item -ItemType Directory -Path $stage | Out-Null
try {
  $shellspace = Join-Path $stage 'shellspace'
  $stagedSide = Join-Path $stage 'sheet-side-editor'
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'mods\shellspace') -Destination $shellspace -Recurse
  Copy-Item -LiteralPath $sideSource -Destination $stagedSide -Recurse
  $binary = Join-Path (Split-Path -Parent $PSScriptRoot) 'dist\Shellspace.exe'
  if ($packaged) {
    $about = @{ exe = $program; version = [string](& $program --version) } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText((Join-Path $shellspace 'installed.js'), "export const installed = $about;`n")
  } elseif (Test-Path -LiteralPath $binary -PathType Leaf) {
    Copy-Item -LiteralPath $binary -Destination $shellspace -Force
  }
  Invoke-Patch 'side' (Join-Path $stagedSide 'main.js')
  if ($cleanLegacyTabs) {
    $stagedTabs = Join-Path $stage 'sheet-tabs-editor'
    Copy-Item -LiteralPath $tabsEditor -Destination $stagedTabs -Recurse
    Invoke-Patch 'unpatch-tabs' (Join-Path $stagedTabs 'main.js')
  }
  $hadLayout = Test-Path -LiteralPath $layout -PathType Leaf
  $stagedLayout = Join-Path $stage 'main-editor.json'
  if ($hadLayout) {
    Copy-Item -LiteralPath $layout -Destination $layoutBackup -Force
  }
  Copy-Item -LiteralPath $layoutSource -Destination $stagedLayout -Force
  Invoke-Patch 'layout' $stagedLayout
  foreach ($name in $names) {
    Invoke-CheckedMod (Join-Path $stage $name)
  }
  # What was there before the first install stays in this folder.
  $keep = Join-Path $HerdrAppHome 'shellspace-backup'
  if (!(Test-Path -LiteralPath $keep) -and !(Test-Path -LiteralPath (Join-Path $mods 'shellspace'))) {
    New-Item -ItemType Directory -Path $keep | Out-Null
    foreach ($path in @($layout, $sideEditor, $tabsEditor)) {
      if (Test-Path -LiteralPath $path) { Copy-Item -LiteralPath $path -Destination $keep -Recurse }
    }
  }
  foreach ($name in $names) {
    $target = Join-Path $mods $name
    $backup = Join-Path $stage "$name.original"
    $hadExisting[$name] = Test-Path -LiteralPath $target
    if ($hadExisting[$name]) {
      Copy-Item -LiteralPath $target -Destination $backup -Recurse -Force
    }
    $touched[$name] = $true
    Sync-ModInPlace -FromDir (Join-Path $stage $name) -ToDir $target
  }
  if (Test-Path -LiteralPath $stagedLayout) {
    New-Item -ItemType Directory -Force -Path $layoutsDir | Out-Null
    $layoutTouched = $true
    Copy-Item -LiteralPath $stagedLayout -Destination $layout -Force
  }
  foreach ($name in $names) {
    Invoke-CheckedMod (Join-Path $mods $name)
  }
  $committed = $true
  # The program's updates and its uninstaller look here for the drawer.
  if ($packaged) { [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'installed.txt'), $HerdrAppHome) }
  Write-Output "Installed Shellspace and checked $($names.Count) Herdr mods (0 errors)."
} finally {
  if (!$committed) {
    if ($layoutTouched) {
      if ($hadLayout -and (Test-Path -LiteralPath $layoutBackup)) {
        Copy-Item -LiteralPath $layoutBackup -Destination $layout -Force -ErrorAction SilentlyContinue
      } elseif (!$hadLayout -and (Test-Path -LiteralPath $layout)) {
        Remove-Item -LiteralPath $layout -Force -ErrorAction SilentlyContinue
      }
    }
    foreach ($name in $names) {
      $target = Join-Path $mods $name
      $backup = Join-Path $stage "$name.original"
      if ($touched[$name]) {
        if ($hadExisting[$name] -and (Test-Path -LiteralPath $backup)) {
          try { Sync-ModInPlace -FromDir $backup -ToDir $target } catch {}
        } elseif (!$hadExisting[$name] -and (Test-Path -LiteralPath $target)) {
          Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction SilentlyContinue
        }
      }
    }
  }
  for ($attempt = 0; $attempt -lt 5; $attempt++) {
    if (!(Test-Path -LiteralPath $stage)) { break }
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $stage) { Start-Sleep -Milliseconds 60 }
  }
}

if ($Show) {
  $previousHome = $env:HERDR_APP_HOME
  try {
    $env:HERDR_APP_HOME = $HerdrAppHome
    $ErrorActionPreference = 'Continue'
    $window = $null
    for ($attempt = 0; $attempt -lt 40 -and !$window; $attempt++) {
      if ($attempt) { Start-Sleep -Milliseconds 500 }
      # Windows PowerShell itself does not wait for a program with a window, such as herdr-app.
      $answer = & cmd /c "`"$exe`" status 2>nul"
      if ($LASTEXITCODE -eq 0) { $window = ($answer -join "`n") | ConvertFrom-Json }
      elseif (!$attempt) { Start-Process $exe }
    }
    # Somebody who made or picked another layout keeps it.
    if ($window.layout -eq 'main') {
      & cmd /c "`"$exe`" do layout.switch --name main-editor >nul 2>&1"
      if ($LASTEXITCODE -eq 0) { $window.layout = 'main-editor' }
    }
    if ($window.layout -eq 'main-editor') { Write-Output 'In Herdr, click the + beside Spaces to open Shellspace.' }
    else { Write-Output 'In Herdr, open Settings > Look and choose main-editor. Then click the + beside Spaces.' }
  } finally { $env:HERDR_APP_HOME = $previousHome }
}
