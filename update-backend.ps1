# update-backend.ps1
# This script automates rebuilding the Python backend and updating the Tauri sidecar.
# Always uses paths relative to this script (not your shell cwd). Clear other venvs first:
# if another project's venv is active, Poetry can bind PyInstaller to the wrong Python
# (e.g. you would see graphRAG\.venv in the PyInstaller log).

$ErrorActionPreference = "Stop"

$AppRoot = $PSScriptRoot
$ServerDir = Join-Path $AppRoot "server"
$DistDir = Join-Path $ServerDir "dist\rie-backend"
$DistExe = Join-Path $DistDir "rie-backend.exe"
$DistInternal = Join-Path $DistDir "_internal"
$SidecarDir = Join-Path $AppRoot "client\src-tauri\bin"
$SidecarExe = Join-Path $SidecarDir "rie-backend-x86_64-pc-windows-msvc.exe"
$SidecarInternal = Join-Path $SidecarDir "_internal"

function Assert-CamoufoxArchive {
    param([string]$Python, [string]$Archive, [string]$Version)

    @'
import configparser
import sys
import zipfile

archive_path, expected_version = sys.argv[1:]
try:
    with zipfile.ZipFile(archive_path) as archive:
        for name in ('camoufox.exe', 'application.ini', 'properties.json'):
            if archive.getinfo(name).file_size == 0:
                raise ValueError(f'{name} is empty')

        manifest = configparser.ConfigParser(interpolation=None)
        manifest.read_string(archive.read('application.ini').decode('utf-8-sig'))
        actual_version = manifest['App']['Version']
        if actual_version != expected_version:
            raise ValueError(f'expected version {expected_version}, found {actual_version}')

        damaged_entry = archive.testzip()
        if damaged_entry is not None:
            raise ValueError(f'integrity check failed for {damaged_entry}')
except Exception as exc:
    sys.exit(f'Invalid Camoufox archive {archive_path}: {exc}')
'@ | & $Python - $Archive $Version
    if ($LASTEXITCODE -ne 0) {
        throw "Camoufox archive validation failed for '$Archive'. Use a valid Camoufox $Version Windows ZIP or browser folder."
    }
}

function Initialize-CamoufoxArchive {
    param([string]$Python, [string]$ServerDir)

    # Bundle one compressed archive to stay below the NSIS 2GB datablock limit.
    $Version = "152.0.4-beta.28"
    $Archive = Join-Path $ServerDir "camoufox.zip"
    $BrowserDir = Join-Path $ServerDir "camoufox_browser"
    if (Test-Path -LiteralPath $Archive) {
        Write-Host "Validating local Camoufox archive at $Archive..."
        Assert-CamoufoxArchive -Python $Python -Archive $Archive -Version $Version
        return
    }

    $StagedArchive = Join-Path $ServerDir "camoufox.$([guid]::NewGuid()).tmp"
    try {
        if (Test-Path -LiteralPath (Join-Path $BrowserDir "camoufox.exe") -PathType Leaf) {
            Write-Host "Compressing local Camoufox directory..."
            @'
import os
import sys
import zipfile

source, destination = sys.argv[1:]
with zipfile.ZipFile(destination, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
    for root, _, files in os.walk(source):
        for name in files:
            path = os.path.join(root, name)
            archive.write(path, os.path.relpath(path, source))
'@ | & $Python - $BrowserDir $StagedArchive
            if ($LASTEXITCODE -ne 0) {
                throw "Could not compress the local Camoufox browser folder at '$BrowserDir'."
            }
        } else {
            Write-Host "Downloading Camoufox $Version for bundling..."
            $ReleaseUrl = "https://github.com/daijro/camoufox/releases/download/v${Version}/camoufox-${Version}-win.x86_64.zip"
            curl.exe --location --retry 3 --fail --output $StagedArchive $ReleaseUrl
            if ($LASTEXITCODE -ne 0) {
                throw "Could not download Camoufox $Version from '$ReleaseUrl' (curl exit code $LASTEXITCODE)."
            }
        }

        Assert-CamoufoxArchive -Python $Python -Archive $StagedArchive -Version $Version
        [System.IO.File]::Move($StagedArchive, $Archive)
    } finally {
        Remove-Item -LiteralPath $StagedArchive -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "--- Stopping background backend processes ---"
try {
    taskkill /F /IM rie-backend.exe /T 2>$null
    taskkill /F /IM rie-backend-x86_64-pc-windows-msvc.exe /T 2>$null
} catch {}

# Do not inherit another repo's activated venv (common cause of wrong PyInstaller environment).
Remove-Item Env:\VIRTUAL_ENV -ErrorAction SilentlyContinue
Remove-Item Env:\VIRTUAL_ENV_PROMPT -ErrorAction SilentlyContinue

Write-Host "`n--- Rebuilding Python Backend (PyInstaller onedir) ---"
Push-Location $ServerDir
try {
    $venv = (poetry env info -p 2>$null | Select-Object -First 1).Trim()
    if (-not $venv) {
        Write-Error "No Poetry env for $ServerDir. Run: cd server; poetry install"
    }
    Write-Host "Using Poetry venv: $venv"
    Write-Host "Syncing backend dependencies..."
    poetry install --no-root
    if ($LASTEXITCODE -ne 0) {
        throw "Could not install the backend dependencies."
    }

    Initialize-CamoufoxArchive -Python (Join-Path $venv "Scripts\python.exe") -ServerDir $ServerDir
    poetry run pyinstaller --noconfirm rie-backend.spec
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller failed to build the backend sidecar."
    }

    # Clean up legacy uncompressed camoufox_browser folder in dist/_internal if present
    $LegacyDistCamoufox = Join-Path $DistInternal "camoufox_browser"
    if (Test-Path $LegacyDistCamoufox) {
        Remove-Item -Recurse -Force $LegacyDistCamoufox
    }
} finally {
    Pop-Location
}

Write-Host "`n--- Updating Tauri Sidecar Binary & Companion Files ---"
if (-not (Test-Path $SidecarDir)) {
    New-Item -ItemType Directory -Path $SidecarDir -Force | Out-Null
}
Copy-Item -Force $DistExe $SidecarExe

if (Test-Path $DistInternal) {
    if (Test-Path $SidecarInternal) {
        Remove-Item -Recurse -Force $SidecarInternal
    }
    Copy-Item -Recurse -Force $DistInternal $SidecarInternal
    $LegacySidecarCamoufox = Join-Path $SidecarInternal "camoufox_browser"
    if (Test-Path $LegacySidecarCamoufox) {
        Remove-Item -Recurse -Force $LegacySidecarCamoufox
    }
}

Write-Host "`n--- Done! Sidecar: $SidecarExe"

$InstalledDir = Join-Path $env:LOCALAPPDATA "Rie-AI"
$InstalledExe = Join-Path $InstalledDir "rie-backend.exe"
$InstalledInternal = Join-Path $InstalledDir "_internal"
if (Test-Path $InstalledDir) {
    Write-Host "`n--- Updating Installed Rie-AI AppData Backend ---"
    try {
        taskkill /F /IM rie-backend.exe /T 2>$null
    } catch {}
    Copy-Item -Force $DistExe $InstalledExe
    if (Test-Path $DistInternal) {
        Copy-Item -Recurse -Force (Join-Path $DistInternal "*") $InstalledInternal
    }
    Write-Host "Updated installed backend in $InstalledDir"
}
