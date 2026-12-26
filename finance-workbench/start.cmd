@echo off
rem Double-click to start. Opens http://127.0.0.1:4173/ in the browser. Close this window to stop.
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required. Get the LTS version from https://nodejs.org/ and run this again.
  pause
  exit /b 1
)
start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start http://127.0.0.1:4173/"
node server.mjs
pause
