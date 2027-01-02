@echo off
if not defined MYPROXY_NPM_CLI (
  echo Run tools\Start-Workbench.cmd first to initialize the local environment.
  exit /b 1
)
call "%~dp0nodew.cmd" "%MYPROXY_NPM_CLI%" %*
