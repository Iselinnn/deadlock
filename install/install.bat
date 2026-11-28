@echo off
chcp 65001 >nul
if not exist "%~dp0install.ps1" goto missing
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "EFIR_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %EFIR_EXIT%

:missing
echo install.ps1 was not found next to install.bat.
echo Unpack the whole archive into a folder and run install.bat from there.
echo.
pause
exit /b 2
