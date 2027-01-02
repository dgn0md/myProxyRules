'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require('yaml');
const { stampSha256 } = require('../tools/artifact-sha');
const { buildStashOverride, extractDomainPayloadFromList } = require('../tools/build-stash');

const RAW_HASH_FIELD = /^([ \t]*# 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;
const CDN_HASH_FIELD = /^([ \t]*# 缓存 CDN SHA-256：)[0-9a-f]{64}$/gm;

const ROOT = path.resolve(__dirname, '..');
const RAW_FILE = path.join(ROOT, 'Config/myProxyRules.stoverride');
const CDN_FILE = path.join(ROOT, 'Config/myProxyRules.cdn.stoverride');
const BUILD_SCRIPT = path.join(ROOT, 'tools/build-stash.js');

function compilePcreForTest(pattern) {
  let body = pattern;
  let flags = '';
  if (body.startsWith('(?i)')) {
    body = body.slice(4);
    flags = 'i';
  }
  // Convert PCRE inline case-sensitive group (?-i:...) for JS test evaluation.
  body = body.replace(/\(\?-i:/g, '(?:');
  return new RegExp(body, flags);
}

test('Stash .stoverride Raw and CDN artifacts match buildStashOverride output and parse cleanly', () => {
  let rawSha256;
  for (const [filePath, cdn] of [
    [RAW_FILE, false],
    [CDN_FILE, true],
  ]) {
    const text = fs.readFileSync(filePath, 'utf8');
    const built = buildStashOverride({ cdn });
    assert.equal(text, built.text, `${path.basename(filePath)} is out of date`);
    if (!cdn) {
      rawSha256 = stampSha256(text, RAW_HASH_FIELD, 'missing raw sha').sha256;
      assert.match(text, new RegExp(`# 最新 Raw SHA-256：${rawSha256}`));
      assert.doesNotMatch(text, /# 缓存 CDN SHA-256：/);
    } else {
      const cdnSha256 = stampSha256(text, CDN_HASH_FIELD, 'missing cdn sha').sha256;
      assert.match(text, new RegExp(`# 最新 Raw SHA-256：${rawSha256}`));
      assert.match(text, new RegExp(`# 缓存 CDN SHA-256：${cdnSha256}`));
      assert.notEqual(rawSha256, cdnSha256);
    }

    const doc = YAML.parseDocument(text, { uniqueKeys: true });
    assert.equal(doc.errors.length, 0, `${path.basename(filePath)} YAML errors: ${doc.errors[0]?.message}`);
    const parsed = doc.toJS();
    assert.deepEqual(parsed, built.config);
  }
});

test('Stash .stoverride uses #!replace on overridden sections and isolates subscription proxies', () => {
  for (const filePath of [RAW_FILE, CDN_FILE]) {
    const text = fs.readFileSync(filePath, 'utf8');
    for (const key of ['hosts', 'dns', 'proxy-groups', 'rule-providers', 'rules']) {
      assert.match(text, new RegExp(`^${key}: #!replace$`, 'm'), `missing #!replace for ${key}`);
    }
    assert.equal((text.match(/#!replace/g) || []).length, 5, '#!replace must only appear on the 5 directive lines');
    assert.equal(/^\s+\*/m.test(text), false, 'YAML line wrapping must not split regex onto a line starting with *');
    const parsed = YAML.parse(text);
    assert.equal(Object.hasOwn(parsed, 'proxies'), false, 'must not inject top-level proxies');
    assert.equal(Object.hasOwn(parsed, 'proxy-providers'), false, 'must not inject proxy-providers');

    for (const forbidden of [
      'tun',
      'sniffer',
      'ntp',
      'profile',
      'x-myProxyRules',
      'find-process-mode',
      'mixed-port',
      'allow-lan',
      'disable-keep-alive',
      'bind-address',
    ]) {
      assert.equal(Object.hasOwn(parsed, forbidden), false, `must not contain Mihomo-only key ${forbidden}`);
    }
  }
});

test('Stash DNS enforces Route 2 (follow-rule: true), strict encrypted DoH, and domain-only rule-sets', () => {
  const { config } = buildStashOverride({ cdn: false });
  const { dns } = config;
  const providers = config['rule-providers'];

  assert.equal(dns.enable, true);
  assert.equal(dns['enhanced-mode'], 'fake-ip');
  assert.equal(dns['follow-rule'], true);

  for (const server of dns['default-nameserver']) {
    assert.match(server, /^https:\/\/\d+\.\d+\.\d+\.\d+\/dns-query$/);
  }
  assert.deepEqual(dns['proxy-server-nameserver'], ['https://dns.alidns.com/dns-query', 'https://doh.pub/dns-query']);
  assert.deepEqual(dns.nameserver, ['https://cloudflare-dns.com/dns-query', 'https://dns.quad9.net/dns-query']);

  const allDnsRuleSets = [
    ...dns['fake-ip-filter'].filter((entry) => entry.startsWith('rule-set:')),
    ...Object.keys(dns['nameserver-policy']).filter((key) => key.startsWith('rule-set:')),
  ];
  assert.ok(allDnsRuleSets.length > 0);
  for (const entry of allDnsRuleSets) {
    const name = entry.slice('rule-set:'.length);
    assert.equal(name.includes(','), false, `Stash nameserver-policy must not merge keys: ${entry}`);
    assert.ok(providers[name], `missing rule-provider for ${entry}`);
    assert.equal(providers[name].behavior, 'domain', `DNS rule-set ${name} must have behavior: domain`);
  }

  for (const [key, value] of Object.entries(dns['nameserver-policy'])) {
    const servers = Array.isArray(value) ? value : [value];
    for (const server of servers) {
      assert.equal(
        server.includes('#'),
        false,
        `Stash DNS policy ${key} must not contain Mihomo #group tag: ${server}`,
      );
      assert.match(server, /^(https:\/\/[^\s#]+|rcode:\/\/(success|name_error|refused))$/);
    }
  }

  const policyKeys = Object.keys(dns['nameserver-policy']);
  const idxExpat = policyKeys.indexOf('rule-set:category-cn-expat');
  const idxNotCn = policyKeys.indexOf('rule-set:geolocation-!cn');
  const idxCn = policyKeys.indexOf('rule-set:cn');
  assert.ok(idxExpat !== -1 && idxNotCn !== -1 && idxCn !== -1);
  assert.ok(idxExpat < idxCn, 'category-cn-expat must precede cn in nameserver-policy');
  assert.ok(idxNotCn < idxCn, 'geolocation-!cn must precede cn in nameserver-policy');

  assert.equal(dns['nameserver-policy']['use-application-dns.net'], 'rcode://name_error');
  assert.equal(dns['nameserver-policy']['rule-set:private'], 'rcode://success');
  assert.equal(dns['nameserver-policy']['rule-set:category-ads-all'], 'rcode://name_error');
  assert.equal(dns['nameserver-policy']['rule-set:httpdns'], 'rcode://name_error');
  assert.equal(dns['nameserver-policy']['+.mcdn.bilivideo.com'], 'rcode://name_error');
  assert.ok(dns['fake-ip-filter'].includes('rule-set:apple_siri_domains_dns'));

  const siriDomains = extractDomainPayloadFromList(
    fs.readFileSync(path.join(ROOT, 'Rules/apple_siri_domains.list'), 'utf8'),
  );
  assert.deepEqual(providers.apple_siri_domains_dns.payload, siriDomains);
  assert.ok(siriDomains.includes('gateway.icloud.com'));
  assert.ok(siriDomains.includes('+.app.apple.com'));
  assert.ok(siriDomains.includes('guzzoni.apple.com'));
  assert.ok(siriDomains.includes('mask.icloud.com'));
  assert.ok(siriDomains.includes('gspe1-ssl.ls.apple.com'));
});

test('Stash routing pins DoH endpoints before body rules and strips Mihomo-specific bloat', () => {
  const { config } = buildStashOverride({ cdn: false });
  const { rules } = config;

  assert.equal(rules[0], 'DST-PORT,853,REJECT,pre-matching');
  assert.equal(rules.at(-1), 'MATCH,Final');

  const firstBodyRuleIdx = rules.indexOf('RULE-SET,direct_bulk,Direct Bulk');
  assert.ok(firstBodyRuleIdx > 0);

  for (const directRule of [
    'DOMAIN,dns.alidns.com,Direct',
    'DOMAIN,doh.pub,Direct',
    'IP-CIDR,223.5.5.5/32,Direct,no-resolve',
    'IP-CIDR,223.6.6.6/32,Direct,no-resolve',
    'IP-CIDR,1.12.12.12/32,Direct,no-resolve',
    'IP-CIDR,120.53.53.53/32,Direct,no-resolve',
  ]) {
    const idx = rules.indexOf(directRule);
    assert.ok(idx > 0 && idx < firstBodyRuleIdx, `expected ${directRule} before body rules`);
  }

  for (const foreignDoHRule of [
    'DOMAIN,cloudflare-dns.com,Auto (ex CN,HK)',
    'DOMAIN,dns.quad9.net,Auto (ex CN,HK)',
    'IP-CIDR,1.1.1.1/32,Auto (ex CN,HK),no-resolve',
    'IP-CIDR,1.0.0.1/32,Auto (ex CN,HK),no-resolve',
    'IP-CIDR,9.9.9.9/32,Auto (ex CN,HK),no-resolve',
    'IP-CIDR,149.112.112.112/32,Auto (ex CN,HK),no-resolve',
  ]) {
    const idx = rules.indexOf(foreignDoHRule);
    assert.ok(idx > 0 && idx < firstBodyRuleIdx, `expected ${foreignDoHRule} before body rules`);
  }

  assert.equal(
    rules.some((r) => /^DST-PORT,53,/.test(r)),
    false,
    'must strip Mihomo Built-in DNS port 53 rule',
  );
  assert.equal(
    rules.some((r) => /^AND,\(\(NETWORK,UDP\),\(DST-PORT,443\)/.test(r)),
    false,
    'must strip Mihomo per-rule UDP/443 fallback rules',
  );
  assert.ok(
    rules.includes(
      'AND,((NETWORK,TCP),(DST-PORT,80),(RULE-SET,mcc_ip,no-resolve),(NOT,((DOMAIN-REGEX,.+)))),Direct Bulk',
    ),
    'must keep mcc_ip logical rule',
  );
  assert.ok(
    rules.includes(
      'AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn)))),Direct',
    ),
    'must emit domestic_cn as a native Stash logical rule',
  );
  assert.ok(
    rules.includes('AND,((RULE-SET,overseas_games),(NOT,((DOMAIN-SUFFIX,cn)))),Game Services'),
    'must expand *_noncn inline providers to top-level AND rules in Stash',
  );
  for (const setName of ['stripe', 'paypal', 'schwab', 'ibkr']) {
    assert.ok(
      rules.includes(`AND,((RULE-SET,${setName}),(NOT,((DOMAIN-SUFFIX,cn)))),Finance/KYC`),
      `must expand ${setName}_noncn inline provider to top-level AND rule in Stash`,
    );
  }
});

test('Stash proxy-groups graph is valid, clean, and safe under include-all / exclude-filter', () => {
  const { config } = buildStashOverride({ cdn: false });
  const groups = config['proxy-groups'];
  const groupMap = new Map(groups.map((g) => [g.name, g]));

  assert.equal(groupMap.has('GLOBAL'), false, 'must omit Mihomo GLOBAL group');
  assert.deepEqual(groupMap.get('Direct')?.proxies, ['DIRECT']);

  const builtins = new Set(['DIRECT', 'REJECT', 'REJECT-DROP']);
  assert.deepEqual(groupMap.get('AdBlock')?.proxies, ['REJECT', 'REJECT-DROP', 'Direct']);
  for (const group of groups) {
    assert.equal((group.proxies || []).includes('PASS'), false, `group ${group.name} must not use Mihomo-only PASS`);
    if (group.type === 'select') {
      assert.equal(Object.hasOwn(group, 'url'), false, `select group ${group.name} must not have url`);
    }
    assert.notEqual(group.type, 'url-test', `Stash auto group ${group.name} must use smart instead of url-test`);
    if (group.type === 'smart') {
      for (const omitted of ['url', 'interval', 'lazy', 'tolerance', 'policy-priority']) {
        assert.equal(Object.hasOwn(group, omitted), false, `smart group ${group.name} must not have ${omitted}`);
      }
    }
    for (const forbidden of [
      'icon',
      'expected-status',
      'empty-fallback',
      'max-failed-times',
      'timeout',
      'exclude-type',
      'include-all-providers',
    ]) {
      assert.equal(Object.hasOwn(group, forbidden), false, `group ${group.name} must not have ${forbidden}`);
    }
    for (const field of ['filter', 'exclude-filter']) {
      if (group[field]) {
        assert.equal(/\(\?[=!]/.test(group[field]), false, `${group.name}.${field} must remain Go RE2-compatible`);
      }
    }
    for (const member of group.proxies || []) {
      assert.ok(groupMap.has(member) || builtins.has(member), `dangling member ${group.name} -> ${member}`);
    }
    if (group['exclude-filter']) {
      const re = compilePcreForTest(group['exclude-filter']);
      for (const member of group.proxies || []) {
        assert.equal(re.test(member), false, `exclude-filter on ${group.name} must not match member ${member}`);
      }
      for (const gName of groupMap.keys()) {
        if (group.proxies?.includes(gName)) {
          assert.equal(re.test(gName), false, `exclude-filter on ${group.name} must not match ${gName}`);
        }
      }
    }
  }

  // Acyclic check
  const visited = new Set();
  const visit = (name, visiting = new Set()) => {
    if (visited.has(name) || !groupMap.has(name)) return;
    assert.equal(visiting.has(name), false, `cycle detected at ${name}`);
    const next = new Set(visiting).add(name);
    for (const member of groupMap.get(name).proxies || []) visit(member, next);
    visited.add(name);
  };
  for (const name of groupMap.keys()) visit(name);

  // Verify region/auto groups use smart + include-all: true
  const autoGroup = groupMap.get('Auto (ex CN,HK)');
  assert.equal(autoGroup.type, 'smart');
  assert.equal(groupMap.get('Proxy-Auto')?.type, 'smart');
  assert.equal(groupMap.get('🇺🇸 United States-Auto')?.type, 'smart');
  assert.equal(autoGroup['include-all'], true);
  assert.equal(groupMap.get('Manual')['include-all'], true);
  assert.equal(groupMap.get('🇺🇸 United States')['include-all'], true);

  // Auto (ex CN,HK) exclude-filter excludes HK and mainland CN while preserving Taiwan and non-CN nodes (Go RE2)
  const autoExclude = compilePcreForTest(autoGroup['exclude-filter']);
  assert.equal(autoExclude.test('🇭🇰 Hong Kong 01'), true);
  assert.equal(autoExclude.test('🇨🇳 大陆节点'), true);
  assert.equal(autoExclude.test('🇹🇼 Taiwan 01'), false);
  assert.equal(autoExclude.test('🇺🇸 US 01'), false);
});

test('Stash rule-providers are pruned, clean, and rewrite URLs in CDN mode', () => {
  const raw = buildStashOverride({ cdn: false }).config;
  const cdn = buildStashOverride({ cdn: true }).config;
  assert.equal(Object.hasOwn(raw['rule-providers'], 'domestic_cn'), false, 'must prune inline domestic_cn provider');
  for (const setName of ['overseas_games_noncn', 'stripe_noncn', 'paypal_noncn', 'schwab_noncn', 'ibkr_noncn']) {
    assert.equal(Object.hasOwn(raw['rule-providers'], setName), false, `must prune ${setName} provider`);
  }

  for (const [name, provider] of Object.entries(raw['rule-providers'])) {
    assert.equal(Object.hasOwn(provider, 'path'), false, `${name} must not have path`);
    assert.equal(Object.hasOwn(provider, 'path-in-bundle'), false, `${name} must not have path-in-bundle`);
    if (provider.type === 'inline') {
      assert.equal(Object.hasOwn(provider, 'format'), false, `inline ${name} must not have format`);
      assert.equal(Object.hasOwn(provider, 'url'), false);
      assert.equal(Object.hasOwn(provider, 'interval'), false);
    } else if (provider.type === 'http') {
      assert.ok(provider.interval >= 86400 && provider.interval <= 93600);
    }
  }

  assert.match(
    raw['rule-providers'].direct_bulk.url,
    /^https:\/\/raw\.githubusercontent\.com\/dgn0md\/myProxyRules\/main\/Rules\//,
  );
  assert.match(
    cdn['rule-providers'].direct_bulk.url,
    /^https:\/\/cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Rules\//,
  );
  assert.equal(raw['rule-providers'].apple_proxy, undefined);
  assert.equal(cdn['rule-providers'].apple_proxy, undefined);
  assert.equal(raw['rule-providers'].dns_domestic_cdn.url, 'https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt');
  assert.equal(cdn['rule-providers'].dns_domestic_cdn.url, 'https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt');
});

test('Stash CLI supports --check / --cdn --check and rejects unsupported compilation flags', () => {
  for (const args of [['--check'], ['--cdn', '--check']]) {
    const res = spawnSync(process.execPath, [BUILD_SCRIPT, ...args], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr || res.stdout);
  }
  for (const badFlag of ['--settings', '--subscription', '--output']) {
    const res = spawnSync(process.execPath, [BUILD_SCRIPT, badFlag], { encoding: 'utf8' });
    assert.notEqual(res.status, 0, `expected ${badFlag} to be rejected`);
  }
});

test('Stash custom override supports #!append custom WireGuard proxies, groupDefaults, and custom DoH', () => {
  const keyUs = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
  const built = buildStashOverride({
    cdn: true,
    dnsCn: ['tencent'],
    dnsForeign: ['quad9'],
    settings: {
      options: { 'Block PCDN': false },
      customProxies: [
        {
          name: 'US Custom WG',
          type: 'wireguard',
          server: '198.51.100.20',
          port: 2408,
          ip: '172.16.0.2',
          ipv6: '2606:4700:110::2',
          'private-key': keyUs,
          'public-key': 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
          reserved: [1, 2, 3],
          'remote-dns-resolve': true,
          dns: ['https://1.1.1.1/dns-query'],
        },
      ],
      groupDefaults: {
        AI: '🇯🇵 Japan',
        TikTok: '🇺🇸 United States',
        YouTube: '🇸🇬 Singapore',
      },
    },
  });

  assert.match(built.text, /^proxies: #!append$/m);
  const parsed = YAML.parse(built.text);
  assert.equal(parsed.proxies.length, 1);
  for (const wg of parsed.proxies) {
    assert.equal(wg.type, 'wireguard');
    assert.equal(Object.hasOwn(wg, 'remote-dns-resolve'), false);
    assert.equal(Object.hasOwn(wg, 'dns'), false);
  }
  const groupMap = new Map(parsed['proxy-groups'].map((g) => [g.name, g]));
  assert.equal(groupMap.get('AI').proxies[0], '🇯🇵 Japan');
  assert.equal(groupMap.get('TikTok').proxies[0], '🇺🇸 United States');
  assert.equal(groupMap.get('YouTube').proxies[0], '🇸🇬 Singapore');
  assert.deepEqual(parsed.dns.nameserver, ['https://dns.quad9.net/dns-query']);
  assert.deepEqual(parsed.dns['proxy-server-nameserver'], ['https://doh.pub/dns-query']);
  assert.equal(Object.hasOwn(parsed.hosts, '+.mcdn.bilivideo.com'), false);
  assert.match(built.text, /导出模式：myProxyRules 本地工作台自定义配置/);
  assert.doesNotMatch(built.text, /最新 Raw SHA-256：/);

  const directDefaultBuilt = buildStashOverride({
    custom: true,
    settings: { groupDefaults: { Emby: 'Direct', 'Apple Services': 'Direct' } },
  });
  const directDefaultParsed = YAML.parse(directDefaultBuilt.text);
  assert.deepEqual(directDefaultParsed.dns['nameserver-policy']['rule-set:emby'], [
    'https://dns.alidns.com/dns-query',
    'https://doh.pub/dns-query',
  ]);
  assert.deepEqual(directDefaultParsed.dns['nameserver-policy']['rule-set:apple'], [
    'https://cloudflare-dns.com/dns-query',
    'https://dns.quad9.net/dns-query',
  ]);
});

test('Stash Block Proxy QUIC emits top-level AND rule without classical nesting and anchors chainedExclude safely', () => {
  const built = buildStashOverride({
    settings: {
      options: { 'Block Proxy QUIC': true, 'Chain Proxy': true, 'Block PCDN': true },
      customProxies: [
        { name: 'US', type: 'ss', server: 'landing.example.com', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      ],
    },
  });
  const parsed = YAML.parse(built.text);
  assert.equal(Object.hasOwn(parsed['rule-providers'], 'block_foreign_quic'), false);
  const quicRule = parsed.rules.find((r) => r.startsWith('AND,((NETWORK,UDP),(DST-PORT,443),(NOT,'));
  assert.ok(quicRule && quicRule.endsWith(',REJECT,pre-matching'));
  assert.ok(
    quicRule.includes('(AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn)))))'),
    'Stash QUIC rule must exempt exact domestic_cn diff',
  );
  assert.equal(
    Object.hasOwn(parsed.hosts, '+.mcdn.bilivideo.com'),
    false,
    'PCDN uses rcode NXDOMAIN, not 0.0.0.0 hosts',
  );
  assert.equal(parsed.dns['nameserver-policy']['+.mcdn.bilivideo.com'], 'rcode://name_error');

  const usGroup = parsed['proxy-groups'].find((g) => g.name === '🇺🇸 United States');
  const usExclude = compilePcreForTest(usGroup['exclude-filter']);
  assert.equal(usExclude.test('🇺🇸 US'), true, 'exact chained node name must be excluded');
  assert.equal(usExclude.test('🇺🇸 US 01'), false, 'anchored chainedExclude must not drop US 01');
});

test('Stash includes wificalling_us/wificalling_hk routing before cn and extracts static US domains for DNS', () => {
  const { config } = buildStashOverride({ cdn: false });
  const { rules, dns } = config;
  const providers = config['rule-providers'];

  const usIdx = rules.indexOf('RULE-SET,wificalling_us,🇺🇸 United States');
  const hkIdx = rules.indexOf('RULE-SET,wificalling_hk,🇭🇰 Hong Kong');
  const cnIdx = rules.findIndex((r) => r.startsWith('AND,((RULE-SET,cn),'));
  assert.ok(usIdx !== -1 && hkIdx !== -1 && cnIdx !== -1);
  assert.ok(usIdx < cnIdx && hkIdx < cnIdx);

  assert.ok(dns['fake-ip-filter'].includes('rule-set:wificalling_us_dns'));
  assert.deepEqual(providers.wificalling_us_dns.payload, [
    'epdg.epc.att.net',
    'sentitlement2.mobile.att.net',
    'vvm.mobile.att.net',
    'wo.vzwwo.com',
    'spg.vzw.com',
  ]);
  assert.deepEqual(dns['nameserver-policy']['rule-set:wificalling_us_dns'], [
    'https://cloudflare-dns.com/dns-query',
    'https://dns.quad9.net/dns-query',
  ]);
  assert.equal(Object.hasOwn(providers, 'wificalling_hk_dns'), false);
});

test('Stash smartPolicyPriority inverts neutral factors to 1/priority on smart groups and validates inputs', () => {
  const { config } = buildStashOverride({
    smartPolicyPriority: [
      { pattern: 'Premium|高倍', priority: 1.5 },
      { pattern: '低倍|免费', priority: 0.5 },
    ],
  });
  const smartGroups = config['proxy-groups'].filter((g) => g.type === 'smart');
  assert.ok(smartGroups.length > 0);
  for (const group of smartGroups) {
    assert.equal(group['policy-priority'], 'Premium|高倍:0.6667;低倍|免费:2', group.name);
  }
  for (const group of config['proxy-groups'].filter((g) => g.type !== 'smart')) {
    assert.equal(Object.hasOwn(group, 'policy-priority'), false, `${group.name} must not carry policy-priority`);
  }

  for (const invalid of [
    [{ pattern: 'a:b', priority: 1.2 }],
    [{ pattern: 'a;b', priority: 1.2 }],
    [{ pattern: 'US', priority: 0 }],
    [{ pattern: 'US', priority: 100000 }],
    [{ pattern: 'US', priority: 1e-320 }],
  ]) {
    assert.throws(() => buildStashOverride({ smartPolicyPriority: invalid }));
  }
});

test('Stash includes Apple Location group with REJECT option and extracted static DNS domains', () => {
  const { config } = buildStashOverride({ cdn: false });
  const group = config['proxy-groups'].find((g) => g.name === 'Apple Location');
  assert.ok(group, 'Apple Location group must exist in Stash override');
  assert.ok(group.proxies.includes('Direct'));
  assert.ok(group.proxies.includes('REJECT'));
  assert.ok(config.rules.indexOf('RULE-SET,apple_location,Apple Location') >= 0);
  assert.ok(
    config.rules.indexOf('RULE-SET,apple_location,Apple Location') <
      config.rules.indexOf('RULE-SET,apple_siri_domains,Siri AI'),
  );
  assert.ok(config.dns['fake-ip-filter'].includes('rule-set:apple_location_dns'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('+.gs-loc.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('+.gs-loc-cn.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('cl3.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('cl2-cn.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('iphone-ld.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('gsp85-cn-ssl.ls.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('gspe79-ssl.ls.apple.com'));
  assert.ok(config['rule-providers'].apple_location_dns.payload.includes('gspe19-2-cn-ssl.ls.apple.com'));

  const rejected = buildStashOverride({
    cdn: false,
    custom: true,
    settings: { groupDefaults: { 'Apple Location': 'REJECT' } },
  }).config;
  assert.equal(rejected['proxy-groups'].find((g) => g.name === 'Apple Location').proxies[0], 'REJECT');
  assert.equal(rejected.dns['nameserver-policy']['rule-set:apple_location_dns'], 'rcode://name_error');
  assert.equal(rejected.dns['use-hosts'], true);
  const policyKeys = Object.keys(config.dns['nameserver-policy']);
  assert.ok(policyKeys.indexOf('rule-set:category-stun') < policyKeys.indexOf('rule-set:geolocation-!cn'));
  assert.ok(policyKeys.indexOf('rule-set:category-stun') < policyKeys.indexOf('rule-set:cn'));

  const disabled = buildStashOverride({
    cdn: false,
    custom: true,
    settings: { options: { 'Apple Location': false } },
  }).config;
  assert.ok(!disabled.dns['fake-ip-filter'].includes('rule-set:apple_location_dns'));
});
