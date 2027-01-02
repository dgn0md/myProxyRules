'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const YAML = require('yaml');
const { build } = require('../tools/build');
const { buildSingbox } = require('../tools/build-singbox');
const { buildStashOverride } = require('../tools/build-stash');
const { buildCustomConcordScript, buildCustomMihomoScript } = require('../tools/build-custom-script');
const { loadLocalProfile, profileToWorkbenchState, saveLocalProfile } = require('../tools/local-profile');
const {
  buildChainRelayFilterRegex,
  matchChainRelayNodeTags,
  normalizeChainRelayNodes,
} = require('../tools/shared-utils');
const { createWorkbenchHandler } = require('../tools/workbench');

const LANDING = [
  {
    name: '🇺🇸 Landing-01',
    type: 'socks5',
    server: '198.51.100.10',
    port: 1080,
    username: 'user',
    password: 'password',
    udp: true,
  },
];

const SAMPLE_PROXIES = [
  { name: 'US Node 01', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
  { name: 'JP Node 01', type: 'ss', server: '192.0.2.20', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
  { name: 'HK Node 01', type: 'ss', server: '192.0.2.30', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
];

test('chainRelayNodes helpers normalize, escape RE2 regex, and preserve multi-source isolation', () => {
  assert.deepEqual(normalizeChainRelayNodes(['  US [01]  ', '', 'US [01]', 'JP (02)']), ['US [01]', 'JP (02)']);
  assert.throws(() => normalizeChainRelayNodes('US-01'), /数组/);
  assert.throws(() => normalizeChainRelayNodes([123]), /字符串/);

  const pattern = buildChainRelayFilterRegex(['🇺🇸 US [01] · SubA', '🇯🇵 JP (02)']);
  assert.ok(new RegExp(pattern).test('🇺🇸 US [01] · SubA'));
  assert.ok(new RegExp(pattern).test('🇺🇸 US [01]'));
  assert.ok(new RegExp(pattern).test('🇯🇵 JP (02)'));
  assert.ok(!new RegExp(pattern).test('🇺🇸 US [01] · SubB'));

  // Multi-source candidate list must NOT cross-match another source.
  const multi = ['🇺🇸 US Node · SubA', '🇺🇸 US Node · SubB', '🇯🇵 JP Node · SubA'];
  assert.deepEqual(matchChainRelayNodeTags(multi, ['🇯🇵 JP Node · SubA', '🇺🇸 US Node']), ['🇯🇵 JP Node · SubA']);

  // Single-source candidate list matches both exact and suffix-stripped entries.
  const single = ['🇺🇸 US Node', '🇯🇵 JP Node'];
  assert.deepEqual(matchChainRelayNodeTags(single, ['🇯🇵 JP Node · SubA', '🇺🇸 US Node']), ['🇯🇵 JP Node', '🇺🇸 US Node']);
});

test('Chain Relay custom node list applies across sing-box, Mihomo YAML/provider, scripts, and Stash', () => {
  const settings = {
    options: { 'Chain Proxy': true },
    customProxies: LANDING,
    chainRelayNodes: ['🇯🇵 JP Node 01', '🇺🇸 US Node 01'],
  };

  // 1. sing-box expanded (multiple matches -> Chain Relay-Auto, keeping Chain Exit immediately after Chain Relay)
  const sb = buildSingbox({
    settings,
    sources: [{ id: 'a', label: 'SubA', subscription: { proxies: SAMPLE_PROXIES } }],
  }).config;
  const sbTags = sb.outbounds.map((o) => o.tag);
  const sbRelay = sb.outbounds.find((o) => o.tag === 'Chain Relay');
  const sbRelayAuto = sb.outbounds.find((o) => o.tag === 'Chain Relay-Auto');
  assert.equal(sbTags.indexOf('Chain Exit'), sbTags.indexOf('Chain Relay') + 1);
  assert.equal(sbTags.indexOf('Chain Relay-Auto'), sbTags.indexOf('Chain Exit') + 1);
  assert.equal(sbRelay.default, 'Chain Relay-Auto');
  assert.equal(sbRelay.outbounds[0], 'Chain Relay-Auto');
  assert.ok(sbRelayAuto.outbounds.every((t) => t.includes('JP Node 01') || t.includes('US Node 01')));
  assert.equal(sbRelayAuto.outbounds.length, 2);

  // Single match omits Chain Relay-Auto; zero match throws.
  const sbSingle = buildSingbox({
    settings: { ...settings, chainRelayNodes: ['🇯🇵 JP Node 01'] },
    sources: [{ id: 'a', label: 'SubA', subscription: { proxies: SAMPLE_PROXIES } }],
  }).config;
  assert.ok(!sbSingle.outbounds.some((o) => o.tag === 'Chain Relay-Auto'));
  assert.equal(sbSingle.outbounds.find((o) => o.tag === 'Chain Relay').outbounds.length, 1);
  assert.throws(
    () =>
      buildSingbox({
        settings: { ...settings, chainRelayNodes: ['Missing Node'] },
        sources: [{ id: 'a', label: 'SubA', subscription: { proxies: SAMPLE_PROXIES } }],
      }),
    /未在当前订阅中匹配到/,
  );

  // 2. Mihomo expanded YAML
  const mihomo = build({ settings, subscription: { proxies: SAMPLE_PROXIES } }).config;
  const mhRelay = mihomo['proxy-groups'].find((g) => g.name === 'Chain Relay');
  const mhAuto = mihomo['proxy-groups'].find((g) => g.name === 'Chain Relay-Auto');
  assert.deepEqual(mhRelay.proxies, ['Chain Relay-Auto', '🇯🇵 JP Node 01', '🇺🇸 US Node 01']);
  assert.deepEqual(mhAuto.proxies, ['🇯🇵 JP Node 01', '🇺🇸 US Node 01']);

  // 3. Mihomo provider YAML
  const provider = build({ settings }).config;
  const provRelay = provider['proxy-groups'].find((g) => g.name === 'Chain Relay');
  const provAuto = provider['proxy-groups'].find((g) => g.name === 'Chain Relay-Auto');
  assert.equal(provRelay['include-all-providers'], true);
  assert.deepEqual(provRelay.proxies, ['Chain Relay-Auto']);
  assert.equal(provAuto['include-all-providers'], true);
  assert.ok(new RegExp(provAuto.filter).test('🇯🇵 JP Node 01'));
  assert.ok(!new RegExp(provAuto.filter).test('🇭🇰 HK Node 01'));

  // 4. Stash override
  const stashText = buildStashOverride({ settings, custom: true }).text;
  const stashDoc = YAML.parse(stashText);
  const stRelay = stashDoc['proxy-groups'].find((g) => g.name === 'Chain Relay');
  const stAuto = stashDoc['proxy-groups'].find((g) => g.name === 'Chain Relay-Auto');
  const stNames = stashDoc['proxy-groups'].map((g) => g.name);
  assert.equal(stNames.indexOf('Chain Exit'), stNames.indexOf('Chain Relay') + 1);
  assert.equal(stNames.indexOf('Chain Relay-Auto'), stNames.indexOf('Chain Exit') + 1);
  assert.equal(stAuto.type, 'smart');
  assert.equal(stRelay['include-all'], true);
  assert.ok(new RegExp(stRelay.filter).test('🇺🇸 US Node 01'));
  assert.ok(!new RegExp(stRelay.filter).test('🇭🇰 HK Node 01'));

  // 5. Mihomo & Concord custom override scripts
  for (const [builder, expectedAutoType] of [
    [buildCustomMihomoScript, 'url-test'],
    [buildCustomConcordScript, 'smart'],
  ]) {
    const scriptText = builder({ settings });
    const sandbox = {};
    vm.createContext(sandbox);
    new vm.Script(`${scriptText}\n;globalThis.__run = main;`).runInContext(sandbox, { timeout: 5000 });
    const matchedCfg = sandbox.__run({ proxies: SAMPLE_PROXIES });
    assert.deepEqual(
      [...matchedCfg['proxy-groups'].find((g) => g.name === 'Chain Relay').proxies],
      ['Chain Relay-Auto', '🇯🇵 JP Node 01', '🇺🇸 US Node 01'],
    );
    assert.equal(matchedCfg['proxy-groups'].find((g) => g.name === 'Chain Relay-Auto').type, expectedAutoType);

    // Zero match fails closed to REJECT instead of dialing non-whitelisted proxies.
    const unmatchedCfg = sandbox.__run({ proxies: [SAMPLE_PROXIES[2]] });
    assert.deepEqual([...unmatchedCfg['proxy-groups'].find((g) => g.name === 'Chain Relay').proxies], ['REJECT']);
  }
});

test('local-profile and workbench round-trip chainRelayNodes cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-relay-'));
  try {
    const profilePath = path.join(tmpDir, 'profile.yaml');
    saveLocalProfile(
      {
        targets: ['mihomo-script', 'singbox-json'],
        options: { 'Chain Proxy': true },
        customProxies: LANDING,
        chainRelayNodes: ['🇺🇸 US Node 01', '🇯🇵 JP Node 01'],
        sources: [{ id: 'a', label: 'A', kind: 'url', url: 'https://example.invalid/sub.yaml', enabled: true }],
      },
      profilePath,
    );
    const loaded = loadLocalProfile(profilePath);
    assert.deepEqual(loaded.chainRelayNodes, ['🇺🇸 US Node 01', '🇯🇵 JP Node 01']);
    assert.deepEqual(profileToWorkbenchState(loaded).chainRelayNodes, ['🇺🇸 US Node 01', '🇯🇵 JP Node 01']);

    const body = {
      target: 'singbox-json',
      options: { 'Chain Proxy': true },
      customProxies: LANDING,
      chainRelayNodes: ['🇺🇸 US Node 01'],
      sources: [{ id: 'a', label: 'A', kind: 'file', content: JSON.stringify({ proxies: SAMPLE_PROXIES }) }],
    };
    const req = Readable.from([Buffer.from(JSON.stringify(body))]);
    req.method = 'POST';
    req.url = '/api/generate';
    req.socket = { localPort: 18847 };
    req.headers = {
      host: '127.0.0.1:18847',
      origin: 'http://127.0.0.1:18847',
      'x-myproxy-request': '1',
      'content-type': 'application/json',
    };
    const res = {
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
      },
      end(text) {
        this.body = JSON.parse(text);
      },
    };
    await createWorkbenchHandler({ profilePath })(req, res);
    assert.equal(res.status, 200);
    const relay = res.body.config.outbounds.find((o) => o.tag === 'Chain Relay');
    assert.equal(relay.outbounds.length, 1);
    assert.ok(relay.outbounds[0].includes('US Node 01'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
