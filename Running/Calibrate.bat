@echo off
setlocal EnableExtensions
 title VERITAS Camera Calibration
set "RUN_DIR=%~dp0"

echo ============================================================
echo   VERITAS - camera calibration
echo ============================================================
echo.
echo The TOPDOWN and FOOT cameras each need their own .npy warp file.
echo TOPDOWN is the main camera for violation and pedestrian tracking.
echo FOOT is calibrated to the same road reference to assist matching.
echo.
echo Keep the reference intersection image visible while clicking landmarks.
echo Pick at least four road-surface points spread across the view.
echo.
choice /c 123 /n /m "1 = TOPDOWN only, 2 = FOOT only, 3 = calibrate both: "
if errorlevel 3 goto :both
if errorlevel 2 goto :foot
call "%RUN_DIR%Start Camera Services.bat" --calibrate-topdown
exit /b %errorlevel%

:foot
call "%RUN_DIR%Start Camera Services.bat" --calibrate-foot
exit /b %errorlevel%

:both
call "%RUN_DIR%Start Camera Services.bat" --calibrate-topdown
if errorlevel 1 exit /b 1
call "%RUN_DIR%Start Camera Services.bat" --calibrate-foot
exit /b %errorlevel%
