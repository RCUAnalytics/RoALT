<#
.SYNOPSIS
  Builds the Windows installer: dist-installer\RoALT-Setup-<version>.exe.

.PARAMETER Dev
  Also copies it to Downloads as RoALT-Setup-<version>-dev-<yyyyMMdd-HHmm>.exe, symbols in
  installers\. Never offers a RoALT update.

.PARAMETER Qa
  As -Dev, named -qa-, and the first-run setup replays on every start. Never published.
#>
param([switch]$Dev, [switch]$Qa)
$indev = $Dev -or $Qa

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Stop-Build([string]$What, [string]$Fix) {
    Write-Host "build-installer: $What" -ForegroundColor Red
    Write-Host "fix: $Fix"
    exit 1
}

function Invoke-Native([string]$Exe, [string[]]$Arguments, [string]$Fix) {
    $ErrorActionPreference = 'Continue'
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        Stop-Build "$Exe $($Arguments -join ' ') failed (exit $LASTEXITCODE)" $Fix
    }
}

$version = (Get-Content -Raw "$root\src-tauri\tauri.conf.json" | ConvertFrom-Json).version
$npmVersion = (Get-Content -Raw "$root\package.json" | ConvertFrom-Json).version
$cargoVersion = [regex]::Match((Get-Content -Raw "$root\src-tauri\Cargo.toml"), '(?ms)^\[package\].*?^version\s*=\s*"([^"]+)"').Groups[1].Value
if (-not $version) { Stop-Build 'src-tauri\tauri.conf.json has no version' 'add "version": "x.y.z" to it' }
if ($npmVersion -ne $version -or $cargoVersion -ne $version) {
    Stop-Build "versions differ: src-tauri\tauri.conf.json $version, package.json $npmVersion, src-tauri\Cargo.toml $cargoVersion" 'set all three to the same version'
}

$iscc = @(
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { Stop-Build 'Inno Setup 6.6 or newer (ISCC.exe) was not found' 'install it from https://jrsoftware.org/isdl.php (or: winget install JRSoftware.InnoSetup), then run this again' }

# SQLCipher builds OpenSSL from source, which needs a native Perl: Git's MSYS Perl fails for MSVC.
$pathPerl = Get-Command perl.exe -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -match 'strawberry' } | Select-Object -First 1
$perl = @("C:\Strawberry\perl\bin", "$env:ProgramFiles\Strawberry\perl\bin", $(if ($pathPerl) { Split-Path $pathPerl.Source })) |
    Where-Object { $_ -and (Test-Path "$_\perl.exe") } | Select-Object -First 1
if (-not $perl) { Stop-Build 'Strawberry Perl was not found (OpenSSL, for the encrypted database, needs it to build)' 'winget install StrawberryPerl.StrawberryPerl, then run this again' }
$env:PATH = "$perl;$env:PATH"

Write-Host "Building RoALT $version (release$(if ($Qa) { ', QA' }))"
$env:ROALT_DEV = if ($indev) { '1' } else { $null }
$env:VITE_ROALT_QA = if ($Qa) { '1' } else { $null }
# LTO internalizes functions: only debug info in the PDB names them in a watchdog stack.
$env:CARGO_PROFILE_RELEASE_STRIP = if ($indev) { 'none' } else { $null }
$env:CARGO_PROFILE_RELEASE_DEBUG = if ($indev) { 'line-tables-only' } else { $null }
Push-Location $root
try {
    if (-not (Test-Path node_modules)) {
        Invoke-Native npm.cmd @('ci') 'check your network connection; if npm says package-lock.json is out of sync, run npm install. Then run this again'
    }
    Invoke-Native npm.cmd @('run', 'tauri', 'build', '--', '--no-bundle', '--', '--locked') 'fix the build error above, then run this again'
} finally {
    Pop-Location
}

$meta = & cargo metadata --no-deps --format-version 1 --manifest-path "$root\src-tauri\Cargo.toml" | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { Stop-Build 'cargo metadata failed' 'run it yourself to see why' }
$exe = Join-Path $meta.target_directory 'release\roalt.exe'

Write-Host 'Compiling the installer'
$isccArgs = @('/Q', "/DAppVersion=$version", "/DAppNumVersion=$($version -replace '[-+].*$','')", "/DAppExe=$exe", "$root\installer\RoALT.iss")
# Antivirus scanning the fresh setup.exe can make ISCC's resource update fail once (error 110).
foreach ($try in 1..2) {
    $ErrorActionPreference = 'Continue'
    & $iscc @isccArgs
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 3
}
if ($LASTEXITCODE -ne 0) { Stop-Build "ISCC failed (exit $LASTEXITCODE)" 'fix the error ISCC names above, then run this again' }

$setup = Get-Item "$root\dist-installer\RoALT-Setup-$version.exe"
if ($indev) {
    $kind = if ($Qa) { 'qa' } else { 'dev' }
    $name = "RoALT-Setup-$version-$kind-$(Get-Date -Format 'yyyyMMdd-HHmm')"
    # shell:Downloads follows a moved Downloads folder.
    $downloads = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
    $setup = Copy-Item $setup.FullName "$downloads\$name.exe" -PassThru
    $syms = New-Item -ItemType Directory -Force "$root\installers\$name-symbols"
    Copy-Item $exe, ($exe -replace '\.exe$', '.pdb') $syms.FullName
}
Write-Host ''
Write-Host "Installer: $($setup.FullName)" -ForegroundColor Green
Write-Host "SHA-256:   $((Get-FileHash -Algorithm SHA256 $setup.FullName).Hash.ToLower())"
