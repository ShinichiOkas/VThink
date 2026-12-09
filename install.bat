@echo off
setlocal EnableExtensions
rem VThink environment setup. Run after clone and after every git pull.
rem   - Python venv (.venv) for the E2E tests (Playwright + Chromium)
rem   - Node.js dependencies (npm ci / npm install) when package.json exists
cd /d "%~dp0"

set "VENV=%~dp0.venv"
set "VPY=%VENV%\Scripts\python.exe"

echo [1/6] Checking Python...
set "SYSPY="
where py >nul 2>nul && (py -3.12 -c "import sys" >nul 2>nul && set "SYSPY=py -3.12")
if not defined SYSPY (
  where python >nul 2>nul && set "SYSPY=python"
)
if not defined SYSPY (
  echo ERROR: Python 3 not found. Install Python 3.12 and re-run.
  exit /b 1
)
%SYSPY% -c "import sys; assert sys.version_info >= (3,10), sys.version" || (
  echo ERROR: Python 3.10+ required.
  exit /b 1
)

echo [2/6] Creating .venv if missing...
if not exist "%VPY%" (
  %SYSPY% -m venv "%VENV%" || (
    echo ERROR: failed to create .venv
    exit /b 1
  )
)
rem Remove leftovers from interrupted pip runs
if exist "%VENV%\Lib\site-packages" (
  for /d %%D in ("%VENV%\Lib\site-packages\~*") do rd /s /q "%%D" 2>nul
  del /q "%VENV%\Lib\site-packages\*.deleteme" 2>nul
)

echo [3/6] Installing Python dependencies into .venv...
"%VPY%" -m pip install --upgrade pip >nul || (
  echo ERROR: pip upgrade failed
  exit /b 1
)
"%VPY%" -m pip install -r requirements-dev.txt || (
  echo ERROR: pip install -r requirements-dev.txt failed
  exit /b 1
)

echo [4/6] Installing Playwright Chromium...
"%VPY%" -m playwright install chromium || (
  echo ERROR: playwright install chromium failed
  exit /b 1
)

echo [5/6] Fetching portable Node.js into .tools\node and installing npm dependencies...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\get-node.ps1" || (
  echo ERROR: failed to fetch portable Node.js
  exit /b 1
)
set "PATH=%~dp0.tools\node;%PATH%"
for /f "delims=" %%V in ('node --version') do echo     using node %%V from .tools\node
if exist package.json (
  if exist package-lock.json (
    call npm ci || (
      echo ERROR: npm ci failed
      exit /b 1
    )
  ) else (
    call npm install || (
      echo ERROR: npm install failed
      exit /b 1
    )
  )
) else (
  echo     no package.json yet - skipping npm
)

echo [6/6] Self-check...
"%VPY%" -c "import sys, os, playwright; exp=os.path.normcase(os.path.abspath(r'%VENV%')); assert os.path.normcase(sys.prefix)==exp, ('venv mismatch', sys.prefix, exp); print('    python', sys.version.split()[0], 'in', sys.prefix); print('    playwright from', os.path.dirname(playwright.__file__))" || (
  echo ERROR: self-check failed
  exit /b 1
)
if exist package.json (
  node -e "require('yjs');require('ws');require('y-protocols/sync');require('y-protocols/awareness');var r=require('esbuild').buildSync({entryPoints:['server/vendor-entry.js'],bundle:true,format:'iife',write:false,logLevel:'silent'});console.log('    node deps ok, client bundle', r.outputFiles[0].contents.length, 'bytes')" || (
    echo ERROR: node self-check failed ^(server dependencies or client bundle^)
    exit /b 1
  )
)

echo.
echo OK: environment is ready.
echo     Start: start.bat
echo     Tests: .venv\Scripts\python tests\e2e\stage2_sync.py  and  tests\e2e\stage1_smoke.py
exit /b 0
