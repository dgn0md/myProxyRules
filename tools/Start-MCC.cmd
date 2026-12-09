@echo off
setlocal
rem Remove old interrupted downloads without touching a concurrent setup.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$cutoff=[DateTime]::UtcNow.AddHours(-24); Get-ChildItem -LiteralPath $env:TEMP -Filter 'myProxyRules-MCC-*.ps1' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^myProxyRules-MCC-[0-9]+-[0-9]+\.ps1$' -and $_.LastWriteTimeUtc -lt $cutoff } | Remove-Item -Force -ErrorAction SilentlyContinue"
rem Prefer the collector beside this launcher. A standalone download uses a temporary copy.
set "MCC_SCRIPT=%~dp0collect-mcc-ip.ps1"
if exist "%MCC_SCRIPT%" goto run

:tempname
set "MCC_TEMP_FILE=%TEMP%\myProxyRules-MCC-%RANDOM%-%RANDOM%.ps1"
if exist "%MCC_TEMP_FILE%" goto tempname
echo Downloading the MCC setup script...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/tools/collect-mcc-ip.ps1' -OutFile $env:MCC_TEMP_FILE"
if errorlevel 1 goto failed
set "MCC_SCRIPT=%MCC_TEMP_FILE%"

:run
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%MCC_SCRIPT%"
set "MCC_RESULT=%ERRORLEVEL%"
goto cleanup

:failed
echo [MCC-E001] Download failed. Check your network and try again.
set "MCC_RESULT=1"

:cleanup
if defined MCC_TEMP_FILE if exist "%MCC_TEMP_FILE%" del /q "%MCC_TEMP_FILE%"
echo.
echo Press any key to close this window.
pause >nul
exit /b %MCC_RESULT%
