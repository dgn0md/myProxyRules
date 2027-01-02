'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SELF = 'tests/privacy.test.js';
const BINARY_EXTENSIONS = new Set([
  '.gif',
  '.gz',
  '.icns',
  '.ico',
  '.jpeg',
  '.jpg',
  '.mrs',
  '.pdf',
  '.png',
  '.srs',
  '.ttf',
  '.wasm',
  '.webp',
  '.woff',
  '.woff2',
  '.zip',
]);

function repositoryFiles({ includeUntracked = true } = {}) {
  try {
    const args = includeUntracked
      ? ['ls-files', '-z', '--cached', '--others', '--exclude-standard']
      : ['ls-files', '-z', '--cached'];
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
      .split('\0')
      .filter(Boolean)
      .filter((file) => fs.existsSync(path.join(ROOT, file)));
  } catch {
    const files = [];
    const skipDirs = new Set(['.git', 'node_modules', '.local', 'coverage']);
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        const relative = path.relative(ROOT, full).split(path.sep).join('/');
        if (entry.isDirectory()) {
          if (!skipDirs.has(entry.name)) walk(full);
        } else if (entry.name !== '.DS_Store' && !entry.name.endsWith('.log')) {
          files.push(relative);
        }
      }
    };
    walk(ROOT);
    return files;
  }
}

function textFiles() {
  return repositoryFiles().filter((file) => !BINARY_EXTENSIONS.has(path.extname(file).toLowerCase()));
}

function read(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

test('ignored local and private artifacts never enter tracked files', () => {
  const ignore = read('.gitignore')
    .split(/\r?\n/)
    .map((line) => line.trim());
  for (const expected of ['node_modules/', '.DS_Store', '.local/', '/AGENTS.override.md', 'coverage/', '*.log']) {
    assert.ok(ignore.includes(expected), `.gitignore must keep ${expected}`);
  }
  const files = repositoryFiles({ includeUntracked: false });
  const forbidden =
    /^(?:\.local\/|node_modules\/|coverage\/|AGENTS\.override\.md$|(?:.*\/)?\.DS_Store$|(?:.*\/)?\.env(?:\..+)?$|(?:.*\/)?id_(?:rsa|ed25519)$|(?:.*\/)?(?:profile\.yaml|subscription\.yaml|myproxyrules-preset\.json)$)|\.(?:log|pem|key|p12|pfx)$/i;
  assert.deepEqual(
    files.filter((file) => forbidden.test(file)),
    [],
  );
  const exported = new Set([
    'sing-box-config.json',
    'mihomoScript.custom.js',
    'concordScript.custom.js',
    'mihomo-config.yaml',
    'mihomo-provider.yaml',
    'myProxyRules.custom.stoverride',
  ]);
  assert.deepEqual(
    files.filter((file) => exported.has(path.basename(file))),
    [],
  );
});

test('tracked files contain no local absolute paths or machine home directories', () => {
  const patterns = [
    { name: 'Windows user profile path', regex: /[A-Za-z]:[\\/]Users[\\/](?!<)[^\\/\s"'`]+/ },
    { name: 'macOS user path', regex: /(?<![A-Za-z0-9._-])\/Users\/(?!<)[A-Za-z0-9._-]+/ },
    { name: 'Linux home path', regex: /(?<![A-Za-z0-9._-])\/home\/(?!<)[A-Za-z0-9._-]+/ },
    { name: 'WSL mount path', regex: /(?<![A-Za-z0-9._-])\/mnt\/[a-z]\/Users\/(?!<)[A-Za-z0-9._-]+/i },
    { name: 'WSL UNC path', regex: /\\\\wsl(?:\$|\.localhost)\\/i },
    { name: 'root home path', regex: /(?<![A-Za-z0-9._-])\/root\/(?!<)[A-Za-z0-9._-]+/ },
    { name: 'macOS Volumes path', regex: /(?<![A-Za-z0-9._-])\/Volumes\/(?!<)[A-Za-z0-9._-]+/ },
    { name: 'URL-encoded user path', regex: /%2[fF](?:Users|home)%2[fF](?!%3C)[A-Za-z0-9._-]+/i },
  ];
  const rootPath = ROOT.split(path.sep).join('/');
  const homeDir = os.homedir().split(path.sep).join('/');
  for (const file of textFiles()) {
    const content = read(file);
    for (const { name, regex } of patterns) {
      const match = patternMatch(content, regex);
      assert.equal(match, null, `${file} contains ${name}: ${match}`);
    }
    if (rootPath.length > 1) assert.ok(!content.includes(rootPath), `${file} contains repository absolute path`);
    if (homeDir.length > 1 && homeDir !== '/') assert.ok(!content.includes(homeDir), `${file} contains home directory`);
  }
});

function patternMatch(content, regex) {
  return content.match(regex)?.[0] || null;
}

test('tracked files contain no credential-like secrets or webhook tokens', () => {
  const patterns = [
    /gh[pousr]_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /AKIA[0-9A-Z]{16}/,
    /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /hooks\.slack\.com\/services\/[A-Za-z0-9/]+/,
    /discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/,
    /api\.telegram\.org\/bot\d+:[A-Za-z0-9_-]+/,
    /\b(?:ss|vmess|vless|trojan):\/\/(?!example|dummy|test|replace|placeholder)[A-Za-z0-9+/=._%-]{12,}@(?!192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|127\.0\.0\.1\b|[A-Za-z0-9.-]*\.(?:example|invalid|test)\b)[A-Za-z0-9.-]+/i,
  ];
  for (const file of textFiles()) {
    const content = read(file);
    for (const pattern of patterns) {
      assert.equal(patternMatch(content, pattern), null, `${file} contains a credential-like pattern`);
    }
  }
});

test('synthetic test fixtures use reserved addresses and avoid lookalike public domains', () => {
  const files = repositoryFiles().filter(
    (file) => file !== SELF && (file.startsWith('Test/') || file.startsWith('tests/')) && /\.(?:js|ps1)$/.test(file),
  );
  const forbidden = [
    /\b1\.2\.3\.\d+\b/,
    /\b2\.2\.2\.\d+\b/,
    /example-dns\.com\b/,
    /example-node\.biz\b/,
    /example-apt\.com\b/,
    /\bunrelated\.com\b/,
    /\bother-dns\.com\b/,
    /\bfoo-dns\.com\b/,
    /\bother\.com\b/,
    /\bunrelated-ns\.com\b/,
    /\bfoo-ns\.com\b/,
    /\bunrelated-filter\.com\b/,
    /unlisted-route-check\.net\b/,
  ];
  for (const file of files) {
    const content = read(file);
    for (const pattern of forbidden) {
      const match = patternMatch(content, pattern);
      assert.equal(match, null, `${file} contains non-reserved fixture value: ${match}`);
    }
  }

  const fixtureContent = read('Test/lib/fixtures.js');
  for (const match of fixtureContent.matchAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g)) {
    const ip = match[0];
    const [a, b, c] = ip.split('.').map(Number);
    const allowed =
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113);
    assert.ok(allowed, `Test/lib/fixtures.js uses non-reserved address: ${ip}`);
  }
});
