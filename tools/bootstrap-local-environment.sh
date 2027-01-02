#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"
NODE_VERSION=$(cat "$ROOT/.node-version")
NPM_VERSION=$(cat "$ROOT/.npm-version")
if [ "$NODE_VERSION" != "26.15.1" ]; then
  echo "Node 版本没有对应的锁定摘要，请更新 bootstrap-local-environment.sh。" >&2
  exit 1
fi
SYSTEM=$(uname -s)
ARCH=$(uname -m)

case "$SYSTEM:$ARCH" in
  Darwin:arm64)
    PLATFORM=darwin-arm64
    NODE_ARCHIVE="node-v$NODE_VERSION-darwin-arm64.tar.xz"
    NODE_SHA256=6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20
    ;;
  Darwin:x86_64)
    PLATFORM=darwin-x64
    NODE_ARCHIVE="node-v$NODE_VERSION-darwin-x64.tar.xz"
    NODE_SHA256=ebe87985d5839d0a8e44eadaab59b7beb8c06e5f76edd492c3f00c4859311fc9
    ;;
  Linux:x86_64)
    PLATFORM=linux-x64
    NODE_ARCHIVE="node-v$NODE_VERSION-linux-x64.tar.xz"
    NODE_SHA256=382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae
    ;;
  *)
    echo "本地工具链暂不支持 $SYSTEM/$ARCH" >&2
    exit 1
    ;;
esac

LOCAL="$ROOT/.local"
TOOLCHAIN="$LOCAL/toolchain"
DOWNLOADS="$TOOLCHAIN/downloads"
NODE_DIR="$TOOLCHAIN/node-v$NODE_VERSION-$PLATFORM"
NODE_BIN="$NODE_DIR/bin/node"
NODE_URL="https://nodejs.org/dist/v$NODE_VERSION/$NODE_ARCHIVE"
NODE_MIRROR_URL="https://mirrors.huaweicloud.com/nodejs/$NODE_VERSION/$NODE_ARCHIVE"
NODE_TARBALL="$DOWNLOADS/$NODE_ARCHIVE"
BUNDLED_NPM_CLI="$NODE_DIR/lib/node_modules/npm/bin/npm-cli.js"
NPM_PREFIX="$TOOLCHAIN/npm/$PLATFORM"
NPM_CLI="$NPM_PREFIX/node_modules/npm/bin/npm-cli.js"
LOCAL_HOME="$LOCAL/home/$PLATFORM"
LOCAL_TMP="$LOCAL/tmp/$PLATFORM"
for link_path in "$LOCAL" "$ROOT/node_modules" "$TOOLCHAIN" "$DOWNLOADS" "$NPM_PREFIX" "$LOCAL_HOME" "$LOCAL_TMP"; do
  if [ -L "$link_path" ]; then
    echo "拒绝使用工作区外部链接：$link_path" >&2
    exit 1
  fi
done
mkdir -p "$DOWNLOADS" "$LOCAL/npm-cache/$PLATFORM" "$LOCAL_HOME" "$LOCAL_TMP" "$NPM_PREFIX/etc"

# Keep npm configuration, its cache, HOME-based tool caches, and temp files
# inside the repository so deleting this directory removes the whole toolchain.
export HOME="$LOCAL_HOME"
export TMPDIR="$LOCAL_TMP"
unset NPM_CONFIG_USERCONFIG NPM_CONFIG_GLOBALCONFIG NPM_CONFIG_CACHE NPM_CONFIG_GLOBAL NPM_CONFIG_PREFIX NPM_CONFIG_REGISTRY
unset npm_config_userconfig npm_config_globalconfig npm_config_cache npm_config_global npm_config_prefix npm_config_registry
export npm_config_userconfig="$ROOT/.npmrc"
export npm_config_globalconfig="$NPM_PREFIX/etc/npmrc"
export npm_config_cache="$LOCAL/npm-cache/$PLATFORM"
export npm_config_global=false
export npm_config_registry=https://registry.npmjs.org/
export NODE_USE_ENV_PROXY=1
unset NODE_PATH NODE_OPTIONS

hash_file() {
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    echo "需要系统自带的 shasum 或 sha256sum 来校验官方 Node 归档" >&2
    exit 1
  fi
}

# Extract only an archive matching the official checksum, irrespective of the download host.
if [ ! -x "$NODE_BIN" ] || [ "$("$NODE_BIN" --version 2>/dev/null || true)" != "v$NODE_VERSION" ]; then
  if [ ! -f "$NODE_TARBALL" ]; then
    NODE_TARBALL_PART="$NODE_TARBALL.part"
    rm -f "$NODE_TARBALL_PART"
    echo "从 Node.js 官方地址下载 v$NODE_VERSION ..."
    if curl -fL --retry 3 --connect-timeout 15 "$NODE_URL" -o "$NODE_TARBALL_PART"; then
      mv "$NODE_TARBALL_PART" "$NODE_TARBALL"
    else
      rm -f "$NODE_TARBALL_PART"
      echo "官方地址不可用，改用华为云 Node.js 镜像 ..."
      curl -fL --retry 3 --connect-timeout 15 "$NODE_MIRROR_URL" -o "$NODE_TARBALL_PART"
      mv "$NODE_TARBALL_PART" "$NODE_TARBALL"
    fi
  fi
  ACTUAL_SHA256=$(hash_file "$NODE_TARBALL")
  if [ "$ACTUAL_SHA256" != "$NODE_SHA256" ]; then
    rm -f "$NODE_TARBALL"
    echo "Node 归档 SHA-256 不匹配：$ACTUAL_SHA256" >&2
    exit 1
  fi
  EXTRACT_DIR="$TOOLCHAIN/extract-$$"
  rm -rf "$EXTRACT_DIR"
  trap 'rm -rf "$EXTRACT_DIR"' EXIT
  mkdir -p "$EXTRACT_DIR"
  tar -xf "$NODE_TARBALL" -C "$EXTRACT_DIR"
  BACKUP_DIR="$NODE_DIR.prev-$$"
  rm -rf "$BACKUP_DIR"
  if [ -d "$NODE_DIR" ]; then
    mv "$NODE_DIR" "$BACKUP_DIR"
  fi
  if mv "$EXTRACT_DIR/node-v$NODE_VERSION-$PLATFORM" "$NODE_DIR"; then
    rm -rf "$BACKUP_DIR"
  else
    [ -d "$BACKUP_DIR" ] && mv "$BACKUP_DIR" "$NODE_DIR"
    exit 1
  fi
  rmdir "$EXTRACT_DIR"
  trap - EXIT
fi

if [ "$("$NODE_BIN" --version)" != "v$NODE_VERSION" ]; then
  echo "本地 Node 版本校验失败" >&2
  exit 1
fi

BUNDLED_NPM_VERSION=$("$NODE_BIN" "$BUNDLED_NPM_CLI" --version)
LOCAL_NPM_VERSION=$("$NODE_BIN" "$NPM_CLI" --version 2>/dev/null || true)
if [ "$LOCAL_NPM_VERSION" != "$NPM_VERSION" ]; then
  echo "在项目本地安装 npm@${NPM_VERSION}（引导 npm ${BUNDLED_NPM_VERSION}）..."
  PATH="$NODE_DIR/bin:$PATH" "$NODE_BIN" "$BUNDLED_NPM_CLI" install \
    --prefix "$NPM_PREFIX" "npm@$NPM_VERSION" --save-exact \
    --ignore-scripts --no-audit --no-fund --cache "$LOCAL/npm-cache/$PLATFORM" \
    --userconfig "$ROOT/.npmrc" --globalconfig "$NPM_PREFIX/etc/npmrc"
fi

if [ "$("$NODE_BIN" "$NPM_CLI" --version)" != "$NPM_VERSION" ]; then
  echo "本地 npm 版本校验失败" >&2
  exit 1
fi

echo "使用项目隔离的 Node v$NODE_VERSION 和 npm v$NPM_VERSION"
"$ROOT/tools/npmw" --install-platform-deps
# native:setup completes Mihomo/sing-box/rules verification and automatically prunes stale .local versions/leftovers.
"$ROOT/tools/npmw" run native:setup
echo "项目本地环境就绪；后续命令使用 ./tools/npmw，不调用系统 Node/npm。"
