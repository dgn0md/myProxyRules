@echo off
if not defined MYPROXY_NODE_BIN (
  echo Run tools\Start-Workbench.cmd first to initialize the local environment.
  exit /b 1
)
"%MYPROXY_NODE_BIN%" %*
