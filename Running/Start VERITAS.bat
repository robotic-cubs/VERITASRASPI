@echo off
setlocal EnableExtensions
title Start VERITAS

set "ROOT=%~dp0..\"
set "RUN_DIR=%~dp0"
set "WEB_DIR=%ROOT%Website"
set "WEB_PORT=5173"
set "WEB_ALREADY_READY=0"
set "WEB_MARKER=VERITAS_PORTAL_REDESIGN_2026_11_28"

echo ============================================================
echo   VERITAS - one-click startup
echo   Step 1: camera, broker, and FastAPI
echo   Step 2: website and dashboard
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 goto :node_missing
where npm >nul 2>&1
if errorlevel 1 goto :npm_missing
if not exist "%WEB_DIR%\package.json" goto :web_missing

if not exist "%WEB_DIR%\node_modules\vite\bin\vite.js" (
  echo Preparing website packages...
  pushd "%WEB_DIR%"
  call npm ci
  if errorlevel 1 (
    popd
    goto :web_deps_failed
  )
  popd
)

echo Building the website so this launch uses the current portal files...
pushd "%WEB_DIR%"
call npm run build
if errorlevel 1 (
  popd
  goto :web_build_failed
)
popd

echo Starting the dual USB camera services before the website...
call "%RUN_DIR%Start Camera Services.bat" --auto
if errorlevel 1 goto :camera_failed

echo.
echo Camera, broker, and FastAPI launch requests completed.
echo Waiting briefly for the backend to start...
for /L %%I in (1,1,30) do (
  curl.exe --silent --fail http://127.0.0.1:8000/api/health >nul 2>&1
  if not errorlevel 1 goto :backend_ready
  timeout /t 1 /nobreak >nul
)
echo [!] FastAPI did not answer within 30 seconds.
echo     Starting the website anyway so you can see the dashboard.

:backend_ready
echo Checking the website port...
curl.exe --silent --fail http://127.0.0.1:5173/veritas-build-id.txt | findstr /x /c:"%WEB_MARKER%" >nul 2>&1
if not errorlevel 1 (
  set "WEB_ALREADY_READY=1"
  goto :website_wait
)

curl.exe --silent --fail http://127.0.0.1:5173/portal.html >nul 2>&1
if not errorlevel 1 set "WEB_PORT=5174"

echo Starting the VERITAS website on port %WEB_PORT%...
start "VERITAS Website" /D "%WEB_DIR%" cmd /k "npm run preview -- --host 127.0.0.1 --port %WEB_PORT% --strictPort"

echo Waiting for the website to become available...
for /L %%I in (1,1,30) do (
  curl.exe --silent --fail http://127.0.0.1:%WEB_PORT%/veritas-build-id.txt | findstr /x /c:"%WEB_MARKER%" >nul 2>&1
  if not errorlevel 1 goto :website_ready
  timeout /t 1 /nobreak >nul
)
echo [!] Updated website did not answer on port %WEB_PORT% within 30 seconds.
echo     Check the VERITAS Website window for an error.
goto :finish

:website_wait
echo The current VERITAS website is already running on port 5173.

:website_ready
echo Opening the VERITAS dashboard and driver portal...
start "" "http://localhost:%WEB_PORT%/admin.html#overview"
start "" "http://localhost:%WEB_PORT%/portal.html?page=app#/dashboard"
echo.
echo VERITAS is ready. Keep the service windows open.
echo The driver portal opens directly if you are signed in, or shows the existing login page.
echo Use the Admin menu to open Smart Traffic Signals.
goto :finish

:node_missing
echo [X] Node.js was not found. Install Node.js 22 LTS, then run this file again.
goto :error
:npm_missing
echo [X] npm was not found. Reinstall Node.js 22 LTS with npm enabled.
goto :error
:web_missing
echo [X] Website folder is missing: "%WEB_DIR%"
goto :error
:web_deps_failed
echo [X] Website dependencies could not be installed.
goto :error
:web_build_failed
echo [X] Website build failed. The website was not started.
goto :error
:camera_failed
echo [X] Camera/backend startup failed. The website was not started.
goto :error
:error
echo.
pause
exit /b 1

:finish
echo.
pause
exit /b 0
