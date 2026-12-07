@echo off
REM dev-restart.bat - rebuild and restart ClawsNext Dev after backend changes.
REM Only kills Dev processes under this repo's target\ (see scripts\kill-dev.ps1).
REM The release install at D:\nuphus\clawsnext.exe is never touched.
setlocal
echo [1/3] Stopping ClawsNext Dev instances (repo target\ only)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0kill-dev.ps1"
if errorlevel 1 (
  echo Failed to stop Dev instances. Press any key to exit.
  pause >nul
  exit /b 1
)
echo [2/3] Rebuilding backend (cargo build, compile-time sandbox suffix=Dev)...
set NUPHUS_SANDBOX_SUFFIX=Dev
cd /d %~dp0..\src-tauri
cargo build
if errorlevel 1 (
  echo Build failed. Press any key to exit.
  pause >nul
  exit /b 1
)
REM Touch the shortcut so Explorer re-extracts the exe icon (avoids a blank desktop icon after rebuild).
if exist "%USERPROFILE%\Desktop\nuphus.lnk" powershell -NoProfile -Command "(Get-Item '%USERPROFILE%\Desktop\nuphus.lnk').LastWriteTime = Get-Date" >nul 2>&1
echo [3/3] Starting ClawsNext Dev...
start "" "%~dp0..\target\debug\clawsnext.exe"
echo Done.
