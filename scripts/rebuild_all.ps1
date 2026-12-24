$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

Write-Host "[1/4] Syntax checking JS files..."
node --check (Join-Path $RepoRoot "asar_build\out\main\index.js")
if ($LASTEXITCODE -ne 0) { throw "main/index.js syntax error" }
node --check (Join-Path $RepoRoot "asar_build\out\preload\index.js")
if ($LASTEXITCODE -ne 0) { throw "preload/index.js syntax error" }
node --check (Join-Path $RepoRoot "asar_build\out\renderer\assets\index-gjyGiPB_.js")
if ($LASTEXITCODE -ne 0) { throw "index-gjyGiPB_.js syntax error" }
node --check (Join-Path $RepoRoot "tv-nav.js")
if ($LASTEXITCODE -ne 0) { throw "tv-nav.js syntax error" }
node --check (Join-Path $RepoRoot "build_android_backend.mjs")
if ($LASTEXITCODE -ne 0) { throw "build_android_backend.mjs syntax error" }

Write-Host "[2/4] Live-probing video sources..."
node (Join-Path $RepoRoot "scripts\probe_sources.mjs")

Write-Host "[3/4] Building Android backend & universal Phone + TCL TV APK..."
if (-not (Test-Path (Join-Path $RepoRoot "android_tools\node_modules\cheerio"))) {
  npm --prefix (Join-Path $RepoRoot "android_tools") install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install android_tools failed" }
}
node (Join-Path $RepoRoot "build_android_backend.mjs")
if ($LASTEXITCODE -ne 0) { throw "build_android_backend failed" }
powershell -ExecutionPolicy Bypass -File (Join-Path $RepoRoot "scripts\build_apk.ps1")
if ($LASTEXITCODE -ne 0) { throw "build_apk failed" }

Write-Host "[4/4] Packing desktop app.asar if install exists..."
$desktopTargets = @(
  "D:\新建文件夹\TVBox Desktop\resources\app.asar",
  "$env:LOCALAPPDATA\Programs\TVBox Desktop\resources\app.asar"
)
foreach ($t in $desktopTargets) {
  $parent = Split-Path $t -Parent
  if (Test-Path $parent) {
    Stop-Process -Name "TVBox Desktop" -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
    Write-Host "  Packing -> $t"
    python (Join-Path $RepoRoot "scripts\asar_tool.py") pack (Join-Path $RepoRoot "asar_build") $t
    if ($LASTEXITCODE -ne 0) { throw "asar pack failed for $t" }
  }
}

Write-Host "ALL_DONE"
