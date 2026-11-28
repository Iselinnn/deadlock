@echo off
chcp 65001 >nul
if not exist "%~dp0uninstall.ps1" goto missing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uninstall.ps1" %*
set "EFIR_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %EFIR_EXIT%

:missing
echo uninstall.ps1 was not found next to uninstall.bat.
echo Unpack the whole archive into a folder and run uninstall.bat from there.
echo.
pause
exit /b 2
