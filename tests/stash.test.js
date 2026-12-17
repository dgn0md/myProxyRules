'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require('yaml');
const { buildStashOverride, extractDomainPayloadFromList } = require('../tools/build-stash');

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
  for (const [filePath, cdn] of [
    [RAW_FILE, false],
    [CDN_FILE, true],
  ]) {
    const text = fs.readFileSync(filePath, 'utf8');
    const built = buildStashOverride({ cdn });
    assert.equal(text, built.text, `${path.basename(filePath)} is out of date`);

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
  assert.deepEqual(dns.nameserver, ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query']);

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
});

test('Stash routing pins DoH endpoints before body rules and strips Mihomo-specific bloat', () => {
  const { config } = buildStashOverride({ cdn: false });
  const { rules } = config;

  assert.equal(rules[0], 'DST-PORT,853,REJECT,pre-matching');
  assert.equal(rules.at(-1), 'MATCH,Final');

  const firstBodyRuleIdx = rules.indexOf('RULE-SET,apple_bulk_direct,Apple Bulk');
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
    'DOMAIN,dns.google,Auto (ex CN,HK)',
    'IP-CIDR,1.1.1.1/32,Auto (ex CN,HK),no-resolve',
    'IP-CIDR,1.0.0.1/32,Auto (ex CN,HK),no-resolve',
    'IP-CIDR,8.8.8.8/32,Auto (ex CN,HK),no-resolve',
    'IP-CIDR,8.8.4.4/32,Auto (ex CN,HK),no-resolve',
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
      'AND,((NETWORK,TCP),(DST-PORT,80),(RULE-SET,mcc_ip,no-resolve),(NOT,((DOMAIN-REGEX,.+)))),Microsoft Bulk',
    ),
    'must keep mcc_ip logical rule',
  );
  assert.ok(
    rules.includes(
      'AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn)))),Direct',
    ),
    'must emit domestic_cn as a native Stash logical rule',
  );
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

  // Verify region/auto groups use include-all: true
  const autoGroup = groupMap.get('Auto (ex CN,HK)');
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
    raw['rule-providers'].apple_bulk_direct.url,
    /^https:\/\/raw\.githubusercontent\.com\/dgn0md\/myProxyRules\/main\/Rules\//,
  );
  assert.match(
    cdn['rule-providers'].apple_bulk_direct.url,
    /^https:\/\/cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Rules\//,
  );
  assert.match(
    raw['rule-providers'].apple_proxy.url,
    /^https:\/\/raw\.githubusercontent\.com\/blackmatrix7\/ios_rule_script\/master\//,
  );
  assert.match(
    cdn['rule-providers'].apple_proxy.url,
    /^https:\/\/cdn\.jsdelivr\.net\/gh\/blackmatrix7\/ios_rule_script@master\//,
  );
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

test('Stash custom override supports multi-region WARP pool, #!append proxies, strict anti-misalignment, and custom DoH', () => {
  const keyUs = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
  const keyHk = 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM=';
  const built = buildStashOverride({
    cdn: true,
    dnsCn: ['tencent'],
    dnsForeign: ['google'],
    settings: {
      options: { 'Cloudflare WARP': true, 'Block PCDN': false },
      warpProfiles: [
        {
          relay: '🇺🇸 United States',
          ip: '172.16.0.2',
          ipv6: '2606:4700:110::2',
          'private-key': keyUs,
          reserved: [1, 2, 3],
        },
        { relay: '🇭🇰 Hong Kong', ip: '172.16.0.4', 'private-key': keyHk },
      ],
      groupDefaults: {
        AI: '🇺🇸 United States WARP',
        TikTok: 'Cloudflare WARP',
        YouTube: '🇭🇰 Hong Kong WARP',
      },
    },
  });

  assert.match(built.text, /^proxies: #!append$/m);
  const parsed = YAML.parse(built.text);
  assert.equal(parsed.proxies.length, 2);
  for (const wg of parsed.proxies) {
    assert.equal(wg.type, 'wireguard');
    assert.equal(Object.hasOwn(wg, 'remote-dns-resolve'), false);
    assert.equal(Object.hasOwn(wg, 'dns'), false);
  }
  const groupMap = new Map(parsed['proxy-groups'].map((g) => [g.name, g]));
  for (const strictName of ['AI', 'Google', 'Meta']) {
    assert.ok(groupMap.get(strictName).proxies.includes('🇺🇸 United States WARP'));
    assert.ok(!groupMap.get(strictName).proxies.includes('Cloudflare WARP'));
    assert.ok(!groupMap.get(strictName).proxies.includes('🇭🇰 Hong Kong WARP'));
  }
  assert.equal(groupMap.get('AI').proxies[0], '🇺🇸 United States WARP');
  assert.ok(!groupMap.get('Siri AI').proxies.includes('Cloudflare WARP'));
  assert.equal(groupMap.get('TikTok').proxies[0], 'Cloudflare WARP');
  assert.equal(groupMap.get('YouTube').proxies[0], '🇭🇰 Hong Kong WARP');
  assert.deepEqual(parsed.dns.nameserver, ['https://dns.google/dns-query']);
  assert.deepEqual(parsed.dns['proxy-server-nameserver'], ['https://doh.pub/dns-query']);
  assert.equal(Object.hasOwn(parsed.hosts, '+.mcdn.bilivideo.com'), false);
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

test('Stash override retains Automation group and ai_api_automation while stripping listeners, IN-NAME, and PROCESS-PATH-REGEX', () => {
  const built = buildStashOverride({
    settings: {
      options: { 'Automation Isolation': true, 'Chain Proxy': true },
      customProxies: [
        { name: 'US Landing', type: 'ss', server: '192.0.2.81', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      ],
    },
  });
  const parsed = YAML.parse(built.text);
  assert.equal(Object.hasOwn(parsed, 'listeners'), false);
  const autoGroup = parsed['proxy-groups'].find((g) => g.name === 'Automation');
  assert.ok(autoGroup, 'Stash must retain Automation group when Automation Isolation is enabled');
  assert.ok(!autoGroup.proxies.includes('Chain Exit'));
  assert.ok(parsed.rules.includes('RULE-SET,ai_api_automation,Automation'));
  assert.ok(parsed.dns['nameserver-policy']['rule-set:ai_api_automation_dns']);
  assert.equal(
    parsed.rules.some((r) => r.includes('IN-NAME,') || r.includes('PROCESS-PATH-REGEX,')),
    false,
  );
});
