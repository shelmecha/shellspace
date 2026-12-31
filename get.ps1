# Downloads the newest Shellspace, checks it and installs it for the current account:
#   irm https://github.com/shelmecha/shellspace/releases/latest/download/get.ps1 | iex
# No administrator rights needed. Run it again to update. Remove it in Settings > Apps.
& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $latest = 'https://api.github.com/repos/shelmecha/shellspace/releases/latest'
    $app = Join-Path $env:LOCALAPPDATA 'Programs\Shellspace'
    $exe = Join-Path $app 'Shellspace.exe'
    $menu = [Environment]::GetFolderPath('Programs')
    $user = 'HKCU:'

    if (![Environment]::Is64BitOperatingSystem) { throw 'Shellspace needs 64-bit Windows.' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('shellspace-' + [guid]::NewGuid())
    New-Item $temp -ItemType Directory | Out-Null
    try {
        $release = Invoke-RestMethod $latest -UseBasicParsing
        $version = $release.tag_name -replace '^v', ''
        $asset = $release.assets | Where-Object name -eq "Shellspace-$version-windows-x64.zip"
        if (!$asset -or $asset.digest -notmatch '^sha256:[a-f0-9]{64}$') { throw 'The download is not ready yet. Please try again later.' }
        Write-Host "Downloading Shellspace $version (about $([math]::Round($asset.size / 1MB)) MB)..."
        $zip = Join-Path $temp 'Shellspace.zip'
        Invoke-WebRequest $asset.browser_download_url -OutFile $zip -UseBasicParsing
        $sha = [Security.Cryptography.SHA256]::Create()
        $actual = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($zip))).Replace('-', '')
        if ("sha256:$actual" -ne $asset.digest) { throw 'The download is damaged. Please try again.' }
        $files = Join-Path $temp 'files'
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $files)

        # A window that is still open keeps its old program. Shellspace clears that file at its next start.
        New-Item $app -ItemType Directory -Force | Out-Null
        $old = Join-Path $app "Shellspace.old-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()).exe"
        $moved = Test-Path -LiteralPath $exe
        if ($moved) { Move-Item -LiteralPath $exe $old }
        try {
            Get-ChildItem -LiteralPath $files | Copy-Item -Destination $app -Recurse -Force
            if ((& $exe --version) -ne $version) { throw 'Shellspace did not start on this PC.' }
        } catch {
            if ($moved) { Move-Item -LiteralPath $old $exe -Force }
            throw
        }
        if ($moved) { Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue }
    } finally { Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue }

    # WScript.Shell cannot write a shortcut when the account name has letters outside the PC's own alphabet.
    [IO.File]::WriteAllBytes((Join-Path $menu 'Shellspace.lnk'), [byte[]]@())
    $link = (New-Object -ComObject Shell.Application).NameSpace($menu).ParseName('Shellspace.lnk').GetLink
    $link.Path = $exe
    $link.WorkingDirectory = $env:USERPROFILE
    $link.Description = 'Favorite folders and sticky notes'
    $link.Save()

    # Makes "shellspace" work in any terminal. The raw value keeps entries such as %USERPROFILE% as they are.
    $environment = Get-Item "$user\Environment"
    $path = [string]$environment.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    if (($path -split ';') -notcontains $app) {
        $kind = if ($environment.GetValueNames() -contains 'Path') { $environment.GetValueKind('Path') } else { 'ExpandString' }
        Set-ItemProperty "$user\Environment" Path (($path.TrimEnd(';') + ';' + $app).TrimStart(';')) -Type $kind
        # Setting any variable this way tells open programs, such as the Start menu, to read the new list.
        [Environment]::SetEnvironmentVariable('ShellspaceInstall', $null, 'User')
    }
    if (($env:Path -split ';') -notcontains $app) { $env:Path += ";$app" }

    [IO.File]::WriteAllText((Join-Path $app 'uninstall.ps1'), @'
# Removes Shellspace. Your notes and folders stay in %LOCALAPPDATA%\Shellspace.
$ErrorActionPreference = 'Stop'
$app = $PSScriptRoot
$exe = Join-Path $app 'Shellspace.exe'
$menu = [Environment]::GetFolderPath('Programs')
$user = 'HKCU:'
$open = Get-Process Shellspace* | Where-Object Path -like "$app\*"
if ($open) {
    Write-Host 'Save your notes and close Shellspace. It will then be removed.'
    $open | Wait-Process
}
$file = Join-Path $menu 'Shellspace.lnk'
if ((Test-Path -LiteralPath $file) -and (New-Object -ComObject Shell.Application).NameSpace($menu).ParseName('Shellspace.lnk').GetLink.Path -eq $exe) { Remove-Item -LiteralPath $file }
$environment = Get-Item "$user\Environment"
$path = [string]$environment.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
if (($path -split ';') -contains $app) {
    Set-ItemProperty "$user\Environment" Path (($path -split ';' | Where-Object { $_ -ne $app }) -join ';') -Type $environment.GetValueKind('Path')
    [Environment]::SetEnvironmentVariable('ShellspaceInstall', $null, 'User')
}
Remove-Item "$user\Software\Microsoft\Windows\CurrentVersion\Uninstall\Shellspace" -Recurse -ErrorAction SilentlyContinue
Set-Location $env:TEMP
Remove-Item -LiteralPath $app -Recurse -Force
'@)

    # Lists the app in Settings > Apps. No version there, because Shellspace updates itself.
    $entry = "$user\Software\Microsoft\Windows\CurrentVersion\Uninstall\Shellspace"
    New-Item $entry -Force | Out-Null
    Set-ItemProperty $entry DisplayName 'Shellspace'
    Set-ItemProperty $entry Publisher 'shelmecha'
    Set-ItemProperty $entry DisplayIcon $exe
    Set-ItemProperty $entry InstallLocation $app
    Set-ItemProperty $entry URLInfoAbout 'https://github.com/shelmecha/shellspace'
    Set-ItemProperty $entry UninstallString "powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$app\uninstall.ps1`""
    Set-ItemProperty $entry NoModify 1 -Type DWord
    Set-ItemProperty $entry NoRepair 1 -Type DWord

    Write-Host "Shellspace $version is installed."
    Write-Host 'Open it from the Start menu, or type shellspace in a terminal.'
    Start-Process $exe
}
