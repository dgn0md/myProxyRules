#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"
if ! ./tools/nodew -e "require.resolve('yaml')" >/dev/null 2>&1 || ! ./tools/npmw --version >/dev/null 2>&1; then
  echo '首次启动：正在安装项目本地环境，可能需要几分钟。'
  ./tools/bootstrap-local-environment.sh
fi
echo '请在浏览器打开 http://127.0.0.1:18847/，完成配置后下载导入。'
exec ./tools/nodew tools/singbox-workbench.js
