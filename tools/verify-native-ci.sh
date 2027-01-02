#!/bin/sh
set -eu

repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$repo"
mkdir -p .local/tmp
work=$(mktemp -d "$repo/.local/tmp/mihomo-ci.XXXXXX")
trap 'rm -rf "$work"' EXIT
export TMPDIR="$work"

# GitHub Actions has already installed the locked Node version and npm dependencies.
# Verify the archive before extracting it. All jobs exercise the same snapshot and loopback checks.
archive_spec=$(node -e '
  const { release, platforms } = require("./tools/mihomo.lock.json");
  const { archive, sha256 } = platforms["linux-x64"];
  console.log(release + "/" + archive + " " + sha256);
')
read -r url digest <<EOF_SPEC
$archive_spec
EOF_SPEC
curl -fsSL --retry 3 "$url" -o "$work/mihomo.gz"
printf '%s  %s\n' "$digest" "$work/mihomo.gz" | sha256sum -c -
gzip -d "$work/mihomo.gz"
chmod +x "$work/mihomo"

node tools/download-rules.js .local/rules/linux-x64
node tools/native-check.js "$work/mihomo" .local/rules/linux-x64

sb_spec=$(node -e '
  const { release, platforms } = require("./tools/sing-box.lock.json");
  const { archive, sha256 } = platforms["linux-x64"];
  console.log(release + "/" + archive + " " + sha256 + " " + archive.replace(/\.tar\.gz$/, ""));
')
read -r sb_url sb_digest sb_dir <<EOF_SB
$sb_spec
EOF_SB
curl -fsSL --retry 3 "$sb_url" -o "$work/sing-box.tar.gz"
printf '%s  %s\n' "$sb_digest" "$work/sing-box.tar.gz" | sha256sum -c -
tar -xzf "$work/sing-box.tar.gz" -C "$work" "$sb_dir/sing-box"
chmod +x "$work/$sb_dir/sing-box"

node -e 'require("./tools/compile-srs").compileAll({ check: true, singBoxBin: process.argv[1] }).catch((err) => { console.error(err.message); process.exitCode = 1; })' "$work/$sb_dir/sing-box"
node tools/singbox-native-check.js "$work/$sb_dir/sing-box"
