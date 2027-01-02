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
const singboxNodes = require('../tools/singbox-nodes');

const ROOT = path.resolve(__dirname, '..');

function findDnsRuleIndex(rules, predicate) {
  return rules.findIndex(predicate);
}

function findRouteRuleIndex(rules, predicate) {
  return rules.findIndex(predicate);
}

test('listToRuleSetJson converts all 34 Rules/*.list files including AND/NOT logical regexes and mcc_ip', () => {
  const entries = listRuleFiles();
  assert.equal(entries.length, 34);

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
  assert.equal(logicalRules.length, 4);
  for (const rule of logicalRules) {
    assert.equal(rule.mode, 'and');
    assert.equal(rule.rules.length, 2);
    assert.equal(rule.rules[1].invert, true);
  }

  const emptyMcc = listToRuleSetJson('mcc_ip', '# comments only\n');
  assert.deepEqual(emptyMcc, { version: 3, rules: [] });

  const mediaJson = listToRuleSetJson(
    'domestic_media_custom',
    fs.readFileSync(path.join(ROOT, 'Rules/domestic_media_custom.list'), 'utf8'),
  );
  assert.equal(mediaJson.rules.length, 1);
  assert.deepEqual(mediaJson.rules[0].domain_suffix, ['age.tv']);
  assert.equal(mediaJson.rules[0].domain_keyword, undefined);
  assert.equal(mediaJson.rules[0].domain_regex.length, 4);
});

test('singbox-nodes stays in 1:1 parity with Script/mihomoScript.js node definitions', () => {
  const api = loadMihomoApi();

  assert.equal(singboxNodes.INVISIBLE_CHARS_REGEX.source, api.invisibleCharsRegex.source);
  assert.equal(singboxNodes.ANNOUNCEMENT_FILTER.source, api.announcementFilter.source);
  assert.equal(singboxNodes.EXCLUDE_FILTER.source, api.excludeFilter.source);
  assert.equal(singboxNodes.AUTO_EXCLUDE_REGEX.source, api.autoExcludeRegex.source);
  assert.deepEqual([...singboxNodes.EXCLUDED_SERVICE_REGIONS], [...api.excludedServiceRegionNames]);
  assert.deepEqual([...singboxNodes.SERVICE_REGION_NAMES], [...api.serviceRegionNames]);

  assert.equal(singboxNodes.REGION_DEFINITIONS.length, api.regionDefinitions.length);
  for (let i = 0; i < api.regionDefinitions.length; i++) {
    const m = api.regionDefinitions[i];
    const s = singboxNodes.REGION_DEFINITIONS[i];
    assert.equal(s.name, m.name);
    assert.equal(s.flag, m.flag);
    assert.equal(s.nameRegex.source, m.nameRegex.source);
    assert.equal(s.exactCodeRegex?.source ?? null, m.exactCodeRegex?.source ?? null);
  }

  assert.equal(singboxNodes.RATE_DEFINITIONS.length, api.rateRegionDefinitions.length);
  for (let i = 0; i < api.rateRegionDefinitions.length; i++) {
    assert.equal(singboxNodes.RATE_DEFINITIONS[i].name, api.rateRegionDefinitions[i].name);
    assert.equal(singboxNodes.RATE_DEFINITIONS[i].regex.source, api.rateRegionDefinitions[i].regex.source);
  }

  assert.equal(singboxNodes.HOME_DEFINITIONS.length, api.homeRegionDefinitions.length);
  for (let i = 0; i < api.homeRegionDefinitions.length; i++) {
    assert.equal(singboxNodes.HOME_DEFINITIONS[i].name, api.homeRegionDefinitions[i].name);
    assert.equal(singboxNodes.HOME_DEFINITIONS[i].regex.source, api.homeRegionDefinitions[i].regex.source);
  }
});

test('buildSingboxTemplate enforces strict encrypted DNS, isomorphic hybrid order, and Option 1 AppleProxy', () => {
  for (const cdn of [false, true]) {
    const config = buildSingboxTemplate({ cdn });
    validateSingboxConfig(config, { strictDns: true });

    // No deprecated 1.14 / 1.15 options
    assert.equal(config.dns.independent_cache, undefined);
    assert.equal(config.experimental.cache_file.store_rdrc, undefined);
    assert.equal(config.inbounds.find((ib) => ib.type === 'tun')?.stack, undefined);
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

    // Strict encrypted DNS checks (dual-DoH defaults: Ali + Tencent, Cloudflare + Quad9)
    assert.equal(config.route.default_domain_resolver, 'dns_cn');
    const serverMap = new Map(config.dns.servers.map((s) => [s.tag, s]));
    assert.equal(serverMap.get('dns_cn')?.server, '223.5.5.5');
    assert.equal(serverMap.get('dns_cn_tencent')?.server, '1.12.12.12');
    assert.equal(serverMap.get('dns_default')?.server, '1.1.1.1');
    assert.equal(serverMap.get('dns_default_quad9')?.server, '9.9.9.9');
    assert.equal(serverMap.get('dns_proxy')?.server, '1.1.1.1');
    assert.equal(serverMap.get('dns_proxy_quad9')?.server, '9.9.9.9');
    assert.equal(serverMap.get('dns_siri')?.server, '1.1.1.1');
    assert.equal(serverMap.get('dns_siri_quad9')?.server, '9.9.9.9');
    assert.ok(config.dns.rules.some((r) => r.action === 'evaluate' && r.server === 'dns_cn_tencent'));
    assert.ok(
      config.dns.rules.some((r) => r.action === 'respond' && r.race === true && r.response_rcode === 'NOERROR'),
    );
    for (const server of config.dns.servers) {
      if (server.type === 'fakeip') continue;
      assert.equal(server.type, 'https');
      assert.ok(net.isIP(server.server), `${server.tag} must use IP literal`);
      assert.equal(server.tls.enabled, true);
      assert.ok(server.tls.server_name);
      assert.notEqual(server.detour, 'Direct');
      assert.notEqual(server.detour, 'direct');
    }

    // DNS cache, optimistic caching, log level, TUN tuning, cache_file, urltest idle_timeout, and staggered rule_set intervals
    assert.equal(config.dns.cache_capacity, 1024);
    assert.deepEqual(config.dns.optimistic, { enabled: true, timeout: '10m' });
    assert.equal(config.log.level, 'warn');
    const tunInbound = config.inbounds.find((ib) => ib.type === 'tun');
    assert.equal(tunInbound?.mtu, 1500);
    assert.equal(tunInbound?.udp_timeout, '2m');
    assert.deepEqual(config.experimental.cache_file, { enabled: true, store_fakeip: false });
    const urltests = config.outbounds.filter((o) => o.type === 'urltest');
    assert.ok(
      urltests.length > 0 &&
        urltests.every(
          (o) =>
            o.url === 'https://cp.cloudflare.com/generate_204' &&
            o.interval === '5m' &&
            o.tolerance === 80 &&
            o.idle_timeout === '15m',
        ),
    );
    const remoteRuleSets = config.route.rule_set.filter((rs) => rs.type === 'remote');
    const intervals = remoteRuleSets.map((rs) => rs.update_interval);
    assert.equal(new Set(intervals).size, intervals.length);
    const rsMap = new Map(remoteRuleSets.map((rs) => [rs.tag, rs]));
    assert.equal(rsMap.get('cn')?.update_interval, '24h10m');
    assert.equal(rsMap.get('geolocation-!cn')?.update_interval, '24h20m');
    assert.equal(rsMap.get('geolocation-cn')?.update_interval, '24h30m');
    assert.equal(rsMap.get('cn_ip')?.update_interval, '24h40m');
    assert.equal(rsMap.get('apple')?.update_interval, '24h50m');
    assert.equal(rsMap.get('category-ads-all')?.update_interval, '25h');
    const directMap = new Map(config.outbounds.filter((o) => o.type === 'direct').map((o) => [o.tag, o]));
    assert.equal(directMap.get('🇨🇳 Direct | Dual-Stack')?.fallback_delay, undefined);
    assert.equal(directMap.get('🇨🇳 Direct | IPv4 Prefer')?.fallback_delay, '150ms');
    assert.equal(directMap.get('🇨🇳 Direct | IPv6 Prefer')?.fallback_delay, '150ms');
    assert.equal(directMap.get('🇨🇳 Direct | IPv4 Only')?.fallback_delay, undefined);
    assert.equal(directMap.get('🇨🇳 Direct | IPv6 Only')?.fallback_delay, undefined);

    // DNS phase ordering: Phase A -> Phase B -> shared Fake-IP/HTTPS catch-all -> Phase C -> Phase D
    const dnsRules = config.dns.rules;
    const idxPrivate = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('private'));
    const idxAppleBulkFakeip = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.server === 'dns_fakeip' &&
        r.rules.some((sub) => sub.rule_set?.includes('direct_bulk') && !sub.invert) &&
        r.rules.some(
          (sub) =>
            sub.invert &&
            sub.rule_set?.includes('fakeip_filter') &&
            sub.rule_set?.includes('apple_siri_domains') &&
            sub.rule_set?.includes('apple_siri_regex'),
        ),
    );
    const idxAppleBulkHttps = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.action === 'predefined' &&
        r.rcode === 'NOERROR' &&
        r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
        r.rules.some((sub) => sub.rule_set?.includes('direct_bulk') && !sub.invert) &&
        r.rules.some(
          (sub) =>
            sub.invert &&
            sub.rule_set?.includes('fakeip_filter') &&
            sub.rule_set?.includes('apple_siri_domains') &&
            sub.rule_set?.includes('apple_siri_regex'),
        ),
    );
    const idxAppleBulkDoH = findDnsRuleIndex(
      dnsRules,
      (r) => r.rule_set?.includes('direct_bulk') && r.server === 'dns_cn',
    );
    const idxSiri = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('apple_siri_domains'));
    const idxAds = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('category-ads-all'));
    const idxDomesticPrefixFakeip = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.server === 'dns_fakeip' &&
        r.rules.some((sub) => sub.rule_set?.includes('microsoft_cn') && !sub.invert),
    );
    const idxDomesticPrefixDoH = findDnsRuleIndex(
      dnsRules,
      (r) => r.rule_set?.includes('microsoft_cn') && r.server === 'dns_cn',
    );
    const idxPhaseBFakeip = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.server === 'dns_fakeip' &&
        r.rules.some((sub) => sub.rule_set?.includes('ai') && !sub.invert),
    );
    const idxPhaseBHttps = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.action === 'predefined' &&
        r.rcode === 'NOERROR' &&
        r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
        r.rules.some((sub) => sub.rule_set?.includes('ai') && !sub.invert) &&
        r.rules.some(
          (sub) =>
            sub.invert &&
            sub.rule_set?.includes('fakeip_filter') &&
            !sub.rule_set.includes('apple_siri_domains') &&
            !sub.rule_set.includes('apple_siri_regex'),
        ),
    );
    for (const bulkSet of ['direct_bulk']) {
      const bulkFakeip = findDnsRuleIndex(
        dnsRules,
        (r) =>
          r.type === 'logical' &&
          r.server === 'dns_fakeip' &&
          r.rules.some((sub) => sub.rule_set?.includes(bulkSet) && !sub.invert),
      );
      const bulkHttps = findDnsRuleIndex(
        dnsRules,
        (r) =>
          r.type === 'logical' &&
          r.action === 'predefined' &&
          r.rcode === 'NOERROR' &&
          r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
          r.rules.some((sub) => sub.rule_set?.includes(bulkSet) && !sub.invert),
      );
      const bulkDoH = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes(bulkSet) && r.server === 'dns_cn');
      assert.ok(bulkFakeip < bulkHttps && bulkHttps < bulkDoH && bulkDoH < idxAds && bulkDoH < idxDomesticPrefixFakeip);
    }
    assert.ok(
      dnsRules.some(
        (r) =>
          r.type === 'logical' &&
          r.server === 'dns_fakeip' &&
          r.rules.some((sub) => sub.rule_set?.includes('microsoft') && sub.rule_set?.includes('telegram')),
      ),
    );
    assert.ok(
      dnsRules.some(
        (r) =>
          r.type === 'logical' &&
          r.action === 'predefined' &&
          r.rcode === 'NOERROR' &&
          r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
          r.rules.some((sub) => sub.rule_set?.includes('line') && sub.rule_set?.includes('netflix')),
      ),
    );
    const idxAiNonA = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('ai') && r.server === 'dns_ai');
    const idxAppleNonBulk = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('apple') && r.server === 'dns_siri');
    const idxCatchAllFakeip = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.server === 'dns_fakeip' &&
        !r.rules.some((sub) => (sub.rule_set && !sub.invert) || sub.type === 'logical'),
    );
    const idxCatchAllHttps = findDnsRuleIndex(
      dnsRules,
      (r) =>
        r.type === 'logical' &&
        r.action === 'predefined' &&
        r.rcode === 'NOERROR' &&
        r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
        !r.rules.some((sub) => (sub.rule_set && !sub.invert) || sub.type === 'logical') &&
        r.rules.some(
          (sub) =>
            sub.invert &&
            sub.rule_set?.includes('fakeip_filter') &&
            !sub.rule_set.includes('apple_siri_domains') &&
            !sub.rule_set.includes('apple_siri_regex'),
        ),
    );
    const idxGeoCn = findDnsRuleIndex(dnsRules, (r) => r.rule_set?.includes('geolocation-cn'));
    const idxDomesticCn = findDnsRuleIndex(
      dnsRules,
      (r) => r.type === 'logical' && r.server === 'dns_cn' && r.rules.some((sub) => sub.rule_set?.includes('cn')),
    );
    const idxPhaseDDoH = findDnsRuleIndex(
      dnsRules,
      (r) => r.rule_set?.includes('geolocation-!cn') && r.server === 'dns_proxy',
    );
    assert.ok(idxPrivate >= 0 && idxPrivate < idxAppleBulkFakeip);
    assert.ok(
      idxAppleBulkFakeip < idxAppleBulkHttps && idxAppleBulkHttps < idxAppleBulkDoH && idxAppleBulkDoH < idxSiri,
    );
    assert.ok(
      !dnsRules.some(
        (r) =>
          r.type === 'logical' &&
          r.server === 'dns_fakeip' &&
          r.rules.some((sub) => sub.rule_set?.includes('apple_siri_domains') && !sub.invert),
      ),
    );
    assert.ok(idxSiri < idxAds);
    assert.ok(idxAds < idxDomesticPrefixFakeip && idxDomesticPrefixFakeip < idxDomesticPrefixDoH);
    assert.ok(idxDomesticPrefixDoH < idxPhaseBFakeip);
    assert.ok(idxPhaseBFakeip < idxPhaseBHttps);
    assert.ok(idxPhaseBHttps < idxAiNonA);
    assert.ok(idxAiNonA < idxAppleNonBulk);
    assert.ok(idxAppleNonBulk < idxCatchAllFakeip);
    assert.ok(idxCatchAllFakeip < idxCatchAllHttps);
    assert.ok(idxCatchAllHttps < idxGeoCn);
    assert.ok(idxGeoCn < idxDomesticCn);
    assert.ok(idxDomesticCn < idxPhaseDDoH);

    // Route priority order
    const routeRules = config.route.rules;
    const rHijack53 = findRouteRuleIndex(routeRules, (r) => r.port === 53 && r.action === 'hijack-dns');
    const rReject853 = findRouteRuleIndex(routeRules, (r) => r.port === 853 && r.action === 'reject');
    const rSniff = findRouteRuleIndex(routeRules, (r) => r.action === 'sniff');
    const rHijackProtoDns = findRouteRuleIndex(routeRules, (r) => r.protocol === 'dns' && r.action === 'hijack-dns');
    const rAppleBulk = findRouteRuleIndex(routeRules, (r) => r.rule_set?.includes('direct_bulk'));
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
    assert.equal(rHijack53, 0);
    assert.equal(rReject853, 1);
    assert.equal(rSniff, 2);
    assert.deepEqual(routeRules[rSniff], {
      action: 'sniff',
      sniffer: ['http', 'tls', 'quic', 'dns'],
      timeout: '100ms',
    });
    assert.equal(rHijackProtoDns, 3);
    assert.ok(rHijackProtoDns < rAppleBulk && rAppleBulk < rAdBlock && rAdBlock < rAi);
    assert.ok(rAi < rAppleGen && rAppleGen < rDomesticCdn && rDomesticCdn < rGeoCn);
    assert.ok(rGeoCn < rForeign && rForeign < rAppleIp && rAppleIp < rMccIp && rMccIp < rCnIp);
  }

  // When Apple Intelligence is disabled, post-Phase-A rules still keep apple_siri_domains out of Fake-IP.
  const noSiriConfig = buildSingboxTemplate({ settings: { options: { 'Apple Intelligence': false } } });
  const noSiriCatchAllFakeip = noSiriConfig.dns.rules.find(
    (r) => r.type === 'logical' && r.server === 'dns_fakeip' && !r.rules.some((sub) => sub.rule_set && !sub.invert),
  );
  const noSiriCatchAllHttps = noSiriConfig.dns.rules.find(
    (r) =>
      r.type === 'logical' &&
      r.action === 'predefined' &&
      r.rcode === 'NOERROR' &&
      r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
      !r.rules.some((sub) => sub.rule_set && !sub.invert),
  );
  for (const rule of [noSiriCatchAllFakeip, noSiriCatchAllHttps]) {
    const inv = rule?.rules.find((sub) => sub.invert);
    assert.ok(inv?.rule_set?.includes('fakeip_filter') && inv.rule_set.includes('apple_siri_domains'));
    assert.ok(!inv.rule_set.includes('apple_siri_regex'));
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

  const config = singboxNodes.injectSingboxNodes(template, sampleNodes);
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

  // Auto (ex CN,HK) excludes HK while retaining Taiwan
  const auto = config.outbounds.find((o) => o.tag === 'Auto (ex CN,HK)');
  assert.ok(!auto.outbounds.includes('🇭🇰 H\u200BK 01 专线'));
  assert.ok(auto.outbounds.includes('🇹🇼 台北 01 0.5x'));
  assert.ok(auto.outbounds.includes('🇺🇸 US 01 洛杉矶 家宽'));

  // Rate & Residential groups populated; unused country groups pruned; 1-node regions omit *-Auto
  assert.ok(tags.has('Low Rate'));
  assert.ok(tags.has('High Rate'));
  assert.ok(tags.has('Residential'));
  assert.ok(tags.has('Other'));
  assert.ok(!tags.has('🇸🇬 Singapore'));
  assert.ok(!tags.has('🇺🇸 United States-Auto'));
  assert.equal(config.outbounds.find((o) => o.tag === '🇺🇸 United States')?.default, '🇺🇸 US 01 洛杉矶 家宽');
});

test('injectSingboxNodes omits *-Auto for single-node regions and keeps it with 15m idle_timeout for multi-node regions', () => {
  const nodes = [
    { tag: 'US 01', type: 'shadowsocks', server: '192.0.2.1', server_port: 443 },
    { tag: 'US 02', type: 'shadowsocks', server: '192.0.2.2', server_port: 443 },
    { tag: 'JP 01', type: 'shadowsocks', server: '192.0.2.3', server_port: 443 },
  ];
  const config = singboxNodes.injectSingboxNodes(buildSingboxTemplate(), nodes);
  validateSingboxConfig(config, { strictDns: true });

  const usGroup = config.outbounds.find((o) => o.tag === '🇺🇸 United States');
  const usAuto = config.outbounds.find((o) => o.tag === '🇺🇸 United States-Auto');
  assert.ok(usGroup && usAuto);
  assert.equal(usGroup.default, '🇺🇸 United States-Auto');
  assert.equal(usAuto.type, 'urltest');
  assert.equal(usAuto.idle_timeout, '15m');

  const jpGroup = config.outbounds.find((o) => o.tag === '🇯🇵 Japan');
  assert.ok(jpGroup);
  assert.equal(jpGroup.default, '🇯🇵 JP 01');
  assert.ok(!config.outbounds.some((o) => o.tag === '🇯🇵 Japan-Auto'));
});

test('traffic announcements with region codes do not displace a real UK node', () => {
  const nodes = ['GB London 01', 'GB Remaining：100 GB', 'UK Traffic: 20 GB', 'GB Expire: 2027-01-01'].map((tag) => ({
    tag,
    type: 'shadowsocks',
    server: '192.0.2.10',
    server_port: 443,
  }));
  const config = singboxNodes.injectSingboxNodes(buildSingboxTemplate(), nodes);
  const uk = config.outbounds.find((outbound) => outbound.tag === '🇬🇧 United Kingdom');
  assert.ok(config.outbounds.some((outbound) => outbound.tag === '🇬🇧 GB London 01'));
  assert.ok(uk.outbounds.includes('🇬🇧 GB London 01'));
  assert.ok(!config.outbounds.some((outbound) => /Remaining|Traffic|Expire/i.test(outbound.tag)));
  assert.ok(!uk.outbounds.some((tag) => /Remaining|Traffic|Expire/i.test(tag)));
});

test('injectSingboxNodes keeps service groups active with Proxy-Auto and all regions on HK-only subscription', () => {
  const template = buildSingboxTemplate();
  const hkOnly = [{ tag: 'HK 01', type: 'shadowsocks', server: '192.0.2.10', server_port: 443 }];
  const config = singboxNodes.injectSingboxNodes(template, hkOnly);
  validateSingboxConfig(config, { strictDns: true });

  const tags = new Set(config.outbounds.map((o) => o.tag));
  assert.ok(!tags.has('Auto (ex CN,HK)'));
  assert.ok(tags.has('Proxy-Auto'));
  for (const name of ['Siri AI', 'Google', 'AI', 'TikTok', 'Meta']) {
    const group = config.outbounds.find((o) => o.tag === name);
    assert.ok(group, `${name} should stay active with Proxy-Auto and HK region`);
    assert.equal(group.default, 'Proxy-Auto');
    assert.ok(group.outbounds.includes('🇭🇰 Hong Kong'));
    assert.ok(!group.outbounds.includes('Proxy'));
  }

  // dns_default and dns_default_quad9 fall back to Proxy when Auto is empty
  const defaultDns = config.dns.servers.filter((s) => s.tag.startsWith('dns_default'));
  assert.equal(defaultDns.length, 2);
  for (const server of defaultDns) assert.equal(server.detour, 'Proxy');

  // Siri and service DNS rules continue routing through their selectors
  assert.ok(config.dns.servers.some((s) => s.tag.startsWith('dns_siri')));
  assert.ok(config.dns.servers.some((s) => s.tag.startsWith('dns_ai')));
  const siriDnsRule = config.dns.rules.find((r) => r.rule_set?.includes('apple_siri_domains'));
  assert.ok(siriDnsRule.server?.startsWith('dns_siri'));

  const phaseBFakeipRuleSets = new Set(
    config.dns.rules
      .filter(
        (r) => r.type === 'logical' && r.server === 'dns_fakeip' && r.rules.some((sub) => sub.rule_set && !sub.invert),
      )
      .flatMap((r) => r.rules.find((sub) => sub.rule_set && !sub.invert).rule_set),
  );
  const phaseBHttpsRuleSets = new Set(
    config.dns.rules
      .filter(
        (r) =>
          r.type === 'logical' &&
          r.action === 'predefined' &&
          r.rcode === 'NOERROR' &&
          r.rules.some((sub) => sub.query_type?.includes('HTTPS') && sub.query_type?.includes('SVCB')) &&
          r.rules.some((sub) => sub.rule_set && !sub.invert),
      )
      .flatMap((r) => r.rules.find((sub) => sub.rule_set && !sub.invert).rule_set),
  );
  for (const activeSet of ['apple_icloud_content', 'apple', 'ai', 'google', 'tiktok', 'meta']) {
    assert.ok(phaseBFakeipRuleSets.has(activeSet), `${activeSet} must stay in Phase B fakeip when active`);
    assert.ok(phaseBHttpsRuleSets.has(activeSet), `${activeSet} must stay in Phase B HTTPS/SVCB NOERROR when active`);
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
    dnsForeign: 'quad9',
  });
  validateSingboxConfig(config, { strictDns: true });

  const mixed = config.inbounds.find((ib) => ib.type === 'mixed');
  assert.equal(mixed.listen_port, 7890);
  assert.equal(config.dns.servers.find((s) => s.tag === 'dns_cn').server, '1.12.12.12');
  assert.ok(!config.dns.servers.some((s) => s.tag === 'dns_cn_ali' || s.tag === 'dns_cn_tencent'));
  assert.equal(config.dns.servers.find((s) => s.tag === 'dns_default').server, '9.9.9.9');
  assert.ok(!config.dns.servers.some((s) => s.tag === 'dns_default_cloudflare' || s.tag === 'dns_default_quad9'));
  assert.ok(!config.dns.rules.some((r) => r.action === 'evaluate'));
  const relay = config.outbounds.find((o) => o.tag === 'Chain Relay');
  const proxyAuto = config.outbounds.find((o) => o.tag === 'Proxy-Auto');
  assert.ok(config.outbounds.some((o) => o.tag === 'Chain Exit'));
  assert.ok(relay);
  assert.ok(proxyAuto);
  assert.deepEqual(relay.outbounds, ['Proxy-Auto', '🇭🇰 Hong Kong']);
  assert.deepEqual(proxyAuto.outbounds, ['🇭🇰 HK Relay']);
  const outboundTags = config.outbounds.map((o) => o.tag);
  assert.equal(outboundTags.indexOf('Chain Exit'), outboundTags.indexOf('Chain Relay') + 1);
  const exitNode = config.outbounds.find((o) => o.tag === '🇺🇸 US Exit');
  assert.equal(exitNode.detour, 'Chain Relay');

  // Override dual-DoH provider order on single-provider template (1 -> 2 direction)
  const singleTemplate = buildSingboxTemplate({ dnsCn: ['ali'], dnsForeign: ['cloudflare'] });
  const dualFromSingle = singboxNodes.injectSingboxNodes(
    singleTemplate,
    [{ tag: 'US 01', type: 'shadowsocks', server: '192.0.2.20', server_port: 443 }],
    { dnsCn: ['tencent', 'ali'], dnsForeign: ['quad9', 'cloudflare'] },
  );
  validateSingboxConfig(dualFromSingle, { strictDns: true });
  assert.equal(dualFromSingle.dns.servers.find((s) => s.tag === 'dns_cn').server, '1.12.12.12');
  assert.equal(dualFromSingle.dns.servers.find((s) => s.tag === 'dns_cn_ali').server, '223.5.5.5');
  assert.equal(dualFromSingle.dns.servers.find((s) => s.tag === 'dns_default').server, '9.9.9.9');
  assert.equal(dualFromSingle.dns.servers.find((s) => s.tag === 'dns_default_cloudflare').server, '1.1.1.1');

  // Override ipv6=false, blockProxyQuic=true, directDomestic=false, preferIpv4Nodes=true
  const overridden = singboxNodes.injectSingboxNodes(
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
  assert.equal(overridden.outbounds.find((o) => o.tag === '🇺🇸 US 01').fallback_delay, '150ms');
  const quicRuleIndex = overridden.route.rules.findIndex(
    (r) => r.type === 'logical' && r.action === 'reject' && r.rules.some((sub) => sub.network === 'udp'),
  );
  const sniffIndex = overridden.route.rules.findIndex((r) => r.action === 'sniff');
  const hijackDnsIndex = overridden.route.rules.findIndex((r) => r.protocol === 'dns' && r.action === 'hijack-dns');
  assert.ok(sniffIndex >= 0 && hijackDnsIndex > sniffIndex && quicRuleIndex > hijackDnsIndex);
  const quicRule = overridden.route.rules[quicRuleIndex];
  assert.ok(quicRule.rules.some((sub) => Array.isArray(sub.rule_set) && sub.invert === true));
  assert.ok(!quicRule.rules.some((sub) => sub.mode === 'or'));
  assert.ok(!overridden.route.rule_set.some((rs) => rs.tag === 'cn'));
  assert.ok(!overridden.route.rules.some((r) => r.rule_set?.includes('geolocation-cn')));
  assert.ok(overridden.dns.rules.some((r) => r.rule_set?.includes('geolocation-cn')));
  const droppedDomesticPrefix = new Set([
    'synology',
    'nvidia_cn',
    'microsoft_cn',
    'domestic_custom_domains',
    'domestic_media_custom',
  ]);
  const ruleReferencesSet = (rule, setNames) =>
    (Array.isArray(rule.rule_set) && rule.rule_set.some((s) => setNames.has(s))) ||
    (Array.isArray(rule.rules) && rule.rules.some((sub) => ruleReferencesSet(sub, setNames)));
  assert.ok(!overridden.dns.rules.some((r) => ruleReferencesSet(r, droppedDomesticPrefix)));
  assert.ok(
    !overridden.route.rule_set.some((rs) =>
      ['synology', 'nvidia_cn', 'domestic_custom_domains', 'domestic_media_custom'].includes(rs.tag),
    ),
  );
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
        'min-idle-session': 0,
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

  assert.throws(() => buildSingbox({ subscription: clashSub }), /无法转换/);
  clashSub.proxies.pop();
  const { config, skipped } = buildSingbox({ subscription: clashSub });
  assert.equal(skipped.length, 0);
  validateSingboxConfig(config, { strictDns: true });

  // Airport DNS/rules must never leak into output
  assert.ok(!config.route.rules.some((r) => r.domain?.includes('evil.test')));
  assert.ok(config.dns.servers.every((s) => s.server !== '114.114.114.114'));

  // dialer-proxy -> detour repaired to normalized tag
  const anyTlsNode = config.outbounds.find((o) => o.tag === '🇯🇵 JP AnyTLS');
  assert.equal(anyTlsNode.detour, '🇭🇰 HK SS');
  assert.equal(anyTlsNode.min_idle_session, undefined);

  const anyTlsBase = { name: 'AnyTLS Opt', type: 'anytls', server: '192.0.2.56', port: 443, password: 'apw' };
  const anyTlsPos = convertClashSubscription({ proxies: [{ ...anyTlsBase, 'min-idle-session': 2 }] });
  assert.equal(anyTlsPos.outbounds[0].min_idle_session, 2);
  const anyTlsStrZero = convertClashSubscription({ proxies: [{ ...anyTlsBase, 'min-idle-session': '0' }] });
  assert.equal(anyTlsStrZero.outbounds[0].min_idle_session, undefined);
  assert.equal(anyTlsStrZero.skipped.length, 0);
  const anyTlsNeg = convertClashSubscription(
    { proxies: [{ ...anyTlsBase, 'min-idle-session': -1 }] },
    { allowEmpty: true },
  );
  assert.equal(anyTlsNeg.outbounds.length, 0);
  assert.match(anyTlsNeg.skipped[0], /invalid min-idle-session "-1"/);
  const anyTlsBool = convertClashSubscription(
    { proxies: [{ ...anyTlsBase, 'min-idle-session': false }] },
    { allowEmpty: true },
  );
  assert.equal(anyTlsBool.outbounds.length, 0);
  assert.match(anyTlsBool.skipped[0], /invalid min-idle-session "false"/);

  // CLI end-to-end test: YAML subscription -> JSON in .local/tmp
  const tempRoot = require('../tools/platform-paths').temp;
  fs.mkdirSync(tempRoot, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(tempRoot, 'clash-cli-'));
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
        override_address: '192.0.2.44',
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
  assert.equal(config.log.level, 'warn');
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

test('Clash conversion preserves protocol duration units and rejects unusable ranges and multiplex settings', () => {
  const proxy = { name: 'fixture', server: '192.0.2.12', port: 443, password: 'test' };
  const hy2 = { ...proxy, type: 'hysteria2' };
  for (const interval of [30, '30s']) {
    assert.equal(
      convertClashProxy({ ...hy2, ports: '8000-8002', 'hop-interval': interval }).outbound.hop_interval,
      '30s',
    );
  }
  for (const ports of ['8000,bad', '2-1', '1-65536', '0'])
    assert.match(convertClashProxy({ ...hy2, ports }).skipped, /port range/);
  const { outbound } = convertClashProxy({
    ...proxy,
    type: 'tuic',
    uuid: '00000000-0000-0000-0000-000000000001',
    'heartbeat-interval': 1500,
  });
  assert.equal(outbound.heartbeat, '1500ms');
  assert.match(convertClashProxy({ ...proxy, type: 'http', smux: { enabled: true } }).skipped, /smux/);

  // Non-node DNS adapter is silently skipped like direct/reject/rematch
  assert.deepEqual(convertClashProxy({ name: 'Built-in DNS', type: 'dns' }), { skipped: null });

  // Hysteria2 slash-separated ports, omitted port, hop-interval range -> hop_interval + hop_interval_max
  const hy2Hop = convertClashProxy({
    name: 'hy2-hop',
    type: 'hysteria2',
    server: '192.0.2.12',
    ports: '443/10000-10010,20000',
    'hop-interval': '15-30',
    password: 'test',
  }).outbound;
  assert.deepEqual(hy2Hop.server_ports, ['443:443', '10000:10010', '20000:20000']);
  assert.equal(hy2Hop.server_port, undefined);
  assert.equal(hy2Hop.hop_interval, '15s');
  assert.equal(hy2Hop.hop_interval_max, '30s');
  assert.match(convertClashProxy({ ...hy2, 'hop-interval': '30-15' }).skipped, /hop-interval/);
  assert.match(convertClashProxy({ ...hy2, obfs: 'salamander' }).skipped, /obfs-password/);
  assert.match(convertClashProxy({ ...hy2, obfs: 'custom', 'obfs-password': 'pw' }).skipped, /obfs/);
  assert.match(convertClashProxy({ ...hy2, up: 'fast' }).skipped, /bandwidth/);

  // Hysteria v1 requires valid up and down bandwidth
  assert.match(convertClashProxy({ ...proxy, type: 'hysteria' }).skipped, /bandwidth/);
  const hy1 = convertClashProxy({ ...proxy, type: 'hysteria', up: '50 Mbps', down: '200 Mbps' }).outbound;
  assert.equal(hy1.up_mbps, 50);
  assert.equal(hy1.down_mbps, 200);

  // client-fingerprint: none disables uTLS without emitting invalid fingerprint "none"
  const trojanNoUtls = convertClashProxy({ ...proxy, type: 'trojan', 'client-fingerprint': 'none' }).outbound;
  assert.equal(trojanNoUtls.tls.utls, undefined);
  assert.match(convertClashProxy({ ...proxy, type: 'trojan', 'client-fingerprint': 'unknown-fp' }).skipped, /uTLS/);

  // Reality short-id rejects odd-length, non-hex, and >8-byte strings (prevents sing-box panic)
  const vlessBase = {
    ...proxy,
    type: 'vless',
    uuid: '00000000-0000-0000-0000-000000000001',
    tls: true,
    'reality-opts': { 'public-key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' },
  };
  for (const badShortId of ['a', 'zzzz', '0123456789abcdef01']) {
    assert.match(
      convertClashProxy({ ...vlessBase, 'reality-opts': { ...vlessBase['reality-opts'], 'short-id': badShortId } })
        .skipped,
      /short-id/,
    );
  }
  assert.match(convertClashProxy({ ...vlessBase, 'client-fingerprint': 'none' }).skipped, /uTLS/);

  // Protocol enum, plugin-opts object, and httpupgrade Host header deduplication checks
  assert.match(convertClashProxy({ ...vlessBase, flow: 'xtls-rprx-vision-udp443' }).skipped, /flow/);
  assert.match(convertClashProxy({ ...vlessBase, 'packet-encoding': 'invalid' }).skipped, /packet-encoding/);
  assert.match(
    convertClashProxy({ ...proxy, type: 'vmess', uuid: vlessBase.uuid, cipher: 'aes-128-ctr' }).skipped,
    /cipher/,
  );
  assert.match(
    convertClashProxy({ ...proxy, type: 'tuic', uuid: vlessBase.uuid, 'congestion-controller': 'invalid' }).skipped,
    /congestion-controller/,
  );
  assert.match(
    convertClashProxy({ ...proxy, type: 'tuic', uuid: vlessBase.uuid, 'udp-relay-mode': 'invalid' }).skipped,
    /udp-relay-mode/,
  );
  assert.match(
    convertClashProxy({ ...proxy, type: 'vmess', uuid: vlessBase.uuid, smux: { enabled: true, protocol: 'bad' } })
      .skipped,
    /smux protocol/,
  );
  assert.match(
    convertClashProxy({
      ...proxy,
      type: 'ss',
      cipher: 'aes-128-gcm',
      plugin: 'v2ray-plugin',
      'plugin-opts': { mode: 'websocket', headers: { Host: 'a.test' } },
    }).skipped,
    /plugin-opts/,
  );
  const hu = convertClashProxy({
    ...proxy,
    type: 'vless',
    uuid: vlessBase.uuid,
    tls: true,
    network: 'httpupgrade',
    'httpupgrade-opts': { path: '/hu', headers: { Host: 'a.test', 'X-Foo': 'bar' } },
  }).outbound;
  assert.equal(hu.transport.host, 'a.test');
  assert.deepEqual(hu.transport.headers, { 'X-Foo': 'bar' });

  // ech-opts, fingerprint (uTLS vs cert SHA-256), mport, disable-sni, xudp, VLESS encryption, VMess padding
  const echConverted = convertClashProxy({
    ...proxy,
    type: 'trojan',
    fingerprint: 'chrome',
    'disable-sni': true,
    'ech-opts': { enable: true, config: 'AEX+DQBB', 'query-server-name': 'cloudflare-ech.com' },
  }).outbound;
  assert.equal(echConverted.tls.disable_sni, true);
  assert.equal(echConverted.tls.utls.fingerprint, 'chrome');
  assert.deepEqual(echConverted.tls.ech, {
    enabled: true,
    query_server_name: 'cloudflare-ech.com',
    config: ['-----BEGIN ECH CONFIGS-----\nAEX+DQBB\n-----END ECH CONFIGS-----'],
  });

  const pemConfig = '-----BEGIN ECH CONFIGS-----\nAEX+DQBB\n-----END ECH CONFIGS-----';
  assert.deepEqual(
    convertClashProxy({ ...proxy, type: 'trojan', 'ech-opts': { enable: true, config: [pemConfig] } }).outbound.tls.ech
      .config,
    [pemConfig],
  );
  assert.equal(
    convertClashProxy({
      ...proxy,
      type: 'vmess',
      uuid: vlessBase.uuid,
      tls: false,
      'ech-opts': { enable: false },
      fingerprint: '',
      xudp: true,
      'global-padding': true,
      'authenticated-length': true,
    }).outbound.tls,
    undefined,
  );
  const vmessPadded = convertClashProxy({
    ...proxy,
    type: 'vmess',
    uuid: vlessBase.uuid,
    xudp: true,
    'global-padding': true,
    'authenticated-length': true,
  }).outbound;
  assert.equal(vmessPadded.packet_encoding, 'xudp');
  assert.equal(vmessPadded.global_padding, true);
  assert.equal(vmessPadded.authenticated_length, true);
  assert.equal(convertClashProxy({ ...vlessBase, encryption: 'none', xudp: true }).outbound.packet_encoding, 'xudp');
  assert.match(convertClashProxy({ ...vlessBase, encryption: 'mlkem768' }).skipped, /encryption/);
  assert.match(convertClashProxy({ ...proxy, type: 'trojan', fingerprint: 'a'.repeat(64) }).skipped, /SHA-256/);

  const hy2Mport = convertClashProxy({
    name: 'hy2-mport',
    type: 'hysteria2',
    server: '192.0.2.12',
    mport: '20000-20010',
    password: 'test',
  }).outbound;
  assert.deepEqual(hy2Mport.server_ports, ['20000:20010']);
  assert.equal(hy2Mport.server_port, undefined);

  const hy1Mport = convertClashProxy({
    name: 'hy1-mport',
    type: 'hysteria',
    server: '192.0.2.12',
    mport: '30000-30010',
    up: '50 Mbps',
    down: '100 Mbps',
  }).outbound;
  assert.deepEqual(hy1Mport.server_ports, ['30000:30010']);

  // validateSingboxConfig rejects deprecated/removed 1.13/1.14/1.15 fields
  const deprecatedTpl = buildSingboxTemplate();
  deprecatedTpl.inbounds[0].stack = 'mixed';
  assert.throws(() => validateSingboxConfig(deprecatedTpl), /stack/);
});

test('injectSingboxNodes auto-rejects proxy UDP/443 when outbounds lack UDP support', () => {
  const isQuicReject = (r) =>
    r.type === 'logical' &&
    r.mode === 'and' &&
    r.action === 'reject' &&
    Array.isArray(r.rules) &&
    r.rules.some((sub) => sub.network === 'udp') &&
    r.rules.some((sub) => sub.port === 443);

  // 1. All-UDP subscription: no UDP/443 reject rules when Block Proxy QUIC is false.
  const udpCapable = buildSingbox({
    subscription: {
      proxies: [
        { name: 'HK 01', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
        { name: 'US 01', type: 'ss', server: '192.0.2.11', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      ],
    },
  }).config;
  assert.ok(!udpCapable.route.rules.some(isQuicReject));

  // 2. All non-UDP subscription: emits global proxy UDP/443 reject after protocol=dns hijack, exempting cn & bulk-direct.
  const allTcp = buildSingbox({
    subscription: {
      proxies: [
        {
          name: 'HK TCP',
          type: 'ss',
          server: '192.0.2.10',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
          udp: false,
        },
        { name: 'US HTTP', type: 'http', server: '192.0.2.11', port: 8080 },
      ],
    },
  }).config;
  validateSingboxConfig(allTcp, { strictDns: true });
  const globalRejectIdx = allTcp.route.rules.findIndex(
    (r) => isQuicReject(r) && r.rules.some((sub) => sub.type === 'logical' && sub.mode === 'or' && sub.invert === true),
  );
  const protoDnsIdx = allTcp.route.rules.findIndex((r) => r.protocol === 'dns' && r.action === 'hijack-dns');
  assert.ok(protoDnsIdx >= 0 && globalRejectIdx === protoDnsIdx + 1);
  const orExempt = allTcp.route.rules[globalRejectIdx].rules.find((sub) => sub.mode === 'or' && sub.invert === true);
  const exemptSets = new Set(orExempt.rules.find((sub) => Array.isArray(sub.rule_set)).rule_set);
  assert.ok(exemptSets.has('direct_bulk') && exemptSets.has('geolocation-cn'));
  assert.ok(
    orExempt.rules.some((sub) => sub.mode === 'and' && sub.rules.some((r) => r.rule_set?.includes('cn'))),
    'must exempt exact domestic_cn diff',
  );

  // 3. Mixed subscription (HK UDP, US TCP-only): no global all-TCP reject rule is added;
  //    default-TCP-only selectors (AI/YouTube) get per-rule UDP/443 reject while Proxy-Auto-backed Emby stays open.
  const mixedUdp = buildSingbox({
    subscription: {
      proxies: [
        { name: 'HK UDP', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
        {
          name: 'US TCP',
          type: 'ss',
          server: '192.0.2.11',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
          udp: false,
        },
      ],
    },
  }).config;
  validateSingboxConfig(mixedUdp, { strictDns: true });
  assert.ok(
    !mixedUdp.route.rules.some(
      (r) =>
        isQuicReject(r) && r.rules.some((sub) => sub.type === 'logical' && sub.mode === 'or' && sub.invert === true),
    ),
  );
  const aiIdx = mixedUdp.route.rules.findIndex((r) => r.outbound === 'AI' && r.rule_set?.includes('ai'));
  assert.ok(aiIdx > 0);
  assert.ok(isQuicReject(mixedUdp.route.rules[aiIdx - 1]));
  const ytIdx = mixedUdp.route.rules.findIndex((r) => r.outbound === 'YouTube');
  assert.ok(isQuicReject(mixedUdp.route.rules[ytIdx - 1]));
  const embyIdx = mixedUdp.route.rules.findIndex((r) => r.outbound === 'Emby');
  assert.ok(embyIdx > 0 && !isQuicReject(mixedUdp.route.rules[embyIdx - 1]));
  const finIdx = mixedUdp.route.rules.findIndex((r) => r.outbound === 'Finance/KYC');
  assert.ok(finIdx > 0 && isQuicReject(mixedUdp.route.rules[finIdx - 1]));
});

test('sing-box custom WireGuard conversion, Chain Proxy defaults, and endpoint cycle rejection', () => {
  const keyUs = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';

  // Clash wireguard conversion + validateSingboxConfig cycle rejection
  const wgRes = convertClashProxy({
    name: 'Custom WG',
    type: 'wireguard',
    server: '198.51.100.20',
    port: 2408,
    ip: '172.16.0.9',
    'private-key': keyUs,
    'public-key': 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
    reserved: [1, 2, 3],
    'dialer-proxy': 'US 01',
  });
  assert.equal(wgRes.endpoint.type, 'wireguard');
  assert.equal(wgRes.endpoint.detour, 'US 01');

  // Chain Proxy exposes Chain Exit and Proxy-Auto to every policy group, including Siri AI
  const chainTemplate = buildSingboxTemplate({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [{ name: 'US Landing', type: 'socks5', server: '198.51.100.10', port: 1080 }],
    },
  });
  const chainDefaults = {
    'Siri AI': 'Proxy-Auto',
    AI: 'Chain Exit',
    Google: 'Proxy-Auto',
    Meta: 'Chain Exit',
    TikTok: 'Proxy-Auto',
    YouTube: 'Chain Exit',
    'Apple Services': 'Proxy-Auto',
    'Direct Bulk': 'Chain Exit',
  };
  const chainConfig = singboxNodes.injectSingboxNodes(
    chainTemplate,
    [
      {
        tag: 'US 01',
        type: 'shadowsocks',
        server: '192.0.2.10',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
    {
      customOutbounds: [{ tag: 'US Landing', type: 'socks', server: '198.51.100.10', server_port: 1080 }],
      defaultOutbounds: chainDefaults,
    },
  );
  const chainApi = loadMihomoApi();
  const chainServiceTags = chainApi.displayOrder
    .filter((spec) => spec.members !== 'nodes' && spec.members !== 'block')
    .map((spec) => spec.name);
  for (const tag of [...chainServiceTags, 'Proxy', 'Final']) {
    const group = chainConfig.outbounds.find((o) => o.tag === tag);
    assert.ok(group, `${tag} 应存在`);
    assert.ok(group.outbounds.includes('Chain Exit'), `${tag} 应含 Chain Exit`);
    assert.ok(group.outbounds.includes('Proxy-Auto'), `${tag} 应含 Proxy-Auto`);
  }
  for (const [tag, target] of Object.entries(chainDefaults)) {
    assert.equal(chainConfig.outbounds.find((o) => o.tag === tag).default, target, `${tag} 默认出口应为 ${target}`);
  }
  assert.equal(chainConfig.outbounds.find((o) => o.tag.includes('US Landing')).detour, 'Chain Relay');
  assert.deepEqual(chainConfig.outbounds.find((o) => o.tag === 'Proxy Bulk').outbounds.slice(0, 3), [
    'Proxy-Auto',
    'Auto (ex CN,HK)',
    'Chain Exit',
  ]);

  // The same options pass groupDefaults validation when generating a full config.
  const chainedDefaults = buildSingbox({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [{ name: 'US Landing', type: 'socks5', server: '198.51.100.10', port: 1080 }],
      groupDefaults: {
        'Siri AI': 'Chain Exit',
        AI: 'Proxy-Auto',
        YouTube: 'Proxy-Auto',
        'Direct Bulk': 'Proxy-Auto',
      },
    },
    subscription: [
      {
        tag: 'US 01',
        type: 'shadowsocks',
        server: '192.0.2.10',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
  }).config;
  for (const [tag, target] of Object.entries({
    'Siri AI': 'Chain Exit',
    AI: 'Proxy-Auto',
    YouTube: 'Proxy-Auto',
    'Direct Bulk': 'Proxy-Auto',
  })) {
    const group = chainedDefaults.outbounds.find((o) => o.tag === tag);
    assert.equal(group.default, target, `${tag} 默认出口应为 ${target}`);
  }

  const chainRelay = chainConfig.outbounds.find((o) => o.tag === 'Chain Relay');
  assert.deepEqual(chainRelay.outbounds.slice(0, 2), ['Proxy-Auto', 'Auto (ex CN,HK)']);
  const chainTags = chainConfig.outbounds.map((o) => o.tag);
  assert.equal(chainTags.indexOf('Chain Relay'), chainTags.indexOf('Auto (ex CN,HK)') + 1);
  assert.equal(chainTags.indexOf('Chain Exit'), chainTags.indexOf('Chain Relay') + 1);
  assert.ok(
    !chainConfig.outbounds.find((o) => o.tag === 'AI').outbounds.some((name) => name.includes('US Landing')),
    'single landing node should stay behind Chain Exit without duplicate node entry',
  );

  const defaultChainConfig = singboxNodes.injectSingboxNodes(
    chainTemplate,
    [
      {
        tag: 'US 01',
        type: 'shadowsocks',
        server: '192.0.2.10',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
      {
        tag: 'JP 01',
        type: 'shadowsocks',
        server: '192.0.2.11',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
    {
      customOutbounds: [
        { tag: 'US Finance Exit', type: 'socks', server: '198.51.100.20', server_port: 1080 },
        { tag: 'US AI Exit', type: 'socks', server: '198.51.100.21', server_port: 1080 },
      ],
    },
  );
  for (const tag of ['AI', 'Siri AI', 'Auth/STUN', 'Finance/KYC', 'Google']) {
    const group = defaultChainConfig.outbounds.find((o) => o.tag === tag);
    assert.equal(group.default, 'Chain Exit', `${tag} should default to Chain Exit`);
  }
  assert.equal(defaultChainConfig.outbounds.find((o) => o.tag === 'TikTok').default, '🇺🇸 United States');
  assert.equal(defaultChainConfig.outbounds.find((o) => o.tag === 'Meta').default, '🇺🇸 United States');
  assert.equal(defaultChainConfig.outbounds.find((o) => o.tag === 'X (Twitter)').default, 'Auto (ex CN,HK)');
  const multiFinance = defaultChainConfig.outbounds.find((o) => o.tag === 'Finance/KYC');
  const multiRelay = defaultChainConfig.outbounds.find((o) => o.tag === 'Chain Relay');
  assert.ok(multiFinance.outbounds.includes('Chain Exit'));
  assert.ok(multiFinance.outbounds.includes('🇺🇸 US Finance Exit'));
  assert.ok(multiFinance.outbounds.includes('🇺🇸 US AI Exit'));
  assert.ok(!multiRelay.outbounds.includes('Chain Exit'));
  assert.ok(!multiRelay.outbounds.includes('🇺🇸 US Finance Exit'));
  assert.ok(!multiRelay.outbounds.includes('🇺🇸 US AI Exit'));
  assert.ok(!multiFinance.outbounds.includes('Direct'));

  const cyclicTpl = buildSingboxTemplate();
  cyclicTpl.endpoints = [
    {
      type: 'wireguard',
      tag: 'Loop WG',
      mtu: 1280,
      address: ['172.16.0.2/32'],
      private_key: keyUs,
      peers: [
        {
          address: '198.51.100.20',
          port: 2408,
          public_key: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
          allowed_ips: ['0.0.0.0/0'],
        },
      ],
      detour: 'Proxy',
      domain_resolver: 'dns_cn',
    },
  ];
  cyclicTpl.outbounds.find((o) => o.tag === 'Proxy').outbounds.push('Loop WG');
  assert.throws(() => validateSingboxConfig(cyclicTpl, { strictDns: true }), /循环/);
});

test('buildSingboxTemplate and injectSingboxNodes handle Chain Relay regions and customEndpoints', () => {
  const keyUs = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const customAiTemplate = buildSingboxTemplate({
    settings: {
      customProxies: [
        {
          name: 'Custom US 01',
          type: 'ss',
          server: '192.0.2.50',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
        },
      ],
      groupDefaults: { AI: 'Custom Nodes' },
    },
  });
  const aiGroup = customAiTemplate.outbounds.find((o) => o.tag === 'AI');
  assert.equal(aiGroup.default, 'Custom Nodes');

  const chainTemplate = buildSingboxTemplate({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [
        {
          name: 'Chain Landing 01',
          type: 'ss',
          server: '192.0.2.50',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
        },
      ],
    },
  });
  const templateChainRelay = chainTemplate.outbounds.find((o) => o.tag === 'Chain Relay');
  assert.ok(templateChainRelay.outbounds.includes('🇺🇸 United States'));

  const customEp = {
    type: 'wireguard',
    tag: 'US WG 01',
    address: ['172.16.0.9/32'],
    private_key: keyUs,
    peers: [{ address: '198.51.100.10', port: 2408, public_key: 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=' }],
    mtu: 1280,
  };
  const directEpConfig = singboxNodes.injectSingboxNodes(
    buildSingboxTemplate({
      settings: {
        customProxies: [customEp],
      },
    }),
    [
      {
        tag: 'SG 01',
        type: 'shadowsocks',
        server: '192.0.2.11',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
    { customEndpoints: [customEp] },
  );
  const injectedEp = directEpConfig.endpoints.find((e) => e.tag.includes('US WG 01'));
  assert.ok(injectedEp, 'custom WireGuard endpoint should be preserved');
  assert.ok(injectedEp.tag.startsWith('🇺🇸 '), 'custom WireGuard endpoint should be flag-normalized');
  const usGroup = directEpConfig.outbounds.find((o) => o.tag === '🇺🇸 United States');
  assert.ok(usGroup?.outbounds.includes(injectedEp.tag), 'non-chain custom WireGuard endpoint should join US group');
});

test('sing-box template includes Proxy Bulk selector, rule-set, foreign DNS, and no QUIC exemption', () => {
  const tpl = buildSingboxTemplate({ settings: { options: { 'Block Proxy QUIC': true } } });
  const proxyBulk = tpl.outbounds.find((ob) => ob.tag === 'Proxy Bulk');
  assert.ok(proxyBulk, 'Proxy Bulk selector must exist');
  assert.equal(proxyBulk.type, 'selector');
  assert.ok(!proxyBulk.outbounds.includes('Direct'), 'Proxy Bulk must not include Direct');
  assert.equal(proxyBulk.default, 'Proxy-Auto');

  const rs = tpl.route.rule_set.find((item) => item.tag === 'proxy_bulk_cdn');
  assert.ok(rs, 'proxy_bulk_cdn rule_set must exist');

  const bulkRouteIdx = tpl.route.rules.findIndex(
    (rule) =>
      Array.isArray(rule.rule_set) && rule.rule_set.includes('proxy_bulk_cdn') && rule.outbound === 'Proxy Bulk',
  );
  const googleIdx = tpl.route.rules.findIndex(
    (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('google') && rule.outbound === 'Google',
  );
  assert.ok(bulkRouteIdx !== -1 && googleIdx !== -1 && bulkRouteIdx < googleIdx);

  const dnsRule = tpl.dns.rules.find(
    (rule) =>
      Array.isArray(rule.rule_set) && rule.rule_set.includes('proxy_bulk_cdn') && typeof rule.server === 'string',
  );
  assert.ok(
    dnsRule && dnsRule.server.startsWith('dns_proxy_bulk'),
    `unexpected Proxy Bulk DNS server: ${dnsRule?.server}`,
  );

  const quicRule = tpl.route.rules.find(
    (rule) =>
      rule.type === 'logical' &&
      rule.action === 'reject' &&
      rule.rules.some((sub) => sub.network === 'udp') &&
      rule.rules.some((sub) => sub.port === 443),
  );
  assert.ok(quicRule, 'Block Proxy QUIC rule must exist');
  const orInvertRule = quicRule.rules.find((sub) => sub.type === 'logical' && sub.mode === 'or' && sub.invert === true);
  assert.ok(orInvertRule, 'Block Proxy QUIC must invert OR(directSets, domestic_cn)');
  const flatDirect = orInvertRule.rules.find((sub) => Array.isArray(sub.rule_set));
  assert.ok(flatDirect && !flatDirect.rule_set.includes('proxy_bulk_cdn') && !flatDirect.rule_set.includes('cn'));
  const domesticDiff = orInvertRule.rules.find(
    (sub) => sub.type === 'logical' && sub.mode === 'and' && sub.rules.some((r) => r.rule_set?.includes('cn')),
  );
  assert.ok(domesticDiff, 'Block Proxy QUIC must exempt exact domestic_cn diff when Direct Domestic Services is on');

  const noDomesticTpl = buildSingboxTemplate({
    settings: { options: { 'Block Proxy QUIC': true, 'Direct Domestic Services': false } },
  });
  const noDomesticQuic = noDomesticTpl.route.rules.find(
    (rule) =>
      rule.type === 'logical' &&
      rule.action === 'reject' &&
      rule.rules.some((sub) => sub.network === 'udp') &&
      rule.rules.some((sub) => sub.port === 443),
  );
  assert.ok(noDomesticQuic);
  assert.ok(!noDomesticTpl.route.rule_set.some((rs) => rs.tag === 'cn'), 'cn must be pruned when domestic is off');

  // Clash-format WireGuard in customProxies converts to native sing-box endpoint (F2)
  const keyUs = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const clashWg = buildSingbox({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [
        {
          name: 'US WG Landing',
          type: 'wireguard',
          server: 'wg.landing.example.com',
          port: 2408,
          ip: '172.16.0.2',
          'private-key': keyUs,
          'public-key': 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
        },
      ],
    },
    subscription: [
      {
        tag: 'JP 01',
        type: 'shadowsocks',
        server: '192.0.2.10',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
  }).config;
  const wgEndpoint = clashWg.endpoints.find((ep) => ep.tag.includes('US WG Landing'));
  assert.ok(wgEndpoint, 'Clash WireGuard custom node must convert to sing-box endpoint');
  assert.equal(wgEndpoint.detour, 'Chain Relay');
  assert.equal(wgEndpoint.domain_resolver, 'dns_chain_relay');
  assert.equal(clashWg.dns.servers.find((s) => s.tag === 'dns_chain_relay')?.detour, 'Chain Relay');

  // Domain-based Chain Proxy outbound uses dns_chain_relay (R4)
  const chainDomain = buildSingbox({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [
        {
          name: 'US SS Landing',
          type: 'ss',
          server: 'ss.landing.example.com',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'pw',
        },
      ],
    },
    subscription: [
      {
        tag: 'JP 01',
        type: 'shadowsocks',
        server: '192.0.2.10',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
    dnsForeign: ['quad9'],
  }).config;
  const ssLanding = chainDomain.outbounds.find((o) => o.tag.includes('US SS Landing'));
  assert.equal(ssLanding.domain_resolver, 'dns_chain_relay');
  assert.equal(chainDomain.dns.servers.find((s) => s.tag === 'dns_chain_relay')?.server, '9.9.9.9');

  // Unsupported Shadowsocks cipher rejected (K2)
  const badSsCipher = convertClashProxy({
    name: 'Legacy SS',
    type: 'ss',
    server: '192.0.2.50',
    port: 443,
    cipher: 'rc4-md5',
    password: 'pw',
  });
  assert.ok(badSsCipher.skipped && badSsCipher.skipped.includes('cipher'));

  // Unified mixedPort validation (F4)
  assert.equal(
    buildSingboxTemplate({ mixedPort: 0 }).inbounds.some((ib) => ib.type === 'mixed'),
    false,
  );
  assert.throws(() => buildSingboxTemplate({ mixedPort: 99999 }), /无效混合端口/);

  for (const [setName, outbound] of [
    ['overseas_games', 'Game Services'],
    ['tracker', 'BT/PT'],
    ['public_tracker', 'BT/PT'],
    ['stripe', 'Finance/KYC'],
    ['paypal', 'Finance/KYC'],
    ['schwab', 'Finance/KYC'],
    ['ibkr', 'Finance/KYC'],
  ]) {
    const routeRule = tpl.route.rules.find(
      (rule) =>
        rule.type === 'logical' &&
        rule.mode === 'and' &&
        rule.outbound === outbound &&
        rule.rules.some((sub) => Array.isArray(sub.rule_set) && sub.rule_set.includes(setName)) &&
        rule.rules.some((sub) => Array.isArray(sub.domain_suffix) && sub.domain_suffix.includes('cn') && sub.invert),
    );
    assert.ok(routeRule, `missing excludeCn logical route rule for ${setName}`);
  }
  const gamesRouteIdx = tpl.route.rules.findIndex((rule) => rule.outbound === 'Game Services');
  const msRouteIdx = tpl.route.rules.findIndex((rule) => rule.outbound === 'Microsoft');
  assert.ok(gamesRouteIdx !== -1 && msRouteIdx !== -1 && gamesRouteIdx < msRouteIdx);

  // Wi-Fi Calling / ePDG rules route directly to US/HK regions, precede domestic_cn/geolocation-!cn, and skip Fake-IP for US
  const usWifiIdx = tpl.route.rules.findIndex(
    (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('wificalling_us'),
  );
  const hkWifiIdx = tpl.route.rules.findIndex(
    (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('wificalling_hk'),
  );
  const domesticIdx = tpl.route.rules.findIndex(
    (rule) => rule.type === 'logical' && rule.rules?.some((sub) => sub.rule_set?.includes('cn')),
  );
  assert.ok(usWifiIdx !== -1 && hkWifiIdx !== -1 && domesticIdx !== -1);
  assert.equal(tpl.route.rules[usWifiIdx].outbound, '🇺🇸 United States');
  assert.equal(tpl.route.rules[hkWifiIdx].outbound, '🇭🇰 Hong Kong');
  assert.ok(usWifiIdx < domesticIdx && hkWifiIdx < domesticIdx);
  assert.ok(
    tpl.dns.rules.some(
      (rule) =>
        rule.type === 'logical' &&
        rule.rules?.some((sub) => Array.isArray(sub.rule_set) && sub.rule_set.includes('wificalling_us') && sub.invert),
    ),
    'wificalling_us must be excluded from Fake-IP in sing-box',
  );
  assert.ok(
    tpl.dns.rules.some(
      (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('wificalling_us') && rule.action === 'evaluate',
    ),
  );
  assert.ok(
    tpl.dns.rules.some(
      (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('wificalling_hk') && rule.action === 'evaluate',
    ),
  );

  // Missing US/HK region groups fall back cleanly to Proxy on both route and DNS detour
  const sgOnly = buildSingbox({
    subscription: [
      {
        tag: 'SG 01',
        type: 'shadowsocks',
        server: '192.0.2.20',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
  }).config;
  const sgUsWifi = sgOnly.route.rules.find(
    (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('wificalling_us'),
  );
  const sgHkWifi = sgOnly.route.rules.find(
    (rule) => Array.isArray(rule.rule_set) && rule.rule_set.includes('wificalling_hk'),
  );
  assert.equal(sgUsWifi.outbound, 'Proxy');
  assert.equal(sgHkWifi.outbound, 'Proxy');
});

test('Apple Location selector precedes Siri AI in sing-box without unsupported REJECT outbound member', () => {
  const tpl = buildSingboxTemplate();
  const group = tpl.outbounds.find((o) => o.tag === 'Apple Location');
  assert.ok(group, 'Apple Location selector must exist');
  assert.equal(group.type, 'selector');
  assert.ok(group.outbounds.includes('Direct'));
  assert.ok(
    !group.outbounds.includes('REJECT'),
    'sing-box 1.14+ selector must not contain removed block/REJECT outbound',
  );

  const locRoute = tpl.route.rules.findIndex((r) => Array.isArray(r.rule_set) && r.rule_set.includes('apple_location'));
  const siriRoute = tpl.route.rules.findIndex(
    (r) => Array.isArray(r.rule_set) && r.rule_set.includes('apple_siri_domains'),
  );
  assert.ok(locRoute >= 0 && siriRoute > locRoute);
  assert.ok(
    tpl.dns.rules.some(
      (rule) =>
        rule.type === 'logical' &&
        rule.rules?.some((sub) => Array.isArray(sub.rule_set) && sub.rule_set.includes('apple_location') && sub.invert),
    ),
    'apple_location must be excluded from Fake-IP in sing-box',
  );
});

test('sing-box allows selecting an individual landing node in groupDefaults with multi-exit Chain Proxy', () => {
  const result = buildSingbox({
    settings: {
      options: { 'Chain Proxy': true },
      customProxies: [
        { name: 'US Exit 1', type: 'ss', server: '192.0.2.61', port: 443, cipher: 'aes-128-gcm', password: 'pw1' },
        { name: 'JP Exit 2', type: 'ss', server: '192.0.2.62', port: 443, cipher: 'aes-128-gcm', password: 'pw2' },
      ],
      groupDefaults: { AI: '🇺🇸 US Exit 1', Google: '🇯🇵 JP Exit 2' },
    },
    subscription: [
      {
        tag: 'SG 01',
        type: 'shadowsocks',
        server: '192.0.2.10',
        server_port: 443,
        method: 'aes-128-gcm',
        password: 'pw',
      },
    ],
  });
  assert.equal(result.warnings.length, 0);
  assert.equal(result.config.outbounds.find((o) => o.tag === 'AI').default, '🇺🇸 US Exit 1');
  assert.equal(result.config.outbounds.find((o) => o.tag === 'Google').default, '🇯🇵 JP Exit 2');
});
