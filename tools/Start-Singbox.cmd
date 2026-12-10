@echo off
cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-singbox-windows.ps1"
if errorlevel 1 pause
