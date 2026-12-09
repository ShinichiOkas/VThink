@echo off
setlocal EnableExtensions
rem Start VThink.
rem   Stage 1 (now): opens web\index.html in the default browser (no server).
rem   Stage 2+: when server\main.js exists, starts the local host server with Node.
cd /d "%~dp0"

if exist "server\main.js" (
  if not exist "%~dp0.tools\node\node.exe" (
    echo ERROR: Node.js not found in .tools\node. Run install.bat first.
    exit /b 1
  )
  set "PATH=%~dp0.tools\node;%PATH%"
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
