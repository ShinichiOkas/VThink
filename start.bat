@echo off
setlocal EnableExtensions
rem Start VThink.
rem   Stage 1 (now): opens web\index.html in the default browser (no server).
rem   Stage 2+: when server\main.js exists, starts the local host server with Node.
cd /d "%~dp0"

if exist "server\main.js" (
  where node >nul 2>nul || (
    if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
  )
  where node >nul 2>nul || (
    echo ERROR: Node.js not found. Run install.bat first.
    exit /b 1
  )
  if not exist "node_modules" (
    echo ERROR: node_modules missing. Run install.bat first.
    exit /b 1
  )
  node server\main.js %*
  exit /b %ERRORLEVEL%
)

if not exist "web\index.html" (
  echo ERROR: web\index.html not found.
  exit /b 1
)
start "" "%~dp0web\index.html"
exit /b 0
