@echo off
if not defined MYPROXY_NPM_CLI (
  echo 请先运行 tools\Start-Workbench.cmd 初始化本地环境。
  exit /b 1
)
call "%~dp0nodew.cmd" "%MYPROXY_NPM_CLI%" %*
