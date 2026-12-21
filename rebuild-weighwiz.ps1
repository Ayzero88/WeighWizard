# WeighWiz one-run rebuild
# Run from the WeighWiz folder in VS Code PowerShell:
#   .\rebuild-weighwiz.ps1
# If PowerShell blocks it once:
#   powershell -ExecutionPolicy Bypass -File .\rebuild-weighwiz.ps1
#
# What it does, in order, stopping at the first failure:
#   1. git pull
#   2. Build the client (React)
#   3. Copy the client build into the backend static folder
#   4. Build the backend jar
#   5. Build the Windows installer (npm run dist)
#   6. Show the installer path and open the dist folder
#
# Options:
#   -Brand       WeighWiz (default, own product) or AveryWeigh (Avery edition).
#                Example: .\rebuild-weighwiz.ps1 -Brand AveryWeigh
#   -SkipPull    do not git pull (rebuild what is already here)
#   -SkipDist    stop after the jar (no installer)
#   -NoOpen      do not open the dist folder at the end
#
# It never deletes your database, settings, or local changes.
# The only folder it replaces is the backend static folder, which is
# regenerated from the client build every time.

param(
    [ValidateSet('WeighWiz', 'AveryWeigh')]
    [string]$Brand = 'WeighWiz',
    [switch]$SkipPull,
    [switch]$SkipDist,
    [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $root) { $root = (Get-Location).Path }

function Step($name) {
    Write-Host ""
    Write-Host "=== $name ===" -ForegroundColor Cyan
}

function Fail($name) {
    Write-Host ""
    Write-Host "STOPPED at: $name" -ForegroundColor Red
    Write-Host "Nothing after this step was run. Fix the error above, then run this file again." -ForegroundColor Red
    exit 1
}

function Run($name, $scriptBlock) {
    Step $name
    & $scriptBlock
    if ($LASTEXITCODE -ne 0) { Fail $name }
}

# --- Safety: must be the WeighWiz repo root ---
foreach ($needed in @('package.json', 'main.js', 'client\package.json', 'server-java\weighwiz-backend\mvnw.cmd')) {
    if (-not (Test-Path (Join-Path $root $needed))) {
        Write-Host "This does not look like the WeighWiz folder (missing $needed)." -ForegroundColor Red
        Write-Host "Open the WeighWiz folder in VS Code and run the file from there." -ForegroundColor Red
        exit 1
    }
}
Set-Location $root
Write-Host "$Brand rebuild" -ForegroundColor Green
Write-Host "Folder: $root"

# --- 1. Pull ---
if (-not $SkipPull) {
    $dirty = git status --porcelain
    if ($dirty) {
        Write-Host ""
        Write-Host "Note: you have local changes. git pull may stop if they clash." -ForegroundColor Yellow
        $dirty | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
    }
    Run 'git pull' { git pull }
}
Write-Host "Version now:"
git log -1 --oneline

# --- 2. Client build ---
$clientDir = Join-Path $root 'client'
if (-not (Test-Path (Join-Path $clientDir 'node_modules'))) {
    Run 'Install client packages (first time only)' {
        Push-Location $clientDir
        try { npm install } finally { Pop-Location }
    }
}
Run 'Build client' {
    Push-Location $clientDir
    try {
        $env:CI = 'false'
        $env:REACT_APP_BRAND = $Brand
        npm run build
    } finally { Pop-Location }
}
$clientBuild = Join-Path $clientDir 'build'
if (-not (Test-Path (Join-Path $clientBuild 'index.html'))) { Fail 'Client build output missing' }

# --- 3. Copy client build into backend static ---
Step 'Copy client build into backend'
$staticDir = Join-Path $root 'server-java\weighwiz-backend\src\main\resources\static'
$resolvedRoot = (Resolve-Path $root).Path
if (-not $staticDir.StartsWith($resolvedRoot)) { Fail 'Static folder path check' }
if (Test-Path $staticDir) { Remove-Item -Recurse -Force $staticDir }
New-Item -ItemType Directory -Force $staticDir | Out-Null
Copy-Item -Recurse (Join-Path $clientBuild '*') $staticDir
Write-Host "Copied to: $staticDir"

# --- 4. Backend jar ---
$backendDir = Join-Path $root 'server-java\weighwiz-backend'
Run 'Build backend jar' {
    Push-Location $backendDir
    try { .\mvnw.cmd clean package -DskipTests } finally { Pop-Location }
}
$jar = Join-Path $backendDir 'target\weighwiz-backend-0.0.1-SNAPSHOT.jar'
if (-not (Test-Path $jar)) { Fail 'Jar was not created' }
$jarInfo = Get-Item $jar
Write-Host "Jar: $($jarInfo.FullName)"
Write-Host "Jar modified: $($jarInfo.LastWriteTime)"

# --- 5. Installer ---
if ($SkipDist) {
    Write-Host ""
    Write-Host "Done (installer skipped)." -ForegroundColor Green
    exit 0
}
if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    Run 'Install app packages (first time only)' { npm install }
}
if ($Brand -eq 'AveryWeigh') {
    # Own logo: red square, white A, black base. Generated here so no binary
    # file lives in the repo. If drawing fails, the default icon is used.
    $averyIcon = Join-Path $root 'assets\averyweigh.png'
    try {
        Add-Type -AssemblyName System.Drawing
        $bmp = New-Object System.Drawing.Bitmap 256, 256
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.SmoothingMode = 'AntiAlias'
        $red = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(200, 16, 46))
        $black = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::Black)
        $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
        $g.FillRectangle($red, 0, 0, 256, 256)
        $g.FillRectangle($black, 0, 202, 256, 54)
        $font = New-Object System.Drawing.Font 'Arial', 130, ([System.Drawing.FontStyle]::Bold)
        $fmt = New-Object System.Drawing.StringFormat
        $fmt.Alignment = 'Center'
        $fmt.LineAlignment = 'Center'
        $g.DrawString('A', $font, $white, (New-Object System.Drawing.RectangleF 0, 0, 256, 205), $fmt)
        $g.FillRectangle($white, 58, 222, 140, 10)
        $bmp.Save($averyIcon, [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose(); $bmp.Dispose()
        Write-Host "AveryWeigh icon: $averyIcon"
    } catch {
        Write-Host "Icon generation failed, using default icon. $_" -ForegroundColor Yellow
    }
    # Separate app identity: own installer, shortcut and data folder.
    if (Test-Path $averyIcon) {
        Run 'Build installer (AveryWeigh)' { npm run dist -- '-c.appId=com.ayzeroxa.averyweigh' '-c.productName=AveryWeigh' '-c.win.icon=assets/averyweigh.png' }
    } else {
        Run 'Build installer (AveryWeigh)' { npm run dist -- '-c.appId=com.ayzeroxa.averyweigh' '-c.productName=AveryWeigh' }
    }
} else {
    Run 'Build installer (npm run dist)' { npm run dist }
}

$distDir = Join-Path $root 'dist'
$installer = Get-ChildItem $distDir -Filter '*.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host ""
if ($installer) {
    Write-Host "DONE. Installer is ready:" -ForegroundColor Green
    Write-Host "  $($installer.FullName)"
    Write-Host "  Modified: $($installer.LastWriteTime)"
    Write-Host "Brand: $Brand. Install this on the server first, then the client."
    if (-not $NoOpen) { Start-Process explorer.exe $distDir }
} else {
    Write-Host "Build finished but no .exe was found in dist. Check the output above." -ForegroundColor Yellow
    exit 1
}
