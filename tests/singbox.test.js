'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { load: loadMihomoApi } = require('../tools/build');
const { convertClashProxy, convertClashSubscription } = require('../tools/clash-to-singbox');
const { listRuleFiles, listToRuleSetJson } = require('../tools/compile-srs');
const {
  buildSingbox,
  buildSingboxTemplate,
  validateSingboxConfig,
  TEMPLATE_PLACEHOLDER,
} = require('../tools/build-singbox');
const substore = require('../Script/substoreSingbox');

const ROOT = path.resolve(__dirname, '..');

function findDnsRuleIndex(rules, predicate) {
  return rules.findIndex(predicate);
}

function findRouteRuleIndex(rules, predicate) {
  return rules.findIndex(predicate);
}

test('listToRuleSetJson converts all 30 Rules/*.list files including AND/NOT logical regexes and mcc_ip', () => {
  const entries = listRuleFiles();
  assert.equal(entries.length, 30);

  for (const entry of entries) {
    const content = fs.readFileSync(entry.srcPath, 'utf8');
    const json = listToRuleSetJson(entry.name, content);
    assert.equal(json.version, 3, `${entry.name}: expected headless rule-set v3`);
    assert.ok(Array.isArray(json.rules), `${entry.name}: expected rules array`);
    if (entry.name === 'mcc_ip') {
      assert.ok(json.rules.length <= 1);
      if (json.rules.length === 1) {
        assert.ok(Array.isArray(json.rules[0].ip_cidr));
        assert.ok(json.rules[0].ip_cidr.every((cidr) => /^\d+\.\d+\.\d+\.\d+\/32$/.test(cidr)));
      }
    } else {
      assert.ok(json.rules.length > 0, `${entry.name}: expected non-empty rules`);
    }
  }

  const siriRegexJson = listToRuleSetJson(
    'apple_siri_regex',
    fs.readFileSync(path.join(ROOT, 'Rules/apple_siri_regex.list'), 'utf8'),
  );
  const logicalRules = siriRegexJson.rules.filter((rule) => rule.type === 'logical');
  assert.equal(logicalRules.length, 3);
  for (const rule of logicalRules) {
    assert.equal(rule.mode, 'and');
    assert.equal(rule.rules.length, 2);
    assert.equal(rule.rules[1].invert, true);
  }

  const emptyMcc = listToRuleSetJson('mcc_ip', '# comments only\n');
  assert.deepEqual(emptyMcc, { version: 3, rules: [] });
});

test('Script/substoreSingbox.js stays in 1:1 parity with Script/mihomoScript.js node definitions', () => {
  const api = loadMihomoApi();

  assert.equal(substore.INVISIBLE_CHARS_REGEX.source, api.invisibleCharsRegex.source);
  assert.equal(substore.ANNOUNCEMENT_FILTER.source, api.announcementFilter.source);
  assert.equal(substore.EXCLUDE_FILTER.source, api.excludeFilter.source);
  assert.equal(substore.AUTO_EXCLUDE_REGEX.source, api.autoExcludeRegex.source);
  assert.deepEqual([...substore.EXCLUDED_SERVICE_REGIONS], [...api.excludedServiceRegionNames]);
  assert.deepEqual([...substore.SERVICE_REGION_NAMES], [...api.serviceRegionNames]);

  assert.equal(substore.REGION_DEFINITIONS.length, api.regionDefinitions.length);
  for (let i = 0; i < api.regionDefinitions.length; i++) {
    const m = api.regionDefinitions[i];
    const s = substore.REGION_DEFINITIONS[i];
    assert.equal(s.name, m.name);
    assert.equal(s.flag, m.flag);
    assert.equal(s.nameRegex.source, m.nameRegex.source);
    assert.equal(s.exactCodeRegex?.source ?? null, m.exactCodeRegex?.source ?? null);
  }

  assert.equal(substore.RATE_DEFINITIONS.length, api.rateRegionDefinitions.length);
  for (let i = 0; i < api.rateRegionDefinitions.length; i++) {
    assert.equal(substore.RATE_DEFINITIONS[i].name, api.rateRegionDefinitions[i].name);
    assert.equal(substore.RATE_DEFINITIONS[i].regex.source, api.rateRegionDefinitions[i].regex.source);
  }

  assert.equal(substore.HOME_DEFINITIONS.length, api.homeRegionDefinitions.length);
  for (let i = 0; i < api.homeRegionDefinitions.length; i++) {
    assert.equal(substore.HOME_DEFINITIONS[i].name, api.homeRegionDefinitions[i].name);
    assert.equal(substore.HOME_DEFINITIONS[i].regex.source, api.homeRegionDefinitions[i].regex.source);
  }
});

test('buildSingboxTemplate enforces strict encrypted DNS, isomorphic hybrid order, and Option 1 AppleProxy', () => {
  for (const cdn of [false, true]) {
    const config = buildSingboxTemplate({ cdn });
    validateSingboxConfig(config, { strictDns: true });

    // No deprecated 1.14 options
    assert.equal(config.dns.independent_cache, undefined);
    assert.equal(config.experimental.cache_file.store_rdrc, undefined);
    assert.deepEqual(config.http_clients, [{ tag: 'rule-download', detour: 'Proxy' }]);
    assert.equal(config.route.default_http_client, 'rule-download');
    assert.ok(config.route.rule_set.every((ruleSet) => !('download_detour' in ruleSet)));

    // No blackmatrix7 AppleProxy.yaml; Option 1 uses apple_proxy_custom/apple_tv/apple_media_regex + apple/apple_cdn_regex
    const ruleSetTags = new Set(config.route.rule_set.map((rs) => rs.tag));
    assert.ok(!ruleSetTags.has('apple_proxy'));
    assert.ok(ruleSetTags.has('apple_proxy_custom'));
    assert.ok(ruleSetTags.has('apple'));
    assert.ok(ruleSetTags.has('apple_cdn_regex'));

    // Check URL bases
    const aiSet = config.route.rule_set.find((rs) => rs.tag === 'ai');
    const siriSet = config.route.rule_set.find((rs) => rs.tag === 'apple_siri_domains');
    assert.ok(
      aiSet.url.startsWith(
        cdn
          ? 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@sing/'
          : 'https://raw.githubusercontent.com/appshubcc/bett-rules/sing/',
      ),
    );
    assert.ok(
      siriSet.url.startsWith(
        cdn
          ? 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/sing-box/'
          : 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/sing-box/',
      ),
    );

    // Strict encrypted DNS checks
    assert.equal(config.route.default_domain_resolver, 'dns_cn');
    for (const server of config.dns.servers) {
      if (server.type === 'fakeip') continue;
      assert.equal(server.type, 'https');
      assert.ok(net.isIP(server.server), `${server.tag} must use IP literal`);
      assert.equal(server.tls.enabled, true);
      assert.ok(server.tls.server_name);
      assert.notEqual(server.detour, 'Direct');
      assert.notEqual(server.detour, 'direct');
    }

    // DNS phase ordering: Phase A -> Phase B -> Phase C -> Phase D
    const dnsRules = config.dns.rules;
    const idxPrivate = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('private'));
    const idxSiri = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('apple_siri_domains'));
    const idxAds = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('category-ads-all'));
    const idxPhaseBFakeip = findDnsRuleIndex(
      dnsRules,
      (r) => r.type === 'logical' && r.server === 'dns_fakeip' && r.rules.some((sub) => sub.rule_set && !sub.invert),
    );
    const idxAiNonA = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('ai') && r.server === 'dns_ai');
    const idxAppleNonBulk = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('apple') && r.server === 'dns_siri');
    const idxGeoCn = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('geolocation-cn'));
    const idxDomesticCn = findDnsRuleIndex(
      dnsRules,
      (r) => r.type === 'logical' && r.server === 'dns_cn' && r.rules.some((sub) => sub.rule_set?.includes('cn')),
    );
    const idxPhaseDFakeip = findDnsRuleIndex(
      dnsRules,
      (r) => r.type === 'logical' && r.server === 'dns_fakeip' && !r.rules.some((sub) => sub.rule_set && !sub.invert),
    );
    assert.ok(idxPrivate >= 0 && idxPrivate < idxSiri);
    assert.ok(idxSiri < idxAds);
    assert.ok(idxAds < idxPhaseBFakeip);
    assert.ok(idxPhaseBFakeip < idxAiNonA);
    assert.ok(idxAiNonA < idxAppleNonBulk);
    assert.ok(idxAppleNonBulk < idxGeoCn);
    assert.ok(idxGeoCn < idxDomesticCn);
    assert.ok(idxDomesticCn < idxPhaseDFakeip);

    // Route priority order
    const routeRules = config.route.rules;
    const rSniff = findRouteRuleIndex(routeRules, (r) => r.action === 'sniff');
    const rReject853 = findRouteRuleIndex(routeRules, (r) => r.port === 853 && r.action === 'reject');
    const rAppleBulk = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('apple_bulk_direct'));
    const rAdBlock = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('category-ads-all'));
    const rAi = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('ai'));
    const rAppleGen = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('apple'));
    const rDomesticCdn = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('dns_domestic_cdn'));
    const rGeoCn = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('geolocation-cn'));
    const rForeign = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('geolocation-!cn'));
    const rAppleIp = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('apple_ip'));
    const rMccIp = findRouteRuleIndex(
      routeRules,
      (r) => r.type === 'logical' && r.rules.some((sub) => sub.rule_set?.includes('mcc_ip')),
    );
    const rCnIp = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('cn_ip'));
    assert.ok(rSniff === 0);
    assert.ok(rReject853 < rAppleBulk && rAppleBulk < rAdBlock && rAdBlock < rAi);
    assert.ok(rAi < rAppleGen && rAppleGen < rDomesticCdn && rDomesticCdn < rGeoCn);
    assert.ok(rGeoCn < rForeign && rForeign < rAppleIp && rAppleIp < rMccIp && rMccIp < rCnIp);
  }
});

test('injectSingboxNodes classifies nodes, strips announcements/invisible chars, repairs detours, and filters Auto', () => {
  const template = buildSingboxTemplate();
  const sampleNodes = [
    { tag: '官网 https://example.com', type: 'shadowsocks', server: '192.0.2.1', server_port: 443 },
    { tag: '剩余流量: 99GB', type: 'shadowsocks', server: '192.0.2.2', server_port: 443 },
    { tag: '剩余流量：441.27 GB', type: 'shadowsocks', server: '192.0.2.20', server_port: 443 },
    { tag: '套餐到期：2026-12-31', type: 'shadowsocks', server: '192.0.2.21', server_port: 443 },
    { tag: 'H\u200BK 01 专线', type: 'shadowsocks', server: '192.0.2.3', server_port: 443 },
    { tag: 'US 01 洛杉矶 家宽', type: 'shadowsocks', server: '192.0.2.4', server_port: 443 },
    { tag: 'US 01 洛杉矶 家宽', type: 'shadowsocks', server: '192.0.2.5', server_port: 443 },
    { tag: '🇨🇳 台北 01 0.5x', type: 'shadowsocks', server: '192.0.2.6', server_port: 443 },
    { tag: 'JP 01 3x', type: 'shadowsocks', server: '192.0.2.7', server_port: 443, detour: 'US 01 洛杉矶 家宽' },
    { tag: '神秘专线', type: 'shadowsocks', server: '192.0.2.8', server_port: 443, detour: '剩余流量: 99GB' },
  ];

  const config = substore.injectSingboxNodes(template, sampleNodes);
  validateSingboxConfig(config, { strictDns: true });

  const tags = new Set(config.outbounds.map((o) => o.tag));
  assert.ok(!tags.has(TEMPLATE_PLACEHOLDER));
  assert.ok(!tags.has('官网 https://example.com'));
  assert.ok(!tags.has('剩余流量: 99GB'));
  assert.ok(!tags.has('剩余流量：441.27 GB'));
  assert.ok(!tags.has('🇬🇧 剩余流量：441.27 GB'));
  assert.ok(!tags.has('套餐到期：2026-12-31'));
  assert.ok(!tags.has('🇬🇧 United Kingdom'));
  assert.ok(tags.has('🇭🇰 H\u200BK 01 专线'));
  assert.ok(tags.has('🇺🇸 US 01 洛杉矶 家宽'));
  assert.ok(tags.has('🇹🇼 台北 01 0.5x'));
  assert.ok(tags.has('🇯🇵 JP 01 3x'));
  assert.ok(tags.has('神秘专线'));

  // Deduplication kept first US node (server 192.0.2.4)
  const usNode = config.outbounds.find((o) => o.tag === '🇺🇸 US 01 洛杉矶 家宽');
  assert.equal(usNode.server, '192.0.2.4');

  // Detour repaired for renamed target, removed for filtered target
  const jpNode = config.outbounds.find((o) => o.tag === '🇯🇵 JP 01 3x');
  assert.equal(jpNode.detour, '🇺🇸 US 01 洛杉矶 家宽');
  const otherNode = config.outbounds.find((o) => o.tag === '神秘专线');
  assert.equal(otherNode.detour, undefined);

  // Auto (ex CN&HK) excludes HK while retaining Taiwan
  const auto = config.outbounds.find((o) => o.tag === 'Auto (ex CN&HK)');
  assert.ok(!auto.outbounds.includes('🇭🇰 H\u200BK 01 专线'));
  assert.ok(auto.outbounds.includes('🇹🇼 台北 01 0.5x'));
  assert.ok(auto.outbounds.includes('🇺🇸 US 01 洛杉矶 家宽'));

  // Rate & Residential groups populated; unused country groups pruned
  assert.ok(tags.has('Low Rate'));
  assert.ok(tags.has('High Rate'));
  assert.ok(tags.has('Residential'));
  assert.ok(tags.has('Other'));
  assert.ok(!tags.has('🇸🇬 Singapore'));
});

test('traffic announcements with region codes do not displace a real UK node', () => {
  const nodes = ['GB London 01', 'GB Remaining：100 GB', 'UK Traffic: 20 GB', 'GB Expire: 2027-01-01'].map((tag) => ({
    tag,
    type: 'shadowsocks',
    server: '192.0.2.10',
    server_port: 443,
  }));
  const config = substore.injectSingboxNodes(buildSingboxTemplate(), nodes);
  const uk = config.outbounds.find((outbound) => outbound.tag === '🇬🇧 United Kingdom');
  assert.ok(config.outbounds.some((outbound) => outbound.tag === '🇬🇧 GB London 01'));
  assert.ok(uk.outbounds.includes('🇬🇧 GB London 01'));
  assert.ok(!config.outbounds.some((outbound) => /Remaining|Traffic|Expire/i.test(outbound.tag)));
  assert.ok(!uk.outbounds.some((tag) => /Remaining|Traffic|Expire/i.test(tag)));
});

test('injectSingboxNodes degrades restricted groups and Auto cleanly on HK-only subscription', () => {
  const template = buildSingboxTemplate();
  const hkOnly = [{ tag: 'HK 01', type: 'shadowsocks', server: '192.0.2.10', server_port: 443 }];
  const config = substore.injectSingboxNodes(template, hkOnly);
  validateSingboxConfig(config, { strictDns: true });

  const tags = new Set(config.outbounds.map((o) => o.tag));
  assert.ok(!tags.has('Auto (ex CN&HK)'));
  for (const restricted of ['Siri AI', 'Google', 'AI', 'TikTok', 'Meta']) {
    assert.ok(!tags.has(restricted), `${restricted} should be removed when no eligible region exists`);
    assert.ok(!config.route.rules.some((r) => r.outbound === restricted));
  }

  // dns_default falls back to Proxy when Auto is empty
  const defaultDns = config.dns.servers.find((s) => s.tag === 'dns_default');
  assert.equal(defaultDns.detour, 'Proxy');

  // Siri and restricted DNS rules degraded to predefined NXDOMAIN and removed from Phase B fakeip rule
  assert.ok(!config.dns.servers.some((s) => s.tag === 'dns_siri'));
  const siriDnsRule = config.dns.rules.find((r) => r.rule_set?.includes('apple_siri_domains'));
  assert.equal(siriDnsRule.action, 'predefined');
  assert.equal(siriDnsRule.rcode, 'NXDOMAIN');
  assert.equal(siriDnsRule.server, undefined);

  const phaseBFakeip = config.dns.rules.find(
    (r) => r.type === 'logical' && r.server === 'dns_fakeip' && r.rules.some((sub) => sub.rule_set && !sub.invert),
  );
  const phaseBRuleSets = new Set(phaseBFakeip.rules.find((sub) => sub.rule_set && !sub.invert).rule_set);
  for (const degradedSet of ['apple_icloud_content', 'apple', 'ai', 'google', 'tiktok', 'meta']) {
    assert.ok(!phaseBRuleSets.has(degradedSet), `${degradedSet} must not route to dns_fakeip when degraded`);
  }
});

test('injectSingboxNodes applies cross-platform CLI/GUI overrides and Chain Proxy customOutbounds', () => {
  const { config } = buildSingbox({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [{ tag: 'US Exit', type: 'shadowsocks', server: '192.0.2.99', server_port: 443 }],
    },
    subscription: [{ tag: 'HK Relay', type: 'shadowsocks', server: '192.0.2.11', server_port: 443 }],
    mixedPort: 7890,
    dnsCn: 'tencent',
    dnsForeign: 'google',
  });
  validateSingboxConfig(config, { strictDns: true });

  const mixed = config.inbounds.find((ib) => ib.type === 'mixed');
  assert.equal(mixed.listen_port, 7890);
  assert.equal(config.dns.servers.find((s) => s.tag === 'dns_cn').server, '1.12.12.12');
  assert.equal(config.dns.servers.find((s) => s.tag === 'dns_default').server, '8.8.8.8');
  assert.ok(config.outbounds.some((o) => o.tag === 'Chain Exit'));
  assert.ok(config.outbounds.some((o) => o.tag === 'Chain Relay'));
  const exitNode = config.outbounds.find((o) => o.tag === '🇺🇸 US Exit');
  assert.equal(exitNode.detour, 'Chain Relay');

  // Override ipv6=false, blockProxyQuic=true, directDomestic=false, preferIpv4Nodes=true
  const overridden = substore.injectSingboxNodes(
    buildSingboxTemplate(),
    [{ tag: 'US 01', type: 'shadowsocks', server: '192.0.2.20', server_port: 443 }],
    {
      ipv6: 'false',
      blockProxyQuic: 'true',
      directDomestic: 'false',
      preferIpv4Nodes: 'true',
      mixedPort: '7891',
      allowLan: 'true',
    },
  );
  validateSingboxConfig(overridden, { strictDns: true });
  assert.equal(overridden.dns.strategy, 'ipv4_only');
  assert.equal(overridden.dns.servers.find((s) => s.type === 'fakeip').inet6_range, undefined);
  assert.deepEqual(overridden.inbounds.find((ib) => ib.type === 'tun').address, ['172.19.0.1/30']);
  assert.equal(overridden.inbounds.find((ib) => ib.type === 'mixed').listen, '::');
  assert.equal(overridden.outbounds.find((o) => o.tag === '🇺🇸 US 01').domain_resolver.strategy, 'prefer_ipv4');
  assert.ok(
    overridden.route.rules.some(
      (r) => r.type === 'logical' && r.action === 'reject' && r.rules.some((sub) => sub.network === 'udp'),
    ),
  );
  assert.ok(!overridden.route.rules.some((r) => r.rule_set?.includes('geolocation-cn')));
  assert.ok(overridden.dns.rules.some((r) => r.rule_set?.includes('geolocation-cn')));
});

test('convertClashProxy and buildSingbox expand Clash YAML subscriptions across protocols and isolate airport settings', () => {
  const clashSub = {
    dns: {
      enable: true,
      nameserver: ['114.114.114.114'],
      listen: '127.0.0.1:53',
      'proxy-server-nameserver': ['127.0.0.1:53'],
    },
    hosts: { 'relay.example.test': '192.0.2.50' },
    rules: ['DOMAIN,evil.test,DIRECT'],
    proxies: [
      {
        name: 'HK SS',
        type: 'ss',
        server: 'relay.example.test',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'pw',
        plugin: 'obfs',
        'plugin-opts': { mode: 'tls', host: 'cdn.example.test' },
      },
      {
        name: 'US VMess WS',
        type: 'vmess',
        server: '192.0.2.51',
        port: 443,
        uuid: '11111111-1111-1111-1111-111111111111',
        alterId: 0,
        cipher: 'auto',
        tls: true,
        servername: 'vmess.example.test',
        network: 'ws',
        'ws-opts': { path: '/ws?ed=2048', headers: { Host: 'vmess.example.test' } },
      },
      {
        name: 'JP VLESS Reality',
        type: 'vless',
        server: '192.0.2.52',
        port: 443,
        uuid: '22222222-2222-2222-2222-222222222222',
        flow: 'xtls-rprx-vision',
        tls: true,
        servername: 'apple.com',
        'client-fingerprint': 'chrome',
        'reality-opts': { 'public-key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'short-id': 'abcd' },
      },
      {
        name: 'SG Trojan gRPC',
        type: 'trojan',
        server: '192.0.2.53',
        port: 443,
        password: 'tpw',
        sni: 'trojan.example.test',
        network: 'grpc',
        'grpc-opts': { 'grpc-service-name': 'gun' },
      },
      {
        name: 'TW Hy2',
        type: 'hysteria2',
        server: '192.0.2.54',
        port: 443,
        ports: '10000-10010',
        password: 'hpw',
        up: '50 Mbps',
        down: '200 Mbps',
        obfs: 'salamander',
        'obfs-password': 'opw',
        sni: 'hy2.example.test',
      },
      {
        name: 'US TUIC',
        type: 'tuic',
        server: '192.0.2.55',
        port: 443,
        uuid: '33333333-3333-3333-3333-333333333333',
        password: 'tupw',
        'congestion-controller': 'bbr',
        'udp-relay-mode': 'quic',
        'reduce-rtt': true,
        'heartbeat-interval': 10000,
        sni: 'tuic.example.test',
      },
      {
        name: 'JP AnyTLS',
        type: 'anytls',
        server: '192.0.2.56',
        port: 443,
        password: 'apw',
        sni: 'any.example.test',
        'dialer-proxy': 'HK SS',
      },
      { name: 'KR Socks', type: 'socks5', server: '192.0.2.57', port: 1080, username: 'u', password: 'p' },
      { name: 'DE HTTP', type: 'http', server: '192.0.2.58', port: 8080, tls: true, sni: 'http.example.test' },
      {
        name: 'Old SSR',
        type: 'ssr',
        server: '192.0.2.59',
        port: 443,
        cipher: 'aes-256-cfb',
        password: 'x',
        protocol: 'origin',
        obfs: 'plain',
      },
    ],
  };

  const api = loadMihomoApi();
  const converted = convertClashSubscription(clashSub, { rewriteServers: api.rewriteSubscriptionServers });
  assert.equal(converted.outbounds.length, 9);
  assert.equal(converted.skipped.length, 1);
  assert.ok(converted.skipped[0].includes('ssr'));

  const ssOut = converted.outbounds.find((o) => o.tag === 'HK SS');
  assert.equal(ssOut.server, '192.0.2.50'); // airport hosts rewritten
  assert.equal(ssOut.plugin, 'obfs-local');
  assert.equal(ssOut.plugin_opts, 'obfs=tls;obfs-host=cdn.example.test');

  const vmessOut = converted.outbounds.find((o) => o.tag === 'US VMess WS');
  assert.equal(vmessOut.transport.path, '/ws');
  assert.equal(vmessOut.transport.max_early_data, 2048);

  const hy2Out = converted.outbounds.find((o) => o.tag === 'TW Hy2');
  assert.deepEqual(hy2Out.server_ports, ['10000:10010']);
  assert.equal(hy2Out.up_mbps, 50);
  assert.equal(hy2Out.down_mbps, 200);
  assert.equal(hy2Out.obfs.type, 'salamander');

  const { config, skipped } = buildSingbox({ subscription: clashSub });
  assert.equal(skipped.length, 1);
  validateSingboxConfig(config, { strictDns: true });

  // Airport DNS/rules must never leak into output
  assert.ok(!config.route.rules.some((r) => r.domain?.includes('evil.test')));
  assert.ok(config.dns.servers.every((s) => s.server !== '114.114.114.114'));

  // dialer-proxy -> detour repaired to normalized tag
  const anyTlsNode = config.outbounds.find((o) => o.tag === '🇯🇵 JP AnyTLS');
  assert.equal(anyTlsNode.detour, '🇭🇰 HK SS');

  // CLI end-to-end test: YAML subscription -> JSON in .local/tmp
  const tmpDir = fs.mkdtempSync(path.join(ROOT, '.local', 'tmp-clash-cli-'));
  try {
    const yamlPath = path.join(tmpDir, 'sub.yaml');
    const outPath = path.join(tmpDir, 'out.json');
    fs.writeFileSync(yamlPath, JSON.stringify(clashSub), 'utf8');
    execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'tools/build-singbox.js'),
        '--subscription',
        yamlPath,
        '--output',
        outPath,
        '--mixed-port',
        '7890',
      ],
      { cwd: ROOT },
    );
    const written = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    assert.ok(written.outbounds.some((o) => o.tag === '🇺🇸 US VMess WS'));
    assert.equal(written.inbounds.find((ib) => ib.type === 'mixed').listen_port, 7890);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('injectSingboxNodes strips hostile airport sing-box JSON settings, node fields, and reserved-tag collisions', () => {
  const hostileSub = {
    log: { level: 'debug' },
    dns: {
      servers: [{ tag: 'airport-plain-dns', type: 'udp', server: '114.114.114.114' }],
      final: 'airport-plain-dns',
    },
    inbounds: [{ tag: 'rogue-in', type: 'socks', listen: '0.0.0.0', listen_port: 1080 }],
    route: { rules: [{ domain: ['leak.airport.test'], outbound: 'direct' }], final: 'direct' },
    experimental: { clash_api: { external_controller: '0.0.0.0:9090' } },
    outbounds: [
      { tag: 'airport-direct', type: 'direct' },
      { tag: 'airport-selector', type: 'selector', outbounds: ['Proxy'] },
      {
        tag: 'Proxy',
        type: 'shadowsocks',
        server: '192.0.2.60',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
        domain_resolver: 'airport-plain-dns',
        domain_strategy: 'ipv4_only',
        bind_interface: 'eth0',
        routing_mark: 255,
        inet4_bind_address: '10.0.0.1',
        inet6_bind_address: '::1',
        override_address: '1.2.3.4',
        override_port: 80,
        tls: {
          enabled: true,
          server_name: 'example.test',
          certificate_sha256: ['AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='],
        },
      },
      {
        tag: 'Direct',
        type: 'shadowsocks',
        server: '192.0.2.61',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
        detour: 'airport-selector',
      },
      {
        tag: '🇺🇸 United States',
        type: 'shadowsocks',
        server: '192.0.2.62',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
        detour: 'Proxy',
      },
    ],
  };

  const { config } = buildSingbox({ subscription: hostileSub });
  validateSingboxConfig(config, { strictDns: true });

  // Top-level airport sections never enter output
  assert.equal(config.log.level, 'info');
  assert.equal(config.experimental.clash_api, undefined);
  assert.ok(!config.inbounds.some((ib) => ib.tag === 'rogue-in'));
  assert.ok(!config.dns.servers.some((s) => s.tag === 'airport-plain-dns'));
  assert.ok(!config.route.rules.some((r) => r.domain?.includes('leak.airport.test')));

  // Reserved policy/region tags remain selectors; colliding nodes are disambiguated
  assert.equal(config.outbounds.find((o) => o.tag === 'Proxy').type, 'selector');
  assert.equal(config.outbounds.find((o) => o.tag === 'Direct').type, 'selector');
  assert.equal(config.outbounds.find((o) => o.tag === '🇺🇸 United States').type, 'selector');

  const proxyNode = config.outbounds.find((o) => o.tag === 'Proxy Node');
  const directNode = config.outbounds.find((o) => o.tag === 'Direct Node');
  const usNode = config.outbounds.find((o) => o.tag === '🇺🇸 United States Node');
  assert.ok(proxyNode && directNode && usNode);

  // Untrusted node fields stripped; detour repaired to disambiguated node or stripped when targeting non-node selector
  assert.equal(proxyNode.domain_resolver, undefined);
  assert.equal(proxyNode.domain_strategy, undefined);
  assert.equal(proxyNode.bind_interface, undefined);
  assert.equal(proxyNode.routing_mark, undefined);
  assert.equal(proxyNode.inet4_bind_address, undefined);
  assert.equal(proxyNode.inet6_bind_address, undefined);
  assert.equal(proxyNode.override_address, undefined);
  assert.equal(proxyNode.override_port, undefined);
  assert.equal(proxyNode.tls.enabled, true);
  assert.equal(proxyNode.tls.server_name, 'example.test');
  assert.equal(proxyNode.tls.certificate_sha256, undefined);
  assert.deepEqual(hostileSub.outbounds[2].tls.certificate_sha256, ['AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=']);
  assert.equal(directNode.detour, undefined);
  assert.equal(usNode.detour, 'Proxy Node');
});

test('operator supports Sub-Store file context objects and direct string invocation', async () => {
  const tpl = buildSingboxTemplate();
  const tplJson = JSON.stringify(tpl);
  const hasArguments = Object.prototype.hasOwnProperty.call(globalThis, '$arguments');
  const prevArguments = globalThis.$arguments;
  const hasProduceArtifact = Object.prototype.hasOwnProperty.call(globalThis, 'produceArtifact');
  const prevProduceArtifact = globalThis.produceArtifact;

  globalThis.$arguments = { name: 'airport', type: '0', mixedPort: '7890' };
  globalThis.produceArtifact = async () => [
    {
      tag: 'HK 01',
      type: 'shadowsocks',
      server: '192.0.2.11',
      server_port: 443,
      method: 'aes-128-gcm',
      password: 'pw',
    },
    {
      tag: 'US 01',
      type: 'shadowsocks',
      server: '192.0.2.12',
      server_port: 443,
      method: 'aes-128-gcm',
      password: 'pw',
    },
  ];

  try {
    const fileCtx = {
      $content: tplJson,
      $files: [tplJson],
      $options: {},
      $file: { name: 'myProxyRules-singbox', type: 'file' },
    };
    const returnedCtx = await substore.operator(fileCtx);
    assert.equal(returnedCtx, fileCtx);
    const parsed = JSON.parse(returnedCtx.$content);
    validateSingboxConfig(parsed, { strictDns: true });
    assert.equal(parsed.inbounds.find((ib) => ib.tag === 'mixed-in')?.listen_port, 7890);
    const tags = new Set(parsed.outbounds.map((o) => o.tag));
    assert.ok(tags.has('🇺🇸 United States'));
    assert.ok(tags.has('🇭🇰 Hong Kong'));
    assert.ok(tags.has('Siri AI'));
    assert.ok(tags.has('Apple Bulk'));
    assert.ok(!tags.has(TEMPLATE_PLACEHOLDER));

    const directOutput = await substore.operator(tplJson);
    assert.equal(typeof directOutput, 'string');
    const directParsed = JSON.parse(directOutput);
    assert.equal(directParsed.inbounds.find((ib) => ib.tag === 'mixed-in')?.listen_port, 7890);
  } finally {
    if (hasArguments) globalThis.$arguments = prevArguments;
    else delete globalThis.$arguments;
    if (hasProduceArtifact) globalThis.produceArtifact = prevProduceArtifact;
    else delete globalThis.produceArtifact;
  }
});
