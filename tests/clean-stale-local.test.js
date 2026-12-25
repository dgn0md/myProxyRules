'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanStaleLocal, collectStaleTargets } = require('../tools/clean-stale-local');

function write(filePath, content = 'x') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-'));
  write(path.join(root, '.node-version'), '26.15.1\n');
  write(
    path.join(root, 'tools', 'mihomo.lock.json'),
    JSON.stringify({
      version: '1.19.35',
      platforms: {
        'darwin-arm64': { archive: 'mihomo-darwin-arm64-v1.19.35.gz' },
        'darwin-x64': { archive: 'mihomo-darwin-amd64-compatible-v1.19.35.gz' },
        'linux-x64': { archive: 'mihomo-linux-amd64-compatible-v1.19.35.gz' },
        'win32-x64': { archive: 'mihomo-windows-amd64-compatible-v1.19.35.zip' },
      },
    }),
  );
  write(
    path.join(root, 'tools', 'sing-box.lock.json'),
    JSON.stringify({
      version: '1.14.10',
      platforms: {
        'darwin-arm64': { archive: 'sing-box-1.14.10-darwin-arm64.tar.gz' },
        'darwin-x64': { archive: 'sing-box-1.14.10-darwin-amd64.tar.gz' },
        'linux-x64': { archive: 'sing-box-1.14.10-linux-amd64.tar.gz' },
        'win32-x64': { archive: 'sing-box-1.14.10-windows-amd64.zip' },
      },
    }),
  );

  // Current multi-platform files that must be kept
  write(path.join(root, '.local', 'toolchain', 'node-v26.15.1-darwin-arm64', 'bin', 'node'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'node-v26.15.1-darwin-x64', 'bin', 'node'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'node-v26.15.1-linux-x64', 'bin', 'node'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'node-v26.15.1-win-x64', 'node.exe'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v26.15.1-darwin-arm64.tar.xz'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v26.15.1-linux-x64.tar.xz'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v26.15.1-win-x64.zip'), 'ok');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v24.19.0-win-x64.zip.part'), 'partial');
  write(path.join(root, '.local', 'toolchain', 'npm', 'win32-x64', 'package.json'), '{}');
  write(path.join(root, '.local', 'toolchain', 'npm', 'darwin-arm64', 'node_modules', 'npm', 'package.json'), '{}');
  write(path.join(root, '.local', 'native', 'mihomo', 'v1.19.35', 'darwin-arm64', 'mihomo'), 'ok');
  write(path.join(root, '.local', 'native', 'mihomo', 'v1.19.35', 'linux-x64', 'mihomo'), 'ok');
  write(path.join(root, '.local', 'native', 'sing-box', 'v1.14.10', 'darwin-arm64', 'sing-box'), 'ok');
  write(path.join(root, '.local', 'native', 'sing-box', 'v1.14.10', 'win32-x64', 'sing-box.exe'), 'ok');
  write(path.join(root, '.local', 'native', 'downloads', 'darwin-arm64', 'mihomo-darwin-arm64-v1.19.35.gz'), 'ok');
  write(
    path.join(root, '.local', 'native', 'downloads', 'darwin-x64', 'mihomo-darwin-amd64-compatible-v1.19.35.gz'),
    'ok',
  );
  write(path.join(root, '.local', 'native', 'downloads', 'darwin-arm64', 'sing-box-1.14.10-darwin-arm64.tar.gz'), 'ok');
  write(
    path.join(root, '.local', 'native', 'downloads', 'linux-x64', 'mihomo-linux-amd64-compatible-v1.19.35.gz'),
    'ok',
  );
  write(path.join(root, '.local', 'native', 'downloads', 'linux-x64', 'sing-box-1.14.10-linux-amd64.tar.gz'), 'ok');
  write(path.join(root, '.local', 'native', 'downloads', 'linux-x64', 'sing-box-1.14.9-linux-amd64.tar.gz.part'), 'p');
  write(path.join(root, '.local', 'rules', 'darwin-arm64', 'manifest.json'), '{}');
  write(
    path.join(root, '.local', 'rules', 'linux-x64', 'manifest.json'),
    JSON.stringify({
      providers: [
        { name: 'ai', url: 'https://example.invalid/ai.mrs', behavior: 'domain' },
        {
          name: 'dns_domestic_cdn',
          url: 'https://example.invalid/domestic_cdn.txt',
          format: 'text',
          behavior: 'classical',
        },
        { name: 'custom_yaml', url: 'https://example.invalid/custom.yaml', format: 'yaml', behavior: 'classical' },
      ],
    }),
  );
  write(path.join(root, '.local', 'rules', 'linux-x64', 'ai.mrs'), 'ok');
  write(path.join(root, '.local', 'rules', 'linux-x64', 'dns_domestic_cdn.list'), 'ok');
  write(path.join(root, '.local', 'rules', 'linux-x64', 'custom_yaml.yaml'), 'ok');
  write(path.join(root, '.local', 'rules', 'linux-x64', 'retired.list.part'), 'partial');
  write(path.join(root, '.local', 'rules', 'win32-x64', 'manifest.json'), '{}');
  write(path.join(root, '.local', 'private', 'keep.txt'), 'secret');
  write(path.join(root, '.local', 'home', 'win32-x64', 'keep.txt'), 'home');
  write(path.join(root, '.local', 'npm-cache', 'win32-x64', 'keep.txt'), 'cache');
  write(path.join(root, '.local', 'npm-cache', 'darwin-arm64', '_cacache', 'index-v5', 'keep'), 'cache');
  write(path.join(root, 'node_modules', '.platform', 'darwin-arm64', 'node_modules', 'yaml', 'index.js'), 'ok');
  write(path.join(root, 'node_modules', 'myproxy-isolation-keep', 'index.js'), 'ok');
  fs.mkdirSync(path.join(root, '.local', 'tmp', 'win-arm64'), { recursive: true });
  write(path.join(root, '.local', 'tmp', 'win-x64', 'active.tmp'), 'busy');

  // Stale & legacy entries that must be removed
  write(path.join(root, '.local', 'toolchain', 'node-v24.19.0-darwin-arm64', 'bin', 'node'), 'old');
  write(path.join(root, '.local', 'toolchain', 'node-v24.19.0-linux-x64', 'bin', 'node'), 'old');
  write(path.join(root, '.local', 'toolchain', 'node-v24.19.0-win-x64', 'node.exe'), 'old');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v24.19.0-darwin-arm64.tar.xz'), 'old');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v24.19.0-linux-x64.tar.xz'), 'old');
  write(path.join(root, '.local', 'toolchain', 'downloads', 'node-v24.19.0-win-x64.zip'), 'old');
  write(path.join(root, '.local', 'toolchain', 'npm', 'etc', 'npmrc'), '');
  write(path.join(root, '.local', 'toolchain', 'npm', 'node_modules', 'npm', 'package.json'), '{}');
  write(path.join(root, '.local', 'toolchain', 'npm', 'package.json'), '{}');
  write(path.join(root, '.local', 'toolchain', 'npm', 'package-lock.json'), '{}');
  write(path.join(root, '.local', 'npm-cache', '_cacache', 'index-v5', 'old'), 'old');
  write(path.join(root, '.local', 'npm-cache', '_logs', 'old.log'), 'old');
  write(path.join(root, '.local', 'npm-cache', '_update-notifier-last-checked'), '');
  write(path.join(root, 'node_modules', '.bin', 'prettier'), 'old');
  write(path.join(root, 'node_modules', '.package-lock.json'), '{}');
  write(path.join(root, 'node_modules', '@jitl', 'pkg', 'index.js'), 'old');
  write(path.join(root, 'node_modules', 'prettier', 'index.js'), 'old');
  write(path.join(root, '.local', 'native', 'mihomo', 'v1.19.34', 'linux-x64', 'mihomo'), 'old');
  write(path.join(root, '.local', 'native', 'mihomo', 'v1.19.35', 'mihomo'), 'flat');
  write(path.join(root, '.local', 'native', 'sing-box', 'v1.14.9', 'win32-x64', 'sing-box.exe'), 'old');
  write(path.join(root, '.local', 'native', 'sing-box', 'v1.14.10', 'sing-box'), 'flat');
  write(path.join(root, '.local', 'native', 'downloads', 'mihomo-windows-amd64-compatible-v1.19.34.zip'), 'flat');
  write(path.join(root, '.local', 'native', 'downloads', 'darwin-arm64', 'mihomo-darwin-arm64-v1.19.34.gz'), 'old');
  write(path.join(root, '.local', 'native', 'downloads', 'darwin-x64', 'sing-box-1.14.9-darwin-amd64.tar.gz'), 'old');
  write(
    path.join(root, '.local', 'native', 'downloads', 'linux-x64', 'mihomo-linux-amd64-compatible-v1.19.34.gz'),
    'old',
  );
  write(path.join(root, '.local', 'native', 'downloads', 'win32-x64', 'sing-box-1.14.9-windows-amd64.zip'), 'old');
  write(path.join(root, '.local', 'rules', 'apple.mrs'), 'flat');
  write(path.join(root, '.local', 'rules', 'manifest.json'), '{}');
  write(path.join(root, '.local', 'rules', 'linux-x64', 'retired_bulk.list'), 'old');
  write(path.join(root, '.local', 'rules', 'linux-x64', 'retired_proxy.yaml'), 'old');
  write(path.join(root, '.local', 'rules', 'linux-x64', 'retired_set.mrs'), 'old');

  return root;
}

test('cleanStaleLocal removes stale versions and legacy flat files while preserving current multi-platform assets', () => {
  const root = makeFixture();
  try {
    const result = cleanStaleLocal({ root });
    assert.equal(result.removed, 32);
    assert.ok(result.freedBytes > 0);

    // Kept
    for (const rel of [
      '.local/toolchain/node-v26.15.1-darwin-arm64/bin/node',
      '.local/toolchain/node-v26.15.1-darwin-x64/bin/node',
      '.local/toolchain/node-v26.15.1-linux-x64/bin/node',
      '.local/toolchain/node-v26.15.1-win-x64/node.exe',
      '.local/toolchain/downloads/node-v26.15.1-darwin-arm64.tar.xz',
      '.local/toolchain/downloads/node-v26.15.1-linux-x64.tar.xz',
      '.local/toolchain/downloads/node-v26.15.1-win-x64.zip',
      '.local/toolchain/downloads/node-v24.19.0-win-x64.zip.part',
      '.local/toolchain/npm/win32-x64/package.json',
      '.local/toolchain/npm/darwin-arm64/node_modules/npm/package.json',
      '.local/native/mihomo/v1.19.35/darwin-arm64/mihomo',
      '.local/native/mihomo/v1.19.35/linux-x64/mihomo',
      '.local/native/sing-box/v1.14.10/darwin-arm64/sing-box',
      '.local/native/sing-box/v1.14.10/win32-x64/sing-box.exe',
      '.local/native/downloads/darwin-arm64/mihomo-darwin-arm64-v1.19.35.gz',
      '.local/native/downloads/darwin-x64/mihomo-darwin-amd64-compatible-v1.19.35.gz',
      '.local/native/downloads/darwin-arm64/sing-box-1.14.10-darwin-arm64.tar.gz',
      '.local/native/downloads/linux-x64/mihomo-linux-amd64-compatible-v1.19.35.gz',
      '.local/native/downloads/linux-x64/sing-box-1.14.10-linux-amd64.tar.gz',
      '.local/native/downloads/linux-x64/sing-box-1.14.9-linux-amd64.tar.gz.part',
      '.local/rules/darwin-arm64/manifest.json',
      '.local/rules/linux-x64/manifest.json',
      '.local/rules/linux-x64/ai.mrs',
      '.local/rules/linux-x64/dns_domestic_cdn.list',
      '.local/rules/linux-x64/custom_yaml.yaml',
      '.local/rules/linux-x64/retired.list.part',
      '.local/rules/win32-x64/manifest.json',
      '.local/private/keep.txt',
      '.local/home/win32-x64/keep.txt',
      '.local/npm-cache/win32-x64/keep.txt',
      '.local/npm-cache/darwin-arm64/_cacache/index-v5/keep',
      'node_modules/.platform/darwin-arm64/node_modules/yaml/index.js',
      'node_modules/myproxy-isolation-keep/index.js',
      '.local/tmp/win-x64/active.tmp',
    ]) {
      assert.equal(fs.existsSync(path.join(root, rel)), true, `expected kept: ${rel}`);
    }

    // Removed
    for (const rel of [
      '.local/toolchain/node-v24.19.0-darwin-arm64',
      '.local/toolchain/node-v24.19.0-linux-x64',
      '.local/toolchain/node-v24.19.0-win-x64',
      '.local/toolchain/downloads/node-v24.19.0-darwin-arm64.tar.xz',
      '.local/toolchain/downloads/node-v24.19.0-linux-x64.tar.xz',
      '.local/toolchain/downloads/node-v24.19.0-win-x64.zip',
      '.local/toolchain/npm/etc',
      '.local/toolchain/npm/node_modules',
      '.local/toolchain/npm/package.json',
      '.local/toolchain/npm/package-lock.json',
      '.local/npm-cache/_cacache',
      '.local/npm-cache/_logs',
      '.local/npm-cache/_update-notifier-last-checked',
      'node_modules/.bin',
      'node_modules/.package-lock.json',
      'node_modules/@jitl',
      'node_modules/prettier',
      '.local/native/mihomo/v1.19.34',
      '.local/native/mihomo/v1.19.35/mihomo',
      '.local/native/sing-box/v1.14.9',
      '.local/native/sing-box/v1.14.10/sing-box',
      '.local/native/downloads/mihomo-windows-amd64-compatible-v1.19.34.zip',
      '.local/native/downloads/darwin-arm64/mihomo-darwin-arm64-v1.19.34.gz',
      '.local/native/downloads/darwin-x64/sing-box-1.14.9-darwin-amd64.tar.gz',
      '.local/native/downloads/linux-x64/mihomo-linux-amd64-compatible-v1.19.34.gz',
      '.local/native/downloads/win32-x64/sing-box-1.14.9-windows-amd64.zip',
      '.local/rules/apple.mrs',
      '.local/rules/manifest.json',
      '.local/rules/linux-x64/retired_bulk.list',
      '.local/rules/linux-x64/retired_proxy.yaml',
      '.local/rules/linux-x64/retired_set.mrs',
      '.local/tmp/win-arm64',
    ]) {
      assert.equal(fs.existsSync(path.join(root, rel)), false, `expected removed: ${rel}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cleanStaleLocal --toolchain-only leaves native kernels and rules untouched', () => {
  const root = makeFixture();
  try {
    const targets = collectStaleTargets(root, { toolchainOnly: true }).map((p) => path.relative(root, p));
    assert.ok(targets.some((p) => p.includes('node-v24.19.0-win-x64')));
    assert.ok(targets.some((p) => p.includes('win-arm64')));
    assert.ok(targets.some((p) => p === path.join('.local', 'toolchain', 'npm', 'node_modules')));
    assert.ok(targets.some((p) => p === path.join('.local', 'npm-cache', '_cacache')));
    assert.ok(targets.some((p) => p === path.join('node_modules', 'prettier')));
    assert.equal(
      targets.some((p) => p.includes('native') || p.includes('rules')),
      false,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cleanStaleLocal keeps legacy npm, cache, and root node_modules until platform dirs exist', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-pre-'));
  try {
    write(path.join(root, '.node-version'), '26.15.1\n');
    write(path.join(root, 'tools', 'mihomo.lock.json'), JSON.stringify({ version: '1.19.35', platforms: {} }));
    write(path.join(root, 'tools', 'sing-box.lock.json'), JSON.stringify({ version: '1.14.10', platforms: {} }));
    write(path.join(root, '.local', 'toolchain', 'npm', 'package.json'), '{}');
    write(path.join(root, '.local', 'npm-cache', '_cacache', 'index'), 'old');
    write(path.join(root, 'node_modules', 'prettier', 'index.js'), 'old');
    const result = cleanStaleLocal({ root });
    assert.equal(result.removed, 0);
    assert.equal(fs.existsSync(path.join(root, '.local', 'toolchain', 'npm', 'package.json')), true);
    assert.equal(fs.existsSync(path.join(root, '.local', 'npm-cache', '_cacache', 'index')), true);
    assert.equal(fs.existsSync(path.join(root, 'node_modules', 'prettier', 'index.js')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('cleanStaleLocal refuses symlinked .local directory', { skip: process.platform === 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-link-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-out-'));
  try {
    fs.symlinkSync(outside, path.join(root, '.local'));
    assert.throws(() => cleanStaleLocal({ root }), /Refusing to clean linked directory/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('cleanStaleLocal refuses symlinked node_modules directory', { skip: process.platform === 'win32' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-nm-link-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-nm-out-'));
  try {
    fs.symlinkSync(outside, path.join(root, 'node_modules'));
    assert.throws(() => cleanStaleLocal({ root }), /Refusing to clean linked directory/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('cleanStaleLocal skips platform rule cleanup when manifest is invalid, empty, or uses an unknown format', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-stale-rules-'));
  try {
    write(path.join(root, '.node-version'), '26.15.1\n');
    write(path.join(root, 'tools', 'mihomo.lock.json'), JSON.stringify({ version: '1.19.35', platforms: {} }));
    write(path.join(root, 'tools', 'sing-box.lock.json'), JSON.stringify({ version: '1.14.10', platforms: {} }));
    // Missing manifest
    write(path.join(root, '.local', 'rules', 'win32-x64', 'keep.mrs'), 'ok');
    // Malformed manifest
    write(path.join(root, '.local', 'rules', 'linux-x64', 'manifest.json'), '{bad json');
    write(path.join(root, '.local', 'rules', 'linux-x64', 'keep.list'), 'ok');
    // Empty providers array
    write(path.join(root, '.local', 'rules', 'darwin-arm64', 'manifest.json'), JSON.stringify({ providers: [] }));
    write(path.join(root, '.local', 'rules', 'darwin-arm64', 'keep.mrs'), 'ok');
    // Unknown format
    write(
      path.join(root, '.local', 'rules', 'darwin-x64', 'manifest.json'),
      JSON.stringify({ providers: [{ name: 'future', format: 'binary', behavior: 'domain' }] }),
    );
    write(path.join(root, '.local', 'rules', 'darwin-x64', 'orphan.list'), 'ok');

    const result = cleanStaleLocal({ root });
    assert.equal(result.removed, 0);
    assert.equal(fs.existsSync(path.join(root, '.local', 'rules', 'win32-x64', 'keep.mrs')), true);
    assert.equal(fs.existsSync(path.join(root, '.local', 'rules', 'linux-x64', 'keep.list')), true);
    assert.equal(fs.existsSync(path.join(root, '.local', 'rules', 'darwin-arm64', 'keep.mrs')), true);
    assert.equal(fs.existsSync(path.join(root, '.local', 'rules', 'darwin-x64', 'orphan.list')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
