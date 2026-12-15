@echo off
setlocal
title VyaparDesk - Read-only compatibility check
echo This checks compatibility only. It installs nothing and requests no passwords.
echo.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Test-VyaparDeskHost.ps1"
set "checkResult=%ERRORLEVEL%"
echo.
if "%checkResult%"=="0" echo Inventory complete. Installation and customer readiness are NOT verified.
if "%checkResult%"=="2" echo Review required. Nothing has been installed or changed.
if not "%checkResult%"=="0" if not "%checkResult%"=="2" echo The check could not finish. Do not run any installation yet.
echo You can photograph this window or select and copy its text for support.
pause
exit /b %checkResult%
