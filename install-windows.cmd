@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20+ is required. Open README.md for setup steps.
  pause
  exit /b 1
)
node setup.cjs
if exist "runtime\extension\instance.json" start "" explorer.exe "%~dp0runtime"
pause
