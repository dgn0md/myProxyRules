@echo off
if not defined MYPROXY_NODE_BIN (
  echo 请先运行 tools\Start-Workbench.cmd 初始化本地环境。
  exit /b 1
)
"%MYPROXY_NODE_BIN%" %*
