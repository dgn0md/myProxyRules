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

node tools/download-rules.js .local/rules
node tools/native-check.js "$work/mihomo" .local/rules
