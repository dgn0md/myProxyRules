'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadScript } = require('../Test/lib/loader');
const { stampSha256 } = require('../tools/artifact-sha');
const { buildConcordCdnScript, buildConcordScript } = require('../tools/build-concord-script');

const ROOT = path.resolve(__dirname, '..');
const MIHOMO_PATH = path.join(ROOT, 'Script/mihomoScript.js');
const CONCORD_RAW_PATH = path.join(ROOT, 'Script/concordScript.js');
const CONCORD_CDN_PATH = path.join(ROOT, 'Script/concordScript.cdn.js');
const RAW_HASH_FIELD = /^([ \t]*\* 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;
const CDN_HASH_FIELD = /^([ \t]*\* 缓存 CDN SHA-256：)[0-9a-f]{64}$/gm;

// Concord schema v1 allowed keys (t0 + t1; excludes t2/inert keys)
const CONCORD_TOP_ALLOWED = new Set([
  'mixed-port',
  'port',
  'socks-port',
  'allow-lan',
  'authentication',
  'skip-auth-prefixes',
  'mode',
  'log-level',
  'ipv6',
  'unified-delay',
  'tcp-concurrent',
  'find-process-mode',
  'interface-name',
  'routing-mark',
  'keep-alive-idle',
  'keep-alive-interval',
  'disable-keep-alive',
  'global-ua',
  'proxies',
  'proxy-groups',
  'proxy-providers',
  'rule-providers',
  'rules',
  'dns',
  'tun',
  'sniffer',
  'hosts',
  'geox-url',
  'geo-auto-update',
  'geo-update-interval',
  'profile',
  'mitm',
  'redir-port',
  'tproxy-port',
  'sub-rules',
  'ntp',
  'mesh',
  'tls',
  'experimental',
  'external-controller',
  'secret',
  'external-controller-cors',
  'bind-address',
  'lan-allowed-ips',
  'lan-disallowed-ips',
  'listeners',
  'tunnels',
  'ss-config',
  'vmess-config',
  'tuic-server',
]);

const CONCORD_DNS_ALLOWED = new Set([
  'enable',
  'enhanced-mode',
  'nameserver',
  'default-nameserver',
  'nameserver-policy',
  'proxy-server-nameserver',
  'direct-nameserver',
  'direct-nameserver-follow-policy',
  'use-hosts',
  'use-system-hosts',
  'append-system',
  'respect-rules',
  'fake-ip-range',
  'fake-ip-filter',
  'fake-ip-filter-mode',
  'fake-ip-ttl',
  'ipv6',
  'fallback',
  'fallback-lazy-query',
  'fallback-filter',
  'ipv6-timeout',
  'prefer-h3',
  'cache-algorithm',
  'cache-max-size',
  'fake-ip-range6',
  'proxy-server-nameserver-policy',
  'listen',
  'listen-routing-mark',
]);

const CONCORD_TUN_ALLOWED = new Set([
  'enable',
  'device',
  'auto-route',
  'auto-detect-interface',
  'dns-hijack',
  'route-address',
  'route-exclude-address',
  'strict-route',
  'mtu',
  'congestion-controller',
  'udp-timeout',
  'disable-icmp-forwarding',
  'gso',
  'include-interface',
  'exclude-interface',
  'include-uid',
  'exclude-uid',
  'exclude-src-port',
  'exclude-dst-port',
  'inet4-route-address',
  'inet6-route-address',
  'inet4-route-exclude-address',
  'inet6-route-exclude-address',
]);

const CONCORD_SNIFFER_ALLOWED = new Set([
  'enable',
  'sniff',
  'override-destination',
  'force-domain',
  'skip-domain',
  'sniffing',
  'port-whitelist',
  'force-dns-mapping',
  'parse-pure-ip',
  'skip-src-address',
  'skip-dst-address',
]);

const CONCORD_GROUP_ALLOWED = new Set([
  'name',
  'type',
  'proxies',
  'use',
  'use-position',
  'url',
  'interval',
  'timeout',
  'max-failed-times',
  'empty-fallback',
  'lazy',
  'disable-udp',
  'filter',
  'exclude-filter',
  'exclude-type',
  'expected-status',
  'include-all',
  'include-all-proxies',
  'include-all-providers',
  'hidden',
  'icon',
  'tolerance',
  'policy-priority',
  'default-selected',
  'strategy',
  'hash-key',
]);

function sampleSubscription() {
  return {
    proxies: [
      { name: 'US 01', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      { name: 'US 02', type: 'ss', server: '192.0.2.11', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      { name: 'JP 01', type: 'ss', server: '192.0.2.12', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      { name: 'HK 01', type: 'ss', server: '192.0.2.13', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
    ],
  };
}

function assertConcordSchema(config) {
  for (const key of Object.keys(config)) {
    assert.ok(CONCORD_TOP_ALLOWED.has(key), `unexpected top-level key for Concord: ${key}`);
  }
  for (const key of Object.keys(config.dns || {})) {
    assert.ok(CONCORD_DNS_ALLOWED.has(key), `unexpected dns key for Concord: ${key}`);
  }
  for (const key of Object.keys(config.tun || {})) {
    assert.ok(CONCORD_TUN_ALLOWED.has(key), `unexpected tun key for Concord: ${key}`);
  }
  assert.equal(Object.hasOwn(config.tun, 'stack'), false, 'Concord tun must not include inert stack');
  assert.equal(Object.hasOwn(config.tun, 'auto-redirect'), false, 'Concord tun must not include t2 auto-redirect');
  for (const key of Object.keys(config.sniffer || {})) {
    assert.ok(CONCORD_SNIFFER_ALLOWED.has(key), `unexpected sniffer key for Concord: ${key}`);
  }
  assert.deepEqual(Object.keys(config.profile).sort(), ['store-fake-ip', 'store-selected']);
  for (const group of config['proxy-groups']) {
    for (const key of Object.keys(group)) {
      assert.ok(CONCORD_GROUP_ALLOWED.has(key), `unexpected proxy-group key on ${group.name}: ${key}`);
    }
    assert.notEqual(group.type, 'url-test', `Concord auto group ${group.name} must use smart instead of url-test`);
    assert.notEqual(group.type, 'relay', 'Concord does not support relay groups');
  }
  for (const [name, provider] of Object.entries(config['rule-providers'])) {
    assert.equal(Object.hasOwn(provider, 'path-in-bundle'), false, `${name} must not have path-in-bundle`);
    if (provider.type === 'inline' && provider.behavior === 'classical') {
      const payload = (provider.payload || []).join('\n');
      for (const match of payload.matchAll(/\bRULE-SET\s*,\s*([A-Za-z0-9_!@.-]+)/g)) {
        const dep = config['rule-providers'][match[1]];
        assert.ok(dep && (dep.behavior === 'domain' || dep.behavior === 'ipcidr'), `${name} -> ${match[1]} nesting`);
      }
    }
  }
}

test('Concord Raw and CDN scripts are deterministically derived from mihomoScript.js with valid SHA-256', () => {
  const mihomoSource = fs.readFileSync(MIHOMO_PATH, 'utf8');
  const rawConcord = fs.readFileSync(CONCORD_RAW_PATH, 'utf8');
  const cdnConcord = fs.readFileSync(CONCORD_CDN_PATH, 'utf8');

  const expectedRaw = buildConcordScript(mihomoSource);
  const expectedCdn = buildConcordCdnScript(expectedRaw.text);

  assert.equal(rawConcord, expectedRaw.text, 'Script/concordScript.js is out of date');
  assert.equal(cdnConcord, expectedCdn.text, 'Script/concordScript.cdn.js is out of date');

  assert.equal(
    stampSha256(rawConcord, RAW_HASH_FIELD, 'missing raw sha').sha256,
    expectedRaw.sha256,
    'Raw SHA-256 mismatch',
  );
  assert.equal(
    stampSha256(cdnConcord, CDN_HASH_FIELD, 'missing cdn sha').sha256,
    expectedCdn.cdnSha256,
    'CDN SHA-256 mismatch',
  );
  assert.notEqual(expectedRaw.sha256, expectedCdn.cdnSha256);
  assert.equal(rawConcord.includes('Compatible_With_Bettbox'), false);
  assert.equal(rawConcord.includes('path-in-bundle'), false);
});

const cloneData = (val) => JSON.parse(JSON.stringify(val));

test('Concord output conforms to Concord schema, uses native smart groups, and stays isomorphic with Mihomo', () => {
  const customProxies = [
    {
      name: 'JP Landing',
      type: 'ss',
      server: 'landing.example.com',
      port: 443,
      cipher: 'aes-128-gcm',
      password: 'pw',
    },
  ];

  const scenarios = [
    { label: 'default', patch: {} },
    { label: 'quic-block', patch: { 'Block Proxy QUIC': true } },
    { label: 'domestic-off', patch: { 'Direct Domestic Services': false } },
    { label: 'chain-proxy', patch: { 'Chain Proxy': true }, customProxies },
  ];

  for (const scenario of scenarios) {
    const transform = (code) => {
      let out = code;
      if (scenario.customProxies) {
        out = out.replace(
          'const customNodes = [];',
          () => `const customNodes = ${JSON.stringify(scenario.customProxies)};`,
        );
      }
      return out;
    };
    const mihomoApi = loadScript('Script/mihomoScript.js', transform);
    const concordApi = loadScript('Script/concordScript.js', transform);
    Object.assign(mihomoApi.ruleOptionsEnable, scenario.patch);
    Object.assign(concordApi.ruleOptionsEnable, scenario.patch);

    const mihomoOut = mihomoApi.main(sampleSubscription());
    const concordOut = concordApi.main(sampleSubscription());

    assertConcordSchema(concordOut);

    const smartGroups = concordOut['proxy-groups'].filter((g) => g.type === 'smart');
    assert.ok(smartGroups.some((g) => g.name === 'Auto (ex CN,HK)'));
    assert.ok(smartGroups.some((g) => g.name === '🇺🇸 United States-Auto'));
    if (scenario.patch['Chain Proxy']) {
      assert.ok(smartGroups.some((g) => g.name === 'Proxy-Auto'));
    }

    assert.deepEqual(cloneData(concordOut.dns), cloneData(mihomoOut.dns), `${scenario.label}: dns mismatch`);
    assert.deepEqual(cloneData(concordOut.hosts), cloneData(mihomoOut.hosts), `${scenario.label}: hosts mismatch`);

    if (scenario.patch['Block Proxy QUIC']) {
      assert.equal(Object.hasOwn(concordOut['rule-providers'], 'block_foreign_quic'), false);
      const quicRule = concordOut.rules.find((r) => r.startsWith('AND,((NETWORK,UDP),(DST-PORT,443),(NOT,'));
      assert.ok(quicRule && quicRule.endsWith(',REJECT'), 'Concord must emit top-level AND QUIC reject rule');
      assert.equal(
        quicRule,
        `${mihomoOut['rule-providers'].block_foreign_quic.payload[0]},REJECT`,
        'top-level QUIC condition must match Mihomo inline condition',
      );
      const mihomoWithoutQuicRef = mihomoOut.rules.filter((r) => r !== 'RULE-SET,block_foreign_quic,REJECT');
      const concordWithoutTopQuic = concordOut.rules.filter((r) => r !== quicRule);
      assert.deepEqual(
        cloneData(concordWithoutTopQuic),
        cloneData(mihomoWithoutQuicRef),
        `${scenario.label}: routing order mismatch`,
      );
    } else {
      assert.deepEqual(
        cloneData(concordOut.rules),
        cloneData(mihomoOut.rules),
        `${scenario.label}: routing order mismatch`,
      );
    }
  }
});

function runConcordWithPolicyPriority(entries) {
  const mihomoSource = fs.readFileSync(MIHOMO_PATH, 'utf8');
  assert.ok(
    mihomoSource.includes('const smartPolicyPriority = [];'),
    'smartPolicyPriority declaration must exist in mihomoScript.js',
  );
  const injected = mihomoSource.replace(
    'const smartPolicyPriority = [];',
    `const smartPolicyPriority = ${JSON.stringify(entries)};`,
  );
  const { text } = buildConcordScript(injected);
  const sandbox = {};
  vm.runInNewContext(`${text}\nglobalThis.__main = main;`, sandbox, { filename: 'concordScript.js' });
  return sandbox.__main(sampleSubscription());
}

test('Concord smartPolicyPriority omits field when empty, preserves neutral factor, and rejects invalid entries', () => {
  const emptyOut = runConcordWithPolicyPriority([]);
  const smartGroups = emptyOut['proxy-groups'].filter((g) => g.type === 'smart');
  assert.ok(smartGroups.length > 0);
  for (const group of smartGroups) {
    assert.equal(Object.hasOwn(group, 'policy-priority'), false, `${group.name} must omit empty policy-priority`);
  }

  const weightedOut = runConcordWithPolicyPriority([
    { pattern: 'Premium|高倍', priority: 1.5 },
    { pattern: '低倍|免费', priority: 0.5 },
  ]);
  for (const group of weightedOut['proxy-groups'].filter((g) => g.type === 'smart')) {
    assert.equal(group['policy-priority'], 'Premium|高倍:1.5;低倍|免费:0.5', group.name);
  }
  for (const group of weightedOut['proxy-groups'].filter((g) => g.type !== 'smart')) {
    assert.equal(Object.hasOwn(group, 'policy-priority'), false, `${group.name} must not carry policy-priority`);
  }

  for (const invalid of [
    'bad',
    [{ pattern: 'a:b', priority: 1.2 }],
    [{ pattern: 'a;b', priority: 1.2 }],
    [{ pattern: '(?=foo)bar', priority: 1.2 }],
    [{ pattern: '[unclosed', priority: 1.2 }],
    [{ pattern: 'US', priority: 0 }],
    [{ pattern: 'US', priority: -1 }],
    [{ pattern: 'US', priority: '1.2' }],
  ]) {
    assert.throws(() => runConcordWithPolicyPriority(invalid));
  }
});
