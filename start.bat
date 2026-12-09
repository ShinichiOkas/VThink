@echo off
setlocal EnableExtensions
rem Start VThink: the local host server (server\main.js) with the portable Node,
rem then the default browser opens the sheet.
rem   start.bat [sheet] [--port 5170] [--data-dir <dir>] [--no-open]
cd /d "%~dp0"

if not exist "server\main.js" (
  echo ERROR: server\main.js not found.
  exit /b 1
)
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
