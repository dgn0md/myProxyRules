'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const {
  loadLocalProfile,
  profileToWorkbenchState,
  saveLocalProfile,
  writeLocalProfileTemplate,
} = require('../tools/local-profile');
const { exportFromProfile } = require('../tools/export-local');
const { createWorkbenchHandler } = require('../tools/workbench');

const SAMPLE_SUB_YAML = `
proxies:
  - name: "US Node 01"
    type: ss
    server: 192.0.2.10
    port: 443
    cipher: aes-128-gcm
    password: synthetic-password
  - name: "JP Node 01"
    type: ss
    server: 192.0.2.20
    port: 443
    cipher: aes-128-gcm
    password: synthetic-password
`;

const SAMPLE_CHAIN_EXIT = [
  {
    name: '🇺🇸 US-Landing',
    type: 'socks5',
    server: '198.51.100.10',
    port: 1080,
    username: 'user',
    password: 'password',
    udp: true,
  },
];

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('local-profile writes template without overwriting and round-trips Chain Exit settings', (t) => {
  const dir = makeTempDir('myproxy-profile-');
  try {
    const profilePath = path.join(dir, 'profile.yaml');
    const created = writeLocalProfileTemplate(profilePath);
    assert.equal(created.created, true);
    const second = writeLocalProfileTemplate(profilePath);
    assert.equal(second.created, false);

    saveLocalProfile(
      {
        targets: ['mihomo-script', 'singbox-json'],
        cdn: true,
        mixedPort: 7891,
        dnsCn: ['ali'],
        dnsForeign: ['cloudflare', 'quad9'],
        skipUnsupportedNodes: true,
        sources: [
          {
            id: 'sub-1',
            label: 'Test Sub',
            kind: 'url',
            url: 'https://example.invalid/sub.yaml',
            enabled: true,
          },
        ],
        options: { 'Chain Proxy': true },
        groupDefaults: { AI: 'Chain Exit' },
        customProxies: SAMPLE_CHAIN_EXIT,
      },
      profilePath,
    );

    const loaded = loadLocalProfile(profilePath);
    assert.deepEqual(loaded.targets, ['mihomo-script', 'singbox-json']);
    assert.equal(loaded.cdn, true);
    assert.equal(loaded.mixedPort, 7891);
    assert.deepEqual(loaded.dnsCn, ['ali']);
    assert.equal(loaded.options['Chain Proxy'], true);
    assert.equal(loaded.groupDefaults.AI, 'Chain Exit');
    assert.equal(loaded.customProxies[0].server, '198.51.100.10');

    const wbState = profileToWorkbenchState(loaded);
    assert.equal(wbState.target, 'mihomo-script');
    assert.equal(wbState.cdn, 'cdn');
    assert.equal(wbState.mixedPort, '7891');
    assert.deepEqual(JSON.parse(wbState.customNodes), SAMPLE_CHAIN_EXIT);
    let supportsPosixModes = process.platform !== 'win32';
    if (supportsPosixModes) {
      const modeProbe = path.join(dir, 'mode-probe');
      try {
        fs.writeFileSync(modeProbe, 'probe', { mode: 0o600 });
        fs.chmodSync(modeProbe, 0o600);
        supportsPosixModes = (fs.statSync(modeProbe).mode & 0o777) === 0o600;
      } catch (error) {
        if (['EACCES', 'EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) {
          supportsPosixModes = false;
        } else {
          throw error;
        }
      } finally {
        fs.rmSync(modeProbe, { force: true });
      }
    }
    if (supportsPosixModes) {
      assert.equal(fs.statSync(profilePath).mode & 0o777, 0o600);
    } else {
      t.diagnostic('Filesystem does not expose POSIX mode bits; skipping profile mode-bit assertion.');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exportFromProfile caches subscriptions, reuses cache without refetching, and supports --refresh', async () => {
  const dir = makeTempDir('myproxy-export-');
  try {
    const profilePath = path.join(dir, 'profile.yaml');
    const outDir = path.join(dir, 'out');
    const cacheDir = path.join(dir, 'cache');
    saveLocalProfile(
      {
        targets: [
          'singbox-json',
          'mihomo-yaml',
          'mihomo-script',
          'concord-script',
          'mihomo-provider',
          'stash-stoverride',
        ],
        sources: [
          {
            id: 'sub-1',
            label: 'Demo Airport',
            kind: 'url',
            url: 'https://example.invalid/demo.yaml',
            enabled: true,
          },
        ],
        options: { 'Chain Proxy': true },
        groupDefaults: { AI: 'Chain Exit' },
        customProxies: SAMPLE_CHAIN_EXIT,
      },
      profilePath,
    );

    let fetchCount = 0;
    const fetcher = async () => {
      fetchCount += 1;
      return SAMPLE_SUB_YAML;
    };

    const first = await exportFromProfile({ profilePath, outputDir: outDir, cacheDir, fetcher });
    assert.equal(fetchCount, 1);
    assert.equal(first.sourceStatuses[0].mode, 'fetched');
    assert.equal(first.outputs.length, 6);
    for (const item of first.outputs) {
      assert.equal(fs.existsSync(path.join(outDir, item.filename)), true);
    }
    const mihomoScript = fs.readFileSync(path.join(outDir, 'mihomoScript.custom.js'), 'utf8');
    assert.ok(mihomoScript.includes('198.51.100.10'));
    assert.ok(mihomoScript.includes("'Chain Proxy': true"));

    const cached = await exportFromProfile({ profilePath, outputDir: outDir, cacheDir, fetcher });
    assert.equal(fetchCount, 1);
    assert.equal(cached.sourceStatuses[0].mode, 'cache');

    const refreshed = await exportFromProfile({ profilePath, outputDir: outDir, cacheDir, refresh: true, fetcher });
    assert.equal(fetchCount, 2);
    assert.equal(refreshed.sourceStatuses[0].mode, 'fetched');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exportFromProfile rejects writing outputs into tracked repository directory', async () => {
  const dir = makeTempDir('myproxy-export-guard-');
  try {
    const profilePath = path.join(dir, 'profile.yaml');
    saveLocalProfile({ targets: ['mihomo-script'], sources: [] }, profilePath);
    const forbidden = path.resolve(__dirname, '..', 'Config');
    await assert.rejects(
      () => exportFromProfile({ profilePath, outputDir: forbidden, cacheDir: path.join(dir, 'cache') }),
      /只能输出到仓库内 \.local\//,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exportFromProfile skips fetch when only script/override targets are selected', async () => {
  const dir = makeTempDir('myproxy-export-script-');
  try {
    const profilePath = path.join(dir, 'profile.yaml');
    const outDir = path.join(dir, 'out');
    saveLocalProfile(
      {
        targets: ['mihomo-script', 'concord-script', 'stash-stoverride'],
        sources: [
          { id: 'sub-1', label: 'Demo', kind: 'url', url: 'https://example.invalid/never.yaml', enabled: true },
        ],
        options: { 'Chain Proxy': true },
        customProxies: SAMPLE_CHAIN_EXIT,
      },
      profilePath,
    );
    let called = false;
    const result = await exportFromProfile({
      profilePath,
      outputDir: outDir,
      cacheDir: path.join(dir, 'cache'),
      fetcher: async () => {
        called = true;
        throw new Error('should not fetch');
      },
    });
    assert.equal(called, false);
    assert.equal(result.outputs.length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function invokeHandler(handler, method, route, headers = {}, body = null) {
  const request = Readable.from(body === null ? [] : [Buffer.from(JSON.stringify(body))]);
  request.method = method;
  request.url = route;
  request.headers = { host: '127.0.0.1:18847', ...headers };
  request.socket = { localPort: 18847 };
  const response = {
    status: 200,
    headers: {},
    body: null,
    writeHead(status, nextHeaders) {
      this.status = status;
      this.headers = nextHeaders;
    },
    end(text) {
      this.body = JSON.parse(text);
    },
  };
  await handler(request, response);
  return response;
}

test('workbench /api/profile enforces local custom header and round-trips preset safely', async () => {
  const dir = makeTempDir('myproxy-wb-profile-');
  const profilePath = path.join(dir, 'profile.yaml');
  const handler = createWorkbenchHandler({ profilePath });
  const base = 'http://127.0.0.1:18847';
  try {
    // Missing custom header must be rejected
    const forbiddenGet = await invokeHandler(handler, 'GET', '/api/profile');
    assert.equal(forbiddenGet.status, 403);

    // Non-existent profile returns { exists: false }
    const emptyRes = await invokeHandler(handler, 'GET', '/api/profile', { 'x-myproxy-request': '1' });
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(emptyRes.body, { exists: false });

    // Cross-origin POST must be rejected
    const badPost = await invokeHandler(
      handler,
      'POST',
      '/api/profile',
      {
        origin: 'https://evil.example',
        'content-type': 'application/json',
        'x-myproxy-request': '1',
      },
      {},
    );
    assert.equal(badPost.status, 403);

    // Save preset with same-origin headers
    const saveRes = await invokeHandler(
      handler,
      'POST',
      '/api/profile',
      {
        origin: base,
        'content-type': 'application/json',
        'x-myproxy-request': '1',
      },
      {
        targets: ['mihomo-script', 'singbox-json'],
        sources: [{ id: 'a', label: 'A', kind: 'url', url: 'https://example.invalid/a.yaml', enabled: true }],
        options: { 'Chain Proxy': true },
        groupDefaults: { AI: 'Chain Exit' },
        customProxies: SAMPLE_CHAIN_EXIT,
      },
    );
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.body.saved, true);

    const loadRes = await invokeHandler(handler, 'GET', '/api/profile', { 'x-myproxy-request': '1' });
    assert.equal(loadRes.status, 200);
    assert.equal(loadRes.body.exists, true);
    assert.equal(loadRes.body.profile.options['Chain Proxy'], true);
    assert.equal(loadRes.body.profile.sources[0].url, 'https://example.invalid/a.yaml');
    assert.deepEqual(JSON.parse(loadRes.body.profile.customNodes), SAMPLE_CHAIN_EXIT);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
