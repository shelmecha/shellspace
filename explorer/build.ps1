$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $repo 'dist'
$output = Join-Path $dist 'explorer'
$installer = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vcvars = $null
if (Test-Path -LiteralPath $installer -PathType Leaf) {
  $vs = & $installer -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
  if ($vs) { $vcvars = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat' }
}
if (!$vcvars -or !(Test-Path -LiteralPath $vcvars -PathType Leaf)) {
  $matches = foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    foreach ($edition in @('BuildTools', 'Community', 'Professional', 'Enterprise')) {
      $candidate = Join-Path $base "Microsoft Visual Studio\2022\$edition\VC\Auxiliary\Build\vcvars64.bat"
      if (Test-Path -LiteralPath $candidate -PathType Leaf) { $candidate }
    }
  }
  $vcvars = $matches | Select-Object -First 1
}
if (!$vcvars) { throw 'Visual Studio Build Tools with the x64 C++ compiler and Windows SDK are required.' }

$stage = Join-Path $dist ('explorer-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$previousVcvars = $env:SHELLSPACE_VCVARS
$env:SHELLSPACE_VCVARS = $vcvars
Push-Location -LiteralPath $stage
try {
  @'
@echo off
call "%SHELLSPACE_VCVARS%"
if errorlevel 1 exit /b %errorlevel%
cl /nologo /std:c++17 /O2 /MT /EHsc /W4 /LD "..\..\explorer\ShellspaceExplorer.cpp" /link /DEF:"..\..\explorer\ShellspaceExplorer.def" /OUT:ShellspaceExplorer.dll shell32.lib shlwapi.lib ole32.lib uuid.lib
if errorlevel 1 exit /b %errorlevel%
cl /nologo /std:c++17 /O2 /MT /EHsc /W4 "..\..\explorer\ShellspacePin.cpp" /link /SUBSYSTEM:WINDOWS /OUT:ShellspacePin.exe shell32.lib
'@ | Set-Content -LiteralPath 'compile.cmd' -Encoding Ascii
  & $env:ComSpec /d /c .\compile.cmd
  if ($LASTEXITCODE -ne 0) { throw 'Shellspace Explorer native compilation failed.' }

  & node (Join-Path $PSScriptRoot 'make-assets.mjs') $stage
  if ($LASTEXITCODE -ne 0) { throw 'Shellspace Explorer asset generation failed.' }
  New-Item -ItemType Directory -Force -Path $output | Out-Null
  foreach ($file in @('ShellspaceExplorer.dll', 'ShellspacePin.exe', 'AppxManifest.xml', 'shellspace.ico',
                      'StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png')) {
    Copy-Item -LiteralPath (Join-Path $stage $file) -Destination $output -Force
  }
  Write-Output 'Built the Shellspace Explorer extension and assets.'
} finally {
  Pop-Location
  $env:SHELLSPACE_VCVARS = $previousVcvars
  if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stage)) -ieq $dist) {
    Remove-Item -LiteralPath $stage -Recurse -Force
  }
}
