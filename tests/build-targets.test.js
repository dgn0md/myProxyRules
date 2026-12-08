'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const YAML = require('yaml');
const {
  RULE_SOURCE_REGISTRY,
  buildRules,
  resolveRuleSource,
  sameUpstreamRuleCandidates,
  renderTarget,
} = require('../tools/build-targets');
const { build } = require('../tools/build');

test('generated clients use the Apple health-check URL', () => {
  const config = build().config;
  const url = 'https://www.apple.com/library/test/success.html';
  for (const target of ['stash', 'surge', 'shadowrocket', 'quantumultx']) {
    const { text } = renderTarget(target, config);
    assert.ok(text.includes(url), `${target} does not use the Apple health-check URL`);
    assert.ok(!text.includes('cp.cloudflare.com/generate_204'));
    if (target === 'quantumultx') assert.ok(text.includes(`server_check_url = ${url}`));
    if (target === 'stash') {
      assert.deepEqual(YAML.parse(text), JSON.parse(JSON.stringify(config)));
    } else if (target !== 'quantumultx') {
      const groups = text.split('[Proxy Group]\n')[1].split('\n[Rule]')[0].split('\n');
      const automatic = groups.filter((line) => /= (?:url-test|load-balance),/.test(line));
      assert.ok(automatic.length > 0, `${target} has no automatic groups`);
      for (const line of automatic) assert.ok(line.includes(`url=${url}`), `${target}: ${line}`);
    }
  }
});

test('AppleProxy uses native fallback when same-upstream variants are not equivalent', () => {
  for (const target of ['surge', 'shadowrocket', 'quantumultx']) {
    const candidate = RULE_SOURCE_REGISTRY.apple_proxy.sameUpstream[target];
    const source = resolveRuleSource(target, 'apple_proxy');
    assert.equal(candidate.compatibilityVerified, false);
    assert.match(candidate.reason, /different rule types and member counts/);
    const pathTarget = target === 'quantumultx' ? 'QuantumultX' : target[0].toUpperCase() + target.slice(1);
    assert.equal(source.upstream, 'blackmatrix7/ios_rule_script');
    assert.equal(source.selection, 'client-native-fallback');
    assert.match(source.url, new RegExp('/' + pathTarget + '/AppleProxy/AppleProxy\\.list$'));
  }
});

test('generic Bett variants fall back to verified client-native sources', () => {
  const entry = RULE_SOURCE_REGISTRY.google;
  assert.equal(entry.upstream, 'appshubcc/bett-rules');
  assert.match(entry.sameUpstreamReason, /generic payload formats/);

  const providerConfig = {
    'rule-providers': {
      google: {
        type: 'http',
        format: 'mrs',
        behavior: 'domain',
        url: 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/geosite/google.mrs',
      },
    },
  };
  const candidates = sameUpstreamRuleCandidates('surge', 'google', providerConfig);
  assert.deepEqual(
    candidates.map((candidate) => candidate.url),
    [
      'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/geosite/google.list',
      'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/geosite/google.yaml',
    ],
  );
  assert.ok(candidates.every((candidate) => !candidate.compatibilityVerified));

  const expected = {
    surge: 'rule-set',
    shadowrocket: 'rule-set',
    quantumultx: 'quantumultx-filter',
  };
  for (const [target, format] of Object.entries(expected)) {
    const source = resolveRuleSource(target, 'google', providerConfig);
    assert.equal(source.selection, 'client-native-fallback');
    assert.equal(source.upstream, 'blackmatrix7/ios_rule_script');
    assert.equal(source.format, format);
  }
});

test('remote rule rendering follows the resolved client source format', () => {
  const surge = buildRules('surge', { rules: ['RULE-SET,google,Google'] });
  assert.deepEqual(surge.lines, [
    'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Surge/Google/Google.list,Google',
  ]);

  const quantumultx = buildRules('quantumultx', { rules: ['RULE-SET,google,Google'] });
  assert.deepEqual(quantumultx.lines, [
    'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/QuantumultX/Google/Google.list, force-policy=Google, enabled=true',
  ]);
});

test('unverified MRS replacements and unsupported compound rules remain omitted', () => {
  const result = buildRules('surge', {
    rules: [
      'RULE-SET,geolocation-cn,DIRECT',
      'RULE-SET,cn_ip,DIRECT',
      'RULE-SET,domestic_alibaba,DIRECT',
      'AND,((RULE-SET,domestic_alibaba),(NOT,((RULE-SET,domestic_alibaba_noncn)))),DIRECT',
    ],
  });

  assert.deepEqual(result.lines, []);
  assert.ok(result.omitted.some((entry) => entry.startsWith('geolocation-cn ')));
  assert.ok(result.omitted.some((entry) => entry.startsWith('cn_ip ')));
  assert.ok(result.omitted.some((entry) => entry.startsWith('domestic_alibaba ')));
  assert.ok(result.omitted.some((entry) => entry.startsWith('AND ')));
});

test('exclude-only groups keep case-insensitive regexes without broken quantifier commas', () => {
  const config = build().config;
  for (const target of ['surge', 'shadowrocket', 'quantumultx']) {
    const { text } = renderTarget(target, config);
    assert.ok(!text.includes('{2\\,}'), `${target} contains corrupted quantifier comma`);
    const lines = text.split('\n');
    for (const groupName of ['Manual', 'Auto (ex CN&HK)', 'Other']) {
      const line = lines.find((entry) =>
        target === 'quantumultx' ? entry.includes(`= ${groupName},`) : entry.startsWith(`${groupName} = `),
      );
      assert.ok(line, `${target}: missing ${groupName}`);
      const match = /(?:policy-regex-filter|server-tag-regex)=([^,]+)/.exec(line);
      assert.ok(match, `${target}: missing regex filter for ${groupName}`);
      assert.ok(match[1].startsWith('(?i)'), `${target}: ${groupName} lost (?i) case-insensitive prefix`);
      const compiled = new RegExp(match[1].slice(4), 'i');
      assert.equal(compiled.test('PANEL notice'), false, `${target}: ${groupName} should exclude uppercase PANEL`);
      if (groupName === 'Auto (ex CN&HK)') {
        assert.equal(compiled.test('hk 01'), false);
        assert.equal(compiled.test('china node'), false);
        assert.equal(compiled.test('taiwan 01'), true);
      }
      if (groupName === 'Other') {
        assert.equal(compiled.test('Japan 01'), false);
        assert.equal(compiled.test('Unknown Node 01'), true);
      }
    }
  }
});

test('parseRule extracts policy before optional parameters such as no-resolve', () => {
  const surge = buildRules('surge', {
    rules: ['RULE-SET,google,Google,no-resolve', 'IP-CIDR,1.2.3.4/32,DIRECT,no-resolve'],
  });
  assert.deepEqual(surge.lines, [
    'RULE-SET,https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Surge/Google/Google.list,Google,no-resolve',
    'IP-CIDR,1.2.3.4/32,DIRECT,no-resolve',
  ]);
  assert.deepEqual(surge.mappedRemoteProviders, ['google']);

  const qx = buildRules('quantumultx', {
    rules: ['IP-CIDR,1.2.3.4/32,DIRECT,no-resolve'],
  });
  assert.deepEqual(qx.lines, ['ip-cidr, 1.2.3.4/32, direct,no-resolve']);
});

test('Quantumult X static region policies keep their auto-select sub-policy and profiles follow IPv6 option', () => {
  const defaultConfig = build().config;
  const qx = renderTarget('quantumultx', defaultConfig).text;
  assert.match(qx, /^static = 🇭🇰 Hong Kong, 🇭🇰 Hong Kong-Auto, resource-tag-regex=Subscription, server-tag-regex=/m);
  assert.match(
    qx,
    /^static = 🇺🇸 United States, 🇺🇸 United States-Auto, resource-tag-regex=Subscription, server-tag-regex=/m,
  );

  const ipv4Only = build({ settings: { options: { IPv6: false } } }).config;
  assert.match(renderTarget('surge', ipv4Only).text, /^ipv6 = false$/m);
  assert.match(renderTarget('shadowrocket', ipv4Only).text, /^ipv6 = false$/m);
});

test('inline domain rule-sets expand into native client rules and Quantumult X DNS mappings', () => {
  const defaultConfig = build().config;
  const surge = renderTarget('surge', defaultConfig).text;
  const shadowrocket = renderTarget('shadowrocket', defaultConfig).text;
  const qx = renderTarget('quantumultx', defaultConfig).text;
  const siriApiHosts = [
    'api-siri-prod.apple.com',
    'api-siri-prod.apple.com.edgesuite.net',
    'api-siri-prod.apple.com.edgekey.net',
    'api-siri-prod.apple.com.akamaized.net',
    'api-siri-prod.apple.com.akadns.net',
    'gateway.icloud.com',
    'setup.icloud.com',
  ];

  const appleProxyHosts = [
    'sf-api-token-service.itunes.apple.com',
    'fpinit.itunes.apple.com',
    'amd-infra.itunes.apple.com',
    'apps.mzstatic.com',
    'xp.apple.com',
    'amp-api.media.apple.com',
  ];

  const appleBulkDirectHosts = [
    'updates.cdn-apple.com',
    'swcdn.apple.com',
    'iosapps.itunes.apple.com',
    'hls-svod.itunes.apple.com',
    'download.developer.apple.com',
    'store.storeimages.cdn-apple.com',
  ];

  for (const text of [surge, shadowrocket]) {
    assert.ok(!text.includes('apple_cn.conf'));
    assert.ok(!text.includes('Other Apple Service'));
    assert.match(text, /^Apple Bulk Direct = select, Direct,/m);
    assert.match(text, /^Microsoft Bulk Direct = select, Direct,/m);
    assert.match(text, /^Games Bulk Direct = select, Direct,/m);
    assert.match(text, /^PikPak Bulk Direct = select, Direct,/m);
    for (const host of siriApiHosts)
      assert.ok(text.includes(`DOMAIN,${host},Siri Ai/Apple Intelligence`), `${host} missing from native rules`);
    for (const host of appleProxyHosts)
      assert.ok(text.includes(`DOMAIN,${host},AppleProxy`), `${host} missing from native AppleProxy rules`);
    for (const host of appleBulkDirectHosts)
      assert.ok(
        text.includes(`DOMAIN,${host},Apple Bulk Direct`),
        `${host} missing from native Apple Bulk Direct rules`,
      );
    assert.ok(text.includes('DOMAIN-SUFFIX,blobstore.apple.com,Apple Bulk Direct'));
    assert.ok(text.includes('DOMAIN,cvws.icloud-content.com,Apple Bulk Direct'));
    assert.ok(text.includes('DOMAIN,cvws.apple-dns.net,Apple Bulk Direct'));
    assert.ok(text.includes('DOMAIN,dd-cdn.origin-apple.com.akadns.net,Apple Bulk Direct'));
    assert.ok(text.includes('DOMAIN-SUFFIX,download.windowsupdate.com,Microsoft Bulk Direct'));
    assert.ok(text.includes('DOMAIN-SUFFIX,download.prss.microsoft.com,Microsoft Bulk Direct'));
    assert.ok(text.includes('DOMAIN,officecdn-microsoft-com.akamaized.net,Microsoft Bulk Direct'));
    assert.ok(text.includes('DOMAIN-SUFFIX,steamcontent.com,Games Bulk Direct'));
    assert.ok(text.includes('DOMAIN,xvcf1.xboxlive.com,Games Bulk Direct'));
    assert.ok(text.includes('DOMAIN-SUFFIX,dl.playstation.net,Games Bulk Direct'));
    assert.ok(text.includes('DOMAIN,download.epicgames.com,Games Bulk Direct'));
    for (const host of ['cloudflare.epicgamescdn.com', 'gog-cdn-fastly-cp77.gog.com', 'download.cdp.bethesda.net'])
      assert.ok(text.includes(`DOMAIN,${host},Games Bulk Direct`), `${host} missing from native download rules`);
    assert.ok(!text.includes('DOMAIN,is1-ssl.mzstatic.com,'));
    assert.ok(!text.includes('DOMAIN,p156-acsegateway.icloud.com,'));
    assert.ok(text.includes('DOMAIN-SUFFIX,issuer.apple.com,Siri Ai/Apple Intelligence'));
    assert.ok(text.includes('DOMAIN-SUFFIX,icloud-content.com,Siri Ai/Apple Intelligence'));
    assert.ok(text.includes('/Apple/Apple.list,AppleProxy'));
    assert.ok(text.includes('DOMAIN,openai-api.arkoselabs.com,AI'));
    assert.ok(text.includes('DOMAIN-SUFFIX,cn,Direct'));
    assert.ok(text.includes('DOMAIN,android.apis.google.com,FCM'));
    assert.ok(text.includes('DOMAIN-SUFFIX,msftidentity.com,Microsoft'));
    assert.ok(text.includes('DOMAIN-SUFFIX,tiktokapis.com,TikTok'));
    assert.ok(text.includes('DOMAIN,api.spark-fintech.com,Crypto'));
  }
  for (const text of [surge, shadowrocket, qx]) {
    assert.doesNotMatch(text, /COMPATIBILITY: omitted: block_foreign_quic /);
    assert.match(text, /COMPATIBILITY: omitted: apple_bulk_direct regex CNAME rules /);
    assert.match(text, /COMPATIBILITY: omitted: microsoft_bulk_direct regex CNAME rules /);
    assert.match(text, /COMPATIBILITY: omitted: overseas_games_bulk_direct regex CNAME rules /);
    assert.match(text, /COMPATIBILITY: omitted: pikpak_bulk_direct regex CNAME rules /);
    assert.doesNotMatch(text, /^RULE-SET,block_foreign_quic,/m);
  }
  assert.ok(!qx.includes('apple_cn.conf'));
  assert.ok(!qx.includes('Other Apple Service'));
  assert.match(qx, /^static = Apple Bulk Direct, Direct,/m);
  assert.match(qx, /^static = Microsoft Bulk Direct, Direct,/m);
  assert.match(qx, /^static = Games Bulk Direct, Direct,/m);
  assert.match(qx, /^static = PikPak Bulk Direct, Direct,/m);
  for (const host of siriApiHosts)
    assert.ok(qx.includes(`host, ${host}, Siri Ai/Apple Intelligence`), `${host} missing from QX rules`);
  for (const host of appleProxyHosts)
    assert.ok(qx.includes(`host, ${host}, AppleProxy`), `${host} missing from QX AppleProxy rules`);
  for (const host of appleBulkDirectHosts)
    assert.ok(qx.includes(`host, ${host}, Apple Bulk Direct`), `${host} missing from QX Apple Bulk Direct rules`);
  assert.ok(qx.includes('host-suffix, blobstore.apple.com, Apple Bulk Direct'));
  assert.ok(qx.includes('host, cvws.icloud-content.com, Apple Bulk Direct'));
  assert.ok(qx.includes('host, cvws.apple-dns.net, Apple Bulk Direct'));
  assert.ok(qx.includes('host, dd-cdn.origin-apple.com.akadns.net, Apple Bulk Direct'));
  assert.ok(qx.includes('host-suffix, download.windowsupdate.com, Microsoft Bulk Direct'));
  assert.ok(qx.includes('host-suffix, download.prss.microsoft.com, Microsoft Bulk Direct'));
  assert.ok(qx.includes('host, officecdn-microsoft-com.akamaized.net, Microsoft Bulk Direct'));
  assert.ok(qx.includes('host-suffix, steamcontent.com, Games Bulk Direct'));
  assert.ok(qx.includes('host, xvcf1.xboxlive.com, Games Bulk Direct'));
  assert.ok(qx.includes('host-suffix, dl.playstation.net, Games Bulk Direct'));
  assert.ok(qx.includes('host, download.epicgames.com, Games Bulk Direct'));
  for (const host of ['cloudflare.epicgamescdn.com', 'gog-cdn-fastly-cp77.gog.com', 'download.cdp.bethesda.net'])
    assert.ok(qx.includes(`host, ${host}, Games Bulk Direct`), `${host} missing from QX download rules`);
  assert.ok(qx.includes('host-suffix, icloud-content.com, Siri Ai/Apple Intelligence'));
  assert.ok(qx.includes('/Apple/Apple.list, force-policy=AppleProxy, enabled=true'));
  assert.ok(!qx.includes('host, is1-ssl.mzstatic.com,'));
  assert.ok(!qx.includes('host, p156-acsegateway.icloud.com,'));
  assert.ok(qx.includes('host-suffix, issuer.apple.com, Siri Ai/Apple Intelligence'));
  assert.ok(qx.includes('host, openai-api.arkoselabs.com, AI'));
  assert.ok(qx.includes('host, android.apis.google.com, FCM'));
  assert.ok(qx.includes('host-suffix, msftidentity.com, Microsoft'));
  assert.ok(qx.includes('host-suffix, tiktokapis.com, TikTok'));
  assert.ok(qx.includes('host, api.spark-fintech.com, Crypto'));
  assert.ok(
    qx.includes('doh-server = /*.issuer.apple.com/https://cloudflare-dns.com/dns-query,https://dns.google/dns-query'),
  );
  assert.ok(qx.includes('doh-server = /*.cn/https://dns.alidns.com/dns-query,https://doh.pub/dns-query'));
});
