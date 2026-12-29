$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$SDK = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { "C:\Users\atri\Android\sdk" }
$BT = "$SDK\build-tools\36.0.0"
$ANDROID_JAR = "$SDK\platforms\android-36\android.jar"
$APP_DIR = Join-Path $RepoRoot "android_app"
$KEYSTORE_CANDIDATES = @(
  (Join-Path $RepoRoot "tvbox-android.jks"),
  "C:\Users\atri\.gemini\antigravity\brain\06e3f236-e6af-4c88-adcb-5d6376f19fc0\scratch\tvbox-android.jks"
)
$KEYSTORE = ($KEYSTORE_CANDIDATES | Where-Object { Test-Path $_ } | Select-Object -First 1)
if (-not $KEYSTORE) { $KEYSTORE = Join-Path $RepoRoot "tvbox-android.jks" }
$APP_VER = (Get-Content -Encoding UTF8 -Raw (Join-Path $RepoRoot "asar_build\package.json") | ConvertFrom-Json).version
$OUT_DESKTOP = "C:\Users\atri\Desktop\TVBox-v$APP_VER.apk"
$OUT_APPDIR = "D:\TVBox Desktop\TVBox-v$APP_VER.apk"

$AAPT2 = "$BT\aapt2.exe"
$AAPT = "$BT\aapt.exe"
$D8 = "$BT\d8.bat"
$ZIPALIGN = "$BT\zipalign.exe"
$APKSIGNER = "$BT\apksigner.bat"
$JAVAC = "C:\Program Files\Java\jdk-25\bin\javac.exe"
$JAVA = "C:\Program Files\Java\jdk-25\bin\java.exe"
$JAR = "C:\Program Files\Java\jdk-25\bin\jar.exe"
$KEYTOOL = "C:\Program Files\Java\jdk-25\bin\keytool.exe"
$FIX_SLASHES = Join-Path $RepoRoot "android_tools\FixApkSlashes.java"

Set-Location $APP_DIR

# Clean build artifacts
Remove-Item -Recurse -Force "$APP_DIR\build" -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$APP_DIR\build\obj","$APP_DIR\build\gen","$APP_DIR\build\classes","$APP_DIR\build\dex" | Out-Null

Write-Host "[1/6] Compiling Android resources..."
& $AAPT2 compile --dir "$APP_DIR\res" -o "$APP_DIR\build\obj\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "[2/6] Linking manifest, resources & web assets..."
& $AAPT2 link `
  -o "$APP_DIR\build\base.apk" `
  -I $ANDROID_JAR `
  --manifest "$APP_DIR\AndroidManifest.xml" `
  -A "$APP_DIR\assets" `
  --java "$APP_DIR\build\gen" `
  "$APP_DIR\build\obj\res.zip" `
  --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "[3/6] Compiling Java sources..."
$javaFiles = @(Get-ChildItem "$APP_DIR\build\gen","$APP_DIR\src" -Recurse -Filter "*.java" | Select-Object -ExpandProperty FullName)
& $JAVAC --release 11 -encoding UTF-8 -cp $ANDROID_JAR -d "$APP_DIR\build\classes" $javaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "[4/6] Converting bytecode to DEX..."
$classFiles = @(Get-ChildItem "$APP_DIR\build\classes" -Recurse -Filter "*.class" | Select-Object -ExpandProperty FullName)
& $D8 --lib $ANDROID_JAR --min-api 24 --output "$APP_DIR\build\dex" $classFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "[5/6] Packaging classes.dex & aligning..."
Copy-Item -Force "$APP_DIR\build\base.apk" "$APP_DIR\build\unaligned.apk"
Push-Location "$APP_DIR\build\dex"
& $AAPT add "$APP_DIR\build\unaligned.apk" "classes.dex" | Out-Null
$addCode = $LASTEXITCODE
Pop-Location
if ($addCode -ne 0) { throw "aapt add failed" }

Write-Host "[5b/6] Normalizing ZIP entry slashes..."
& $JAVA $FIX_SLASHES "$APP_DIR\build\unaligned.apk" "$APP_DIR\build\fixed.apk"
if ($LASTEXITCODE -ne 0) { throw "FixApkSlashes failed" }

& $ZIPALIGN -p -f 4 "$APP_DIR\build\fixed.apk" "$APP_DIR\build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "[6/6] Signing APK..."
if (!(Test-Path $KEYSTORE)) {
  & $KEYTOOL -genkeypair -v -keystore $KEYSTORE -storepass tvbox123 -alias tvbox -keypass tvbox123 -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=TVBox,O=TVBox,C=CN" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$OUT_LOCAL = "$APP_DIR\build\TVBox-v$APP_VER.apk"
& $APKSIGNER sign --ks $KEYSTORE --ks-pass pass:tvbox123 --ks-key-alias tvbox --key-pass pass:tvbox123 --out $OUT_LOCAL "$APP_DIR\build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

Write-Host "[Verify] Verifying signature, asset paths & manifest..."
& $APKSIGNER verify --print-certs $OUT_LOCAL
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$zipList = & $JAR tf $OUT_LOCAL
$badSlashes = @($zipList | Where-Object { $_ -match '\\' })
if ($badSlashes.Count -gt 0) { throw "Found backslash entries in APK: $($badSlashes -join ', ')" }
if (!($zipList -contains 'assets/web/index.html')) { throw "Missing assets/web/index.html in APK!" }
Write-Host "APK entries verified (all forward slashes):"
$zipList | ForEach-Object { Write-Host "  $_" }

Copy-Item -Force $OUT_LOCAL $OUT_DESKTOP
if (Test-Path (Split-Path $OUT_APPDIR -Parent)) {
  Copy-Item -Force $OUT_LOCAL $OUT_APPDIR
}

& $AAPT2 dump badging $OUT_LOCAL | Select-Object -First 8
Get-Item $OUT_DESKTOP | Select-Object FullName, Length, LastWriteTime
if (Test-Path $OUT_APPDIR) { Get-Item $OUT_APPDIR | Select-Object FullName, Length, LastWriteTime }
