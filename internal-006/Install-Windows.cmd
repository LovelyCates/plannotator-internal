@echo off
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%~dp0install.ps1" -ReleaseDir "%~dp0."
set "result=%errorlevel%"
pause
exit /b %result%
