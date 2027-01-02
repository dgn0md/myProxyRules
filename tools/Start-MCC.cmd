@echo off
setlocal
rem Remove old interrupted downloads without touching a concurrent setup.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$cutoff=[DateTime]::UtcNow.AddHours(-24); Get-ChildItem -LiteralPath $env:TEMP -Filter 'myProxyRules-MCC-*.ps1' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^myProxyRules-MCC-[0-9A-Za-z._-]+.ps1$' -and $_.LastWriteTimeUtc -lt $cutoff } | Remove-Item -Force -ErrorAction SilentlyContinue"
rem Prefer the collector beside this launcher. A standalone download verifies SHA-256 against the pinned script digest.
set "MCC_SCRIPT=%~dp0collect-mcc-ip.ps1"
if exist "%MCC_SCRIPT%" goto run

set "MCC_EXPECTED_SHA256=a04d755ca858714f3d91ff6766c2d4c309d9712f1e19d05fcf8a195dd17741e4"
echo Downloading, verifying, and running the MCC setup script...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::SecurityProtocol; $dir=Join-Path $env:TEMP ('myProxyRules-MCC-' + [Guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $dir | Out-Null; $path=Join-Path $dir 'collect-mcc-ip.ps1'; try { Invoke-WebRequest -TimeoutSec 60 -UseBasicParsing -Uri 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/tools/collect-mcc-ip.ps1' -OutFile $path; $actual=(Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant(); if ($actual -ne $env:MCC_EXPECTED_SHA256) { throw 'SHA-256 mismatch: ' + $actual }; & $path; exit $LASTEXITCODE } finally { Remove-Item -Recurse -Force -LiteralPath $dir -ErrorAction SilentlyContinue }"
set "MCC_RESULT=%ERRORLEVEL%"
goto done

:run
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%MCC_SCRIPT%"
set "MCC_RESULT=%ERRORLEVEL%"

:done
if not "%MCC_RESULT%"=="0" echo [MCC-E001] MCC launcher failed. Check your network or download the latest Start-MCC.cmd.
echo.
echo Press any key to close this window.
pause >nul
exit /b %MCC_RESULT%
