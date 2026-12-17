'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { build, load } = require('../tools/build');
const { loadScript } = require('../Test/lib/loader');
const YAML = require('yaml');
const fixtures = require('../Test/lib/fixtures');
const siriAiGroup = 'Siri AI';
const siriAiOption = 'Apple Intelligence';
const appleProxyGroup = 'Apple Services';
const appleBulkDirectGroup = 'Apple Bulk';
const appleBulkDirectOption = 'Apple Bulk';
const domesticDnsResolvers = ['https://dns.alidns.com/dns-query#DIRECT', 'https://doh.pub/dns-query#DIRECT'];
const siriDnsResolvers = [
  `https://cloudflare-dns.com/dns-query#${siriAiGroup}`,
  `https://dns.google/dns-query#${siriAiGroup}`,
];
const dnsRouteFor = (resolver) => resolver.split('#')[1]?.split('&')[0];
const autoGroup = 'Auto (ex CN,HK)';
const proxy = (name) => ({ name, type: 'ss', server: '192.0.2.1', port: 443, cipher: 'aes-128-gcm', password: 'test' });
const clean = () => ({
  proxies: [proxy('美国 测试')],
});
// Combined DNS policy keys retain each provider name in their ordered comma-separated key.
function policyKeyForRuleSet(config, provider) {
  const prefix = 'rule-set:';
  return Object.keys(config.dns['nameserver-policy']).find(
    (key) => key.startsWith(prefix) && key.slice(prefix.length).split(',').includes(provider),
  );
}
function policyForRuleSet(config, provider) {
  const key = policyKeyForRuleSet(config, provider);
  return key ? config.dns['nameserver-policy'][key] : undefined;
}
const REPO_RULES_PREFIX = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';
function providerPayload(config, name) {
  const provider = config['rule-providers'][name];
  if (!provider) return [];
  if (Array.isArray(provider.payload)) return provider.payload;
  if (provider.type === 'http' && provider.url?.startsWith(REPO_RULES_PREFIX)) {
    const file = path.join(__dirname, '..', 'Rules', provider.url.slice(REPO_RULES_PREFIX.length));
    return fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        if (line.startsWith('DOMAIN,')) return line.slice('DOMAIN,'.length);
        if (line.startsWith('DOMAIN-SUFFIX,')) return `+.${line.slice('DOMAIN-SUFFIX,'.length)}`;
        return line;
      });
  }
  return [];
}
function assertPolicyGraph(config) {
  const groups = new Map(config['proxy-groups'].map((g) => [g.name, g]));
  const nodes = new Set(config.proxies.map((p) => p.name));
  const builtins = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE']);
  assert.equal(groups.size, config['proxy-groups'].length, 'duplicate group names');
  assert.equal(nodes.size, config.proxies.length, 'duplicate node names');
  for (const name of groups.keys()) assert.ok(!nodes.has(name), `node collides with group ${name}`);
  const exists = (name) => groups.has(name) || nodes.has(name) || builtins.has(name);
  for (const g of groups.values()) {
    for (const p of g.proxies || []) assert.ok(exists(p), `dangling ${g.name} → ${p}`);
  }
  const visited = new Set();
  function visit(name, visiting = new Set()) {
    if (visited.has(name) || !groups.has(name)) return;
    assert.ok(!visiting.has(name), `cycle at ${name}`);
    const next = new Set(visiting).add(name);
    for (const target of groups.get(name).proxies || []) visit(target, next);
    visited.add(name);
  }
  for (const g of groups.keys()) visit(g);
  for (const rule of config.rules) {
    const parts = rule.split(',');
    const target = parts.at(-1) === 'no-resolve' ? parts.at(-2) : parts.at(-1);
    assert.ok(exists(target), `unknown rule target ${rule}`);
  }
  const providerPayloads = Object.values(config['rule-providers']).map((provider) =>
    provider.type === 'inline' ? provider.payload : [],
  );
  const refs = JSON.stringify([config.rules, config.dns, providerPayloads]);
  for (const match of refs.matchAll(/RULE-SET,([A-Za-z0-9_!@.-]+)/g))
    assert.ok(config['rule-providers'][match[1]], `missing provider ${match[1]}`);
  const dnsRuleSetProviders = new Set([
    ...Object.keys(config.dns['nameserver-policy'] || {})
      .filter((key) => key.startsWith('rule-set:'))
      .flatMap((key) => key.slice('rule-set:'.length).split(',')),
    ...(config.dns['fake-ip-filter'] || [])
      .filter((key) => key.startsWith('rule-set:'))
      .flatMap((key) => key.slice('rule-set:'.length).split(',')),
  ]);
  for (const provider of dnsRuleSetProviders)
    assert.ok(config['rule-providers'][provider], `missing policy provider ${provider}`);
  const httpIntervals = [];
  for (const [key, provider] of Object.entries(config['rule-providers'])) {
    if (provider.type !== 'inline') {
      assert.ok(provider.interval >= 86400 && provider.interval <= 93600, `${key} interval out of range`);
      if (provider.type === 'http') httpIntervals.push(provider.interval);
    }
    assert.ok(
      refs.includes(`RULE-SET,${key},`) ||
        refs.includes(`RULE-SET,${key})`) ||
        refs.includes(`rule-set:${key}"`) ||
        dnsRuleSetProviders.has(key),
      `unused provider ${key}`,
    );
  }
  assert.equal(new Set(httpIntervals).size, httpIntervals.length, 'HTTP rule-provider intervals must be staggered');
  for (const p of config.proxies) if (p['dialer-proxy']) assert.ok(exists(p['dialer-proxy']));
}
function encryptedDns(config) {
  const dns = config.dns;
  assert.equal(dns['use-system-hosts'], false);
  assert.equal(dns['prefer-h3'], false);
  assert.ok(!dns.fallback);
  const arrays = ['default-nameserver', 'nameserver', 'proxy-server-nameserver', 'direct-nameserver'];
  const values = arrays.flatMap((key) => dns[key] || []);
  for (const field of ['nameserver-policy', 'proxy-server-nameserver-policy']) {
    for (const value of Object.values(dns[field] || {})) values.push(...(Array.isArray(value) ? value : [value]));
  }
  for (const value of values) {
    assert.match(value, /^(https|tls|quic|rcode):\/\//);
    assert.doesNotMatch(value, /skip-cert-verify=true|^system|^dhcp/);
    assert.doesNotMatch(value, /^https:\/\/cloudflare-dns\.com\/dns-query#.*&h3=true(?:&|$)/i);
    const fragment = value.split('#')[1];
    if (fragment) {
      const group = decodeURIComponent(fragment.split('&')[0]);
      assert.doesNotMatch(group, /[&=#]/, `DNS 出口组名必须 URL 安全：${value}`);
    }
  }
  assert.deepEqual(dns['default-nameserver'], [
    'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com',
    'https://1.12.12.12/dns-query#DIRECT&name-cert-verify=doh.pub',
  ]);
  const expectedDefaultNameserverGroup =
    config['proxy-groups'].some((g) => g.name === 'Final') && config['proxy-groups'].some((g) => g.name === autoGroup)
      ? 'Auto (ex CN,HK)'
      : 'Proxy';
  assert.deepEqual(dns.nameserver, [
    `https://cloudflare-dns.com/dns-query#${expectedDefaultNameserverGroup}`,
    `https://dns.google/dns-query#${expectedDefaultNameserverGroup}`,
  ]);
  assert.deepEqual(dns['proxy-server-nameserver'], [
    'https://dns.alidns.com/dns-query#DIRECT',
    'https://doh.pub/dns-query#DIRECT',
  ]);
  assert.deepEqual(config.hosts['dns.alidns.com'], ['223.5.5.5', '223.6.6.6']);
  assert.deepEqual(config.hosts['doh.pub'], ['1.12.12.12', '120.53.53.53']);
  assert.deepEqual(config.hosts['cloudflare-dns.com'], ['1.1.1.1', '1.0.0.1']);
  assert.deepEqual(config.hosts['dns.google'], ['8.8.8.8', '8.8.4.4']);
  assert.equal(config.hosts['one.one.one.one'], undefined);
}
test('sample-style country names cover regional groups and correct conflicting Taiwan flags', () => {
  const samples = [
    ['🇭🇰 Hong Kong', '🇭🇰 fixture HK endpoint'],
    ['🇸🇬 Singapore', '🇸🇬 fixture SG endpoint'],
    ['🇵🇭 Philippines', '🇵🇭 fixture PH endpoint'],
    ['🇮🇩 Indonesia', '🇮🇩 fixture ID endpoint'],
    ['🇻🇳 Vietnam', '🇻🇳 fixture VN endpoint'],
    ['🇦🇺 Australia', '🇦🇺 fixture AU endpoint'],
    ['🇮🇳 India', '🇮🇳 fixture IN endpoint'],
    ['🇰🇷 South Korea', '🇭🇰 fixture KR endpoint'],
    ['🇯🇵 Japan', '🇯🇵 fixture JP endpoint'],
    ['🇺🇸 United States', '🇺🇸 fixture US endpoint'],
    ['🇨🇦 Canada', '🇨🇦 fixture CA endpoint'],
    ['🇹🇼 Taiwan', '🇨🇳 fixture TW 台湾 endpoint'],
    ['🇩🇪 Germany', '🇩🇪 fixture DE endpoint'],
    ['🇬🇧 United Kingdom', '🇬🇧 fixture UK endpoint'],
    ['🇫🇷 France', '🇫🇷 fixture FR endpoint'],
    ['🇳🇱 Netherlands', '🇳🇱 fixture NL endpoint'],
    ['🇪🇸 Spain', '🇪🇸 fixture ES endpoint'],
    ['🇷🇺 Russia', '🇷🇺 fixture RU endpoint'],
    ['🇺🇦 Ukraine', '🇺🇦 fixture UA endpoint'],
    ['🇹🇷 Turkey', '🇹🇷 fixture TR endpoint'],
    ['🇳🇴 Norway', '🇳🇴 fixture NO endpoint'],
    ['🇨🇭 Switzerland', '🇨🇭 fixture CH endpoint'],
    ['🇸🇪 Sweden', '🇸🇪 fixture SE endpoint'],
    ['🇮🇪 Ireland', '🇮🇪 fixture IE endpoint'],
    ['🇹🇭 Thailand', '🇹🇭 fixture TH endpoint'],
    ['🇲🇾 Malaysia', '🇲🇾 fixture MY endpoint'],
  ];
  const config = build({ subscription: { proxies: samples.map(([, name]) => proxy(name)) } }).config;
  for (const [region, name] of samples) {
    const group = config['proxy-groups'].find((entry) => entry.name === region);
    assert.ok(group, `missing region group ${region}`);
    const normalized = name.replace(
      /^[\u{1F1E6}-\u{1F1FF}]{2}/u,
      { '🇹🇼 Taiwan': '🇹🇼', '🇰🇷 South Korea': '🇰🇷' }[region] || name.match(/^[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0],
    );
    assert.ok(group.proxies.includes(normalized), `${name} should be in ${region}`);
  }
  assert.ok(config.proxies.some((entry) => entry.name === '🇹🇼 fixture TW 台湾 endpoint'));
  assert.ok(config.proxies.some((entry) => entry.name === '🇰🇷 fixture KR endpoint'));
});

test('sample multiplier and residential labels enter their matching groups without treating node indices as rates', () => {
  const names = [
    '🇭🇰 fixture 6x home broadband',
    '🇭🇰 fixture 3x residential',
    '🇺🇸 fixture 10x residential [manual proxy only]',
    '🇯🇵 fixture route 14| BGP',
    '🇹🇼 Taiwan residential endpoint HINET',
    '🇺🇸 fixture speed 08| ordinary',
    '🇺🇸 fixture 1.5x residential',
    '🇸🇬 fixture 0.5x residential',
    '🇺🇸 fixture 1.0x standard',
    '🇩🇪 fixture 2倍率 residential',
  ];
  const config = build({ subscription: { proxies: names.map(proxy) } }).config;
  const members = (name) => config['proxy-groups'].find((group) => group.name === name)?.proxies || [];
  for (const name of names.slice(0, 3)) assert.ok(members('High Rate').includes(name), `${name} should be high rate`);
  assert.ok(members('High Rate').includes(names[6]), '1.5x should be high rate');
  assert.ok(members('Low Rate').includes(names[7]), '0.5x should be low rate');
  assert.ok(members('High Rate').includes(names[9]), '2倍率 should be high rate');
  assert.ok(!members('High Rate').includes(names[5]), 'node index 08 is not a multiplier');
  assert.ok(!members('High Rate').includes(names[8]), '1.0x is not a high multiplier');
  for (const name of [names[0], names[1], names[2], names[4]])
    assert.ok(members('Residential').includes(name), `${name} should be residential`);
  assert.ok(members('🇯🇵 Japan').includes(names[3]));
});

test('announcement and website rows are filtered even when they contain a recognized region', () => {
  const blocked = [
    'Panel: www.example.invalid',
    '🇺🇸 residential provider website: https://example.invalid/help',
    '🇺🇸 US service announcement: https://example.invalid/info',
  ];
  const validWarningNode = '🇺🇸 10x US residential [manual proxy only]';
  const config = build({ subscription: { proxies: [...blocked, validWarningNode].map(proxy) } }).config;
  for (const name of blocked) assert.ok(!config.proxies.some((entry) => entry.name.includes(name)));
  assert.ok(config.proxies.some((entry) => entry.name === validWarningNode));
  assert.ok(
    config['proxy-groups'].find((group) => group.name === '🇺🇸 United States').proxies.includes(validWarningNode),
  );
});

test('static provider has all sample region groups and compatible filters preserve regional backups', () => {
  const config = build().config;
  const regions = [
    '🇭🇰 Hong Kong',
    '🇯🇵 Japan',
    '🇺🇸 United States',
    '🇸🇬 Singapore',
    '🇹🇼 Taiwan',
    '🇰🇷 South Korea',
    '🇦🇺 Australia',
    '🇮🇳 India',
    '🇨🇦 Canada',
    '🇩🇪 Germany',
    '🇬🇧 United Kingdom',
    '🇫🇷 France',
    '🇳🇱 Netherlands',
    '🇪🇸 Spain',
    '🇷🇺 Russia',
    '🇺🇦 Ukraine',
    '🇹🇷 Turkey',
    '🇳🇴 Norway',
    '🇨🇭 Switzerland',
    '🇸🇪 Sweden',
    '🇮🇪 Ireland',
    '🇵🇭 Philippines',
    '🇮🇩 Indonesia',
    '🇻🇳 Vietnam',
    '🇹🇭 Thailand',
    '🇲🇾 Malaysia',
  ];
  for (const region of regions) {
    const group = config['proxy-groups'].find((entry) => entry.name === region);
    assert.ok(group, `static provider missing ${region}`);
    assert.ok(group.filter);
    assert.ok(group['exclude-filter']?.includes('官网'));
    assert.ok(!group['exclude-filter']?.includes('备用'), `${region} should retain backup nodes`);
    assert.doesNotMatch(group.filter, /\(\?:|\(\?[=!<]/, `${region} filter must be Mihomo-compatible`);
  }
  const other = config['proxy-groups'].find((entry) => entry.name === 'Other');
  assert.ok(other['exclude-filter']?.includes('panel'));
});
test('static provider removes contradictory mainland flag from Taiwan names before group filters', () => {
  const provider = build().config['proxy-providers'].Subscription;
  assert.equal(provider.override['proxy-name'].length, 2);
  for (const rule of provider.override['proxy-name']) assert.match(rule.pattern, /台湾/);
  assert.match(provider.override['proxy-name'][0].pattern, /🇨🇳/);
});

test('health checks use the Apple endpoint and require HTTP 200 in static and expanded modes', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    for (const group of config['proxy-groups'].filter((entry) => ['url-test', 'load-balance'].includes(entry.type))) {
      assert.equal(group.url, 'https://www.apple.com/library/test/success.html', group.name);
      assert.equal(group['expected-status'], 200, group.name);
    }
    if (!subscription) {
      assert.equal(
        config['proxy-providers'].Subscription['health-check'].url,
        'https://www.apple.com/library/test/success.html',
      );
      assert.equal(config['proxy-providers'].Subscription['health-check']['expected-status'], 200);
    }
    assert.equal(config.dns['cache-algorithm'], 'lru');
    assert.equal(config.dns['cache-max-size'], 1);
    assert.equal(config['disable-keep-alive'], true);
  }
});

test('static and expanded modes classify region codes containing zero-width spaces', () => {
  const name = 'H\u200bK sample';
  const expanded = build({ subscription: { proxies: [proxy(name)] } }).config;
  const hk = expanded['proxy-groups'].find((group) => group.name === '🇭🇰 Hong Kong');
  assert.ok(hk.proxies.some((member) => member.includes(name)));
  const staticFilter = build().config['proxy-groups'].find((group) => group.name === '🇭🇰 Hong Kong').filter;
  assert.equal(new RegExp(staticFilter.replace(/^\(\?i\)/, ''), 'i').test(name), true);
  assert.equal(new RegExp(staticFilter.replace(/^\(\?i\)/, ''), 'i').test('SH\u200bK sample'), false);
  const other = build().config['proxy-groups'].find((group) => group.name === 'Other')['exclude-filter'];
  assert.equal(new RegExp(other.replace(/^\(\?i\)/, ''), 'i').test(name), true);
});

test('mainland/Hong Kong auto-select group excludes those labels and keeps Taiwan', () => {
  const subscription = {
    proxies: [
      proxy('🇭🇰 香港 01'),
      proxy('HK 02 Hong Kong'),
      proxy('🇭🇰 Node 03'),
      proxy('HKG node 04'),
      proxy('🇨🇳 中国大陆 01'),
      proxy('大陆 上海 02'),
      proxy('CN node 03'),
      proxy('China-Guangzhou 04'),
      proxy('🇨🇳 中国台湾 TW 01'),
      proxy('🇯🇵 日本 01'),
      proxy('US Los Angeles 01'),
      proxy('PRC Mainland 02'),
    ],
  };
  const config = build({ subscription }).config;
  const group = config['proxy-groups'].find((entry) => entry.name === autoGroup);
  assert.ok(group);
  assert.equal(group.type, 'url-test');
  assert.equal(group.interval, 600);
  assert.ok(group.proxies.includes('🇹🇼 中国台湾 TW 01'));
  assert.ok(group.proxies.includes('🇯🇵 日本 01'));
  assert.ok(group.proxies.includes('🇺🇸 US Los Angeles 01'));
  assert.deepEqual(group.proxies, ['🇹🇼 中国台湾 TW 01', '🇯🇵 日本 01', '🇺🇸 US Los Angeles 01']);

  const staticConfig = build().config;
  const staticGroup = staticConfig['proxy-groups'].find((entry) => entry.name === autoGroup);
  assert.equal(staticGroup['include-all-providers'], true);
  assert.match(staticGroup['exclude-filter'], /香港/);
  assert.match(staticGroup['exclude-filter'], /大陆/);
  assert.ok(staticConfig['proxy-groups'].find((entry) => entry.name === 'Proxy').proxies.includes(autoGroup));
  assert.ok(staticConfig['proxy-groups'].find((entry) => entry.name === 'GLOBAL').proxies.includes(autoGroup));
  assert.ok(!staticConfig['proxy-groups'].some((entry) => entry.name === '自动选择'));
  const serviceGroupsWithGeneralCandidates = [
    'Google FCM',
    'YouTube',
    'GitHub',
    'Microsoft',
    appleBulkDirectGroup,
    'Telegram',
    'Game Services',
    'X (Twitter)',
    'Line',
    'Netflix',
    'Emby',
    'PikPak',
    'BT/PT',
    'Spotify',
    'Crypto',
    'PayPal',
    'Patreon',
    'EHentai',
    appleProxyGroup,
  ];
  for (const name of serviceGroupsWithGeneralCandidates) {
    assert.ok(
      staticConfig['proxy-groups'].find((entry) => entry.name === name).proxies.includes(autoGroup),
      `${name} should offer the replacement auto-select group`,
    );
  }
  for (const name of ['Google', 'AI', 'TikTok', 'Meta', siriAiGroup]) {
    assert.ok(
      !staticConfig['proxy-groups'].find((entry) => entry.name === name).proxies.includes(autoGroup),
      `${name} should retain its restricted regional candidates`,
    );
  }

  const disabled = build({ settings: { options: { [autoGroup]: false } } }).config;
  assert.ok(!disabled['proxy-groups'].some((entry) => entry.name === autoGroup));
  const explicitNewOption = build({ settings: { options: { [autoGroup]: true } } }).config;
  assert.ok(explicitNewOption['proxy-groups'].some((entry) => entry.name === autoGroup));
});

test('GLOBAL and default proxy prefer the requested available groups', () => {
  for (const subscription of [undefined, fixtures.typicalSubscription(), fixtures.minimalSubscription()]) {
    for (const enabled of [false, true]) {
      const config = build({
        subscription,
        settings: {
          options: {
            [autoGroup]: enabled,
          },
        },
      }).config;
      const groups = new Map(config['proxy-groups'].map((entry) => [entry.name, entry]));
      const global = groups.get('GLOBAL');
      const proxy = groups.get('Proxy');
      if (groups.has('🇺🇸 United States')) assert.equal(global.proxies[0], '🇺🇸 United States');
      else assert.ok(!global.proxies.includes('🇺🇸 United States'));
      if (enabled) assert.equal(proxy.proxies[0], autoGroup);
      else assert.ok(!(proxy.proxies || []).includes(autoGroup));
      assert.equal(new Set(global.proxies).size, global.proxies.length);
      assert.equal(new Set(proxy.proxies || []).size, (proxy.proxies || []).length);
      assertPolicyGraph(config);
    }
  }
});

test('domestic cn DNS policy follows the route toggle and excludes expat and non-cn sets', () => {
  const retiredModules = [
    'alibaba',
    'bilibili',
    'bytedance',
    'chinamobile',
    'chinatelecom',
    'chinaunicom',
    'huaweicloud',
    'jd',
    'netease',
    'sina',
    'tencent',
    'xiaomi',
    'xiaohongshu',
  ];
  const domesticResolvers = domesticDnsResolvers;
  for (const subscription of [undefined, clean()]) {
    const baseline = build({ subscription }).config;
    for (const options of [{}, { 'Direct Domestic Services': false }]) {
      const config = build({
        subscription,
        settings: { options },
      }).config;
      for (const field of ['nameserver', 'default-nameserver', 'proxy-server-nameserver', 'fake-ip-filter'])
        assert.deepEqual(config.dns[field], baseline.dns[field]);
      for (const provider of [
        'dns_domestic_cdn',
        'microsoft_bulk_direct',
        'overseas_games_bulk_direct',
        'pikpak_bulk_direct',
      ])
        assert.deepEqual(policyForRuleSet(config, provider), policyForRuleSet(baseline, provider));
      const enabled = options['Direct Domestic Services'] !== false;
      const domesticCnRule = 'RULE-SET,domestic_cn,Direct';
      assert.equal(config.rules.includes(domesticCnRule), enabled);
      assert.equal(!!config['rule-providers'].domestic_cn, enabled);
      assert.equal(!!config['rule-providers']['category-cn-expat'], enabled);
      assert.equal(!!config['rule-providers'].cn, enabled);
      assert.deepEqual(policyForRuleSet(config, 'domestic_cn'), enabled ? domesticResolvers : undefined);
      assert.equal(config['rule-providers'].domestic_vendors, undefined);
      assert.equal(config['rule-providers'].cn_tld, undefined);
      assert.equal(policyForRuleSet(config, 'cn'), undefined);
      assert.equal(policyForRuleSet(config, 'category-cn-expat'), undefined);
      assert.ok(!config.rules.includes('RULE-SET,cn,Direct'));
      if (enabled) {
        assert.equal(config['rule-providers'].domestic_cn.type, 'inline');
        assert.equal(config['rule-providers'].domestic_cn.behavior, 'classical');
        assert.deepEqual(config['rule-providers'].domestic_cn.payload, [
          'AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn))))',
        ]);
        assert.ok(config['rule-providers']['category-cn-expat'].url.endsWith('/geosite/category-cn-expat.mrs'));
        const cnExpatInterval = config['rule-providers']['category-cn-expat'].interval;
        assert.ok(cnExpatInterval >= 86400 && cnExpatInterval <= 93600);
        const policyKeys = Object.keys(config.dns['nameserver-policy']);
        const domesticCnPolicyKey = policyKeyForRuleSet(config, 'domestic_cn');
        const geolocationPolicyKey = policyKeyForRuleSet(config, 'geolocation-cn');
        const policyIndex = policyKeys.indexOf(domesticCnPolicyKey);
        const geolocationIndex = policyKeys.indexOf(geolocationPolicyKey);
        const providerOrder = domesticCnPolicyKey.slice('rule-set:'.length).split(',');
        assert.ok(
          geolocationIndex <= policyIndex &&
            (geolocationIndex < policyIndex ||
              providerOrder.indexOf('geolocation-cn') < providerOrder.indexOf('domestic_cn')),
          'geolocation-cn must precede domestic_cn in DNS policy',
        );
        const index = config.rules.indexOf(domesticCnRule);
        assert.ok(config.rules.indexOf('RULE-SET,dns_domestic_cdn,Direct') < index);
        assert.ok(config.rules.indexOf('RULE-SET,geolocation-cn,Direct') < index);
        assert.ok(index < config.rules.indexOf('RULE-SET,category-stun,Proxy'));
        assert.ok(index < config.rules.indexOf('RULE-SET,geolocation-!cn,Proxy'));
        for (const service of ['tiktok', 'ai', 'ads']) {
          const serviceIndex = config.rules.findIndex((entry) => entry.startsWith(`RULE-SET,${service},`));
          if (serviceIndex >= 0) assert.ok(serviceIndex < index);
        }
      }
      for (const source of retiredModules) {
        assert.equal(config['rule-providers'][`domestic_${source}`], undefined);
        assert.equal(config['rule-providers'][`domestic_${source}_noncn`], undefined);
      }
      assertPolicyGraph(config);
    }
  }
});

test('static provider applies enabled rate filters to every node-bearing group', () => {
  const rates = load().rateRegionDefinitions;
  const cases = [
    ['Filter Low Rate', 'Low Rate'],
    ['Filter High Rate', 'High Rate'],
  ];
  for (const [option, name] of cases) {
    const pattern = rates.find((entry) => entry.name === name).regex.source;
    const config = build({ settings: { options: { [option]: true } } }).config;
    for (const groupName of ['Manual', '🇺🇸 United States', 'Residential', 'Other']) {
      const group = config['proxy-groups'].find((entry) => entry.name === groupName);
      assert.ok(
        group?.['exclude-filter']?.includes(pattern),
        `${option} must exclude matching nodes from ${groupName}`,
      );
    }
  }
});

test('regional selectors default to their own auto-select groups only when those groups exist', () => {
  const regions = load().regionDefinitions.map((entry) => entry.name);
  for (const [label, config] of [
    ['static', build().config],
    ['expanded', build({ subscription: fixtures.typicalSubscription() }).config],
  ]) {
    const groups = new Map(config['proxy-groups'].map((entry) => [entry.name, entry]));
    for (const region of regions) {
      const group = groups.get(region);
      if (!group) continue;
      if (label === 'static' || groups.has(`${region}-Auto`)) {
        assert.equal(group.proxies[0], `${region}-Auto`, `${region} should default to its url-test`);
      } else {
        assert.equal(group.proxies.length, 1, `${region} single-node region should omit *-Auto`);
        assert.ok(!group.proxies.includes(`${region}-Auto`));
      }
    }
  }
  const noAutoSelect = build({
    subscription: fixtures.typicalSubscription(),
    settings: { options: { 'Region Auto Groups': false } },
  }).config;
  for (const region of regions) {
    const group = noAutoSelect['proxy-groups'].find((entry) => entry.name === region);
    if (group) assert.notEqual(group.proxies[0], `${region}-Auto`, `${region} has no auto-select target`);
  }
});

test('default script and provider YAML have complete graphs and encrypted DNS', () => {
  for (const config of [build({ subscription: fixtures.typicalSubscription() }).config, build().config]) {
    assertPolicyGraph(config);
    encryptedDns(config);
    assert.equal(config['allow-lan'], false);
    assert.equal(config['log-level'], 'warning');
    assert.equal(config.profile['store-fake-ip'], false);
    assert.equal(config.tun.stack, 'mips');
    assert.equal(config.tun.mtu, 1500);
    assert.equal(config.tun['udp-timeout'], 120);
    assert.deepEqual(config.tun['dns-hijack'], ['any:53', 'tcp://any:53']);
    const providers = config['rule-providers'];
    assert.equal(providers.cn.interval, 87000);
    assert.equal(providers['geolocation-!cn'].interval, 87600);
    assert.equal(providers['geolocation-cn'].interval, 88200);
    assert.equal(providers.cn_ip.interval, 88800);
    assert.equal(providers.apple.interval, 89400);
    assert.equal(providers['category-ads-all'].interval, 90000);
  }
});
test('changing the test URL does not add a global Apple-domain routing or DNS exception', () => {
  for (const subscription of [undefined, clean()]) {
    for (const domesticFirst of [false, true]) {
      const config = build({
        subscription,
        settings: {
          options: {
            'Direct Domestic Services': domesticFirst,
            'Block Proxy QUIC': true,
          },
        },
      }).config;
      assert.ok(!config.rules.some((rule) => rule.startsWith('DOMAIN,cp.cloudflare.com,')));
      assert.ok(!config.rules.some((rule) => rule.startsWith('DOMAIN,www.apple.com,')));
      assert.equal(config.dns['nameserver-policy']['cp.cloudflare.com'], undefined);
      assert.equal(config.dns['nameserver-policy']['www.apple.com'], undefined);
    }
  }
});
test('sniffing recovers pure-IP domain metadata and overrides destinations', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    assert.equal(config.sniffer.enable, true);
    assert.equal(config.sniffer['parse-pure-ip'], true);
    assert.equal(config.sniffer['force-dns-mapping'], true);
    assert.equal(config.sniffer['override-destination'], true);
    for (const protocol of ['HTTP', 'TLS', 'QUIC']) {
      assert.ok(config.sniffer.sniff[protocol].ports.length > 0);
      assert.ok(!config.sniffer.sniff[protocol]['override-destination']);
    }
    encryptedDns(config);
    assert.equal(
      build({ subscription, settings: { options: { 'Domain Sniffing': false } } }).config.sniffer.enable,
      false,
    );
  }
});
test('Apple download direct, Siri, and AppleProxy precede advertising and general Apple proxy fallback', () => {
  const config = build().config;
  const rules = config.rules;
  assert.equal(config['rule-providers'].apple_cn, undefined);
  assert.equal(config['rule-providers'].apple_cn_regex, undefined);
  assert.ok(!config['proxy-groups'].some((g) => g.name === 'Other Apple Service'));
  assert.ok(
    rules.indexOf(`RULE-SET,apple_bulk_direct,${appleBulkDirectGroup}`) <
      rules.indexOf(`RULE-SET,apple_siri_domains,${siriAiGroup}`),
  );
  assert.ok(
    rules.indexOf(`RULE-SET,apple_proxy,${appleProxyGroup}`) < rules.indexOf('RULE-SET,category-ads-all,AdBlock'),
  );
  assert.ok(rules.indexOf('RULE-SET,category-ads-all,AdBlock') < rules.indexOf(`RULE-SET,apple,${appleProxyGroup}`));
  assert.ok(rules.indexOf(`RULE-SET,apple,${appleProxyGroup}`) < rules.indexOf('RULE-SET,dns_domestic_cdn,Direct'));
  assert.ok(
    rules.indexOf(`RULE-SET,apple_cdn_regex,${appleProxyGroup}`) < rules.indexOf('RULE-SET,geolocation-cn,Direct'),
  );
  const apple = rules.indexOf(`RULE-SET,apple_siri_regex,${siriAiGroup}`);
  const appleProxyDynamic = rules.indexOf(`RULE-SET,apple_proxy,${appleProxyGroup}`);
  assert.ok(apple >= 0);
  assert.equal(rules[apple + 1], `AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET,apple_siri_regex)),REJECT`);
  assert.ok(appleProxyDynamic >= 0);
  for (const ref of [
    'RULE-SET,category-ads-all,AdBlock',
    'RULE-SET,httpdns,AdBlock',
    `RULE-SET,apple,${appleProxyGroup}`,
  ])
    assert.ok(apple < rules.indexOf(ref));
  assert.ok(!rules.includes('RULE-SET,block_foreign_quic,REJECT'));
  assert.ok(!providerPayload(config, 'apple_siri_domains').includes('+.smoot.apple.com'));
  assert.ok(!providerPayload(config, 'apple_siri_domains').includes('+.apple.com'));
  assert.equal(config['proxy-groups'].find((g) => g.name === siriAiGroup).proxies[0], '🇺🇸 United States');
  const products = config['proxy-groups'].find((g) => g.name === appleProxyGroup);
  assert.equal(products.proxies[0], '🇺🇸 United States');
  assert.ok(products.proxies.includes('Direct'));
  assert.equal(config['proxy-groups'].find((g) => g.name === appleBulkDirectGroup).proxies[0], 'Direct');
  assert.equal(config['proxy-groups'].find((g) => g.name === 'Microsoft').proxies[0], 'Proxy');
  assert.equal(config['proxy-groups'].find((g) => g.name === 'Google FCM').proxies[0], 'Proxy');
  assert.ok(config.rules.includes(`RULE-SET,apple_ip,${appleProxyGroup},no-resolve`));
  assert.ok(
    rules.indexOf(`RULE-SET,apple_ip,${appleProxyGroup},no-resolve`) <
      rules.indexOf('RULE-SET,cn_ip,Direct,no-resolve'),
  );
  assert.equal(dnsRouteFor(policyForRuleSet(config, 'apple_siri_regex')[0]), siriAiGroup);
  assert.equal(dnsRouteFor(policyForRuleSet(config, 'apple_siri_domains')[0]), siriAiGroup);
  assert.deepEqual(policyForRuleSet(config, 'apple_bulk_direct'), domesticDnsResolvers);
  assert.equal(policyForRuleSet(config, 'apple_upload_download_direct'), undefined);
  assert.equal(policyForRuleSet(config, 'apple_download_direct'), undefined);
  assert.equal(policyForRuleSet(config, 'apple_download_direct_cdn_regex'), undefined);
  const siriDomainsRoute = rules.indexOf(`RULE-SET,apple_siri_domains,${siriAiGroup}`);
  assert.ok(siriDomainsRoute >= 0 && siriDomainsRoute < appleProxyDynamic);
  assert.ok(config.dns['fake-ip-filter'].includes('rule-set:apple_siri_domains'));
  for (const domain of [
    'apple-native-relay.apple.com',
    'api-siri-prod.apple.com',
    'api-siri-prod.apple.com.edgesuite.net',
    'api-siri-prod.apple.com.edgekey.net',
    'api-siri-prod.apple.com.akamaized.net',
    'api-siri-prod.apple.com.akadns.net',
    'gdmf.apple.com',
    'gdmf-ados.apple.com',
    'mesu.apple.com',
    'mesu-cdn.apple.com.akadns.net',
    'mesu.g.aaplimg.com',
    'swallow.apple.com',
    'swallow-apple-com.v.aaplimg.com',
    'gateway.icloud.com',
    'setup.icloud.com',
    'bag-cdn.itunes-apple.com.akadns.net',
    'bag.itunes.g.aaplimg.com',
    'configuration.apple.com.akadns.net',
  ]) {
    assert.ok(providerPayload(config, 'apple_siri_domains').includes(domain), `missing Siri domain ${domain}`);
  }
  assert.ok(
    providerPayload(config, 'apple_siri_regex').some(
      (rule) =>
        rule.includes('mesu|bag|configuration|gdmf|swallow|sequoia|dejavu|gs-loc') &&
        rule.includes('edgesuite') &&
        rule.includes('aaplimg'),
    ),
    'missing anchored Apple CDN CNAME regex in apple_siri_regex',
  );
  const lsRule = providerPayload(config, 'apple_siri_regex').find((rule) => rule.includes('ssl\\.ls\\.apple\\.com'));
  const cdnRule = providerPayload(config, 'apple_siri_regex').find((rule) => rule.includes('gs-loc'));
  const gatewayRule = providerPayload(config, 'apple_siri_regex').find((rule) => rule.includes('gateway|setup'));
  const extractAndNotRegexes = (rule) => {
    const match = rule.match(/^AND,\(\(DOMAIN-REGEX,(.+)\),\(NOT,\(\(DOMAIN-REGEX,(.+)\)\)\)\)$/);
    assert.ok(match, `unexpected AND/NOT regex rule: ${rule}`);
    return [new RegExp(match[1], 'i'), new RegExp(match[2], 'i')];
  };
  const [lsMatch, lsNotCn] = extractAndNotRegexes(lsRule);
  const [cdnMatch, cdnNotCn] = extractAndNotRegexes(cdnRule);
  const [gatewayMatch, gatewayNotCn] = extractAndNotRegexes(gatewayRule);
  for (const host of [
    'gspe1-ssl.ls.apple.com',
    'gspe1-ssl.ls.apple.com.edgesuite.net',
    'gspe35-ssl.ls.apple.com.edgekey.net',
  ]) {
    assert.ok(lsMatch.test(host) && !lsNotCn.test(host), `expected apple_siri_regex to match ${host}`);
  }
  for (const host of [
    'configuration.ls.apple.com.edgesuite.net',
    'gs-loc.apple.com.edgesuite.net',
    'mesu-cdn.origin-apple.com.akadns.net',
  ]) {
    assert.ok(cdnMatch.test(host) && !cdnNotCn.test(host), `expected apple_siri_regex CDN rule to match ${host}`);
  }
  for (const host of [
    'gateway.icloud.com.edgesuite.net',
    'tis.gateway.icloud.com.akadns.net',
    'setup.icloud.com.edgesuite.net',
    'setup.icloud.com.edgekey.net',
    'setup.icloud.com.akamaized.net',
    'setup.icloud.com.akadns.net',
    'gateway.fe.apple-dns.net',
    'gateway.fe2.apple-dns.net',
    'gateway.fe2.apple-dns.net.edgesuite.net',
    'gateway.fe12.apple-dns.net',
    'api-siri-prod.apple.com.edgesuite.net',
    'api-siri-prod.apple.com.edgekey.net',
    'api-siri-prod.apple.com.akamaized.net',
    'api-siri-prod.apple.com.akadns.net',
  ]) {
    assert.ok(gatewayMatch.test(host) && !gatewayNotCn.test(host), `expected Siri gateway match for ${host}`);
  }
  for (const host of [
    'gateway.fea.apple-dns.net',
    'probe.gateway.fe3.apple-dns.net',
    'gateway.fe2.apple-dns.net.invalid',
    'gateway.fe2.apple-dns.net.cn',
    'gateway.fe3.apple-dns.net.invalid',
    'setup.icloud.com.edgesuite.net.invalid',
    'setup.icloud.com.edgekey.net.cn',
    'notsetup.icloud.com.edgesuite.net',
    'api-siri-prod.apple.com.invalid',
    'api-siri-prod.apple.com.edgesuite.net.invalid',
    'api-siri-prod.apple.com.edgekey.net.cn',
  ]) {
    assert.ok(!gatewayMatch.test(host), `unexpected Siri gateway match for ${host}`);
  }
  assert.ok(
    !(
      lsMatch.test('gspe79-cn-ssl.ls.apple.com.edgesuite.net') &&
      !lsNotCn.test('gspe79-cn-ssl.ls.apple.com.edgesuite.net')
    ),
    'expected apple_siri_regex to exclude CN Akamai CNAME host',
  );
  assert.ok(!cdnMatch.test('mesu-cdn.origin-apple.com.akadns.net.invalid'));
  assert.ok(!cdnMatch.test('bag-cdn.origin-apple.com.akadns.net'));
  assert.ok(!lsMatch.test('gspe1-ssl.ls.apple.com.example.test'), 'expected anchored suffix rejection');

  const directDownloadRoute = rules.indexOf(`RULE-SET,apple_bulk_direct,${appleBulkDirectGroup}`);
  assert.ok(directDownloadRoute >= 0 && directDownloadRoute < appleProxyDynamic);
  assert.equal(config['rule-providers'].apple_bulk_direct.type, 'http');
  assert.equal(config['rule-providers'].apple_bulk_direct.format, 'text');
  assert.equal(config['rule-providers'].apple_bulk_direct.behavior, 'classical');
  assert.equal(
    config['rule-providers'].apple_bulk_direct.url,
    'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/apple_bulk_direct.list',
  );
  assert.equal(config['rule-providers'].apple_upload_download_direct, undefined);
  assert.equal(config['rule-providers'].apple_download_direct, undefined);
  assert.equal(config['rule-providers'].apple_download_direct_cdn_regex, undefined);
  const appleBulkDirectLines = fs
    .readFileSync(path.join(__dirname, '..', 'Rules/apple_bulk_direct.list'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const appleBulkDirectDomains = appleBulkDirectLines
    .filter((line) => line.startsWith('DOMAIN,'))
    .map((line) => line.slice('DOMAIN,'.length));
  const appleBulkDirectSuffixes = appleBulkDirectLines
    .filter((line) => line.startsWith('DOMAIN-SUFFIX,'))
    .map((line) => line.slice('DOMAIN-SUFFIX,'.length));
  const appleBulkDirectRegexes = appleBulkDirectLines
    .filter((line) => line.startsWith('DOMAIN-REGEX,'))
    .map((line) => new RegExp(line.slice('DOMAIN-REGEX,'.length), 'i'));
  const matchesAppleBulkDirect = (host) => {
    const normalized = host.toLowerCase();
    return (
      appleBulkDirectDomains.includes(normalized) ||
      appleBulkDirectSuffixes.some((suffix) => normalized === suffix || normalized.endsWith(`.${suffix}`)) ||
      appleBulkDirectRegexes.some((re) => re.test(host))
    );
  };
  for (const domain of [
    'updates.cdn-apple.com',
    'updates-http.cdn-apple.com',
    'assets.cdn-apple.com',
    'ml.cdn-apple.com',
    'publicassets.cdn-apple.com',
    'store.storeimages.cdn-apple.com',
    'swcdn.apple.com',
    'appldnld.apple.com',
    'swdownload.apple.com',
    'swdist.apple.com',
    'oscdn.apple.com',
    'cds.apple.com',
    'adcdownload.apple.com',
    'download.developer.apple.com',
    'devimages-cdn.apple.com',
    'devstreaming-cdn.apple.com',
    'iosapps.itunes.apple.com',
    'osxapps.itunes.apple.com',
    'aod.itunes.apple.com',
    'aod-ssl.itunes.apple.com',
    'mvod.itunes.apple.com',
    'hls.itunes.apple.com',
    'hls-amt.itunes.apple.com',
    'hls-svod.itunes.apple.com',
    'audio-ssl.itunes.apple.com',
    'play-edge.itunes.apple.com',
    'a1.mzstatic.com',
    's.mzstatic.com',
    'is1-ssl.mzstatic.com',
    'is-ssl.mzstatic.com-cn-lb.itunes-apple.com.akadns.net',
    'swcdn-cn.apple.com.edgesuite.net',
    'iosapps-china.itunes.apple.com.edgesuite.net',
    'is1-ssl-cn.mzstatic.com.edgesuite.net',
    'updates.cdn-apple.com.w.kunlunsl.com',
    'swcdn.apple.com.chinacache.net',
    'iosapps.itunes.apple.com.lxdns.com',
    'updates.cdn-apple.com.cdn.dnsv1.com',
    'cds.apple.com.akadns.net',
    'oscdn.origin-apple.com.akadns.net',
    'blobstore.apple.com',
    'us-west-2.blobstore.apple.com',
    'us-west-2.blobstore.apple.com.akadns.net',
    'blobstore-apple-com.v.aaplimg.com',
    'p31-content.icloud.com',
    'p128-content.fe2.apple-dns.net',
    'p31-content.icloud.com.akadns.net',
    'p31-content.icloud.com.edgesuite.net',
    'p31-content-icloud-com.v.aaplimg.com',
    'p42-uploadphotosws.icloud.com',
    'p42-backupws.icloud.com',
    'ussjc1.icloud-content.com',
    'sesto4.icloud-content.com',
    'edge-013.hkhkg2.icloud-content.com',
    'ussjc1.icloud-content.com.akadns.net',
    'cvws.icloud-content.com',
    'cvws-001.icloud-content.com',
    'cvws.apple-dns.net',
  ]) {
    assert.ok(matchesAppleBulkDirect(domain), `missing direct download entry ${domain}`);
  }
  for (const nonDownload of [
    'cstat.cdn-apple.com',
    'gs-loc-cn.apple.com',
    'ocsp2.apple.com',
    'gsa.apple.com',
    'api.smoot.apple.cn',
    'apps.mzstatic.com',
    'mesu-china.apple.com.akadns.net',
    'amp-api-edge-lb-cn.itunes-apple.com.akadns.net',
    'inappcheck-cn.itunes-apple.com.akadns.net',
    'cdn-cn.apple-mapkit.com',
    'icloud.com.cn',
    'apzones.com',
    'icloud-content.com',
    'siri-probe.icloud-content.com',
    'quic-probe.icloud-content.com',
    'ussjc1.icloud-content.com.cn',
    'gcs-us-00003.content-storage-upload.googleapis.com',
    'p31-content.icloud.com.cn',
    'p42-sharedstreams.icloud.com',
    'p31-ckdatabasews.icloud.com',
    'p31-drivews.icloud.com',
    'p31-docws.icloud.com',
    'p31-btserver.icloud.com',
    'p156-acsegateway.icloud.com',
    'gateway.icloud.com',
    'gateway.fe2.apple-dns.net',
  ]) {
    assert.ok(!matchesAppleBulkDirect(nonDownload), `unexpected download direct match ${nonDownload}`);
  }
  const downloadsProxied = build({ settings: { options: { [appleBulkDirectOption]: false } } }).config;
  assert.ok(!downloadsProxied['proxy-groups'].some((g) => g.name === appleBulkDirectGroup));
  assert.ok(!downloadsProxied.rules.includes(`RULE-SET,apple_bulk_direct,${appleBulkDirectGroup}`));
  assert.equal(downloadsProxied['rule-providers'].apple_bulk_direct, undefined);
  assert.ok(downloadsProxied.rules.includes(`RULE-SET,apple_proxy,${appleProxyGroup}`));
  assert.ok(!rules.includes('RULE-SET,cn,Direct'));

  // Direct Domestic Services 开关不得影响任何 apple* 规则与 DNS policy（彻底解绑）
  const domesticOff = build({ settings: { options: { 'Direct Domestic Services': false } } }).config;
  const appleRules = (cfg) => cfg.rules.filter((rule) => /apple/i.test(rule) && !rule.includes('block_foreign_quic'));
  assert.deepEqual(appleRules(domesticOff), appleRules(config));
  for (const provider of [
    'apple_bulk_direct',
    'apple_siri_domains',
    'apple_icloud_content',
    'apple_siri_regex',
    'apple_proxy_custom',
    'apple_tv',
    'apple_media_regex',
    'apple_proxy',
    'apple',
    'apple_cdn_regex',
  ]) {
    assert.deepEqual(policyForRuleSet(domesticOff, provider), policyForRuleSet(config, provider));
  }
});
test('Apple IP routes to AppleProxy before cn_ip', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    assert.ok(config['rule-providers'].apple_ip);
    const appleIp = config.rules.indexOf(`RULE-SET,apple_ip,${appleProxyGroup},no-resolve`);
    assert.ok(appleIp >= 0);
    assert.ok(appleIp < config.rules.indexOf('RULE-SET,cn_ip,Direct,no-resolve'));
    const products = config['proxy-groups'].find((g) => g.name === appleProxyGroup);
    assert.ok(products.proxies.includes('Direct'));
    assert.equal(products.proxies[0], '🇺🇸 United States');
  }
});
test('Apple DNS domain suffixes route to AppleProxy with matching DNS', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    const domainsRule = `RULE-SET,apple_proxy_custom,${appleProxyGroup}`;
    const index = config.rules.indexOf(domainsRule);
    assert.ok(index >= 0, `missing ${domainsRule}`);
    assert.ok(providerPayload(config, 'apple_proxy_custom').includes('+.apple-dns.com'));
    for (const laterRule of [
      `RULE-SET,apple,${appleProxyGroup}`,
      'RULE-SET,category-ads-all,AdBlock',
      'RULE-SET,httpdns,AdBlock',
    ]) {
      const laterIndex = config.rules.indexOf(laterRule);
      if (laterIndex >= 0) assert.ok(index < laterIndex, `${domainsRule} must precede ${laterRule}`);
    }
    const policy = policyForRuleSet(config, 'apple_proxy_custom');
    assert.ok(policy, 'missing DNS policy for apple_proxy_custom');
    for (const resolver of Array.isArray(policy) ? policy : [policy])
      assert.equal(dnsRouteFor(resolver), siriAiGroup, `apple_proxy_custom DNS → ${resolver}`);
    const dynamicRule = `RULE-SET,apple_proxy,${appleProxyGroup}`;
    const dynamicIndex = config.rules.indexOf(dynamicRule);
    assert.ok(dynamicIndex >= 0, `missing ${dynamicRule}`);
    for (const laterRule of [
      `RULE-SET,apple,${appleProxyGroup}`,
      'RULE-SET,category-ads-all,AdBlock',
      'RULE-SET,httpdns,AdBlock',
    ]) {
      const laterIndex = config.rules.indexOf(laterRule);
      if (laterIndex >= 0) assert.ok(dynamicIndex < laterIndex, `${dynamicRule} must precede ${laterRule}`);
    }
    assert.ok(
      policyForRuleSet(config, 'apple_proxy')?.every((resolver) => dnsRouteFor(resolver) === siriAiGroup),
      'AppleProxy dynamic members must use Siri DNS egress',
    );
    assert.ok(!providerPayload(config, 'apple_proxy_custom').includes('+.apple-dns.com.cn'));
  }
});
const proxyIpProviders = new Set(['google_ip', 'openai_ip', 'telegram_ip', 'tiktok_ip', 'twitter_ip', 'facebook_ip']);

test('required proxy IP routes survive disabled service groups without resolving domains', () => {
  const services = {
    google_ip: 'Google',
    openai_ip: 'AI',
    telegram_ip: 'Telegram',
    tiktok_ip: 'TikTok',
    twitter_ip: 'X (Twitter)',
    facebook_ip: 'Meta',
  };
  const modes = [{}, { [appleProxyGroup]: false }, ...Object.values(services).map((service) => ({ [service]: false }))];
  for (const subscription of [undefined, clean()]) {
    for (const options of modes) {
      const config = build({ subscription, settings: { options } }).config;
      assertPolicyGraph(config);
      assert.ok(config.rules.includes('RULE-SET,private_ip,Direct,no-resolve'));
      const groups = new Map(config['proxy-groups'].map((group) => [group.name, group]));
      const nodes = new Map(config.proxies.map((node) => [node.name, node]));
      const assertProxyOnly = (name, visited = new Set()) => {
        if (visited.has(name)) return;
        visited.add(name);
        assert.ok(!['Direct', 'DIRECT', 'PASS', 'COMPATIBLE'].includes(name), `direct escape via ${name}`);
        assert.notEqual(nodes.get(name)?.type, 'direct');
        for (const member of groups.get(name)?.proxies || []) assertProxyOnly(member, visited);
      };
      for (const [provider, service] of Object.entries(services)) {
        const target = options[service] === false ? 'Proxy' : service;
        const rule = `RULE-SET,${provider},${target},no-resolve`;
        assert.equal(config.rules.filter((entry) => entry.startsWith(`RULE-SET,${provider},`)).length, 1);
        assert.ok(config.rules.includes(rule), rule);
        assert.ok(config.rules.indexOf(rule) < config.rules.indexOf('RULE-SET,cn_ip,Direct,no-resolve'));
        assert.equal(config['rule-providers'][provider].behavior, 'ipcidr');
        assertProxyOnly(target);
      }
      const appleTarget = options[appleProxyGroup] === false ? 'Proxy' : appleProxyGroup;
      const appleRule = `RULE-SET,apple_ip,${appleTarget},no-resolve`;
      assert.ok(config.rules.includes(appleRule), appleRule);
      assert.ok(config.rules.indexOf(appleRule) < config.rules.indexOf('RULE-SET,cn_ip,Direct,no-resolve'));
      if (appleTarget === 'Proxy') assertProxyOnly(appleTarget);
    }
  }
});

test('MCC IPs share the Microsoft bulk group and only affect hostless TCP/80 while enabled', () => {
  const mccRule =
    'AND,((NETWORK,TCP),(DST-PORT,80),(RULE-SET,mcc_ip,no-resolve),(NOT,((DOMAIN-REGEX,.+)))),Microsoft Bulk';
  for (const subscription of [undefined, clean()]) {
    for (const blockQuic of [false, true]) {
      const config = build({ subscription, settings: { options: { 'Block Proxy QUIC': blockQuic } } }).config;
      const group = config['proxy-groups'].find((item) => item.name === 'Microsoft Bulk');
      assert.equal(group.proxies[0], 'Direct');
      const { interval: mccInterval, ...mccRest } = config['rule-providers'].mcc_ip;
      assert.ok(mccInterval >= 86400 && mccInterval <= 93600);
      assert.deepEqual(mccRest, {
        type: 'http',
        format: 'text',
        behavior: 'ipcidr',
        url: `${REPO_RULES_PREFIX}mcc_ip.list`,
        path: './ruleset/mcc_ip.list',
      });
      const index = config.rules.indexOf(mccRule);
      assert.ok(index > config.rules.indexOf('RULE-SET,private_ip,Direct,no-resolve'));
      assert.ok(index < config.rules.indexOf('RULE-SET,microsoft_ip,Microsoft,no-resolve'));
      assert.equal(policyForRuleSet(config, 'mcc_ip'), undefined);
      assert.equal(config.rules.filter((rule) => rule.includes('mcc_ip')).length, 1);
      assert.ok(providerPayload(config, 'microsoft_bulk_direct').every((entry) => !entry.includes('IP-CIDR')));
      if (blockQuic) assert.doesNotMatch(config['rule-providers'].block_foreign_quic.payload.join('\n'), /mcc_ip/);
      const off = build({ subscription, settings: { options: { 'Microsoft Bulk': false } } }).config;
      assert.equal(off['rule-providers'].mcc_ip, undefined);
      assert.ok(!off.rules.some((rule) => rule.includes('mcc_ip')));
    }
  }
});

test('dynamic IP rules preserve traffic targets and domain companion DNS policies', () => {
  const expectedTargets = {
    apple_ip: appleProxyGroup,
    cn_ip: 'Direct',
    private_ip: 'Direct',
    google_ip: 'Google',
    openai_ip: 'AI',
    microsoft_ip: 'Microsoft',
    telegram_ip: 'Telegram',
    tiktok_ip: 'TikTok',
    twitter_ip: 'X (Twitter)',
    facebook_ip: 'Meta',
    netflix_ip: 'Netflix',
    spotify_ip: 'Spotify',
  };
  const domainPartners = {
    apple_ip: 'apple_tv',
    google_ip: 'google',
    openai_ip: 'ai',
    microsoft_ip: 'microsoft',
    telegram_ip: 'telegram',
    tiktok_ip: 'tiktok',
    twitter_ip: 'twitter',
    facebook_ip: 'meta',
    netflix_ip: 'netflix',
    spotify_ip: 'spotify',
  };
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    const routes = new Map();
    for (const rule of config.rules) {
      const match = /^RULE-SET,([^,]+),([^,]+)/.exec(rule);
      if (!match || config['rule-providers'][match[1]]?.behavior !== 'ipcidr') continue;
      const [, provider, target] = match;
      assert.equal(target, expectedTargets[provider], `unexpected target for ${provider}`);
      if (provider === 'cn_ip') assert.equal(rule, 'RULE-SET,cn_ip,Direct,no-resolve');
      else assert.equal(rule.split(',').at(-1), 'no-resolve', `${provider} must not trigger DNS resolution`);
      // IP-CIDR providers have no DNS names; their domain companion carries the DNS policy.
      assert.equal(policyForRuleSet(config, provider), undefined);
      routes.set(provider, target);
    }
    const privateIpIndex = config.rules.indexOf('RULE-SET,private_ip,Direct,no-resolve');
    const cnIpIndex = config.rules.indexOf('RULE-SET,cn_ip,Direct,no-resolve');
    for (const provider of routes.keys()) {
      const index = config.rules.findIndex((rule) => rule.startsWith(`RULE-SET,${provider},${routes.get(provider)}`));
      if (provider === 'apple_ip') assert.ok(index < privateIpIndex && index < cnIpIndex);
      else if (!['cn_ip', 'private_ip'].includes(provider)) assert.ok(index > privateIpIndex && index < cnIpIndex);
    }
    for (const [ipProvider, domainProvider] of Object.entries(domainPartners)) {
      const target = routes.get(ipProvider);
      if (!target) continue;
      assert.ok(
        config.rules.some(
          (rule) =>
            rule === `RULE-SET,${domainProvider},${target}` ||
            rule.startsWith(`AND,((RULE-SET,${domainProvider}),(NOT,((RULE-SET,dns_`),
        ),
        `${domainProvider} must share ${ipProvider} egress`,
      );
      const dns = policyForRuleSet(config, domainProvider);
      assert.ok(dns, `missing DNS policy for ${domainProvider}`);
      for (const resolver of Array.isArray(dns) ? dns : [dns]) {
        const expectedDnsRoute =
          domainProvider === 'microsoft' ? 'DIRECT' : domainProvider === 'apple_tv' ? siriAiGroup : target;
        assert.ok(
          dnsRouteFor(resolver) === expectedDnsRoute,
          `${ipProvider} → ${target}, ${domainProvider} DNS → ${resolver}`,
        );
      }
    }
    if (routes.has('cn_ip')) assert.equal(config.dns['nameserver-policy']['rule-set:cn'], undefined);
    if (routes.has('private_ip')) assert.equal(config.dns['nameserver-policy']['rule-set:private'], 'rcode://success');
    if (routes.has('apple_ip')) {
      assert.ok(
        config.rules.indexOf(`RULE-SET,apple_ip,${appleProxyGroup},no-resolve`) <
          config.rules.indexOf('RULE-SET,cn_ip,Direct,no-resolve'),
      );
      assert.ok(config.rules.includes(`RULE-SET,apple,${appleProxyGroup}`));
      assert.ok(policyForRuleSet(config, 'apple').every((dns) => dnsRouteFor(dns) === siriAiGroup));
    }
  }
});
test('unsupported UDP/443 proxy routes reject globally before lower-priority direct fallthrough', () => {
  const groupRoutes = [
    `RULE-SET,apple_siri_domains,${siriAiGroup}`,
    'RULE-SET,ai,AI',
    'RULE-SET,google,Google',
    'RULE-SET,github,GitHub',
    `RULE-SET,apple_proxy,${appleProxyGroup}`,
  ];
  for (const subscription of [undefined, clean()]) {
    const config = build({
      subscription,
      settings: { options: { 'Block Proxy QUIC': false } },
    }).config;
    for (const route of groupRoutes) {
      const index = config.rules.indexOf(route);
      assert.ok(index >= 0, `missing proxy route ${route}`);
      const providerOrDomain = route.slice(0, route.lastIndexOf(','));
      assert.equal(
        config.rules[index + 1],
        `AND,((NETWORK,UDP),(DST-PORT,443),(${providerOrDomain})),REJECT`,
        `${route} must fail closed before lower rules`,
      );
    }
    const direct = config.rules.indexOf('RULE-SET,domestic_custom_domains,Direct');
    assert.ok(direct >= 0);
    assert.notEqual(
      config.rules[direct + 1],
      'AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET,domestic_custom_domains)),REJECT',
      'explicit direct routes must not be shadowed',
    );
    const catchAllMatch = config.rules.find((rule) => rule.startsWith('MATCH,'));
    const catchAllTarget = catchAllMatch.split(',')[1];
    const catchAllIndex = config.rules.indexOf(catchAllMatch);
    assert.ok(catchAllIndex >= 2);
    assert.equal(config.rules[catchAllIndex - 2], `AND,((NETWORK,UDP),(DST-PORT,443)),${catchAllTarget}`);
    assert.equal(config.rules[catchAllIndex - 1], 'AND,((NETWORK,UDP),(DST-PORT,443)),REJECT');
    assert.ok(!config['rule-providers'].apple_siri_quic_fallback);
  }
});

test('expanded HK-only subscription uses a live Proxy default when the automatic group has no candidates', () => {
  const subscription = { proxies: [proxy('HK Relay')] };
  const { config } = build({ subscription });
  assertPolicyGraph(config);
  assert.ok(!config['proxy-groups'].some((group) => group.name === autoGroup));
  assert.equal(config['proxy-groups'].find((group) => group.name === 'Proxy').proxies[0], '🇭🇰 Hong Kong');
  assert.ok(config.dns.nameserver.every((server) => dnsRouteFor(server) === 'Proxy'));
  const withCustom = build({ subscription, settings: { customProxies: [proxy('US Relay')] } }).config;
  assert.equal(withCustom['proxy-groups'].find((group) => group.name === 'Proxy').proxies[0], autoGroup);
});

test('IP-only proxy fallbacks preserve no-resolve in provider and expanded configs', () => {
  for (const subscription of [undefined, clean()]) {
    const { rules } = build({ subscription }).config;
    const ipRules = rules.filter((r) => /^RULE-SET,[^,]+,(?!Direct,)[^,]+,no-resolve$/.test(r));
    assert.ok(ipRules.length > 0);
    for (const route of ipRules) {
      const provider = route.split(',')[1];
      assert.equal(
        rules[rules.indexOf(route) + 1],
        `AND,((NETWORK,UDP),(DST-PORT,443),(RULE-SET,${provider},no-resolve)),REJECT`,
      );
    }
  }
});

test('reserved node names keep independent dialers and custom nodes survive static seed removal', () => {
  const subscription = {
    proxies: [
      null,
      proxy('DIRECT'),
      proxy('Proxy'),
      proxy('Proxy Node'),
      { ...proxy('exit'), 'dialer-proxy': 'Proxy' },
      { ...proxy('exit2'), 'dialer-proxy': 'Proxy Node' },
    ],
  };
  const custom = { ...proxy('Final'), password: 'template' };
  const { config } = build({ subscription, settings: { customProxies: [custom] } });
  assertPolicyGraph(config);
  const dialers = ['exit', 'exit2'].map((name) => config.proxies.find((p) => p.name === name)['dialer-proxy']);
  assert.equal(new Set(dialers).size, 2);
  for (const dialer of dialers) assert.ok(config.proxies.some((p) => p.type === 'ss' && p.name === dialer));
  assert.ok(!config.proxies.some((p) => p.name === 'DIRECT'));
  assert.throws(
    () =>
      build({
        subscription: { proxies: [{ ...proxy('US relay'), 'dialer-proxy': '🇺🇸 US relay' }, proxy('🇺🇸 US relay')] },
      }),
    /dialer-proxy.*循环/,
  );
  const provider = build({ settings: { customProxies: [custom] } }).config;
  assertPolicyGraph(provider);
  assert.equal(provider.proxies.filter((p) => p.type === 'ss' && p.password === 'template').length, 1);
});

test('global QUIC rejection covers Siri and preserves direct exceptions and DNS', () => {
  const rejectRule = 'RULE-SET,block_foreign_quic,REJECT';
  const providers = ['apple_siri_domains', 'apple_icloud_content', 'apple_siri_regex'];
  for (const subscription of [undefined, clean()]) {
    const off = build({ subscription }).config;
    const config = build({ subscription, settings: { options: { 'Block Proxy QUIC': true } } }).config;
    const quic = config.rules.indexOf(rejectRule);
    assert.equal(quic, 2);
    assert.equal(config.rules.filter((rule) => rule === rejectRule).length, 1);
    assert.ok(!Object.hasOwn(config['rule-providers'], 'block_siri_quic'));
    const [payload] = providerPayload(config, 'block_foreign_quic');
    assert.ok(payload.startsWith('AND,((NETWORK,UDP),(DST-PORT,443),(NOT,'));
    assert.ok(payload.includes('(RULE-SET,cn)'));
    for (const provider of [
      'apple_bulk_direct',
      'microsoft_bulk_direct',
      'overseas_games_bulk_direct',
      'pikpak_bulk_direct',
    ])
      assert.ok(payload.includes(`(RULE-SET,${provider})`), `missing QUIC exemption for ${provider}`);
    assert.ok(!payload.includes('apple_download_direct_cdn_regex'));
    for (const rule of config.rules.filter(
      (rule) => /,Direct(?:,no-resolve)?$/.test(rule) && rule !== 'RULE-SET,domestic_cn,Direct',
    ))
      assert.ok(payload.includes(`(${rule.replace(/,Direct(?=,no-resolve$|$)/, '')})`), rule);
    assert.ok(!payload.includes('RULE-SET,domestic_cn'));
    assert.equal(config['rule-providers'].apple_other_domains, undefined);
    assert.equal(policyForRuleSet(config, 'block_foreign_quic'), undefined);
    for (const provider of providers) {
      const index = config.rules.indexOf(`RULE-SET,${provider},${siriAiGroup}`);
      assert.ok(index > quic, `${provider} must follow global QUIC rejection`);
      assert.ok(!payload.includes(`(RULE-SET,${provider})`));
      const resolvers = policyForRuleSet(config, provider);
      assert.ok(resolvers, `missing DNS policy for ${provider}`);
      for (const resolver of Array.isArray(resolvers) ? resolvers : [resolvers])
        assert.equal(dnsRouteFor(resolver), siriAiGroup, `${provider} DNS must use ${siriAiGroup}`);
    }
    assert.deepEqual(
      off.rules,
      config.rules.filter((rule) => rule !== rejectRule),
    );
    assert.ok(!Object.hasOwn(off['rule-providers'], 'block_foreign_quic'));
    assert.deepEqual(off.dns, config.dns);

    const noAppleDirect = build({
      subscription,
      settings: {
        options: { [appleBulkDirectOption]: false, 'Direct Domestic Services': false, 'Block Proxy QUIC': true },
      },
    }).config;
    assert.doesNotMatch(providerPayload(noAppleDirect, 'block_foreign_quic')[0], /apple_bulk_direct/);

    const noServiceBulkDirect = build({
      subscription,
      settings: {
        options: {
          'Microsoft Bulk': false,
          'Games Bulk': false,
          'PikPak Bulk': false,
          'Block Proxy QUIC': true,
        },
      },
    }).config;
    const noServiceBulkPayload = providerPayload(noServiceBulkDirect, 'block_foreign_quic')[0];
    assert.doesNotMatch(noServiceBulkPayload, /microsoft_bulk_direct|overseas_games_bulk_direct|pikpak_bulk_direct/);
    assert.match(noServiceBulkPayload, /apple_bulk_direct/);

    const siriOff = build({
      subscription,
      settings: { options: { [siriAiOption]: false, 'Block Proxy QUIC': true } },
    }).config;
    assert.ok(siriOff.rules.includes(rejectRule));
  }
  assert.throws(
    () => build({ settings: { options: { 'Block Proxy QUIC': true, 拦截SiriQUIC: false } } }),
    /未知配置项/,
  );
});
test('shared iCloud endpoints use Siri AI and matching DNS', () => {
  const hosts = ['setup.icloud.com', 'gateway.icloud.com'];
  for (const subscription of [undefined, clean()]) {
    const config = build({
      subscription,
      settings: { options: { 'Block Proxy QUIC': true } },
    }).config;
    const rule = `RULE-SET,apple_siri_domains,${siriAiGroup}`;
    const routeIndex = config.rules.indexOf(rule);
    assert.ok(routeIndex >= 0, `missing ${rule}`);
    assert.ok(routeIndex < config.rules.indexOf(`RULE-SET,apple,${appleProxyGroup}`));
    const dns = policyForRuleSet(config, 'apple_siri_domains');
    assert.ok(dns, 'missing DNS policy for apple_siri_domains');
    for (const resolver of Array.isArray(dns) ? dns : [dns])
      assert.ok(dnsRouteFor(resolver) === siriAiGroup, `Siri DNS must use ${siriAiGroup}: ${resolver}`);
    for (const host of hosts) {
      assert.ok(providerPayload(config, 'apple_siri_domains').includes(host));
    }
    assert.equal(config['rule-providers'].apple_other_domains, undefined);
    assert.ok(!config.rules.some((entry) => entry.includes('apple_other_domains')));
    assert.ok(config.dns['fake-ip-filter'].includes('rule-set:apple_siri_domains'));
    assert.ok(!config['proxy-groups'].some((entry) => entry.name === 'Other Apple Service'));
    assert.equal(config['proxy-groups'].find((entry) => entry.name === appleBulkDirectGroup).proxies[0], 'Direct');
    assertPolicyGraph(config);
    encryptedDns(config);
    const disabled = build({
      subscription,
      settings: { options: { [siriAiOption]: false } },
    }).config;
    assert.ok(!disabled.rules.includes(`RULE-SET,apple_siri_domains,${siriAiGroup}`));
    assert.equal(policyForRuleSet(disabled, 'apple_siri_domains'), undefined);
  }
});
test('international iCloud content suffix shares priority routing and DNS while excluding China sites', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({
      subscription,
      settings: { options: { 'Block Proxy QUIC': true } },
    }).config;
    assertPolicyGraph(config);
    encryptedDns(config);
    assert.ok(!config['rule-providers'].apple_ai_edge);
    assert.ok(!config.rules.includes(`RULE-SET,apple_ai_edge,${siriAiGroup}`));
    assert.ok(!config.dns['nameserver-policy']['rule-set:apple_ai_edge']);
    const rule = `RULE-SET,apple_icloud_content,${siriAiGroup}`;
    const index = config.rules.indexOf(rule);
    assert.ok(index >= 0, `missing AI exception: ${rule}`);
    assert.deepEqual(providerPayload(config, 'apple_icloud_content'), ['+.icloud-content.com']);
    for (const [i, other] of config.rules.entries()) {
      if (/^RULE-SET,(apple|category-ads-all|httpdns),/.test(other))
        assert.ok(index < i, `apple_icloud_content must precede ${other}`);
    }
    assert.deepEqual(policyForRuleSet(config, 'apple_icloud_content'), policyForRuleSet(config, 'apple_siri_domains'));
    for (const suffix of ['icloud.com', 'icloud.com.cn', 'icloud-content.com.cn', 'gateway.icloud.com']) {
      assert.ok(!providerPayload(config, 'apple_siri_domains').includes(`+.${suffix}`));
      assert.ok(!providerPayload(config, 'apple_icloud_content').includes(`+.${suffix}`));
    }
    for (const host of ['gateway.icloud.com.cn', 'ussjc1.icloud-content.com.cn', 'xactu3.icloud-content.com.cn']) {
      assert.ok(!providerPayload(config, 'apple_siri_domains').includes(host));
      assert.ok(!providerPayload(config, 'apple_icloud_content').includes(host));
    }
    const off = build({ subscription, settings: { options: { [siriAiOption]: false } } }).config;
    assertPolicyGraph(off);
    assert.ok(!off.rules.includes(`RULE-SET,apple_icloud_content,${siriAiGroup}`));
    assert.equal(off['rule-providers'].apple_icloud_content, undefined);
    assert.equal(policyForRuleSet(off, 'apple_icloud_content'), undefined);
  }
});
test('proxy node hostname bootstrap uses mainland encrypted DNS before proxies are available', () => {
  const config = build().config;
  const dns = config.dns;
  assert.deepEqual(dns['proxy-server-nameserver'], [
    'https://dns.alidns.com/dns-query#DIRECT',
    'https://doh.pub/dns-query#DIRECT',
  ]);
  assert.deepEqual(dns.nameserver, [
    'https://cloudflare-dns.com/dns-query#Auto (ex CN,HK)',
    'https://dns.google/dns-query#Auto (ex CN,HK)',
  ]);
});
test('strict script output discards unsafe airport DNS settings instead of blocking import', () => {
  for (const resolver of [
    'system',
    'system://',
    'dhcp://eth0',
    '192.168.1.1',
    'udp://10.2.3.4:53',
    'udp://192.0.2.53:53',
    'tcp://10.2.3.4:53',
    'tcp://192.0.2.53:53',
    'http://private.test/dns-query',
    'https://private.test/dns-query#skip-cert-verify=true',
  ]) {
    const subscription = clean();
    subscription.proxies[0].server = 'us.node.test';
    subscription.dns = {
      nameserver: [resolver],
      'proxy-server-nameserver': [resolver],
      'nameserver-policy': { 'us.node.test': resolver },
      'proxy-server-nameserver-policy': { 'us.node.test': resolver },
    };
    const config = build({ subscription }).config;
    encryptedDns(config);
    assert.deepEqual(config.dns.nameserver, [
      'https://cloudflare-dns.com/dns-query#Auto (ex CN,HK)',
      'https://dns.google/dns-query#Auto (ex CN,HK)',
    ]);
    assert.deepEqual(config.dns['proxy-server-nameserver'], [
      'https://dns.alidns.com/dns-query#DIRECT',
      'https://doh.pub/dns-query#DIRECT',
    ]);
    assert.deepEqual(config.dns['proxy-server-nameserver-policy'], {});
    assert.ok(!('us.node.test' in config.dns['nameserver-policy']), `airport policy leaked: ${resolver}`);
  }
});
test('airport DNS policy does not override the script-owned node resolver policy', () => {
  const subscription = clean();
  subscription.proxies[0].server = 'a.example.co.uk';
  subscription.proxies.push({ ...subscription.proxies[0], name: '香港 测试', server: 'b.example.co.uk' });
  subscription.dns = {
    nameserver: ['tls://private.test:853'],
    'proxy-server-nameserver-policy': { 'a.example.co.uk': 'https://special.test/dns-query' },
  };
  const dns = build({ subscription }).config.dns;
  assert.deepEqual(dns['proxy-server-nameserver-policy'], {});
  assert.deepEqual(dns['proxy-server-nameserver'], [
    'https://dns.alidns.com/dns-query#DIRECT',
    'https://doh.pub/dns-query#DIRECT',
  ]);
});
test('private hosts rewrite still removes local-loop DNS before strict validation', () => {
  const config = build({ subscription: fixtures.hostsMappedSubscription() }).config;
  encryptedDns(config);
  assert.ok(config.proxies.some((p) => p.server === 'node-a1b2c3.apt.example.com'));
});
const warpSampleProfiles = [
  {
    relay: '🇺🇸 United States',
    ip: '172.16.0.2',
    ipv6: '2606:4700:110:8a36:df92:102a:9602:fa18',
    'private-key': 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
    reserved: [1, 2, 3],
  },
];
test('each boolean option is accepted, takes part in generation and leaves valid graphs', () => {
  const defaults = load().ruleOptionsEnable;
  for (const [key, value] of Object.entries(defaults)) {
    const settings = { options: { [key]: !value } };
    if (key === 'Chain Proxy') settings.customProxies = [{ ...clean().proxies[0], name: '自建 日本' }];
    if (key === 'Cloudflare WARP') settings.warpProfiles = warpSampleProfiles;
    for (const subscription of [undefined, clean()]) {
      const result = build({ settings, subscription });
      assertPolicyGraph(result.config);
      assert.equal(YAML.parse(result.text)['x-myProxyRules'].options[key], !value);
      if (key !== 'Strict DNS Check') encryptedDns(result.config);
    }
  }
});
test('Apple/CDN/PCDN/IPv6/TUN/LAN switches change their advertised behavior', () => {
  const config = build({
    settings: {
      options: {
        [siriAiOption]: false,
        [appleProxyGroup]: false,
        [appleBulkDirectOption]: false,
        'Block PCDN': false,
        IPv6: false,
        TUN: false,
        'Allow LAN': true,
      },
    },
  }).config;
  assert.ok(!config.rules.some((r) => r.endsWith(`,${siriAiGroup}`) || r.endsWith(`,${appleProxyGroup}`)));
  assert.ok(!policyForRuleSet(config, 'apple_siri_regex'));
  assert.ok(!config.rules.includes(`RULE-SET,apple_bulk_direct,${appleBulkDirectGroup}`));
  assert.ok(!Object.keys(config.hosts).some((key) => key.includes('mcdn')));
  assert.equal(config.ipv6, false);
  assert.equal(config.dns.ipv6, false);
  assert.equal(config.tun.enable, false);
  assert.equal(config['allow-lan'], true);
  assert.equal(config['bind-address'], '*');
  assert.ok(config.rules.some((r) => r.startsWith('DST-PORT,53,')));
  assert.ok(config.rules.includes('DST-PORT,853,REJECT'));
});
test('bind-address stays wildcard so client allow-lan controls LAN exposure', () => {
  const config = build({ settings: { options: { 'Allow LAN': false } } }).config;
  assert.equal(config['allow-lan'], false);
  assert.equal(config['bind-address'], '*');
});
test('VMess nodes missing cipher get auto during node cleanup', () => {
  const config = build({
    subscription: {
      proxies: [{ name: '美国 测试', type: 'vmess', server: '192.0.2.1', port: 443, uuid: 'x', alterId: 0 }],
    },
    settings: {
      customProxies: [{ name: '日本 自建', type: 'vmess', server: '192.0.2.2', port: 443, uuid: 'y', alterId: 0 }],
    },
  }).config;
  const byServer = (server) => config.proxies.find((proxy) => proxy.type === 'vmess' && proxy.server === server);
  assert.equal(byServer('192.0.2.1')?.cipher, 'auto');
  assert.equal(byServer('192.0.2.2')?.cipher, 'auto');
});
test('invalid true/false values and unknown options are rejected', () => {
  for (const value of ['ture', 'false', 1, null])
    assert.throws(() => build({ settings: { options: { [siriAiOption]: value } } }), /true.*false/);
  for (const key of ['typo', 'constructor', 'toString', '__proto__']) {
    assert.throws(() => build({ settings: { options: { [key]: true } } }), /未知配置项/);
  }
});
test('default YAML is deterministic, commented and contains no template credentials', () => {
  const { config, text } = build();
  assert.ok(!JSON.stringify(config).includes('template'));
  assert.equal(fs.readFileSync('Config/mihomoConfig.yaml', 'utf8'), text);
  assert.deepEqual(YAML.parse(text).dns, config.dns);
  assert.match(text, /Mihomo 不执行 x-myProxyRules/);
  assert.match(text, /Apple Intelligence: true #/);
  assert.equal(text, build().text);
  const metadata = YAML.parse(text)['x-myProxyRules'];
  assert.equal(text, build({ settings: metadata }).text);
});
test('provider cleanup preserves nested route, Fake-IP, DNS policy and inline DNS dependencies', () => {
  const api = loadScript('Script/mihomoScript.js', (source) => {
    const transformed = source.replace(
      '  pruneProviders(newConfig);',
      `  const cleanupProvider = { type: 'inline', behavior: 'domain', payload: [] };
  for (const name of [
    'cleanup_nested_route',
    'cleanup_fake_ip',
    'cleanup_dns_policy',
    'cleanup_proxy_dns_policy',
    'cleanup_dns_predicate',
    'cleanup_dns_predicate_full',
    'cleanup_dns_predicate_noncn',
    'cleanup_unused',
  ])
    newConfig['rule-providers'][name] = { ...cleanupProvider };
  newConfig['rule-providers'].cleanup_dns_predicate = {
    type: 'inline',
    behavior: 'classical',
    format: 'text',
    payload: ['AND,((RULE-SET,cleanup_dns_predicate_full),(NOT,((RULE-SET,cleanup_dns_predicate_noncn))))'],
  };
  newConfig.rules.push('AND,((RULE-SET,cleanup_nested_route),(NETWORK,TCP)),Proxy');
  newConfig.dns['fake-ip-filter'].push('rule-set:cleanup_fake_ip');
  newConfig.dns['nameserver-policy']['rule-set:cleanup_dns_policy'] = 'rcode://success';
  newConfig.dns['nameserver-policy']['rule-set:cleanup_dns_predicate'] = 'rcode://success';
  newConfig.dns['proxy-server-nameserver-policy']['rule-set:cleanup_proxy_dns_policy'] = 'rcode://success';
  pruneProviders(newConfig);`,
    );
    assert.notEqual(transformed, source);
    return transformed;
  });
  const config = api.main(clean());
  assertPolicyGraph(config);
  for (const name of [
    'cleanup_nested_route',
    'cleanup_fake_ip',
    'cleanup_dns_policy',
    'cleanup_proxy_dns_policy',
    'cleanup_dns_predicate',
    'cleanup_dns_predicate_full',
    'cleanup_dns_predicate_noncn',
  ])
    assert.ok(config['rule-providers'][name], `${name} should be retained`);
  assert.equal(config['rule-providers'].cleanup_unused, undefined);
});
test('combined group switches and custom chain stay acyclic', () => {
  const settings = {
    options: {
      'Chain Proxy': true,
      Manual: false,
      'Auto (ex CN,HK)': false,
      'Region Auto Groups': false,
      'Rate Node Groups': false,
      'Residential Node Group': false,
      'All Nodes in Service Groups': true,
      'Filter High Rate': true,
    },
    customProxies: [{ ...clean().proxies[0], name: '日本 自建 住宅' }],
  };
  assertPolicyGraph(build({ settings }).config);
  assertPolicyGraph(build({ settings, subscription: clean() }).config);
});
test('AppleProxy and Apple product endpoints share one regional group; overseas media stays opt-in', () => {
  const defaults = build().config;
  const products = defaults['proxy-groups'].find((group) => group.name === appleProxyGroup);
  assert.ok(products);
  assert.equal(products.proxies[0], '🇺🇸 United States');
  assert.ok(products.proxies.includes('Direct'));
  assert.ok(defaults.rules.includes(`RULE-SET,apple_proxy_custom,${appleProxyGroup}`));
  assert.ok(policyForRuleSet(defaults, 'apple_proxy_custom')?.every((dns) => dnsRouteFor(dns) === siriAiGroup));
  for (const domain of [
    'news-client-search.apple.com',
    '+.fitness.apple.com',
    '+.sports.apple.com',
    '+.books.apple.com',
    'sf-api-token-service.itunes.apple.com',
    'fpinit.itunes.apple.com',
    'amd-infra.itunes.apple.com',
    'silverbullet-external.itunes.apple.com',
    'init.itunes.apple.com',
    'client-api.itunes.apple.com',
    'entitlements-edge.itunes.apple.com',
    'inappcheck.itunes.apple.com',
    'mzstorekit.itunes.apple.com',
    'bookkeeper.itunes.apple.com',
    'search.itunes.apple.com',
    'se-edge.itunes.apple.com',
    'apps.mzstatic.com',
    'xp.apple.com',
    'ocsp2.apple.com',
    'experiments.apple.com',
    'cl1.apple.com',
    'cl2.apple.com',
    'cl3.apple.com',
    'cl4.apple.com',
    'cl5.apple.com',
    'iphone-ld.apple.com',
    'init.gc.apple.com',
    'ontology.health.apple.com',
    'amp-api.media.apple.com',
    'amp-api.music.apple.com',
    'amp-api-edge.music.apple.com',
    'amp-api.podcasts.apple.com',
  ]) {
    assert.ok(providerPayload(defaults, 'apple_proxy_custom').includes(domain));
  }
  for (const literalPrefixHost of ['is1-ssl.mzstatic.com', 'p156-acsegateway.icloud.com']) {
    assert.ok(!providerPayload(defaults, 'apple_proxy_custom').includes(literalPrefixHost));
  }
  assert.ok(
    defaults.rules.indexOf(`RULE-SET,apple_proxy_custom,${appleProxyGroup}`) <
      defaults.rules.indexOf('RULE-SET,category-ads-all,AdBlock'),
  );
  assert.ok(
    defaults.rules.indexOf(`RULE-SET,apple_proxy_custom,${appleProxyGroup}`) <
      defaults.rules.indexOf(`RULE-SET,apple_cdn_regex,${appleProxyGroup}`),
  );
  const { interval: siriRegexInterval, ...siriRegexRest } = defaults['rule-providers'].apple_siri_regex;
  assert.ok(siriRegexInterval >= 86400 && siriRegexInterval <= 93600);
  assert.deepEqual(siriRegexRest, {
    type: 'http',
    format: 'text',
    behavior: 'classical',
    url: `${REPO_RULES_PREFIX}apple_siri_regex.list`,
    path: './ruleset/apple_siri_regex.list',
  });
  assert.deepEqual(providerPayload(defaults, 'apple_siri_regex'), [
    'DOMAIN-KEYWORD,siri',
    'DOMAIN-KEYWORD,guzzoni',
    'DOMAIN-KEYWORD,smoot',
    'DOMAIN-REGEX,^mask(-[a-z0-9]+)?(\\.[a-z0-9-]+)*\\.(icloud\\.com|apple-dns\\.net)(\\.(?:(?:edgesuite|edgekey|akamaized)\\.net(?:\\.globalredir\\.akadns\\.net)?|akadns\\.net))?$',
    'DOMAIN-REGEX,(^|\\.)apple-relay\\.(apple\\.com|cloudflare\\.com|fastly-edge\\.com|akamaized\\.net|(mask\\.)?apple-dns\\.net)$',
    'AND,((DOMAIN-REGEX,ssl\\.ls\\.apple\\.com(\\.(?:(?:edgesuite|edgekey|akamaized)\\.net(?:\\.globalredir\\.akadns\\.net)?|akadns\\.net)|\\.(?:[a-z0-9-]+\\.)*aaplimg\\.com)?$|(^|\\.)ls-apple\\.com\\.akadns\\.net$),(NOT,((DOMAIN-REGEX,(^|[.-])cn[0-9]*(?:[.-]|$)))))',
    'AND,((DOMAIN-REGEX,^((mesu|bag|configuration|gdmf|swallow|sequoia|dejavu|gs-loc)(-[a-z0-9]+)*(\\.(itunes|ls))?\\.(apple\\.com\\.(?:(?:edgesuite|edgekey|akamaized)\\.net(?:\\.globalredir\\.akadns\\.net)?|akadns\\.net)|(?:edge-)?itunes-apple\\.com\\.akadns\\.net|(?:[a-z0-9-]+\\.)*aaplimg\\.com)|mesu-cdn\\.origin-apple\\.com\\.akadns\\.net)$),(NOT,((DOMAIN-REGEX,(^|[.-])(?:cn|china)[0-9]*(?:[.-]|$)))))',
    'AND,((DOMAIN-REGEX,^(((tis\\.)?gateway|setup)\\.icloud\\.com\\.(?:(?:edgesuite|edgekey|akamaized)\\.net(?:\\.globalredir\\.akadns\\.net)?|akadns\\.net)|gateway\\.fe[0-9]*\\.apple-dns\\.net(\\.(?:(?:edgesuite|edgekey|akamaized)\\.net(?:\\.globalredir\\.akadns\\.net)?|akadns\\.net))?|api-siri-prod\\.apple\\.com(\\.(?:(?:edgesuite|edgekey|akamaized)\\.net(?:\\.globalredir\\.akadns\\.net)?|akadns\\.net))?)$),(NOT,((DOMAIN-REGEX,(^|[.-])(?:cn|china)[0-9]*(?:[.-]|$)))))',
  ]);
  assert.equal(defaults['rule-providers'].apple_cn_regex, undefined);
  assert.equal(defaults['rule-providers'].apple_cn, undefined);
  assert.ok(defaults.rules.includes(`RULE-SET,apple_siri_regex,${siriAiGroup}`));
  assert.ok(!defaults.rules.some((rule) => /^DOMAIN,gspe\d+-ssl\.ls\.apple\.com,/.test(rule)));
  assert.ok(policyForRuleSet(defaults, 'apple_siri_regex')?.every((dns) => dnsRouteFor(dns) === siriAiGroup));
  const appleProxyProvider = defaults['rule-providers'].apple_proxy;
  assert.equal(appleProxyProvider.behavior, 'classical');
  assert.equal(appleProxyProvider.format, 'yaml');
  assert.ok(appleProxyProvider.interval >= 86400 && appleProxyProvider.interval <= 93600);
  assert.ok(appleProxyProvider.url.endsWith('/rule/Clash/AppleProxy/AppleProxy.yaml'));
  assert.ok(defaults.rules.includes(`RULE-SET,apple_proxy,${appleProxyGroup}`));
  assert.ok(
    defaults.rules.indexOf(`RULE-SET,apple_proxy,${appleProxyGroup}`) <
      defaults.rules.indexOf(`RULE-SET,apple,${appleProxyGroup}`),
  );
  assert.ok(policyForRuleSet(defaults, 'apple_proxy')?.every((dns) => dnsRouteFor(dns) === siriAiGroup));
  assert.ok(defaults['rule-providers'].apple_tv.url.endsWith('/apple-tvplus.mrs'));
  assert.ok(
    defaults.rules.indexOf(`RULE-SET,apple_tv,${appleProxyGroup}`) <
      defaults.rules.indexOf(`RULE-SET,apple,${appleProxyGroup}`),
  );
  assert.ok(policyForRuleSet(defaults, 'apple_tv')?.every((dns) => dnsRouteFor(dns) === siriAiGroup));
  assert.ok(defaults.rules.includes(`RULE-SET,apple_ip,${appleProxyGroup},no-resolve`));
  assert.ok(defaults.rules.includes(`RULE-SET,apple_siri_regex,${siriAiGroup}`));
  const { interval: mediaRegexInterval, ...mediaRegexRest } = defaults['rule-providers'].apple_media_regex;
  assert.ok(mediaRegexInterval >= 86400 && mediaRegexInterval <= 93600);
  assert.deepEqual(mediaRegexRest, {
    type: 'http',
    format: 'text',
    behavior: 'classical',
    url: `${REPO_RULES_PREFIX}apple_media_regex.list`,
    path: './ruleset/apple_media_regex.list',
  });
  assert.deepEqual(providerPayload(defaults, 'apple_media_regex'), [
    'DOMAIN-REGEX,^(?:(?:p\\d+-)?buy|play|se\\d*)\\.itunes\\.apple\\.com$',
  ]);
  assert.ok(defaults.rules.includes(`RULE-SET,apple_media_regex,${appleProxyGroup}`));
  assert.ok(policyForRuleSet(defaults, 'apple_media_regex')?.every((dns) => dnsRouteFor(dns) === siriAiGroup));
  for (const oldName of [
    'AppleNews',
    'AppleTV',
    'AppleFitness',
    'AppleSports',
    'AppleBooks',
    'AppleRelay',
    'Apple地区检测',
    'Other Apple Service',
  ])
    assert.ok(!defaults['proxy-groups'].some((group) => group.name === oldName));
  const off = build({ settings: { options: { [appleProxyGroup]: false } } }).config;
  assert.ok(!off['proxy-groups'].some((group) => group.name === appleProxyGroup));
  assert.ok(off.rules.includes('RULE-SET,apple_ip,Proxy,no-resolve'));
  assert.ok(off.rules.includes('RULE-SET,apple,Proxy'));
  assert.ok(off.rules.includes('RULE-SET,apple_cdn_regex,Proxy'));
  assert.ok(!off['rule-providers'].apple_proxy);
  assert.ok(!off['rule-providers'].apple_proxy_custom);
  assert.ok(!off['rule-providers'].apple_tv);
  assert.ok(!off['rule-providers'].apple_media_regex);
  assert.ok(!off.rules.some((rule) => rule.endsWith(`,${appleProxyGroup}`)));
  assert.throws(() => build({ settings: { options: { Apple媒体代理: true } } }), /未知配置项/);
  assert.throws(() => build({ settings: { options: { Apple海外媒体: true } } }), /未知配置项/);
});
test('modular and inline domain rule-sets honor mainland DNS and service-specific egress policies', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    const groups = new Map(config['proxy-groups'].map((group) => [group.name, group]));
    let checked = 0;
    for (const rule of config.rules) {
      const match = /^RULE-SET,([^,]+),([^,]+)(?:,|$)/.exec(rule);
      if (!match) continue;
      const [, providerName, target] = match;
      const provider = config['rule-providers'][providerName];
      const isInlineDomain = provider?.type === 'inline' && provider.behavior === 'domain';
      const isRepoRuleSet = provider?.type === 'http' && provider.url?.startsWith(REPO_RULES_PREFIX);
      if (!isInlineDomain && !isRepoRuleSet) continue;
      const group = groups.get(target);
      if (target !== 'Direct' && !group) continue;
      const isBulkDirect = [
        'apple_bulk_direct',
        'microsoft_bulk_direct',
        'overseas_games_bulk_direct',
        'pikpak_bulk_direct',
      ].includes(providerName);
      const dnsTarget = isBulkDirect ? 'Direct' : /^apple(?:_|$)/.test(providerName) ? siriAiGroup : target;
      const dnsGroup = groups.get(dnsTarget);
      const policy = policyForRuleSet(config, providerName);
      assert.ok(policy, `missing nameserver-policy for ${rule}`);
      checked++;
      if (['Direct', 'Microsoft', 'Google FCM'].includes(dnsTarget)) {
        assert.deepEqual(policy, domesticDnsResolvers, `${rule} must use mainland DNS`);
      } else if (
        dnsGroup?.proxies.length &&
        dnsGroup.proxies.every((proxy) => ['REJECT', 'REJECT-DROP', 'PASS'].includes(proxy))
      ) {
        assert.equal(policy, 'rcode://name_error', `${rule} must fail closed with its DNS egress group`);
      } else {
        for (const resolver of Array.isArray(policy) ? policy : [policy])
          assert.equal(dnsRouteFor(resolver), dnsTarget, `${rule} uses ${providerName} → ${resolver}`);
      }
    }
    assert.ok(checked > 0);
    assert.ok(!config.rules.some((rule) => /^(DOMAIN|DOMAIN-SUFFIX),/.test(rule)));
  }
});
test('Apple domain rule-sets share Siri DNS except download direct and retain their traffic targets', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    for (const [provider, target] of [
      ['apple_bulk_direct', appleBulkDirectGroup],
      ['apple_siri_domains', siriAiGroup],
      ['apple_icloud_content', siriAiGroup],
      ['apple_siri_regex', siriAiGroup],
      ['apple_proxy_custom', appleProxyGroup],
      ['apple_proxy', appleProxyGroup],
      ['apple_tv', appleProxyGroup],
      ['apple_media_regex', appleProxyGroup],
      ['apple', appleProxyGroup],
      ['apple_cdn_regex', appleProxyGroup],
    ]) {
      assert.ok(config.rules.includes(`RULE-SET,${provider},${target}`), provider);
      const expectedDns = provider === 'apple_bulk_direct' ? domesticDnsResolvers : siriDnsResolvers;
      assert.deepEqual(policyForRuleSet(config, provider), expectedDns, provider);
    }
    assert.equal(config['rule-providers'].apple_other_domains, undefined);
    assert.equal(config['proxy-groups'].find((entry) => entry.name === appleBulkDirectGroup).proxies[0], 'Direct');
    assert.equal(policyForRuleSet(config, 'apple_ip'), undefined);
  }
});
test('Active Apple DNS policies retain the Siri selector with Siri and AppleProxy routing disabled', () => {
  const config = build({ settings: { options: { [siriAiOption]: false, [appleProxyGroup]: false } } }).config;
  const siriGroup = config['proxy-groups'].find((group) => group.name === siriAiGroup);
  assert.ok(siriGroup, 'Siri selector is required as the DNS egress group');
  assert.ok(
    !config.rules.some((rule) => rule.endsWith(`,${siriAiGroup}`)),
    'Siri service routes should remain disabled',
  );
  assert.equal(policyForRuleSet(config, 'apple_siri_domains'), undefined);
  assert.deepEqual(policyForRuleSet(config, 'apple'), siriDnsResolvers);
  assert.deepEqual(policyForRuleSet(config, 'apple_cdn_regex'), siriDnsResolvers);
  assert.deepEqual(policyForRuleSet(config, 'apple_bulk_direct'), domesticDnsResolvers);
  assertPolicyGraph(config);
});
test('Apple download direct retains domestic DNS while proxy Apple routes fail closed when no eligible Siri region exists', () => {
  const config = build({ subscription: { proxies: [proxy('香港 测试')] } }).config;
  assert.deepEqual(config['proxy-groups'].find((group) => group.name === siriAiGroup).proxies, ['REJECT']);
  assert.equal(config['proxy-groups'].find((group) => group.name === appleBulkDirectGroup).proxies[0], 'Direct');
  assert.deepEqual(policyForRuleSet(config, 'apple_bulk_direct'), domesticDnsResolvers, 'apple_bulk_direct');
  for (const provider of [
    'apple',
    'apple_cdn_regex',
    'apple_siri_domains',
    'apple_icloud_content',
    'apple_siri_regex',
    'apple_proxy_custom',
    'apple_proxy',
  ]) {
    assert.equal(policyForRuleSet(config, provider), 'rcode://name_error', provider);
  }
});
test('strict DNS validates every generated upstream field', () => {
  const unsafe = loadScript('Script/mihomoScript.js', (source) =>
    source.replace("'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com'", "'udp://192.0.2.53'"),
  );
  assert.throws(() => unsafe.main(clean()), /严格DNS校验.*default-nameserver/);
});

test('unknown and retired legacy option keys are strictly rejected', () => {
  for (const badKey of ['Auto (ex CN&HK)', 'AppleProxy', 'Games', 'FCM', '负载均衡', '极简分流', '手动选择']) {
    assert.throws(
      () => build({ settings: { options: { [badKey]: true } } }),
      /未知配置项/,
      `${badKey} must be rejected without legacy migration`,
    );
  }
});

test('AppleFlow PCC and Siri endpoints use the eligible selector with US default after global QUIC rejection', () => {
  const config = build({ subscription: clean(), settings: { options: { 'Block Proxy QUIC': true } } }).config;
  const expectedSiriDomains = [
    '+.issuer.apple.com',
    '+.ropes.apple.com',
    '+.app.apple.com',
    'cp4.cloudflare.com',
    'api-siri-prod.apple.com',
    'api-siri-prod.apple.com.edgesuite.net',
    'api-siri-prod.apple.com.edgekey.net',
    'api-siri-prod.apple.com.akamaized.net',
    'api-siri-prod.apple.com.akadns.net',
    'gateway.fe2.apple-dns.net',
    'tis.gateway.icloud.com',
    'dejavu.apple.com',
    'sequoia.apple.com',
    'bag.itunes.apple.com',
    'gateway.icloud.com',
    'setup.icloud.com',
    'bag-cdn.itunes-apple.com.akadns.net',
    'bag.itunes.g.aaplimg.com',
    'configuration.ls.apple.com',
    'configuration.apple.com',
    'gs-loc.apple.com',
  ];
  const quicReject = config.rules.indexOf('RULE-SET,block_foreign_quic,REJECT');
  assert.ok(quicReject >= 0, 'QUIC reject rule is enabled for this test');
  for (const provider of ['apple_siri_domains', 'apple_siri_regex']) {
    const idx = config.rules.indexOf(`RULE-SET,${provider},${siriAiGroup}`);
    assert.ok(idx > quicReject, `${provider} must follow global QUIC rejection`);
    assert.ok(policyForRuleSet(config, provider)?.every((dns) => dnsRouteFor(dns) === siriAiGroup));
    assert.ok(config.dns['fake-ip-filter'].includes(`rule-set:${provider}`));
  }
  for (const domain of expectedSiriDomains) {
    assert.ok(providerPayload(config, 'apple_siri_domains').includes(domain), `missing real-IP Siri domain ${domain}`);
  }
  for (const name of ['AI', siriAiGroup]) {
    assert.deepEqual(config['proxy-groups'].find((group) => group.name === name).proxies, ['🇺🇸 United States']);
  }
  assert.equal(config['proxy-groups'].find((group) => group.name === appleProxyGroup).proxies[0], '🇺🇸 United States');
  const usGroup = config['proxy-groups'].find((group) => group.name === '🇺🇸 United States');
  assert.ok(usGroup.proxies.includes('🇺🇸 美国 测试'));
  assert.ok(!config['proxy-groups'].some((group) => group.name === '🇺🇸 United States-Auto'));
  assert.ok(
    !config.rules.some(
      (rule) => /,(Direct|DIRECT)$/.test(rule) && /guzzoni|siri\.apple|dejavu|sequoia|smoot/.test(rule),
    ),
  );
});

test('region-restricted service routes fail closed when no eligible country candidate exists', () => {
  const subscription = { proxies: [{ ...clean().proxies[0], name: 'Unlabelled node' }] };
  const config = build({ subscription }).config;
  assert.ok(!config['proxy-groups'].some((group) => group.name === '🇺🇸 United States'));
  for (const name of ['AI', siriAiGroup]) {
    const group = config['proxy-groups'].find((entry) => entry.name === name);
    assert.deepEqual(group.proxies, ['REJECT']);
  }
  const products = config['proxy-groups'].find((group) => group.name === appleProxyGroup);
  assert.ok(products);
  assert.equal(products.proxies[0], 'Proxy');
  assert.ok(products.proxies.includes('Direct'));
});

test('AI, Google, TikTok, Meta and Siri AI expose only eligible country groups and default to US', () => {
  const subscription = {
    proxies: [
      '香港节点',
      '澳门节点',
      '中国大陆节点',
      '俄罗斯节点',
      '日本节点',
      '美国节点',
      '新加坡节点',
      '中国台湾节点',
    ].map((name) => proxy(name)),
  };
  const serviceNames = ['AI', 'Google', 'TikTok', 'Meta', siriAiGroup];
  const allowed = new Set(['🇯🇵 Japan', '🇺🇸 United States', '🇸🇬 Singapore', '🇹🇼 Taiwan']);

  const config = build({ subscription }).config;
  const groups = new Map(config['proxy-groups'].map((group) => [group.name, group]));
  for (const name of serviceNames) {
    const group = groups.get(name);
    assert.ok(group, `missing ${name}`);
    assert.deepEqual(new Set(group.proxies), allowed, `${name} should expose only eligible country groups`);
    assert.equal(group.proxies[0], '🇺🇸 United States', `${name} should default to the US`);
  }

  for (const [provider, target] of [
    ['ai', 'AI'],
    ['google', 'Google'],
    ['tiktok', 'TikTok'],
    ['meta', 'Meta'],
  ]) {
    assert.ok(policyForRuleSet(config, provider).every((dns) => dnsRouteFor(dns) === target));
  }
  assert.ok(policyForRuleSet(config, 'apple_siri_domains').every((dns) => dnsRouteFor(dns) === siriAiGroup));
  assert.ok(policyForRuleSet(config, 'apple_siri_regex').every((dns) => dnsRouteFor(dns) === siriAiGroup));
});

test('domestic DNS policy covers explicit direct routes, geolocation-cn and default dynamic whitelists', () => {
  const domesticResolvers = domesticDnsResolvers;
  const defaultWhitelists = ['dns_domestic_cdn'];
  const serviceBulkDirectProviders = ['microsoft_bulk_direct', 'overseas_games_bulk_direct', 'pikpak_bulk_direct'];
  for (const subscription of [undefined, clean()]) {
    const config = build({
      subscription,
      settings: {
        options: { Microsoft: false, 'Game Services': false, 'Direct Domestic Services': false },
      },
    }).config;
    assertPolicyGraph(config);
    assert.equal(config.dns['direct-nameserver'], undefined);
    assert.equal(config.dns['direct-nameserver-follow-policy'], undefined);
    for (const provider of [
      'cn',
      'category-cn-expat',
      'domestic_cn',
      'domestic_vendors',
      'cn_tld',
      'douyin',
      'microsoft_cn',
      'apple_cn',
      'dns_microsoft_cdn',
      'game_platforms_download_cn',
    ])
      assert.equal(policyForRuleSet(config, provider), undefined, `${provider} must not retain a stale policy`);
    assert.deepEqual(policyForRuleSet(config, 'geolocation-cn'), domesticResolvers);
    assert.ok(!config.dns['fake-ip-filter'].includes('rule-set:cn'));
    for (const name of defaultWhitelists) {
      const provider = config['rule-providers'][name];
      assert.ok(provider, `missing default whitelist provider ${name}`);
      assert.equal(provider.type, 'http');
      assert.ok(provider.interval >= 86400 && provider.interval <= 93600);
      assert.ok(config.rules.includes(`RULE-SET,${name},Direct`), `default ${name} should add a direct route`);
      assert.deepEqual(policyForRuleSet(config, name), domesticResolvers);
    }
    for (const name of serviceBulkDirectProviders) {
      assert.ok(config['rule-providers'][name], `missing bulk-direct provider ${name}`);
      assert.deepEqual(policyForRuleSet(config, name), domesticResolvers);
    }
  }
  const config = build().config;
  assert.equal(config['rule-providers'].dns_microsoft_cdn, undefined);
  assert.equal(config['rule-providers'].game_platforms_download_cn, undefined);
  const keys = Object.keys(config.dns['nameserver-policy']);
  const msBulkKey = policyKeyForRuleSet(config, 'microsoft_bulk_direct');
  const gameBulkKey = policyKeyForRuleSet(config, 'overseas_games_bulk_direct');
  const pikpakBulkKey = policyKeyForRuleSet(config, 'pikpak_bulk_direct');
  const domesticCdnKey = policyKeyForRuleSet(config, 'dns_domestic_cdn');
  assert.ok(keys.indexOf(policyKeyForRuleSet(config, 'apple_siri_domains')) < keys.indexOf(msBulkKey));
  assert.ok(keys.indexOf(msBulkKey) < keys.indexOf(policyKeyForRuleSet(config, 'microsoft')));
  assert.ok(keys.indexOf(gameBulkKey) < keys.indexOf(policyKeyForRuleSet(config, 'microsoft')));
  assert.ok(keys.indexOf(gameBulkKey) < keys.indexOf(policyKeyForRuleSet(config, 'overseas_games')));
  assert.ok(keys.indexOf(pikpakBulkKey) < keys.indexOf(policyKeyForRuleSet(config, 'pikpak')));
  assert.ok(keys.indexOf(policyKeyForRuleSet(config, 'google')) < keys.indexOf(domesticCdnKey));
  assert.ok(keys.indexOf(policyKeyForRuleSet(config, 'ai')) < keys.indexOf(domesticCdnKey));
  assert.ok(keys.indexOf(domesticCdnKey) < keys.indexOf(policyKeyForRuleSet(config, 'geolocation-!cn')));
  assert.ok(
    keys.indexOf(policyKeyForRuleSet(config, 'microsoft')) <
      keys.indexOf(policyKeyForRuleSet(config, 'geolocation-cn')),
  );
  assert.ok(
    keys.indexOf(policyKeyForRuleSet(config, 'overseas_games')) <
      keys.indexOf(policyKeyForRuleSet(config, 'geolocation-cn')),
  );
  for (const provider of [
    'microsoft_bulk_direct',
    'overseas_games_bulk_direct',
    'pikpak_bulk_direct',
    'dns_domestic_cdn',
    'geolocation-cn',
    'domestic_cn',
    'domestic_custom_domains',
    'domestic_media_custom',
  ])
    assert.deepEqual(policyForRuleSet(config, provider), domesticResolvers, `rule-set:${provider}`);
  const directDomainProviders = new Set();
  for (const rule of config.rules) {
    const match = /^RULE-SET,([^,]+),Direct(?:,|$)/.exec(rule);
    if (!match || match[1] === 'private' || /^apple(?:_|$)/.test(match[1])) continue;
    const provider = config['rule-providers'][match[1]];
    if (provider && ['domain', 'classical'].includes(provider.behavior)) directDomainProviders.add(match[1]);
  }
  for (const provider of directDomainProviders)
    assert.deepEqual(policyForRuleSet(config, provider), domesticResolvers, `rule-set:${provider}`);
});

test('every routed domain rule-set uses its configured DNS egress group', () => {
  const config = build().config;
  const expectedPolicies = new Map();
  for (const rule of config.rules) {
    const match = /^RULE-SET,([^,]+),([^,]+)(?:,|$)/.exec(rule);
    if (!match) continue;
    const [, providerName, target] = match;
    const provider = config['rule-providers'][providerName];
    if (!provider || !['domain', 'classical'].includes(provider.behavior)) continue;
    if (['REJECT', 'REJECT-DROP', 'PASS'].includes(target)) continue;
    if (['private', 'cn', 'douyin'].includes(providerName)) continue;
    expectedPolicies.set(providerName, target);
  }
  assert.ok(expectedPolicies.size > 0);
  for (const [providerName, target] of expectedPolicies) {
    const dns = policyForRuleSet(config, providerName);
    assert.ok(dns, `missing DNS egress for rule-set:${providerName} → ${target}`);
    const dnsTarget = [
      'apple_bulk_direct',
      'apple_download_direct_cdn_regex',
      'microsoft_bulk_direct',
      'overseas_games_bulk_direct',
      'pikpak_bulk_direct',
    ].includes(providerName)
      ? 'Direct'
      : /^apple(?:_|$)/.test(providerName)
        ? siriAiGroup
        : target;
    const dnsTargetGroup = config['proxy-groups'].find((group) => group.name === dnsTarget);
    if (
      dnsTargetGroup?.proxies.length &&
      dnsTargetGroup.proxies.every((proxy) => ['REJECT', 'REJECT-DROP', 'PASS'].includes(proxy))
    ) {
      assert.equal(dns, 'rcode://name_error');
    } else if (['Direct', 'Microsoft', 'Google FCM'].includes(dnsTarget)) {
      assert.deepEqual(dns, domesticDnsResolvers);
    } else {
      for (const resolver of Array.isArray(dns) ? dns : [dns]) assert.equal(dnsRouteFor(resolver), dnsTarget);
    }
  }
  assert.ok(policyForRuleSet(config, 'ai').every((dns) => dnsRouteFor(dns) === 'AI'));
  assert.ok(policyForRuleSet(config, 'ai_custom').every((dns) => dnsRouteFor(dns) === 'AI'));
  assert.ok(policyForRuleSet(config, 'google').every((dns) => dnsRouteFor(dns) === 'Google'));
  assert.ok(policyForRuleSet(config, 'youtube').every((dns) => dnsRouteFor(dns) === 'YouTube'));
  assert.ok(config.rules.includes('RULE-SET,emby_custom,Emby'));
  assert.deepEqual(providerPayload(config, 'emby_custom'), [
    '+.mb3admin.com',
    '+.nubebelle.com',
    'DOMAIN-KEYWORD,emby',
  ]);
  assert.ok(policyForRuleSet(config, 'emby_custom').every((dns) => dnsRouteFor(dns) === 'Emby'));
});

test('Apple real-IP DNS exceptions preserve encrypted route-specific resolvers and narrow iCloud suffix', () => {
  const config = build().config;
  const filters = config.dns['fake-ip-filter'];
  assert.ok(filters.includes('rule-set:apple_siri_domains'), 'missing Fake-IP filter rule-set:apple_siri_domains');
  assert.ok(filters.includes('rule-set:apple_siri_regex'), 'missing Fake-IP filter rule-set:apple_siri_regex');
  const siriDomains = providerPayload(config, 'apple_siri_domains');
  for (const domain of [
    '+.issuer.apple.com',
    '+.ropes.apple.com',
    '+.app.apple.com',
    'cp4.cloudflare.com',
    'api-siri-prod.apple.com',
    'api-siri-prod.apple.com.edgesuite.net',
    'api-siri-prod.apple.com.edgekey.net',
    'api-siri-prod.apple.com.akamaized.net',
    'api-siri-prod.apple.com.akadns.net',
    'gateway.fe.apple-dns.net',
    'gateway.fe2.apple-dns.net',
    'tis.gateway.icloud.com',
    'bag.itunes.apple.com',
    'gateway.icloud.com',
    'setup.icloud.com',
    'bag-cdn.itunes-apple.com.akadns.net',
    'bag.itunes.g.aaplimg.com',
    'configuration.ls.apple.com',
    'configuration.apple.com',
    'gs-loc.apple.com',
  ])
    assert.ok(siriDomains.includes(domain), `missing real-IP domain ${domain}`);
  assert.ok(!siriDomains.includes('+.smoot.apple.com'));
  assert.ok(!siriDomains.includes('+.icloud-content.com'));
  assert.ok(!siriDomains.includes('+.apple-dns.net'));
  assert.ok(policyForRuleSet(config, 'apple_siri_domains').every((dns) => dnsRouteFor(dns) === siriAiGroup));
  for (const provider of [
    'apple_bulk_direct',
    'apple_icloud_content',
    'apple_proxy_custom',
    'apple_tv',
    'apple_media_regex',
    'apple_proxy',
    'apple',
    'apple_cdn_regex',
    'apple_ip',
  ]) {
    assert.ok(!filters.includes(`rule-set:${provider}`), `unexpected Fake-IP filter rule-set:${provider}`);
  }
  const proxyDisabled = build({ settings: { options: { 'Apple Services': false } } }).config;
  for (const provider of ['apple_proxy_custom', 'apple_tv', 'apple_media_regex', 'apple_proxy']) {
    assert.ok(!proxyDisabled.dns['fake-ip-filter'].includes(`rule-set:${provider}`));
    assert.equal(proxyDisabled['rule-providers'][provider], undefined);
  }
  for (const provider of ['apple_siri_domains', 'apple_icloud_content', 'apple_siri_regex']) {
    const resolvers = policyForRuleSet(config, provider);
    assert.ok(resolvers, `missing DNS policy for ${provider}`);
    for (const resolver of resolvers) assert.match(resolver, /^(https|tls|quic):\/\//);
  }
  const suffixMatches = (suffix, domain) => domain === suffix || domain.endsWith(`.${suffix}`);
  for (const host of ['icloud-content.com', 'edge.hkg.icloud-content.com', 'a.b.icloud-content.com'])
    assert.equal(suffixMatches('icloud-content.com', host), true);
  for (const host of ['icloud-content.com.cn', 'fakeicloud-content.com', 'icloud-content.com.evil'])
    assert.equal(suffixMatches('icloud-content.com', host), false);
});

test('dynamic AI provider and DNS policy share the AI egress group and precede Google', () => {
  const config = build().config;
  const aiIndex = config.rules.indexOf('RULE-SET,ai,AI');
  const aiCustomIndex = config.rules.indexOf('RULE-SET,ai_custom,AI');
  const googleIndex = config.rules.indexOf('RULE-SET,google,Google');
  assert.ok(aiIndex >= 0);
  assert.ok(aiCustomIndex >= 0);
  assert.ok(aiIndex < googleIndex, 'AI must precede Google so Google AI domains route to AI');
  assert.ok(
    aiCustomIndex < googleIndex,
    'ai_custom must precede Google so Google AI domains and sandbox/API variants route to AI',
  );
  for (const domain of [
    'openai-api.arkoselabs.com',
    'daily-cloudcode-pa.sandbox.googleapis.com',
    '+.ai.com',
    '+.g.ai',
    'cloud.zed.dev',
    '+.suno.com',
    '+.together.ai',
    '+.lmarena.ai',
  ]) {
    assert.ok(providerPayload(config, 'ai_custom').includes(domain), `missing AI custom domain ${domain}`);
  }
  for (const provider of ['ai', 'ai_custom']) {
    const resolvers = policyForRuleSet(config, provider);
    assert.ok(resolvers?.length > 0, `missing DNS policy for ${provider}`);
    assert.ok(resolvers.every((dns) => dnsRouteFor(dns) === 'AI'));
  }
});

test('service CDN CNAME regex providers cover anchored variants with strict boundaries and group DNS alignment', () => {
  const config = build().config;
  const extractRegexes = (providerName) => {
    const provider = config['rule-providers'][providerName];
    assert.ok(
      provider && provider.type === 'http' && provider.format === 'text' && provider.behavior === 'classical',
      `missing ${providerName}`,
    );
    return providerPayload(config, providerName)
      .filter((entry) => entry.startsWith('DOMAIN-REGEX,') || entry.startsWith('AND,'))
      .map((entry) => {
        const andNot = entry.match(/^AND,\(\(DOMAIN-REGEX,(.+)\),\(NOT,\(\(DOMAIN-REGEX,(.+)\)\)\)\)$/);
        if (andNot) {
          const allow = new RegExp(andNot[1], 'i');
          const deny = new RegExp(andNot[2], 'i');
          return { test: (host) => allow.test(host) && !deny.test(host) };
        }
        assert.ok(entry.startsWith('DOMAIN-REGEX,'), `expected DOMAIN-REGEX in ${providerName}: ${entry}`);
        return new RegExp(entry.slice('DOMAIN-REGEX,'.length), 'i');
      });
  };
  const matchesAny = (regexes, host) => regexes.some((re) => re.test(host));

  const aiRegexes = extractRegexes('ai_custom');
  for (const host of [
    'api.anthropic.com.cdn.cloudflare.net',
    'claude.ai.cdn.cloudflare.net',
    'claude.site.cdn.cloudflare.net',
    'assets.claudeusercontent.com.cdn.cloudflare.net',
    'chatgpt.com.cdn.cloudflare.net',
    'codex.openai.com.cdn.cloudflare.net',
    'cdn.oaistatic.com.cdn.cloudflare.net',
    'files.oaiusercontent.com.cdn.cloudflare.net',
    'grok.com.cdn.cloudflare.net',
    'grok.x.com.cdn.cloudflare.net',
    'api.x.ai.cdn.cloudflare.net',
    'meta.ai.cdn.cloudflare.net',
    'muse.ai.cdn.cloudflare.net',
    'openrouter.ai.cdn.cloudflare.net',
    'api.groq.com.cdn.cloudflare.net',
    'openaicom-api-abcd1234.z01.azurefd.net',
    'staging-openaicom-storage.azureedge.net',
    'openaicomproductionae4b.blob.core.windows.net',
    'oaidalleapiprodscus.blob.core.windows.net',
    'chatgpt-async-webps-prod-eastus-1.webpubsub.azure.com',
    'production-copilot-host.webpubsub.azure.com',
    'production-copilot-host-centralus-02.webpubsub.azure.com',
    'production-copilot-host-westus3.webpubsub.azure.com',
    'autopush-cloudcode-pa.sandbox.googleapis.com',
    'daily-antigravity-pa.sandbox.googleapis.com',
    'autopush-generativelanguage.sandbox.googleapis.com',
    'daily-geminiweb-pa.clients6.google.com',
    'aiplatform.googleapis.com',
    'us-central1-aiplatform.googleapis.com',
    'vertexai.googleapis.com',
  ]) {
    assert.equal(matchesAny(aiRegexes, host), true, `ai_cdn_regex should match ${host}`);
  }
  for (const host of [
    'notopenai.com.cdn.cloudflare.net',
    'example.com.cdn.cloudflare.net',
    'api.x.com.cdn.cloudflare.net',
    'contoso.blob.core.windows.net',
    'evil.webpubsub.azure.com',
    'production-copilot-host-unrelated.webpubsub.azure.com',
    'production-copilot-host-westus3.webpubsub.azure.com.invalid',
    'openai.azure.com',
    'maps.googleapis.com',
    'storage.googleapis.com',
  ]) {
    assert.equal(matchesAny(aiRegexes, host), false, `ai_cdn_regex must not match ${host}`);
  }
  assert.ok(providerPayload(config, 'ai_custom').includes('copilot.github.com'));

  const twitterRegexes = extractRegexes('twitter_cdn_regex');
  for (const host of [
    'api.x.com.cdn.cloudflare.net',
    'abs.twimg.com.akamaized.net',
    'video.twimg.com.edgekey.net',
    'pbs.twimg.map.fastly.net',
    'twitter.map.fastlylb.net',
  ]) {
    assert.equal(matchesAny(twitterRegexes, host), true, `twitter_cdn_regex should match ${host}`);
  }
  for (const host of ['notx.com.cdn.cloudflare.net', 'example.com.akamaized.net']) {
    assert.equal(matchesAny(twitterRegexes, host), false, `twitter_cdn_regex must not match ${host}`);
  }

  const tiktokRegexes = extractRegexes('tiktok_custom');
  for (const host of [
    'tiktokcdn-eu.com.akamaized.net',
    'tiktokv.us.edgekey.net',
    'p19-tiktokcdn-com.akamaized.net',
    'v16-tiktokcdn-us-com.akamaized.net',
    'tiktokcdn.com.c.worldfcdn.com',
    'tiktokcdn.com.c.worldfcdn2.com',
    'byteoversea.com.akamaized.net',
  ]) {
    assert.equal(matchesAny(tiktokRegexes, host), true, `tiktok_cdn_regex should match ${host}`);
  }
  for (const host of ['douyin.com.akamaized.net', 'douyin.com.c.worldfcdn.com', 'example.com.edgesuite.net']) {
    assert.equal(matchesAny(tiktokRegexes, host), false, `tiktok_cdn_regex must not match ${host}`);
  }
  for (const domain of ['+.byteoversea.com', '+.ibytedtos.com', '+.ibyteimg.com', '+.tiktokapis.com']) {
    assert.ok(providerPayload(config, 'tiktok_custom').includes(domain), `missing tiktok_custom ${domain}`);
  }

  const spotifyRegexes = extractRegexes('spotify_cdn_regex');
  for (const host of [
    'audio2-ak-spotify-com.akamaized.net',
    'heads-fa-spotify-com.akamaized.net',
    'cdn.scdn.co.edgekey.net',
    'spotify.com.akamaized.net',
    'cdn.spotify.map.fastlylb.net',
  ]) {
    assert.equal(matchesAny(spotifyRegexes, host), true, `spotify_cdn_regex should match ${host}`);
  }
  for (const host of ['notspotify.com.akamaized.net', 'example.map.fastly.net']) {
    assert.equal(matchesAny(spotifyRegexes, host), false, `spotify_cdn_regex must not match ${host}`);
  }

  const extraCdnCases = [
    [
      'github_cdn_regex',
      'GitHub',
      [
        'github.map.fastly.net',
        'github.global.ssl.fastly.net',
        'githubassets.com.edgekey.net',
        'productionresultssa30.blob.core.windows.net',
        'npmregistryv2prod.blob.core.windows.net',
      ],
      [
        'notgithub.com.edgekey.net',
        'contoso.blob.core.windows.net',
        'productionresultssa-other.blob.core.windows.net',
        'productionresultssa30.blob.core.windows.net.invalid',
      ],
    ],
    [
      'apple_proxy_custom',
      appleProxyGroup,
      [
        'sf-api-token-service.itunes.apple.com',
        'sf-api-token-service.itunes.apple.com.edgekey.net',
        'sf-api-token-service-cdn.itunes-apple.com.akadns.net',
        'sf-api-token-service-itunes-apple-com.v.aaplimg.com',
        'fpinit.itunes.apple.com',
        'fpinit.itunes.apple.com.edgesuite.net',
        'fpinit-us-w.edge-itunes-apple.com.akadns.net',
        'fpinit.itunes.g.aaplimg.com',
        'amd-infra.itunes.apple.com',
        'amd-infra.itunes.apple.com.akamaized.net',
        'amd-infra-itunes-apple-com.v.aaplimg.com',
        'silverbullet-external.itunes.apple.com',
        'silverbullet-external.itunes.apple.com.akadns.net',
        'silverbullet-external-lb.itunes-apple.com.akadns.net',
        'silverbullet-external.itunes.g.aaplimg.com',
        'silverbullet-external-itunes-apple-com.v.aaplimg.com',
        'init.itunes.apple.com',
        'init.itunes.g.aaplimg.com',
        'client-api.itunes.apple.com',
        'entitlements-edge.itunes.apple.com',
        'inappcheck.itunes.apple.com',
        'inappcheck-lb.itunes-apple.com.akadns.net',
        'mzstorekit.itunes.apple.com',
        'bookkeeper.itunes.apple.com',
        'search.itunes.apple.com',
        'se-edge.itunes.apple.com',
        'apps.mzstatic.com',
        'apps.mzstatic.com.edgekey.net',
        'apps-cdn.mzstatic-com.akadns.net',
        'apps-mzstatic-com.v.aaplimg.com',
        'xp.apple.com',
        'xp.apple.com.edgesuite.net',
        'xp-cdn.origin-apple.com.akadns.net',
        'xp.g.aaplimg.com',
        'xp-apple-com.v.aaplimg.com',
        'ocsp2.apple.com',
        'ocsp2.apple.com.akadns.net',
        'ocsp2-lb.apple.com.akadns.net',
        'ocsp2.apple.com.edgekey.net.globalredir.akadns.net',
        'ocsp2.g.aaplimg.com',
        'ocsp2-apple-com.v.aaplimg.com',
        'experiments.apple.com',
        'experiments.g.aaplimg.com',
        'cl1.apple.com',
        'cl1-cdn.origin-apple.com.akadns.net',
        'cl2.apple.com.edgekey.net.globalredir.akadns.net',
        'cl5-cdn.origin-apple.com.akadns.net',
        'iphone-ld.apple.com',
        'iphone-ld.origin-apple.com.akadns.net',
        'init.gc.apple.com',
        'init.gc-lb.apple.com.akadns.net',
        'init.gc.apple.com.akamaized.net',
        'init.gc.apple.com.edgekey.net.globalredir.akadns.net',
        'init.gc-apple.com.akadns.net',
        'init.gc.g.aaplimg.com',
        'init-gc-apple-com.v.aaplimg.com',
        'ontology.health.apple.com',
        'ontology.health-lb.apple.com.akadns.net',
        'ontology.health.apple.com.edgesuite.net',
        'ontology.health-apple.com.akadns.net',
        'ontology.health.g.aaplimg.com',
        'ontology-health-apple-com.v.aaplimg.com',
        'p156-acsegateway.icloud.com',
        'p42-acsegateway.icloud.com',
        'acsegateway.icloud.com',
        'p156-acsegateway.icloud.com.edgesuite.net',
        'p156-acsegateway.g.aaplimg.com',
        'p156-acsegateway-icloud-com.v.aaplimg.com',
        'acsegateway.fe2.apple-dns.net.edgesuite.net',
        'amp-api.media.apple.com',
        'amp-api-edge.media.apple.com',
        'amp-api.media.apple.com.edgekey.net',
        'amp-api-media-lb.apple.com.akadns.net',
        'amp-api.media.g.aaplimg.com',
        'amp-api-media-apple-com.v.aaplimg.com',
        'amp-api.music.apple.com',
        'amp-api-edge.music.apple.com',
        'amp-api.podcasts.apple.com',
        'amp-api-edge-lb.itunes-apple.com.akadns.net',
      ],
      [
        'bag.itunes.apple.com',
        'buy.itunes.apple.com',
        'se2.itunes.apple.com',
        'inappcheck-cn.itunes-apple.com.akadns.net',
        'amp-api-edge-lb-cn.itunes-apple.com.akadns.net',
        'is-ssl.mzstatic.com-cn-lb.itunes-apple.com.akadns.net',
        'cl2-cn.apple.com',
        'cl4-cn.apple.com',
        'cl2-cn.apple.com.edgekey.net.globalredir.akadns.net',
        'cloud.apple.com',
        'clientflow.apple.com',
        'is-ssl.mzstatic.com',
        's.mzstatic.com.edgesuite.net',
        'xp-other.apple.com',
        'notxp.apple.com',
        'p156-ckdatabasews.icloud.com',
        'gateway.icloud.com',
        'amp.media.apple.com',
        'notamp-api.media.apple.com',
        'xp.apple.com.invalid',
        'ocsp2.globalsign.com',
        'notocsp2.apple.com',
        'static.gc.apple.com',
        'other.health.apple.com',
        'world-gen.g.aaplimg.com',
        'init.gc.apple.com.invalid',
        'ontology.health.apple.com.invalid',
        'silverbullet-external.itunes.apple.com.invalid',
        'p156-acsegateway.icloud.com.invalid',
        'amp-api.media.apple.com.invalid',
      ],
    ],
    [
      'apple_cdn_regex',
      appleProxyGroup,
      [
        's.mzstatic.com.edgesuite.net',
        'metrics.icloud.com.edgesuite.net',
        'gsa.apple.com.akadns.net',
        'store.apple.com.edgekey.net.globalredir.akadns.net',
        'gspe79-cn-ssl.ls.apple.com.edgesuite.net',
        'gsp4-cn.ls.apple.com.edgekey.net.globalredir.akadns.net',
        'amp-api-edge-lb-cn.itunes-apple.com.akadns.net',
        'fpinit-cn.edge-itunes-apple.com.akadns.net',
        'inappcheck-cn.itunes-apple.com.akadns.net',
        'is-ssl.mzstatic.com-cn-lb.itunes-apple.com.akadns.net',
      ],
      ['notapple.com.edgesuite.net'],
    ],
    ['telegram_cdn_regex', 'Telegram', ['telegram.org.cdn.cloudflare.net'], ['nottelegram.org.cdn.cloudflare.net']],
    [
      'overseas_games_cdn_regex',
      'Game Services',
      [
        'store.steampowered.com.edgesuite.net',
        'store.epicgames.com.edgesuite.net',
        'epicgames-download1.akamaized.net',
        'gst.prod.dl.playstation.net.edgesuite.net',
        'eshop.nintendo.net.edgekey.net',
      ],
      ['notsteampowered.com.edgesuite.net', 'notepicgames-download1.akamaized.net'],
    ],
    [
      'meta_cdn_regex',
      'Meta',
      ['facebook.com.edgekey.net', 'fbcdn.net.akamaized.net', 'instagram.com.edgekey.net', 'whatsapp.net.edgekey.net'],
      ['notfacebook.com.edgekey.net'],
    ],
    [
      'line_cdn_regex',
      'Line',
      ['line-scdn.net.akamaized.net', 'obs.line-scdn.net.edgekey.net', 'line-apps.com.edgesuite.net'],
      ['online.me.akamaized.net'],
    ],
    [
      'netflix_cdn_regex',
      'Netflix',
      ['assets.nflxext.com.edgekey.net', 'nflximg.net.akamaized.net'],
      ['notnetflix.com.edgekey.net'],
    ],
    ['pikpak_cdn_regex', 'PikPak', ['mypikpak.com.cdn.cloudflare.net'], ['notmypikpak.com.cdn.cloudflare.net']],
    [
      'crypto_custom',
      'Crypto',
      ['www.binance.com.cdn.cloudflare.net', 'www.coinbase.com.cdn.cloudflare.net', 'binance.com.akamaized.net'],
      ['notbinance.com.cdn.cloudflare.net'],
    ],
    [
      'paypal_cdn_regex',
      'PayPal',
      ['www.paypal.com.edgekey.net', 'www.paypalobjects.com.edgesuite.net', 'paypal.map.fastly.net'],
      ['notpaypal.com.edgekey.net'],
    ],
    [
      'patreon_cdn_regex',
      'Patreon',
      ['www.patreon.com.cdn.cloudflare.net', 'patreonusercontent.com.cdn.cloudflare.net'],
      ['notpatreon.com.cdn.cloudflare.net'],
    ],
    ['ehentai_cdn_regex', 'EHentai', ['e-hentai.org.cdn.cloudflare.net'], ['note-hentai.org.cdn.cloudflare.net']],
  ];
  for (const [provider, group, positives, negatives] of extraCdnCases) {
    const regexes = extractRegexes(provider);
    for (const host of positives) assert.equal(matchesAny(regexes, host), true, `${provider} should match ${host}`);
    for (const host of negatives) assert.equal(matchesAny(regexes, host), false, `${provider} must not match ${host}`);
    assert.ok(config.rules.includes(`RULE-SET,${provider},${group}`), `missing rule for ${provider}`);
    const resolvers = policyForRuleSet(config, provider);
    assert.ok(resolvers?.length > 0, `missing DNS policy for ${provider}`);
    if (provider === 'apple_proxy_custom' || provider === 'apple_cdn_regex') {
      assert.deepEqual(resolvers, siriDnsResolvers);
    } else assert.ok(resolvers.every((dns) => dnsRouteFor(dns) === group));
  }

  for (const [provider, group] of [
    ['ai_custom', 'AI'],
    ['tiktok_custom', 'TikTok'],
    ['twitter_cdn_regex', 'X (Twitter)'],
    ['spotify_cdn_regex', 'Spotify'],
  ]) {
    assert.ok(config.rules.includes(`RULE-SET,${provider},${group}`));
    const resolvers = policyForRuleSet(config, provider);
    assert.ok(resolvers?.length > 0, `missing DNS policy for ${provider}`);
    assert.ok(resolvers.every((dns) => dnsRouteFor(dns) === group));
  }
});

test('public service endpoints and supplemental Tracker provider preserve scoped routing and DNS', () => {
  const additions = [
    ['googlefcm_device', 'Google FCM', 'android.apis.google.com', 'google'],
    ['microsoft_365', 'Microsoft', '+.msftidentity.com', 'geolocation-!cn'],
    ['crypto_custom', 'Crypto', 'api.spark-fintech.com', 'geolocation-!cn'],
    ['public_tracker', 'BT/PT', null, 'geolocation-!cn'],
  ];
  for (const subscription of [undefined, clean()]) {
    const { config } = build({ subscription });
    for (const [provider, group, entry, fallback] of additions) {
      if (entry) assert.ok(providerPayload(config, provider).includes(entry));
      const specific = config.rules.indexOf(`RULE-SET,${provider},${group}`);
      const general = config.rules.findIndex((rule) => rule.startsWith(`RULE-SET,${fallback},`));
      assert.ok(specific >= 0 && specific < general, `${provider} must precede ${fallback}`);
      assert.ok(policyForRuleSet(config, provider));
    }
    assert.equal(config['rule-providers'].public_tracker.type, 'http');
    assert.ok(
      config['rule-providers'].public_tracker.interval >= 86400 &&
        config['rule-providers'].public_tracker.interval <= 93600,
    );
    assert.match(config['rule-providers'].public_tracker.url, /\/category-public-tracker\.mrs$/);
    assert.ok(config.rules.includes('RULE-SET,tracker,BT/PT'));
    assert.ok(!providerPayload(config, 'microsoft_365').some((entry) => /azure-apim|globalsign/.test(entry)));
    assert.ok(!providerPayload(config, 'crypto_custom').some((entry) => entry.startsWith('+.')));
  }
  for (const options of [{ 'Google FCM': false, Microsoft: false, Crypto: false, 'BT/PT': false }]) {
    const { config } = build({ settings: { options } });
    for (const [provider] of additions) {
      assert.equal(config['rule-providers'][provider], undefined);
      assert.equal(policyForRuleSet(config, provider), undefined);
    }
  }
  const { config } = build({ settings: { options: { 'Direct Domestic Services': false } } });
  assert.equal(config['rule-providers'].apple_cn_regex, undefined);
  assert.equal(policyForRuleSet(config, 'apple_cn_regex'), undefined);
});

test('node UDP declarations pass through unchanged with global QUIC blocking disabled by default', () => {
  for (const udp of [true, false, undefined]) {
    const node = { ...clean().proxies[0], name: '美国 UDP fixture' };
    if (udp !== undefined) node.udp = udp;
    const config = build({ subscription: { proxies: [node] } }).config;
    const actual = config.proxies.find((proxy) => proxy.name.includes('UDP fixture'));
    assert.equal(actual.udp, udp);
  }
  assert.equal(load().ruleOptionsEnable['Block Proxy QUIC'], false);
});
test('provider IP preference and both rate filters preserve ordinary region groups', () => {
  const config = build({
    settings: { options: { 'Prefer IPv4 Nodes': true, 'Filter High Rate': true, 'Filter Low Rate': true } },
  }).config;
  assert.equal(config['proxy-providers'].Subscription.override['ip-version'], 'ipv4-prefer');
  assert.ok(config['proxy-groups'].some((g) => g.name === '🇭🇰 Hong Kong'));
  const both = build({ settings: { options: { 'Prefer IPv4 Nodes': true, 'Prefer IPv6 Nodes': true } } }).config;
  assert.ok(!('ip-version' in both['proxy-providers'].Subscription.override));
  assert.ok(both['proxy-providers'].Subscription.override['proxy-name']);
});
test('airport fake-IP filters, DNS policies, and extra DNS settings never leak into generated output', () => {
  const subscription = clean();
  subscription.proxies[0].server = 'a.special.nodes.test';
  subscription.dns = {
    'fake-ip-filter': ['+.airport.example', 'airport.example'],
    'fake-ip-filter-mode': 'blacklist',
    nameserver: ['https://airport.test/dns-query'],
    'nameserver-policy': { '+.airport.example': 'https://policy.airport.test/dns-query' },
    'proxy-server-nameserver-policy': {
      '+.nodes.test': 'https://broad.test/dns-query',
      '+.special.nodes.test': 'https://specific.test/dns-query',
    },
  };
  subscription.hosts = { 'airport-host.example': '192.0.2.10' };
  subscription.rules = ['DOMAIN,airport.example,DIRECT'];
  subscription['proxy-groups'] = [{ name: '机场自定义组', type: 'select', proxies: ['DIRECT'] }];
  subscription['rule-providers'] = {
    airport: { type: 'inline', behavior: 'domain', payload: ['DOMAIN,airport.example'] },
  };
  subscription.tun = { enable: false, stack: 'system' };
  subscription['profile'] = { 'store-fake-ip': true, 'store-selected': false };
  subscription['external-controller'] = '0.0.0.0:9999';
  subscription['airport-sentinel'] = { shouldNotSurvive: true };
  const config = build({ subscription }).config;
  assert.ok(!config.dns['fake-ip-filter'].includes('+.airport.example'));
  assert.ok(!config.dns['fake-ip-filter'].includes('airport.example'));
  assert.ok(!('fake-ip-filter-mode' in config.dns));
  assert.deepEqual(config.dns['proxy-server-nameserver-policy'], {});
  assert.ok(!config.dns.nameserver.includes('https://airport.test/dns-query'));
  assert.ok(!config.dns['nameserver-policy']['+.airport.example']);
  assert.ok(!config.hosts['airport-host.example']);
  assert.ok(!config.rules.includes('DOMAIN,airport.example,DIRECT'));
  assert.ok(!config['proxy-groups'].some((group) => group.name === '机场自定义组'));
  assert.ok(!config['rule-providers'].airport);
  assert.equal(config.tun.stack, 'mips');
  assert.equal(config.tun.enable, true);
  assert.equal(config.profile['store-fake-ip'], false);
  assert.equal(config.profile['store-selected'], true);
  assert.equal(config['external-controller'], undefined);
  assert.equal(config['external-ui-url'], undefined);
  assert.ok(!('airport-sentinel' in config));
});
test('CLI applies edited booleans and preserves the subscription URL from a settings YAML', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-cli-'));
  try {
    const settings = YAML.parse(build().text);
    settings['x-myProxyRules'].options[siriAiOption] = false;
    settings['proxy-providers'].Subscription.url = 'https://subscription.example.test/fixture';
    const input = path.join(dir, 'settings.yaml');
    const output = path.join(dir, 'output.yaml');
    fs.writeFileSync(input, YAML.stringify(settings));
    const result = spawnSync(process.execPath, ['tools/build.js', '--settings', input, '--output', output], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const generated = YAML.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(generated['proxy-providers'].Subscription.url, settings['proxy-providers'].Subscription.url);
    assert.ok(generated['proxy-groups'].some((group) => group.name === siriAiGroup));
    assert.ok(policyForRuleSet(generated, 'apple').every((dns) => dnsRouteFor(dns) === siriAiGroup));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('CLI refuses private subscription output inside tracked repository paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-private-'));
  try {
    const subscription = path.join(dir, 'subscription.yaml');
    fs.writeFileSync(subscription, YAML.stringify(clean()));
    const result = spawnSync(
      process.execPath,
      ['tools/build.js', '--subscription', subscription, '--output', 'Config/mihomoConfig.yaml'],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /只能输出到仓库内 .local/);
    const settings = YAML.parse(build().text);
    settings['proxy-providers'].Subscription.url = 'https://subscription.example.test/private-fixture';
    const input = path.join(dir, 'private-settings.yaml');
    fs.writeFileSync(input, YAML.stringify(settings));
    const withUrl = spawnSync(
      process.execPath,
      ['tools/build.js', '--settings', input, '--output', 'Config/mihomoConfig.yaml'],
      { encoding: 'utf8' },
    );
    assert.notEqual(withUrl.status, 0);
    assert.match(withUrl.stderr, /只能输出到仓库内 .local/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('private CLI exports replace an existing file without modifying its other hard links', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-export-'));
  try {
    let supportsPosixModes = process.platform !== 'win32';
    if (supportsPosixModes) {
      const modeProbe = path.join(directory, 'mode-probe');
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
    if (!supportsPosixModes) {
      t.diagnostic(
        'Filesystem does not expose POSIX mode bits; retaining hard-link checks and skipping the mode-bit assertion.',
      );
    }
    const input = path.join(directory, 'subscription.yaml');
    fs.writeFileSync(input, YAML.stringify(clean()));
    for (const script of ['build', 'build-singbox']) {
      const original = path.join(directory, script + '-original');
      const output = path.join(directory, script + '-output');
      fs.writeFileSync(original, 'previous export', { mode: 0o644 });
      fs.linkSync(original, output);
      const result = spawnSync(
        process.execPath,
        ['tools/' + script + '.js', '--subscription', input, '--output', output],
        { encoding: 'utf8' },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(fs.readFileSync(original, 'utf8'), 'previous export');
      assert.ok(fs.statSync(output).size > 100);
      if (supportsPosixModes) assert.equal(fs.statSync(output).mode & 0o777, 0o600);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('service presentation pairs each bulk group after its service', () => {
  for (const subscription of [undefined, clean()]) {
    const names = build({ subscription }).config['proxy-groups'].map(({ name }) => name);
    const apple = names.indexOf('Siri AI');
    assert.deepEqual(names.slice(apple, apple + 3), ['Siri AI', 'Apple Services', 'Apple Bulk']);
    assert.ok(apple < names.indexOf('Google FCM'));
    for (const [service, bulk] of [
      ['Microsoft', 'Microsoft Bulk'],
      ['Game Services', 'Games Bulk'],
      ['PikPak', 'PikPak Bulk'],
    ]) {
      assert.equal(names.indexOf(bulk), names.indexOf(service) + 1);
    }
  }
});

test('generated DNS arrays are independent between script calls', () => {
  const api = loadScript('Script/mihomoScript.js');
  const first = api.main(clean());
  first.dns.nameserver.push('mutated');
  first.dns['proxy-server-nameserver'].push('mutated');
  const second = api.main(clean());
  assert.ok(!second.dns.nameserver.includes('mutated'));
  assert.ok(!second.dns['proxy-server-nameserver'].includes('mutated'));
});

test('anti-DNS-leak hardening blocks DoT/DoQ 853, Firefox DoH canary, aligns STUN, excludes direct CDN sets and removes load-balance', () => {
  for (const subscription of [undefined, clean()]) {
    const config = build({ subscription }).config;
    assert.ok(!config['proxy-groups'].some((g) => g.name === '负载均衡' || g.type === 'load-balance'));
    assert.equal(config['disable-keep-alive'], true);
    assert.equal(config.dns['cache-algorithm'], 'lru');
    assert.equal(config.dns['cache-max-size'], 1);
    assert.equal(config.sniffer['override-destination'], true);
    assert.ok(!config.dns['fake-ip-filter'].includes('rule-set:googlefcm'));
    assert.equal(config.dns['nameserver-policy']['use-application-dns.net'], 'rcode://name_error');
    assert.ok(config.rules.includes('DST-PORT,853,REJECT'));
    assert.ok(config.rules.indexOf('DST-PORT,853,REJECT') < config.rules.indexOf('RULE-SET,google,Google'));
    assert.ok(!config.rules.some((rule) => rule.includes('stun.l.google.com')));
    assert.ok(!config.rules.some((rule) => rule.includes('DST-PORT,3478') || rule.includes('DST-PORT,19302')));
    assert.ok(!Object.hasOwn(config.dns['nameserver-policy'], '+.stun.l.google.com'));
    assert.ok(config['rule-providers']['category-stun']);
    assert.ok(config.rules.includes('RULE-SET,category-stun,Proxy'));
    assert.ok(
      config.rules.indexOf('RULE-SET,domestic_cn,Direct') < config.rules.indexOf('RULE-SET,category-stun,Proxy'),
      'category-stun must stay after domestic domains so mainland STUN stays direct',
    );
    assert.ok(
      config.rules.indexOf('RULE-SET,category-stun,Proxy') < config.rules.indexOf('RULE-SET,geolocation-!cn,Proxy'),
      'category-stun must precede geolocation-!cn',
    );
    assert.ok(!config.rules.includes('RULE-SET,dns_microsoft_cdn,Direct'));
    assert.ok(!config.rules.includes('RULE-SET,game_platforms_download_cn,Direct'));
    for (const [groupName, providerName, optionName, targetRules] of [
      [
        'Microsoft Bulk',
        'microsoft_bulk_direct',
        'Microsoft Bulk',
        ['RULE-SET,microsoft_cn,Direct', 'RULE-SET,microsoft,Microsoft'],
      ],
      [
        'Games Bulk',
        'overseas_games_bulk_direct',
        'Games Bulk',
        ['RULE-SET,microsoft_cn,Direct', 'RULE-SET,microsoft,Microsoft', 'RULE-SET,overseas_games,Game Services'],
      ],
      ['PikPak Bulk', 'pikpak_bulk_direct', 'PikPak Bulk', ['RULE-SET,pikpak,PikPak']],
    ]) {
      assert.equal(config['proxy-groups'].find((g) => g.name === groupName).proxies[0], 'Direct');
      const rule = `RULE-SET,${providerName},${groupName}`;
      assert.ok(config.rules.includes(rule), `missing ${rule}`);
      assert.ok(config.rules.indexOf('RULE-SET,category-ads-all,AdBlock') < config.rules.indexOf(rule));
      assert.ok(config.rules.indexOf('RULE-SET,private,Direct') < config.rules.indexOf(rule));
      for (const targetRule of targetRules) {
        assert.ok(config.rules.indexOf(rule) < config.rules.indexOf(targetRule), `${rule} must precede ${targetRule}`);
      }
      assert.equal(config['rule-providers'][providerName].type, 'http');
      assert.equal(config['rule-providers'][providerName].format, 'text');
      assert.equal(config['rule-providers'][providerName].behavior, 'classical');
      assert.equal(
        config['rule-providers'][providerName].url,
        `https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/${providerName}.list`,
      );
      const disabled = build({ settings: { options: { [optionName]: false } } }).config;
      assert.ok(!disabled['proxy-groups'].some((g) => g.name === groupName));
      assert.ok(!disabled.rules.includes(rule));
      assert.equal(disabled['rule-providers'][providerName], undefined);
      assert.equal(policyForRuleSet(disabled, providerName), undefined);
    }
    assert.ok(config.rules.includes('RULE-SET,tracker,BT/PT'));
    assert.ok(config.rules.includes('RULE-SET,category-ads-all,AdBlock'));
    assert.ok(config.rules.includes('RULE-SET,httpdns,AdBlock'));
    assert.equal(policyForRuleSet(config, 'httpdns'), 'rcode://name_error');
    assert.ok(config.rules.includes('RULE-SET,openai_ip,AI,no-resolve'));
    assert.ok(config.rules.includes('RULE-SET,dns_domestic_cdn,Direct'));
    assert.equal(config['rule-providers'].cn_tld, undefined);
    assert.ok(config.rules.includes('RULE-SET,domestic_cn,Direct'));
    assert.deepEqual(providerPayload(config, 'domestic_cn'), [
      'AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn))))',
    ]);
    assert.ok(
      config.rules.indexOf('RULE-SET,geolocation-cn,Direct') < config.rules.indexOf('RULE-SET,domestic_cn,Direct'),
    );
    assert.ok(
      config.rules.indexOf('RULE-SET,domestic_cn,Direct') < config.rules.indexOf('RULE-SET,geolocation-!cn,Proxy'),
    );
    assert.ok(
      config.rules.indexOf('RULE-SET,dns_domestic_cdn,Direct') < config.rules.indexOf('RULE-SET,geolocation-!cn,Proxy'),
      'dns_domestic_cdn must precede geolocation-!cn',
    );
    assert.deepEqual(policyForRuleSet(config, 'domestic_cn'), domesticDnsResolvers);
    const policyKeys = Object.keys(config.dns['nameserver-policy']);
    const domesticCnKey = policyKeyForRuleSet(config, 'domestic_cn');
    const domesticCnOrder = domesticCnKey.slice('rule-set:'.length).split(',');
    assert.ok(
      domesticCnOrder.indexOf('geolocation-cn') < domesticCnOrder.indexOf('domestic_cn'),
      'domestic_cn DNS policy must stay after geolocation-cn and specific service policies',
    );
    assert.ok(
      policyKeys.indexOf(domesticCnKey) < policyKeys.indexOf(policyKeyForRuleSet(config, 'category-stun')),
      'category-stun DNS policy must stay after domestic_cn and domestic DNS policies',
    );
    assert.ok(
      policyKeys.indexOf(domesticCnKey) < policyKeys.indexOf(policyKeyForRuleSet(config, 'geolocation-!cn')),
      'domestic_cn DNS policy must precede geolocation-!cn',
    );
    assert.deepEqual(policyForRuleSet(config, 'category-stun'), policyForRuleSet(config, 'geolocation-!cn'));
    assert.ok(config.rules.includes('RULE-SET,geolocation-!cn,Proxy'));
    assert.ok(config.rules.includes('RULE-SET,cn_ip,Direct,no-resolve'));
    assert.deepEqual(policyForRuleSet(config, 'microsoft'), domesticDnsResolvers);
    assert.deepEqual(policyForRuleSet(config, 'googlefcm'), domesticDnsResolvers);
  }
});

test('multi-region independent WARP pool enforces unique keys, strict anti-misalignment on AI/Google/Meta, and full pool on TikTok/normal groups', () => {
  const keyUs = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
  const keyJp = 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=';
  const keyHk = 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM=';
  const multiProfiles = [
    {
      relay: '🇺🇸 United States',
      ip: '172.16.0.2',
      ipv6: '2606:4700:110::2',
      'private-key': keyUs,
      reserved: [1, 2, 3],
    },
    { relay: '🇯🇵 Japan', ip: '172.16.0.3', ipv6: '2606:4700:110::3', 'private-key': keyJp, reserved: 'BAUG' },
    { relay: '🇭🇰 Hong Kong', ip: '172.16.0.4', 'private-key': keyHk },
  ];
  const sub = {
    proxies: [proxy('US 01'), proxy('JP 01'), proxy('HK 01'), { ...proxy('SG HTTP'), type: 'http', port: 8080 }],
  };

  const result = build({
    subscription: sub,
    settings: {
      options: { 'Cloudflare WARP': true },
      warpProfiles: multiProfiles,
      groupDefaults: {
        AI: '🇺🇸 United States WARP',
        Google: '🇯🇵 Japan WARP',
        Meta: '🇺🇸 United States WARP',
        TikTok: 'Cloudflare WARP',
        YouTube: '🇭🇰 Hong Kong WARP',
      },
    },
  });
  const config = result.config;
  assertPolicyGraph(config);
  encryptedDns(config);

  const wgProxies = config.proxies.filter((p) => p.type === 'wireguard');
  assert.equal(wgProxies.length, 3);
  for (const wg of wgProxies) {
    assert.equal(wg['remote-dns-resolve'], true);
    assert.deepEqual(wg.dns, ['https://1.1.1.1/dns-query']);
    assert.equal(wg.mtu, 1280);
    assert.equal(wg.udp, true);
  }
  assert.deepEqual(wgProxies.find((p) => p.name === '🇯🇵 Japan WARP').reserved, [4, 5, 6]);

  // WARP exits must never enter regionGroups, Manual, Auto, or Chain Relay
  for (const group of config['proxy-groups']) {
    if (group.name === 'Manual' || group.name === autoGroup || group.name.includes('United States')) {
      for (const wg of wgProxies) {
        assert.ok(!group.proxies.includes(wg.name), `${group.name} must not contain ${wg.name}`);
      }
    }
  }

  const warpPool = config['proxy-groups'].find((g) => g.name === 'Cloudflare WARP');
  assert.ok(warpPool);
  assert.equal(warpPool.proxies[0], '🇺🇸 United States WARP');
  assert.ok(warpPool.proxies.includes('🇯🇵 Japan WARP'));
  assert.ok(warpPool.proxies.includes('🇭🇰 Hong Kong WARP'));

  // Strict anti-misalignment: AI, Google, Meta ONLY get compliant WARP exits (never Cloudflare WARP pool or HK WARP)
  for (const strictName of ['AI', 'Google', 'Meta']) {
    const g = config['proxy-groups'].find((item) => item.name === strictName);
    assert.ok(g.proxies.includes('🇺🇸 United States WARP'));
    assert.ok(g.proxies.includes('🇯🇵 Japan WARP'));
    assert.ok(!g.proxies.includes('Cloudflare WARP'), `${strictName} must not include unfiltered Cloudflare WARP pool`);
    assert.ok(!g.proxies.includes('🇭🇰 Hong Kong WARP'), `${strictName} must not include HK WARP`);
  }
  assert.equal(config['proxy-groups'].find((g) => g.name === 'AI').proxies[0], '🇺🇸 United States WARP');
  assert.equal(config['proxy-groups'].find((g) => g.name === 'Google').proxies[0], '🇯🇵 Japan WARP');

  // Siri AI remains strictly pure regions (no WARP)
  const siri = config['proxy-groups'].find((g) => g.name === siriAiGroup);
  assert.ok(!siri.proxies.includes('Cloudflare WARP'));
  assert.ok(!siri.proxies.includes('🇺🇸 United States WARP'));

  // TikTok and normal service groups get full multi-region WARP pool
  const tiktok = config['proxy-groups'].find((g) => g.name === 'TikTok');
  assert.equal(tiktok.proxies[0], 'Cloudflare WARP');
  assert.ok(tiktok.proxies.includes('🇭🇰 Hong Kong WARP'));

  const youtube = config['proxy-groups'].find((g) => g.name === 'YouTube');
  assert.equal(youtube.proxies[0], '🇭🇰 Hong Kong WARP');
  assert.ok(youtube.proxies.includes('Cloudflare WARP'));

  const proxyGroup = config['proxy-groups'].find((g) => g.name === 'Proxy');
  assert.ok(proxyGroup.proxies.includes('Cloudflare WARP'));

  // IPv6=false omits ipv6 on wireguard proxies
  const ipv4Only = build({
    subscription: sub,
    settings: { options: { 'Cloudflare WARP': true, IPv6: false }, warpProfiles: multiProfiles },
  }).config;
  for (const wg of ipv4Only.proxies.filter((p) => p.type === 'wireguard')) {
    assert.equal(wg.ipv6, undefined);
  }

  // UDP-less region omits its WARP exit cleanly
  const sgTcpAndHk = build({
    subscription: { proxies: [proxy('HK 01'), { ...proxy('SG HTTP'), type: 'http', port: 8080 }] },
    settings: {
      options: { 'Cloudflare WARP': true },
      warpProfiles: [
        { relay: '🇸🇬 Singapore', ip: '172.16.0.5', 'private-key': keyUs },
        { relay: '🇭🇰 Hong Kong', ip: '172.16.0.4', 'private-key': keyHk },
      ],
    },
  }).config;
  assert.ok(!sgTcpAndHk.proxies.some((p) => p.name === '🇸🇬 Singapore WARP'));
  assert.ok(sgTcpAndHk.proxies.some((p) => p.name === '🇭🇰 Hong Kong WARP'));
  // SG HTTP still provides the compliant Singapore region group (TCP), while SG WARP is omitted and HK WARP is excluded
  for (const strictName of ['AI', 'Google', 'Meta']) {
    assert.deepEqual(sgTcpAndHk['proxy-groups'].find((g) => g.name === strictName).proxies, ['🇸🇬 Singapore']);
  }
  const hkOnlyWarp = build({
    subscription: { proxies: [proxy('HK 01')] },
    settings: {
      options: { 'Cloudflare WARP': true },
      warpProfiles: [{ relay: '🇭🇰 Hong Kong', ip: '172.16.0.4', 'private-key': keyHk }],
    },
  }).config;
  for (const strictName of ['AI', 'Google', 'Meta']) {
    assert.deepEqual(hkOnlyWarp['proxy-groups'].find((g) => g.name === strictName).proxies, ['REJECT']);
  }

  // Validation guards: empty profiles, duplicate private-key, duplicate relay, strict groupDefaults violations
  assert.throws(() => build({ settings: { options: { 'Cloudflare WARP': true } } }), /warpProfiles/);
  assert.throws(
    () =>
      build({
        settings: {
          options: { 'Cloudflare WARP': true },
          warpProfiles: [
            { relay: '🇺🇸 United States', ip: '172.16.0.2', 'private-key': keyUs },
            { relay: '🇯🇵 Japan', ip: '172.16.0.3', 'private-key': keyUs },
          ],
        },
      }),
    /private-key/,
  );
  assert.throws(
    () =>
      build({
        settings: {
          options: { 'Cloudflare WARP': true },
          warpProfiles: [
            { relay: '🇺🇸 United States', ip: '172.16.0.2', 'private-key': keyUs },
            { relay: '🇺🇸 United States', ip: '172.16.0.3', 'private-key': keyJp },
          ],
        },
      }),
    /地区重复/,
  );
  for (const [groupName, badTarget] of [
    ['AI', 'Cloudflare WARP'],
    ['Google', '🇭🇰 Hong Kong WARP'],
    ['Meta', 'Direct'],
    ['Siri AI', '🇺🇸 United States WARP'],
  ]) {
    assert.throws(
      () =>
        build({
          subscription: sub,
          settings: {
            options: { 'Cloudflare WARP': true },
            warpProfiles: multiProfiles,
            groupDefaults: { [groupName]: badTarget },
          },
        }),
      /不允许默认出口/,
    );
  }
});

test('Chain Proxy exposes Chain Exit and Proxy-Auto to every policy group, including Siri AI', () => {
  const api = load();
  const defaults = {
    'Siri AI': 'Proxy-Auto',
    AI: 'Chain Exit',
    Google: 'Proxy-Auto',
    Meta: 'Chain Exit',
    TikTok: 'Proxy-Auto',
    YouTube: 'Chain Exit',
    'Apple Services': 'Proxy-Auto',
    'Apple Bulk': 'Chain Exit',
  };
  const { config } = build({
    subscription: { proxies: [proxy('US 01'), proxy('JP 01')] },
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [{ name: 'US Landing', type: 'socks5', server: '198.51.100.10', port: 1080 }],
      groupDefaults: defaults,
    },
  });
  const groupMap = new Map(config['proxy-groups'].map((group) => [group.name, group]));
  const serviceGroups = api.displayOrder
    .filter((spec) => spec.members !== 'nodes' && spec.members !== 'block' && spec.members !== 'automation')
    .map((spec) => spec.name);
  for (const name of [...serviceGroups, 'Proxy', 'Final']) {
    const group = groupMap.get(name);
    assert.ok(group, `${name} 策略组应存在`);
    assert.ok(group.proxies.includes('Chain Exit'), `${name} 应含 Chain Exit`);
    assert.ok(group.proxies.includes('Proxy-Auto'), `${name} 应含 Proxy-Auto`);
  }
  for (const [name, target] of Object.entries(defaults)) {
    assert.equal(groupMap.get(name).proxies[0], target, `${name} 默认出口应为 ${target}`);
  }
  assert.ok(groupMap.has('Chain Relay'));
});

test('Chain Relay resolves landing node domains through the relay group', () => {
  const { config } = build({
    subscription: { proxies: [proxy('US 01'), proxy('JP 01')] },
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [
        { name: 'US Landing', type: 'socks5', server: 'Landing.Example.com', port: 1080 },
        { name: 'IP Landing', type: 'socks5', server: '198.51.100.10', port: 1080 },
      ],
    },
  });
  const policy = config.dns['proxy-server-nameserver-policy'];
  assert.deepEqual(Object.keys(policy), ['landing.example.com']);
  assert.ok(policy['landing.example.com'].every((dns) => dns.endsWith('#Chain Relay')));
});

test('domestic_media_custom routes listed anime/video domains directly and avoids false positives', () => {
  const { config } = build();
  const routeRule = 'RULE-SET,domestic_media_custom,Direct';
  assert.ok(config.rules.includes(routeRule));
  assert.ok(
    config.rules.indexOf(routeRule) < config.rules.indexOf('RULE-SET,geolocation-!cn,Proxy'),
    'domestic_media_custom must precede geolocation-!cn',
  );
  const provider = config['rule-providers'].domestic_media_custom;
  assert.equal(provider.type, 'http');
  assert.equal(provider.behavior, 'classical');
  assert.equal(provider.format, 'text');
  assert.equal(provider.url, `${REPO_RULES_PREFIX}domestic_media_custom.list`);
  assert.deepEqual(policyForRuleSet(config, 'domestic_media_custom'), domesticDnsResolvers);

  const disabled = build({ settings: { options: { 'Direct Domestic Services': false } } }).config;
  assert.ok(!disabled.rules.includes(routeRule));
  assert.equal(disabled['rule-providers'].domestic_media_custom, undefined);
  assert.equal(policyForRuleSet(disabled, 'domestic_media_custom'), undefined);

  const rawLines = fs
    .readFileSync(path.join(__dirname, '..', 'Rules/domestic_media_custom.list'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const matchHost = (host) => {
    const lower = host.toLowerCase();
    return rawLines.some((line) => {
      if (line.startsWith('DOMAIN-SUFFIX,')) {
        const suffix = line.slice('DOMAIN-SUFFIX,'.length).toLowerCase();
        return lower === suffix || lower.endsWith(`.${suffix}`);
      }
      if (line.startsWith('DOMAIN-KEYWORD,')) {
        return lower.includes(line.slice('DOMAIN-KEYWORD,'.length).toLowerCase());
      }
      if (line.startsWith('DOMAIN-REGEX,')) {
        return new RegExp(line.slice('DOMAIN-REGEX,'.length)).test(lower);
      }
      return false;
    });
  };

  for (const hit of [
    'agedm.io',
    'www.agedm.io',
    'age.tv',
    'www.age.tv',
    'agedm.com',
    'api.agedm.com',
    'agefans.com',
    'www.agefans.cc',
    'cycani.org',
    'cdn.cycani.org',
    'sdm03.com',
    'www.sdm03.com',
    'sdm12.cc',
    'libvio.host',
    'www.libvio.host',
    'libvio.to',
    'libviobd.com',
  ]) {
    assert.ok(matchHost(hit), `expected domestic_media_custom to match ${hit}`);
  }
  for (const miss of [
    'age.com',
    'theage.com.au',
    'managedmail.com',
    'pagedmedia.org',
    'agedm.github.io',
    'sdm.com',
    'sdmedia.com',
    'awsdm.com',
  ]) {
    assert.ok(!matchHost(miss), `expected domestic_media_custom not to match ${miss}`);
  }
});

test('WARP names reserve against subscription and custom node collisions, Chain+WARP checks UDP chains, and dnsForeign rewrites chain policy', () => {
  const customConfig = build({
    dnsForeign: ['google'],
    settings: {
      options: { 'Cloudflare WARP': true, 'Chain Proxy': true, 'Block Proxy QUIC': true },
      warpProfiles: [
        warpSampleProfiles[0],
        {
          relay: '🇯🇵 Japan',
          ip: '172.16.0.3',
          ipv6: '2606:4700:110:8a36:df92:102a:9602:fa19',
          'private-key': 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=',
          reserved: [4, 5, 6],
        },
      ],
      customProxies: [
        {
          name: '🇺🇸 United States WARP',
          type: 'ss',
          server: 'landing.example.com',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
        },
      ],
    },
    subscription: {
      proxies: [
        {
          name: '🇺🇸 United States WARP',
          type: 'ss',
          server: '192.0.2.10',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
        },
        { name: '🇺🇸 US UDP', type: 'ss', server: '192.0.2.11', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
        {
          name: '🇯🇵 JP NoUDP',
          type: 'ss',
          server: '192.0.2.12',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
          udp: false,
        },
        {
          name: '🇯🇵 JP Relay NoUDP',
          type: 'ss',
          server: '192.0.2.13',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
          'dialer-proxy': '🇯🇵 JP NoUDP',
        },
      ],
    },
  }).config;
  assertPolicyGraph(customConfig);
  const proxyNames = customConfig.proxies.map((p) => p.name);
  assert.equal(
    new Set(proxyNames).size,
    proxyNames.length,
    'WARP exit must not collide with subscription/custom names',
  );
  assert.ok(customConfig.proxies.some((p) => p.type === 'wireguard' && p.name === '🇺🇸 United States WARP'));
  assert.ok(!customConfig.proxies.some((p) => p.type === 'wireguard' && p.name === '🇯🇵 Japan WARP'));
  const relayPolicy = customConfig.dns['proxy-server-nameserver-policy']['landing.example.com'];
  assert.deepEqual(relayPolicy, ['https://dns.google/dns-query#Chain Relay']);

  const quicPayload = customConfig['rule-providers'].block_foreign_quic.payload[0];
  assert.ok(quicPayload.includes('(RULE-SET,cn)'));
  assert.ok(!quicPayload.includes('RULE-SET,domestic_cn'), 'block_foreign_quic must omit redundant domestic_cn');
});

test('Automation Isolation creates 127.0.0.1 listener, excludes Chain Exit / Custom Nodes, enforces port guardrails, and orders IN-NAME rules before AI', () => {
  const customProxies = [
    {
      name: '🇺🇸 ISP Landing',
      type: 'socks5',
      server: '192.0.2.80',
      port: 1080,
      username: 'u',
      password: 'p',
      udp: true,
    },
  ];
  const isolated = build({
    automationPort: 17891,
    settings: {
      options: {
        'Automation Isolation': true,
        'Chain Proxy': true,
        'Cloudflare WARP': true,
        'Block Proxy QUIC': true,
      },
      customProxies,
      warpProfiles: warpSampleProfiles,
      groupDefaults: {
        AI: 'Chain Exit',
        Automation: 'Proxy-Auto',
      },
    },
    subscription: clean(),
  }).config;
  assertPolicyGraph(isolated);
  assert.deepEqual(isolated.listeners, [
    { name: 'automation-in', type: 'mixed', port: 17891, listen: '127.0.0.1', udp: true },
  ]);

  const autoGroupObj = isolated['proxy-groups'].find((g) => g.name === 'Automation');
  assert.ok(autoGroupObj, 'Automation group must be created');
  assert.equal(autoGroupObj.proxies[0], 'Proxy-Auto');
  assert.ok(autoGroupObj.proxies.includes('🇺🇸 United States'));
  assert.ok(autoGroupObj.proxies.includes('🇺🇸 United States WARP'));
  assert.ok(autoGroupObj.proxies.includes('Proxy'));
  assert.ok(!autoGroupObj.proxies.includes('Chain Exit'), 'Automation must exclude Chain Exit');
  assert.ok(!autoGroupObj.proxies.includes('Custom Nodes'), 'Automation must exclude Custom Nodes');
  assert.ok(!autoGroupObj.proxies.includes('Cloudflare WARP'), 'Automation must not expose unrestricted WARP pool');
  assert.ok(!isolated['proxy-groups'].find((g) => g.name === 'Proxy').proxies.includes('Automation'));

  const idxInName = isolated.rules.findIndex((r) => r.includes('(IN-NAME,automation-in)') && r.endsWith(',Automation'));
  const idxApiAuto = isolated.rules.indexOf('RULE-SET,ai_api_automation,Automation');
  const idxAiRule = isolated.rules.findIndex((r) => r.endsWith(',AI'));
  const idxGoogleRule = isolated.rules.findIndex((r) => r.endsWith(',Google'));
  assert.ok(idxInName !== -1 && idxAiRule !== -1 && idxInName < idxAiRule, 'IN-NAME/process must precede AI rules');
  assert.ok(
    idxApiAuto !== -1 && idxApiAuto < idxAiRule && idxApiAuto < idxGoogleRule,
    'ai_api_automation must precede AI and Google rules',
  );
  const autoCatchAll = isolated.rules[idxInName];
  assert.ok(autoCatchAll.includes('(PROCESS-NAME,curl)'));
  assert.ok(autoCatchAll.includes('(PROCESS-NAME,chrome-headless-shell)'));
  assert.ok(autoCatchAll.includes('(PROCESS-PATH-REGEX,'));
  assert.ok(autoCatchAll.includes('ms-playwright'));
  for (const neverIsolate of ['node', 'node.exe', 'python', 'python3', 'python.exe', 'Google Chrome', 'chrome.exe']) {
    assert.ok(!autoCatchAll.includes(`(PROCESS-NAME,${neverIsolate})`), `must not isolate ${neverIsolate}`);
  }
  assert.ok(
    isolated.rules.some(
      (r) => r.includes('(IN-NAME,automation-in)') && r.includes('(RULE-SET,private))') && r.endsWith(',Direct'),
    ),
  );
  assert.ok(
    isolated.rules.some(
      (r) =>
        r.includes('(IN-NAME,automation-in)') &&
        r.includes('(RULE-SET,private_ip,no-resolve))') &&
        r.endsWith(',Direct'),
    ),
  );
  assert.ok(
    isolated.rules.some(
      (r) => r.includes('(IN-NAME,automation-in)') && r.includes('(RULE-SET,httpdns))') && r.endsWith(',AdBlock'),
    ),
  );
  assert.ok(
    isolated.rules.some(
      (r) =>
        r.includes('(IN-NAME,automation-in)') &&
        r.includes('(RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn)))') &&
        r.endsWith(',Direct'),
    ),
  );
  assert.ok(
    isolated.rules.some(
      (r) => r.startsWith('AND,((NETWORK,UDP),(DST-PORT,443),(OR,((IN-NAME,automation-in),') && r.endsWith(',REJECT'),
    ),
  );
  assert.deepEqual(policyForRuleSet(isolated, 'ai_api_automation'), [
    'https://cloudflare-dns.com/dns-query#Automation',
    'https://dns.google/dns-query#Automation',
  ]);
  const apiListText = fs.readFileSync('Rules/ai_api_automation.list', 'utf8');
  assert.ok(apiListText.includes('DOMAIN,api.openai.com'));
  assert.ok(apiListText.includes('DOMAIN,generativelanguage.googleapis.com'));
  assert.ok(
    !apiListText.split(/\r?\n/).some((line) => !line.startsWith('#') && line.includes('api.anthropic.com')),
    'ai_api_automation must exclude api.anthropic.com to keep Claude Code OAuth on AI group',
  );
  assert.ok(
    !apiListText.split(/\r?\n/).some((line) => !line.startsWith('#') && line.includes('openrouter.ai')),
    'ai_api_automation must exclude openrouter.ai due to strict IP checks',
  );
  const quicPayload = isolated['rule-providers'].block_foreign_quic.payload[0];
  assert.ok(!quicPayload.includes('IN-NAME,'), 'block_foreign_quic must not wrap IN-NAME rules');

  // Direct Domestic Services off & AdBlock off skips those sub-rules while preserving private + Automation catch-all.
  const minimalIso = build({
    settings: {
      options: { 'Automation Isolation': true, 'Direct Domestic Services': false, AdBlock: false },
    },
  }).config;
  assertPolicyGraph(minimalIso);
  assert.ok(!minimalIso.rules.some((r) => r.includes('IN-NAME,automation-in') && r.includes('geolocation-cn')));
  assert.ok(!minimalIso.rules.some((r) => r.includes('IN-NAME,automation-in') && r.includes('httpdns')));
  assert.ok(minimalIso.rules.some((r) => r.includes('(IN-NAME,automation-in)') && r.endsWith(',Automation')));

  // Reject Chain Exit / Custom Nodes in groupDefaults.Automation and invalid/conflicting ports.
  assert.throws(
    () =>
      build({
        settings: {
          options: { 'Automation Isolation': true, 'Chain Proxy': true },
          customProxies,
          groupDefaults: { Automation: 'Chain Exit' },
        },
      }),
    /不允许默认出口/,
  );
  assert.throws(
    () =>
      build({
        settings: {
          options: { 'Automation Isolation': true },
          customProxies,
          groupDefaults: { Automation: 'Custom Nodes' },
        },
      }),
    /不允许默认出口/,
  );
  for (const badPort of [0, 65536, 1053, 7890, '7891']) {
    assert.throws(
      () =>
        build({
          settings: { options: { 'Automation Isolation': true }, automationPort: badPort },
        }),
      /自动化隔离端口/,
    );
  }
  assert.throws(
    () =>
      build({
        mixedPort: 7891,
        settings: { options: { 'Automation Isolation': true } },
      }),
    /mixed-port/,
  );
});
