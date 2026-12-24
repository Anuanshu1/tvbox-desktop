$ErrorActionPreference = "Stop"

$Scratch = "C:\Users\atri\.gemini\antigravity\brain\06e3f236-e6af-4c88-adcb-5d6376f19fc0\scratch"
$SrcDir = "D:\新建文件夹\TVBox Desktop"
$StageDir = Join-Path $Scratch "win_stage"
$NsiPath = Join-Path $Scratch "tvbox_installer.nsi"
$Makensis = "C:\Users\atri\AppData\Local\electron-builder\Cache\nsis-3.0.4.1\nsis-3.0.4.1-1mx3n\makensis.exe"
$OutExe = "C:\Users\atri\Desktop\TVBox-Desktop-Setup-v1.0.0.exe"
$IconPath = Join-Path $Scratch "app.ico"

# Stop running app cleanly before reading app.asar
Stop-Process -Name "TVBox Desktop" -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 300

$SrcCandidates = @(
  "D:\新建文件夹\TVBox Desktop",
  "$env:LOCALAPPDATA\Programs\TVBox Desktop"
)
$SrcDir = $SrcCandidates | Where-Object { Test-Path (Join-Path $_ "TVBox Desktop.exe") } | Select-Object -First 1

Write-Host "[1/3] Staging clean application files..."
if ($SrcDir) {
  Write-Host "  Source dir: $SrcDir"
  if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
  New-Item -ItemType Directory -Path $StageDir | Out-Null
  $ExcludeNames = @(
    "data",
    "TVBox Desktop.lnk",
    "TVBox-v1.0.0.apk",
    "Uninstall TVBox Desktop.exe"
  )
  Get-ChildItem $SrcDir -Force | Where-Object { $ExcludeNames -notcontains $_.Name } | ForEach-Object {
    Copy-Item $_.FullName -Destination $StageDir -Recurse -Force
  }
} elseif (Test-Path (Join-Path $StageDir "TVBox Desktop.exe")) {
  Write-Host "  Using existing win_stage directory (old source folder not found)"
} else {
  throw "Could not find TVBox Desktop.exe in D:\新建文件夹\TVBox Desktop, %LOCALAPPDATA%\Programs\TVBox Desktop, or win_stage!"
}

Write-Host "[2/3] Generating NSIS script..."
$NsiContent = @"
Unicode true
!include "MUI2.nsh"

Name "TVBox Desktop"
OutFile "$OutExe"
InstallDir "`$LOCALAPPDATA\Programs\TVBox Desktop"
InstallDirRegKey HKCU "Software\TVBoxDesktop" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
ShowInstDetails show
ShowUnInstDetails show

!define MUI_ICON "$IconPath"
!define MUI_UNICON "$IconPath"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "`$INSTDIR\TVBox Desktop.exe"
!define MUI_FINISHPAGE_RUN_TEXT "立即运行 TVBox Desktop"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

Section "TVBox Desktop" SecMain
  SectionIn RO
  nsExec::ExecToStack 'taskkill /IM "TVBox Desktop.exe" /F'
  Sleep 400
  SetOutPath "`$INSTDIR"
  File /r "$StageDir\*.*"

  WriteRegStr HKCU "Software\TVBoxDesktop" "InstallDir" "`$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "DisplayName" "TVBox Desktop"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "DisplayVersion" "1.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "Publisher" "TVBox"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "DisplayIcon" "`$INSTDIR\TVBox Desktop.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "UninstallString" '"`$INSTDIR\Uninstall TVBox Desktop.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop" "NoRepair" 1

  WriteUninstaller "`$INSTDIR\Uninstall TVBox Desktop.exe"

  CreateDirectory "`$SMPROGRAMS\TVBox Desktop"
  CreateShortcut "`$SMPROGRAMS\TVBox Desktop\TVBox Desktop.lnk" "`$INSTDIR\TVBox Desktop.exe"
  CreateShortcut "`$SMPROGRAMS\TVBox Desktop\卸载 TVBox Desktop.lnk" "`$INSTDIR\Uninstall TVBox Desktop.exe"
  CreateShortcut "`$DESKTOP\TVBox Desktop.lnk" "`$INSTDIR\TVBox Desktop.exe"
SectionEnd

Section "Uninstall"
  nsExec::ExecToStack 'taskkill /IM "TVBox Desktop.exe" /F'
  Sleep 300
  Delete "`$DESKTOP\TVBox Desktop.lnk"
  RMDir /r "`$SMPROGRAMS\TVBox Desktop"
  RMDir /r "`$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\TVBoxDesktop"
  DeleteRegKey HKCU "Software\TVBoxDesktop"
SectionEnd
"@

$Utf8Bom = New-Object System.Text.UTF8Encoding($true)
[System.IO.File]::WriteAllText($NsiPath, $NsiContent, $Utf8Bom)

Write-Host "[3/3] Compiling NSIS setup executable (LZMA solid compression)..."
& $Makensis /V2 $NsiPath
if ($LASTEXITCODE -ne 0) {
  throw "makensis failed with exit code $LASTEXITCODE"
}

Get-Item $OutExe | Select-Object FullName, Length, LastWriteTime
