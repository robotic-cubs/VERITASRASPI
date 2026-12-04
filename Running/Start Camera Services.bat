@echo off
setlocal EnableExtensions EnableDelayedExpansion
title VERITAS Dual Camera Start

rem Starts the supplied FOOT + TOPDOWN CLI pair, the supplied broker,
rem the existing FastAPI WebSocket relay, and the existing best.pt model.
set "ROOT=%~dp0..\"
set "API_DIR=%ROOT%Server & Connections\API"
set "BRIDGE_DIR=%ROOT%Server & Connections\Camera Bridge"
set "AI_DIR=%ROOT%AI & Camera System"
set "MODEL=%AI_DIR%\models\best.pt"
set "VENV_ROOT=%USERPROFILE%\.veritas-venvs"
set "API_VENV=%VENV_ROOT%\api"
set "CAMERA_VENV=%VENV_ROOT%\camera"
if not defined API_PYTHON set "API_PYTHON=%API_VENV%\Scripts\python.exe"
if not defined CAMERA_PYTHON set "CAMERA_PYTHON=%CAMERA_VENV%\Scripts\python.exe"
set "PY_LAUNCHER=python"
set "VERITAS_CAMERA_FPS=60"
rem USB camera indexes; override with VERITAS_FOOT_CAMERA / VERITAS_TOPDOWN_CAMERA.
if not defined VERITAS_FOOT_CAMERA set "VERITAS_FOOT_CAMERA=0"
if not defined VERITAS_TOPDOWN_CAMERA set "VERITAS_TOPDOWN_CAMERA=1"
set "MISSING=0"
set "AUTO_MODE=0"
set "CALIBRATE_MODE=0"
if /i "%~1"=="--auto" set "AUTO_MODE=1"
if /i "%~1"=="--calibrate-topdown" set "CALIBRATE_MODE=TOPDOWN"
if /i "%~1"=="--calibrate-foot" set "CALIBRATE_MODE=FOOT"

if /i "%~1"=="--run-api" goto :run_api
if /i "%~1"=="--run-broker" goto :run_broker
if /i "%~1"=="--run-foot" goto :run_foot
if /i "%~1"=="--run-topdown" goto :run_topdown

echo ============================================================
echo   VERITAS - dual camera + best.pt
echo   Camera 1 = FOOT USB     ^(device !VERITAS_FOOT_CAMERA!^)
echo   Camera 2 = PC camera  ^(device !VERITAS_TOPDOWN_CAMERA!^)
echo ============================================================
echo.

call :check_file "%BRIDGE_DIR%\requirements.txt" "Camera requirements"
call :check_file "%BRIDGE_DIR%\veritascli.py" "supplied veritascli.py"
call :check_file "%BRIDGE_DIR%\utils.py" "utils.py required by veritascli.py"
call :check_file "%BRIDGE_DIR%\Leanbot.py" "Leanbot.py required by veritascli.py"
call :check_file "%BRIDGE_DIR%\Zone.py" "Zone.py required by veritascli.py"
call :check_file "%BRIDGE_DIR%\Enums.py" "Enums.py required by the supplied code"
if "%CALIBRATE_MODE%"=="0" (
  call :check_file "%API_DIR%\requirements.txt" "FastAPI requirements"
  call :check_file "%BRIDGE_DIR%\veritasbroker.py" "supplied veritasbroker.py"
  call :check_file "%AI_DIR%\models\best.pt" "AI folder\models\best.pt"
  call :check_file "%AI_DIR%\road_zones\test.json" "AI folder\road_zones\test.json"
  call :check_file "%AI_DIR%\warps2\foot.npy" "AI folder\warps2\foot.npy"
  call :check_file "%AI_DIR%\warps2\topdown.npy" "AI folder\warps2\topdown.npy"
  call :check_file "%BRIDGE_DIR%\traffic_output.py" "traffic_output.py required by veritasbroker.py"
  call :check_file "%BRIDGE_DIR%\traffic_checkers.json" "Jacob road signal configuration"
) else (
  call :check_file "%AI_DIR%\assets\calibration_reference.png" "AI calibration reference image"
)
if "%MISSING%"=="1" (
  echo.
  echo [X] Dual-camera startup is blocked by missing files listed above.
  echo     The older single-camera process was not started.
  if "%AUTO_MODE%"=="0" pause
  exit /b 1
)

where py >nul 2>&1
if not errorlevel 1 (
  set "PY_LAUNCHER=py -3"
) else (
  where python >nul 2>&1
  if errorlevel 1 (
    echo [X] Python 3 was not found.
    if "%AUTO_MODE%"=="0" pause
    exit /b 1
  )
)

if not "%CALIBRATE_MODE%"=="0" goto :camera_environment
if not exist "!API_PYTHON!" (
  echo Creating FastAPI environment...
  set "API_VENV_LOG=%ROOT%.veritas-api-venv.log"
  %PY_LAUNCHER% -m venv "%API_VENV%" >"!API_VENV_LOG!" 2>&1
  if errorlevel 1 (
    type "!API_VENV_LOG!"
    goto :failed
  )
  call :resolve_venv "!API_VENV_LOG!" API_PYTHON "%API_VENV%\Scripts\python.exe"
  del /q "!API_VENV_LOG!" >nul 2>&1
)
if not exist "!API_PYTHON!" (
  echo [X] FastAPI Python environment was not found at "!API_PYTHON!".
  echo     If Python reports a redirected environment, install Python from python.org and retry.
  goto :failed
)

:camera_environment
if not exist "!CAMERA_PYTHON!" (
  echo Creating dual-camera environment...
  set "CAMERA_VENV_LOG=%ROOT%.veritas-camera-venv.log"
  %PY_LAUNCHER% -m venv "%CAMERA_VENV%" >"!CAMERA_VENV_LOG!" 2>&1
  if errorlevel 1 (
    type "!CAMERA_VENV_LOG!"
    goto :failed
  )
  call :resolve_venv "!CAMERA_VENV_LOG!" CAMERA_PYTHON "%CAMERA_VENV%\Scripts\python.exe"
  del /q "!CAMERA_VENV_LOG!" >nul 2>&1
)

rem Create local-only secrets on first run. Camera workers read the same API .env.
if "%CALIBRATE_MODE%"=="0" if not exist "%API_DIR%\.env" (
  echo Creating local FastAPI configuration...
  "!API_PYTHON!" -c "from pathlib import Path; import secrets; p=Path(r'%API_DIR%\.env'); p.write_text('INGEST_KEY='+secrets.token_urlsafe(32)+'\n', encoding='utf-8')"
  if errorlevel 1 (
    echo [X] Could not create the local FastAPI configuration.
    goto :failed
  )
)
if not exist "!CAMERA_PYTHON!" (
  echo [X] Camera Python environment was not found at "!CAMERA_PYTHON!".
  echo     If Python reports a redirected environment, install Python from python.org and retry.
  goto :failed
)

echo Installing/checking FastAPI dependencies...
if "%CALIBRATE_MODE%"=="0" (
  "!API_PYTHON!" -m pip install -q -r "%API_DIR%\requirements.txt" || goto :failed
)
echo Installing/checking camera and model dependencies...
"!CAMERA_PYTHON!" -m pip install -q -r "%BRIDGE_DIR%\requirements.txt" || goto :failed

if not "%CALIBRATE_MODE%"=="0" goto :run_calibration

echo.
echo Starting the broker, FastAPI relay, and both camera workers...
start "VERITAS Broker" cmd /k ""%~f0" --run-broker"
timeout /t 2 /nobreak >nul
start "VERITAS FastAPI Relay" cmd /k ""%~f0" --run-api"
timeout /t 2 /nobreak >nul
start "VERITAS Camera 1 - FOOT (device !VERITAS_FOOT_CAMERA!)" cmd /k ""%~f0" --run-foot"
start "VERITAS Camera 2 - PC camera (device !VERITAS_TOPDOWN_CAMERA!)" cmd /k ""%~f0" --run-topdown"
echo.
echo Both camera feeds publish through FastAPI /ws to the dashboard.
echo Open the dashboard and choose Live AI Monitoring.
echo Keep the broker, API, and two camera windows open.
if "%AUTO_MODE%"=="0" pause
exit /b 0

:check_file
if not exist "%~1" (
  echo [MISSING] %~2
  set "MISSING=1"
)
exit /b 0

:resolve_venv
set "RESOLVED_PYTHON=%~3"
set "ACTUAL_LOCATION_LINE="
for /f "usebackq delims=" %%L in (`findstr /c:"Actual location:" "%~1"`) do set "ACTUAL_LOCATION_LINE=%%L"
if defined ACTUAL_LOCATION_LINE (
  set "ACTUAL_LOCATION_LINE=!ACTUAL_LOCATION_LINE:*Actual location:=!"
  for /f "tokens=*" %%P in ("!ACTUAL_LOCATION_LINE!") do set "ACTUAL_LOCATION_LINE=%%P"
  for %%P in (!ACTUAL_LOCATION_LINE!) do set "RESOLVED_PYTHON=%%~P"
  echo Using Python's redirected environment: !RESOLVED_PYTHON!
)
set "%~2=!RESOLVED_PYTHON!"
exit /b 0

:failed
echo.
echo [X] Startup stopped. Review the error above.
if "%AUTO_MODE%"=="0" pause
exit /b 1

:run_api
title VERITAS FastAPI Relay
cd /d "%API_DIR%"
"%API_PYTHON%" -m uvicorn main:app --host 127.0.0.1 --port 8000
exit /b %errorlevel%

:run_broker
title VERITAS Dual Camera Broker
set "VERITAS_GPIO=0"
cd /d "%BRIDGE_DIR%"
"%CAMERA_PYTHON%" veritasbroker.py
exit /b %errorlevel%

:run_foot
title VERITAS Camera 1 - FOOT
cd /d "%AI_DIR%"
"%CAMERA_PYTHON%" "%BRIDGE_DIR%\veritascli.py" run -cd !VERITAS_FOOT_CAMERA! -rs ".\road_zones\test.json" -wm ".\warps2\foot.npy" -m ".\models\best.pt" --camera_type FOOT
exit /b %errorlevel%

:run_topdown
title VERITAS Camera 2 - PC camera
cd /d "%AI_DIR%"
"%CAMERA_PYTHON%" "%BRIDGE_DIR%\veritascli.py" run -cd !VERITAS_TOPDOWN_CAMERA! -rs ".\road_zones\test.json" -wm ".\warps2\topdown.npy" -m ".\models\best.pt" --camera_type TOPDOWN
exit /b %errorlevel%

:run_calibration
title VERITAS Camera Calibration
cd /d "%AI_DIR%"
if /i "%CALIBRATE_MODE%"=="FOOT" (
  echo Calibrating FOOT camera device !VERITAS_FOOT_CAMERA! to warps2\foot.npy...
  "!CAMERA_PYTHON!" "%BRIDGE_DIR%\veritascli.py" calibrate -cd !VERITAS_FOOT_CAMERA! -o ".\warps2\foot.npy" -s ".\assets\calibration_reference.png" --camera_type FOOT
) else (
  echo Calibrating TOPDOWN camera device !VERITAS_TOPDOWN_CAMERA! to warps2\topdown.npy...
  "!CAMERA_PYTHON!" "%BRIDGE_DIR%\veritascli.py" calibrate -cd !VERITAS_TOPDOWN_CAMERA! -o ".\warps2\topdown.npy" -s ".\assets\calibration_reference.png" --camera_type TOPDOWN
)
if errorlevel 1 goto :failed
echo.
echo Calibration saved. Run Calibrate.bat again for the other camera, or start VERITAS.
if "%AUTO_MODE%"=="0" pause
exit /b 0
