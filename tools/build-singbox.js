'use strict';

const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { load: loadMihomoApi, applySettings, readYaml } = require('./build');
const { convertClashProxy, convertClashSubscription, isClashProxy } = require('./clash-to-singbox');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUTPUT = path.join(ROOT, 'Config/singboxTemplate.json');
const REPO_SRS_RAW_PREFIX = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/sing-box/';
const REPO_SRS_CDN_PREFIX = 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/sing-box/';
const BETT_RAW_PREFIX = 'https://raw.githubusercontent.com/appshubcc/bett-rules/sing/geo/';
const BETT_CDN_PREFIX = 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@sing/geo/';
const SUKKA_DOMESTIC_CDN_URL = 'https://ruleset.skk.moe/sing-box/non_ip/domestic_cdn.json';
const TEMPLATE_PLACEHOLDER = '__TEMPLATE_PLACEHOLDER__';

const PCDN_BLOCKED_SUFFIXES = ['mcdn.bilivideo.com', 'mcdn.bilivideo.cn', 'edge.mountaintoys.cn', 'h2.smtcdns.net'];

const DNS_CN_SERVERS = {
  ali: { server: '223.5.5.5', server_name: 'dns.alidns.com' },
  tencent: { server: '1.12.12.12', server_name: 'doh.pub' },
};

const DNS_FOREIGN_SERVERS = {
  cloudflare: { server: '1.1.1.1', server_name: 'cloudflare-dns.com' },
  google: { server: '8.8.8.8', server_name: 'dns.google' },
};

function groupDnsTag(groupName) {
  const slug = groupName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `dns_${slug || 'group'}`;
}

function preferFirst(members, first) {
  return first && members.includes(first) ? [first, ...members.filter((name) => name !== first)] : [...members];
}

function applyGroupDefaults(api, groupDefaults = {}) {
  if (!groupDefaults || typeof groupDefaults !== 'object' || Array.isArray(groupDefaults)) {
    throw new Error('groupDefaults 必须为策略组到默认出口的对象');
  }
  const regions = api.regionDefinitions.map((region) => region.name);
  for (const [name, selected] of Object.entries(groupDefaults)) {
    const spec = api.displayOrder.find((item) => item.name === name);
    if (!spec || spec.members === 'nodes' || spec.members === 'block') {
      throw new Error(`不支持设置默认出口的策略组：${name}`);
    }
    const allowed =
      spec.members === 'regions'
        ? [...api.serviceRegionNames]
        : ['Proxy', 'Manual', api.autoGroup, ...regions, ...(spec.allowDirect ? ['Direct'] : [])];
    if (typeof selected !== 'string' || !allowed.includes(selected)) {
      throw new Error(`策略组 ${name} 不允许默认出口 ${selected}`);
    }
    spec.first = selected;
  }
}

function convertProviderToSingboxRuleSet(name, provider, { cdn = false } = {}) {
  if (!provider || provider.type === 'inline') return null;
  if (name === 'apple_proxy') return null; // Option 1: sing-box uses apple_proxy_custom/apple_tv/apple_media_regex + apple/apple_cdn_regex.
  if (name === 'dns_domestic_cdn') {
    return {
      tag: name,
      type: 'remote',
      format: 'source',
      url: SUKKA_DOMESTIC_CDN_URL,
      update_interval: '1d',
    };
  }
  const rawRepoPrefix = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';
  if (provider.url.startsWith(rawRepoPrefix)) {
    const baseName = provider.url.slice(rawRepoPrefix.length).replace(/\.list$/, '');
    const prefix = cdn ? REPO_SRS_CDN_PREFIX : REPO_SRS_RAW_PREFIX;
    return {
      tag: name,
      type: 'remote',
      format: 'binary',
      url: `${prefix}${baseName}.srs`,
      update_interval: '1d',
    };
  }
  const bettMetaPrefix = 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/';
  if (provider.url.startsWith(bettMetaPrefix)) {
    const rel = provider.url.slice(bettMetaPrefix.length).replace(/\.mrs$/, '.srs');
    const prefix = cdn ? BETT_CDN_PREFIX : BETT_RAW_PREFIX;
    return {
      tag: name,
      type: 'remote',
      format: 'binary',
      url: `${prefix}${rel}`,
      update_interval: '1d',
    };
  }
  throw new Error(`Unsupported rule provider for sing-box: ${name} (${provider.url})`);
}

function buildDirectOutbounds(directProxies) {
  const strategyByIpVersion = {
    'ipv4-prefer': 'prefer_ipv4',
    'ipv6-prefer': 'prefer_ipv6',
    ipv4: 'ipv4_only',
    ipv6: 'ipv6_only',
  };
  return directProxies.map((proxy) => {
    const strategy = strategyByIpVersion[proxy['ip-version']];
    return {
      tag: proxy.name,
      type: 'direct',
      domain_resolver: strategy ? { server: 'dns_cn', strategy } : 'dns_cn',
    };
  });
}

function buildTemplateOutbounds(api, options, active) {
  const includeNodes = options['All Nodes in Service Groups'];
  const generateRegionAuto = options['Region Auto Groups'];
  const generateRateGroups = options['Rate Node Groups'];
  const generateHomeGroup = options['Residential Node Group'];
  const chainEnabled = options['Chain Proxy'];
  const healthUrl = api.groupBaseOption.url;

  const directOutbounds = buildDirectOutbounds(api.directProxies);
  const directGroup = {
    tag: 'Direct',
    type: 'selector',
    outbounds: directOutbounds.map((o) => o.tag),
    default: directOutbounds[0].tag,
  };

  const placeholder = {
    tag: TEMPLATE_PLACEHOLDER,
    type: 'direct',
    domain_resolver: 'dns_cn',
  };

  const regionGroups = [];
  const selectRegionNames = [];
  const makeRegionPair = (name) => {
    selectRegionNames.push(name);
    if (generateRegionAuto) {
      const autoName = `${name}-Auto`;
      const isCountry = api.regionDefinitions.some((r) => r.name === name);
      regionGroups.push({
        tag: name,
        type: 'selector',
        outbounds: isCountry ? [autoName, TEMPLATE_PLACEHOLDER] : [TEMPLATE_PLACEHOLDER, autoName],
        default: isCountry ? autoName : TEMPLATE_PLACEHOLDER,
      });
      regionGroups.push({
        tag: autoName,
        type: 'urltest',
        outbounds: [TEMPLATE_PLACEHOLDER],
        url: healthUrl,
        interval: '10m',
        tolerance: 50,
        idle_timeout: '30m',
      });
    } else {
      regionGroups.push({
        tag: name,
        type: 'selector',
        outbounds: [TEMPLATE_PLACEHOLDER],
        default: TEMPLATE_PLACEHOLDER,
      });
    }
  };

  for (const r of api.regionDefinitions) makeRegionPair(r.name);
  if (generateRateGroups) {
    for (const r of api.rateRegionDefinitions) makeRegionPair(r.name);
  }
  if (generateHomeGroup) {
    for (const r of api.homeRegionDefinitions) makeRegionPair(r.name);
  }
  makeRegionPair('Other');

  const eligibleServiceRegions = selectRegionNames.filter((name) => api.serviceRegionNames.has(name));
  const baseGroupSpecs = active.filter((spec) => spec.members === 'nodes');
  const baseGroupNames = baseGroupSpecs.map((spec) => spec.name);

  const customGroupName = chainEnabled ? 'Chain Exit' : 'Custom Nodes';
  const customOutbounds = api.customNodes.length
    ? [
        {
          tag: customGroupName,
          type: 'selector',
          outbounds: [TEMPLATE_PLACEHOLDER],
          default: TEMPLATE_PLACEHOLDER,
        },
        ...(chainEnabled
          ? [
              {
                tag: api.dialerProxyName,
                type: 'selector',
                outbounds: [TEMPLATE_PLACEHOLDER],
                default: TEMPLATE_PLACEHOLDER,
              },
            ]
          : []),
      ]
    : [];
  const customGroupNames = api.customNodes.length ? [customGroupName] : [];

  const proxyOutboundsList = preferFirst([...selectRegionNames, ...baseGroupNames, ...customGroupNames], api.autoGroup);
  const proxyGroup = {
    tag: 'Proxy',
    type: 'selector',
    outbounds: proxyOutboundsList,
    default: proxyOutboundsList[0],
  };

  const serviceMembers = [
    'Proxy',
    ...customGroupNames,
    ...baseGroupNames,
    ...selectRegionNames,
    ...(includeNodes ? [TEMPLATE_PLACEHOLDER] : []),
  ];

  const policyGroups = [];
  for (const spec of api.displayOrder.filter((item) => active.includes(item))) {
    if (spec.members === 'block') continue; // AdBlock uses route action: "reject" in sing-box 1.12+
    let members;
    if (spec.members === 'nodes') {
      members = [TEMPLATE_PLACEHOLDER];
    } else if (spec.members === 'regions') {
      members = eligibleServiceRegions.length ? [...eligibleServiceRegions] : [];
    } else {
      members = spec.allowDirect ? [...serviceMembers, 'Direct'] : [...serviceMembers];
    }
    const ordered = preferFirst(members, spec.first);
    if (spec.name === api.autoGroup) {
      policyGroups.push({
        tag: spec.name,
        type: 'urltest',
        outbounds: ordered,
        url: healthUrl,
        interval: '10m',
        tolerance: 50,
        idle_timeout: '30m',
      });
    } else {
      policyGroups.push({
        tag: spec.name,
        type: 'selector',
        outbounds: ordered,
        ...(ordered.length ? { default: ordered[0] } : {}),
      });
    }
  }

  // Keep Siri AI selector when Apple Intelligence route is disabled so non-bulk Apple DNS can route via Siri AI.
  if (!policyGroups.some((g) => g.tag === api.siriGroup)) {
    const siriMembers = preferFirst(eligibleServiceRegions, api.usGroup);
    policyGroups.splice(Math.min(2, policyGroups.length), 0, {
      tag: api.siriGroup,
      type: 'selector',
      outbounds: siriMembers,
      ...(siriMembers.length ? { default: siriMembers[0] } : {}),
    });
  }

  const finalMembers = ['Proxy', 'Direct', ...selectRegionNames];
  const finalGroup = {
    tag: 'Final',
    type: 'selector',
    outbounds: finalMembers,
    default: finalMembers[0],
  };

  return {
    outbounds: [
      proxyGroup,
      ...policyGroups,
      finalGroup,
      ...customOutbounds,
      directGroup,
      ...regionGroups,
      ...directOutbounds,
      placeholder,
    ],
  };
}

function collectRuleSetMap(api, active, { cdn = false } = {}) {
  const providerEntries = new Map();
  const register = (name, provider) => {
    if (!provider || provider.type === 'inline' || name === 'apple_proxy') return;
    if (!providerEntries.has(name)) providerEntries.set(name, provider);
  };

  for (const [name, provider] of Object.entries(api.baseRuleProviders)) register(name, provider);
  register('category-cn-expat', {
    type: 'http',
    url: 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/geosite/category-cn-expat.mrs',
  });
  register('dns_domestic_cdn', {
    type: 'http',
    url: 'https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt',
  });
  for (const [name, provider] of Object.entries(api.appleGeneralProviders)) register(name, provider);

  for (const spec of api.displayOrder) {
    const isActive = active.includes(spec);
    if (isActive) {
      for (const [name, provider] of Object.entries(spec.earlyDomains || {})) register(name, provider);
      for (const [name, provider] of Object.entries(spec.domains || {})) register(name, provider);
      if (spec.mcc) register('mcc_ip', spec.mcc);
      if (spec.ip) register(spec.ip.name, spec.ip.provider);
    } else if (spec.ip?.fallback) {
      register(spec.ip.name, spec.ip.provider);
    }
  }

  const ruleSetMap = new Map();
  for (const [name, provider] of providerEntries) {
    const converted = convertProviderToSingboxRuleSet(name, provider, { cdn });
    if (converted) ruleSetMap.set(name, converted);
  }
  return ruleSetMap;
}

function collectSingboxRoutes(api, options, active) {
  const enabled = new Set(active);
  const domestic = options['Direct Domestic Services'];
  const sniffing = options['Domain Sniffing'];
  const blockQuic = options['Block Proxy QUIC'];

  const appleEarly = [];
  const blockRules = [];
  const bulkRules = [];
  const serviceRules = [];
  const appleIp = [];
  const mccIp = [];
  const serviceIp = [];

  const groupFirst = new Map();
  for (const spec of active) groupFirst.set(spec.name, spec.first);

  const pushDomainSets = (bucket, domains, target) => {
    const sets = Object.keys(domains || {}).filter((key) => key !== 'apple_proxy');
    if (!sets.length) return;
    if (target === 'REJECT') {
      bucket.push({ rule_set: sets, action: 'reject' });
    } else {
      bucket.push({ rule_set: sets, outbound: target });
    }
  };

  for (const spec of api.appleSpecs) {
    if (!enabled.has(spec)) continue;
    pushDomainSets(appleEarly, spec.earlyDomains, spec.name);
    pushDomainSets(appleEarly, spec.domains, spec.name);
  }

  for (const spec of api.serviceSpecs) {
    if (!enabled.has(spec)) continue;
    const target = spec.members === 'block' ? 'REJECT' : spec.name;
    const bucket = spec.members === 'block' ? blockRules : serviceRules;
    pushDomainSets(bucket, spec.domains, target);
  }

  for (const spec of api.bulkServiceSpecs) {
    if (!enabled.has(spec)) continue;
    pushDomainSets(bulkRules, spec.domains, spec.name);
    if (spec.mcc) {
      mccIp.push({
        type: 'logical',
        mode: 'and',
        rules: [{ network: 'tcp' }, { port: 80 }, { rule_set: ['mcc_ip'] }, { domain_regex: ['.+'], invert: true }],
        outbound: spec.name,
      });
    }
  }

  // Disabled IP fallbacks come before enabled service IPs, mirroring script collectServiceRules.
  for (const spec of [...api.bulkServiceSpecs, ...api.serviceSpecs, ...api.appleSpecs]) {
    if (!enabled.has(spec) && spec.ip?.fallback) {
      const target = spec.ip.fallback;
      (spec.earlyDomains ? appleIp : serviceIp).push({ rule_set: [spec.ip.name], outbound: target });
    }
  }
  for (const spec of [...api.bulkServiceSpecs, ...api.serviceSpecs, ...api.appleSpecs]) {
    if (enabled.has(spec) && spec.ip) {
      (spec.earlyDomains ? appleIp : serviceIp).push({ rule_set: [spec.ip.name], outbound: spec.name });
    }
  }

  const domesticPrefixSetNames = ['synology', 'nvidia_cn', 'microsoft_cn', 'domestic_custom_domains'];
  const appleGeneralTarget = enabled.has(api.appleSpecs[2]) ? api.appleProxyGroup : 'Proxy';
  const appleGeneralSets = Object.keys(api.appleGeneralProviders);

  const rules = [];
  if (sniffing) rules.push({ action: 'sniff' });
  rules.push({ protocol: 'dns', action: 'hijack-dns' });
  rules.push({ port: 53, action: 'hijack-dns' });
  rules.push({ port: 853, action: 'reject' });

  const bodyRules = [
    ...appleEarly,
    ...blockRules,
    { rule_set: ['private'], outbound: 'Direct' },
    ...bulkRules,
    ...(domestic ? [{ rule_set: domesticPrefixSetNames, outbound: 'Direct' }] : []),
    ...serviceRules,
    { rule_set: appleGeneralSets, outbound: appleGeneralTarget },
    { rule_set: ['dns_domestic_cdn'], outbound: 'Direct' },
    ...(domestic
      ? [
          { rule_set: ['geolocation-cn'], outbound: 'Direct' },
          {
            type: 'logical',
            mode: 'and',
            rules: [{ rule_set: ['cn'] }, { rule_set: ['category-cn-expat', 'geolocation-!cn'], invert: true }],
            outbound: 'Direct',
          },
        ]
      : []),
    { rule_set: ['category-stun'], outbound: 'Proxy' },
    { rule_set: ['geolocation-!cn'], outbound: 'Proxy' },
    ...appleIp,
    { rule_set: ['private_ip'], outbound: 'Direct' },
    ...mccIp,
    ...serviceIp,
    { rule_set: ['cn_ip'], outbound: 'Direct' },
  ];

  if (blockQuic) {
    const bulkExceptions = [api.appleSpecs[0], ...api.bulkServiceSpecs]
      .filter((spec) => enabled.has(spec) && groupFirst.get(spec.name) === 'Direct')
      .map((spec) => spec.bulkProvider);
    const directRuleSets = new Set(['cn', ...bulkExceptions]);
    for (const rule of bodyRules) {
      if (rule.outbound === 'Direct' && Array.isArray(rule.rule_set)) {
        for (const setName of rule.rule_set) directRuleSets.add(setName);
      }
    }
    rules.push({
      type: 'logical',
      mode: 'and',
      rules: [
        { network: 'udp' },
        { port: 443 },
        {
          type: 'logical',
          mode: 'or',
          rules: [{ rule_set: [...directRuleSets] }],
          invert: true,
        },
      ],
      action: 'reject',
    });
  }

  rules.push(...bodyRules);
  return rules;
}

function buildIsomorphicHybridDns(api, options, active, { dnsCn = 'ali', dnsForeign = 'cloudflare' } = {}) {
  const cnSpec = DNS_CN_SERVERS[dnsCn];
  if (!cnSpec) throw new Error(`未知国内 DoH 提供商：${dnsCn}`);
  const foreignSpec = DNS_FOREIGN_SERVERS[dnsForeign];
  if (!foreignSpec) throw new Error(`未知海外 DoH 提供商：${dnsForeign}`);

  const enabled = new Set(active);
  const ipv6 = options.IPv6;
  const domestic = options['Direct Domestic Services'];
  const blockPcdn = options['Block PCDN'];
  const adBlockEnabled = enabled.has(api.serviceSpecs.find((s) => s.name === 'AdBlock'));
  const siriEnabled = enabled.has(api.appleSpecs[1]);
  const appleBulkSpec = api.appleSpecs[0];
  const appleBulkEnabled = enabled.has(appleBulkSpec);
  const defaultDnsDetour = options[api.autoGroup] ? api.autoGroup : 'Proxy';

  const makeHttpsServer = (tag, spec, detour = undefined) => ({
    tag,
    type: 'https',
    server: spec.server,
    path: '/dns-query',
    tls: { enabled: true, server_name: spec.server_name },
    ...(detour ? { detour } : {}),
  });

  const servers = [
    makeHttpsServer('dns_cn', cnSpec),
    {
      tag: 'dns_fakeip',
      type: 'fakeip',
      inet4_range: '198.18.0.0/15',
      ...(ipv6 ? { inet6_range: '2001:2::/48' } : {}),
    },
    makeHttpsServer('dns_default', foreignSpec, defaultDnsDetour),
    makeHttpsServer('dns_proxy', foreignSpec, 'Proxy'),
    makeHttpsServer('dns_siri', foreignSpec, api.siriGroup),
  ];

  const serverTags = new Set(servers.map((s) => s.tag));
  const addGroupServer = (groupName) => {
    const tag = groupDnsTag(groupName);
    if (!serverTags.has(tag)) {
      serverTags.add(tag);
      servers.push(makeHttpsServer(tag, foreignSpec, groupName));
    }
    return tag;
  };

  // Phase A: hard intercepts, default-Direct bulk sets, Siri Fake-IP exclusions, and domestic prefix sets.
  const rules = [
    { rule_set: ['private'], action: 'predefined', rcode: 'NOERROR' },
    { domain: ['use-application-dns.net'], action: 'predefined', rcode: 'NXDOMAIN' },
  ];
  if (blockPcdn) {
    rules.push({ domain_suffix: [...PCDN_BLOCKED_SUFFIXES], action: 'predefined', rcode: 'NXDOMAIN' });
  }
  if (appleBulkEnabled && appleBulkSpec.first === 'Direct') {
    rules.push({ rule_set: ['apple_bulk_direct'], server: 'dns_cn' });
  }
  if (siriEnabled) {
    rules.push({ rule_set: ['apple_siri_domains', 'apple_siri_regex'], server: 'dns_siri' });
  }
  if (adBlockEnabled) {
    rules.push({ rule_set: ['category-ads-all', 'httpdns'], action: 'predefined', rcode: 'NXDOMAIN' });
  }
  for (const spec of api.bulkServiceSpecs) {
    if (enabled.has(spec) && spec.first === 'Direct') {
      rules.push({ rule_set: [spec.bulkProvider], server: 'dns_cn' });
    }
  }
  if (domestic) {
    rules.push({ rule_set: ['synology', 'nvidia_cn', 'microsoft_cn', 'domestic_custom_domains'], server: 'dns_cn' });
  }

  // Phase B: proxied services + non-bulk Apple (prioritized BEFORE domestic fallback sets).
  const phaseBRuleSets = [];
  const phaseBRules = [];

  if (appleBulkEnabled && appleBulkSpec.first !== 'Direct') {
    phaseBRuleSets.push('apple_bulk_direct');
    phaseBRules.push({ rule_set: ['apple_bulk_direct'], server: addGroupServer(appleBulkSpec.name) });
  }
  for (const spec of api.bulkServiceSpecs) {
    if (enabled.has(spec) && spec.first !== 'Direct') {
      phaseBRuleSets.push(spec.bulkProvider);
      phaseBRules.push({ rule_set: [spec.bulkProvider], server: addGroupServer(spec.name) });
    }
  }

  // Apple non-bulk sets (other than Siri Fake-IP exclusions already matched in Phase A).
  const nonBulkApplePhaseB = [];
  if (siriEnabled) nonBulkApplePhaseB.push('apple_icloud_content');
  if (enabled.has(api.appleSpecs[2])) {
    nonBulkApplePhaseB.push('apple_proxy_custom', 'apple_tv', 'apple_media_regex');
  }
  for (const spec of api.serviceSpecs) {
    if (!enabled.has(spec) || spec.members === 'block') continue;
    const sets = Object.keys(spec.domains || {});
    if (!sets.length) continue;
    phaseBRuleSets.push(...sets);
    if (spec.localDns) {
      phaseBRules.push({ rule_set: sets, server: 'dns_cn' });
    } else {
      phaseBRules.push({ rule_set: sets, server: addGroupServer(spec.name) });
    }
  }
  nonBulkApplePhaseB.push(...Object.keys(api.appleGeneralProviders));
  phaseBRuleSets.push(...nonBulkApplePhaseB);
  phaseBRules.push({ rule_set: nonBulkApplePhaseB, server: 'dns_siri' });

  rules.push({
    type: 'logical',
    mode: 'and',
    rules: [{ query_type: ['A', 'AAAA'] }, { rule_set: ['fakeip_filter'], invert: true }, { rule_set: phaseBRuleSets }],
    server: 'dns_fakeip',
  });
  rules.push(...phaseBRules);

  // Phase C: domestic fallback sets (real domestic IP, never Fake-IP).
  rules.push({ rule_set: ['dns_domestic_cdn'], server: 'dns_cn' });
  rules.push({ rule_set: ['geolocation-cn'], server: 'dns_cn' });
  if (domestic) {
    rules.push({
      type: 'logical',
      mode: 'and',
      rules: [{ rule_set: ['cn'] }, { rule_set: ['category-cn-expat', 'geolocation-!cn'], invert: true }],
      server: 'dns_cn',
    });
  }

  // Phase D: foreign fallback & remaining queries (A/AAAA -> fakeip unless fakeip_filter; non-A/AAAA -> detour DoH).
  rules.push({
    type: 'logical',
    mode: 'and',
    rules: [{ query_type: ['A', 'AAAA'] }, { rule_set: ['fakeip_filter'], invert: true }],
    server: 'dns_fakeip',
  });
  rules.push({ rule_set: ['category-stun', 'geolocation-!cn'], server: 'dns_proxy' });

  return {
    servers,
    rules,
    final: 'dns_default',
    ...(ipv6 ? {} : { strategy: 'ipv4_only' }),
  };
}

function collectReferencedRuleSets(value, used = new Set()) {
  if (!value || typeof value !== 'object') return used;
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedRuleSets(item, used);
    return used;
  }
  if (Array.isArray(value.rule_set)) {
    for (const tag of value.rule_set) used.add(tag);
  }
  for (const entry of Object.values(value)) {
    if (entry && typeof entry === 'object') collectReferencedRuleSets(entry, used);
  }
  return used;
}

function collectReferencedDnsServers(dns) {
  const used = new Set();
  if (dns.final) used.add(dns.final);
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node.server === 'string') used.add(node.server);
    if (Array.isArray(node.rules)) walk(node.rules);
  };
  walk(dns.rules);
  return used;
}

function validateSingboxConfig(config, { strictDns = true } = {}) {
  const outboundTags = new Set();
  for (const outbound of config.outbounds || []) {
    if (!outbound?.tag) throw new Error('存在缺少 tag 的 outbound');
    if (outboundTags.has(outbound.tag)) {
      throw new Error(`outbound tag 重复：${outbound.tag}`);
    }
    outboundTags.add(outbound.tag);
    for (const forbidden of [
      'domain_strategy',
      'bind_interface',
      'routing_mark',
      'inet4_bind_address',
      'inet6_bind_address',
    ]) {
      if (outbound[forbidden] !== undefined) {
        throw new Error(`outbound ${outbound.tag} 含不受信任或已废弃字段：${forbidden}`);
      }
    }
  }
  for (const outbound of config.outbounds || []) {
    for (const member of outbound.outbounds || []) {
      if (!outboundTags.has(member)) throw new Error(`策略组 ${outbound.tag} 引用了不存在的出口 ${member}`);
    }
    if (outbound.default && !outbound.outbounds?.includes(outbound.default)) {
      throw new Error(`策略组 ${outbound.tag} 的默认出口不存在于候选列表`);
    }
    if (outbound.detour && !outboundTags.has(outbound.detour)) {
      throw new Error(`出口 ${outbound.tag} 引用了不存在的 detour ${outbound.detour}`);
    }
  }
  const ruleSetTags = new Set((config.route?.rule_set || []).map((r) => r.tag));
  const dnsTags = new Set((config.dns?.servers || []).map((s) => s.tag));

  if (strictDns) {
    if (!config.route?.default_domain_resolver || !dnsTags.has(config.route.default_domain_resolver)) {
      throw new Error('严格 DNS 校验：route.default_domain_resolver 必须指向有效加密 DNS');
    }
    for (const outbound of config.outbounds || []) {
      if (outbound.domain_resolver === undefined) continue;
      const resolverTag =
        typeof outbound.domain_resolver === 'string' ? outbound.domain_resolver : outbound.domain_resolver?.server;
      if (resolverTag !== 'dns_cn') {
        throw new Error(`严格 DNS 校验：outbound ${outbound.tag} 的 domain_resolver 必须指向 dns_cn`);
      }
    }
    for (const server of config.dns?.servers || []) {
      if (server.type === 'fakeip') continue;
      if (server.type !== 'https') {
        throw new Error(`严格 DNS 校验：不支持非加密 DNS 类型 ${server.type} (${server.tag})`);
      }
      if (!net.isIP(server.server)) {
        throw new Error(`严格 DNS 校验：HTTPS DNS ${server.tag} 必须使用 IP 字面量以避免循环依赖`);
      }
      if (!server.tls?.enabled || !server.tls?.server_name || server.tls?.insecure) {
        throw new Error(`严格 DNS 校验：HTTPS DNS ${server.tag} 必须启用 TLS 证书主机名校验且禁止 insecure`);
      }
      if (server.detour && !outboundTags.has(server.detour)) {
        throw new Error(`严格 DNS 校验：DNS ${server.tag} 引用了不存在的策略组 ${server.detour}`);
      }
    }
  }

  for (const tag of collectReferencedRuleSets([config.route?.rules, config.dns?.rules])) {
    if (!ruleSetTags.has(tag)) throw new Error(`规则引用了不存在的 rule_set：${tag}`);
  }
  for (const tag of collectReferencedDnsServers(config.dns || {})) {
    if (!dnsTags.has(tag)) throw new Error(`DNS 规则引用了不存在的服务器：${tag}`);
  }
}

function buildSingboxTemplate({
  settings = {},
  cdn = false,
  mixedPort = null,
  dnsCn = 'ali',
  dnsForeign = 'cloudflare',
} = {}) {
  const api = loadMihomoApi();
  applySettings(api, settings);
  applyGroupDefaults(api, settings.groupDefaults);

  const options = api.ruleOptionsEnable;
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') throw new Error(`配置项 ${key} 必须为 true 或 false`);
  }

  const active = api.displayOrder.filter((spec) => options[spec.option ?? spec.name]);
  const ipv6 = options.IPv6;
  const allowLan = options['Allow LAN'];

  const inbounds = options.TUN
    ? [
        {
          tag: 'tun-in',
          type: 'tun',
          address: ipv6 ? ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'] : ['172.19.0.1/30'],
          auto_route: true,
          strict_route: true,
          stack: 'mixed',
        },
      ]
    : [];
  if (mixedPort != null) {
    if (!Number.isInteger(mixedPort) || mixedPort < 1 || mixedPort > 65535) {
      throw new Error(`无效 mixedPort：${mixedPort}`);
    }
    inbounds.push({
      tag: 'mixed-in',
      type: 'mixed',
      listen: allowLan ? '::' : '127.0.0.1',
      listen_port: mixedPort,
    });
  }

  const { outbounds } = buildTemplateOutbounds(api, options, active);
  const routes = collectSingboxRoutes(api, options, active);
  const dns = buildIsomorphicHybridDns(api, options, active, { dnsCn, dnsForeign });

  const usedDnsServers = collectReferencedDnsServers(dns);
  usedDnsServers.add('dns_cn'); // Referenced by route.default_domain_resolver and direct outbounds.
  dns.servers = dns.servers.filter((server) => usedDnsServers.has(server.tag));

  const ruleSetMap = collectRuleSetMap(api, active, { cdn });
  const usedRuleSets = collectReferencedRuleSets([routes, dns.rules]);
  const ruleSets = [];
  for (const [name, spec] of ruleSetMap) {
    if (usedRuleSets.has(name)) ruleSets.push(spec);
  }

  const config = {
    log: { level: 'info', timestamp: true },
    http_clients: [{ tag: 'rule-download', detour: 'Proxy' }],
    experimental: {
      cache_file: { enabled: true, store_fakeip: true },
    },
    dns,
    inbounds,
    outbounds,
    route: {
      auto_detect_interface: true,
      default_domain_resolver: 'dns_cn',
      default_http_client: 'rule-download',
      rules: routes,
      rule_set: ruleSets,
      final: 'Final',
    },
  };

  validateSingboxConfig(config, { strictDns: options['Strict DNS Check'] });
  return config;
}

function buildSingbox({
  settings = {},
  subscription = null,
  cdn = false,
  mixedPort = null,
  dnsCn = 'ali',
  dnsForeign = 'cloudflare',
  sources = null,
} = {}) {
  const template = buildSingboxTemplate({ settings, cdn, mixedPort, dnsCn, dnsForeign });
  if (!subscription && !sources) {
    return { config: template, text: JSON.stringify(template, null, 2) + '\n', skipped: [] };
  }
  const api = loadMihomoApi();
  applySettings(api, settings);
  const opts = api.ruleOptionsEnable;
  const { injectSingboxNodes } = require('./singbox-nodes');

  let rawNodes;
  let skipped = [];
  if (sources) {
    const { mergeSubscriptions } = require('./singbox-subscriptions');
    rawNodes = mergeSubscriptions(sources, api, opts);
  } else if (
    !Array.isArray(subscription) &&
    Array.isArray(subscription.proxies) &&
    !Array.isArray(subscription.outbounds)
  ) {
    require('./singbox-subscriptions').mergeSubscriptions([{ id: 'single', label: '订阅', subscription }], api, opts);
    const converted = convertClashSubscription(subscription, { rewriteServers: api.rewriteSubscriptionServers });
    rawNodes = converted.outbounds;
    skipped = converted.skipped;
  } else if (Array.isArray(subscription) && subscription.some(isClashProxy)) {
    require('./singbox-subscriptions').mergeSubscriptions(
      [{ id: 'single', label: '订阅', subscription: { proxies: subscription } }],
      api,
      opts,
    );
    const converted = convertClashSubscription({ proxies: subscription });
    rawNodes = converted.outbounds;
    skipped = converted.skipped;
  } else {
    rawNodes = Array.isArray(subscription) ? subscription : subscription.outbounds || [];
  }

  const customOutbounds = (settings.customProxies || []).map((entry) => {
    if (!isClashProxy(entry)) return entry;
    const unsupported = require('./singbox-subscriptions').unsupportedField(entry);
    if (unsupported) {
      const error = new Error('自定义节点包含无法转换的字段');
      error.issues = [{ source: '自定义节点', reason: `无法保留节点字段：${unsupported}`, node: entry }];
      throw error;
    }
    const res = convertClashProxy(entry);
    if (!res.outbound) {
      const error = new Error('自定义节点转换失败');
      error.issues = [{ source: '自定义节点', reason: res.skipped || '节点无效', node: entry }];
      throw error;
    }
    return res.outbound;
  });

  const injectOptions = {
    ...(mixedPort != null ? { mixedPort } : {}),
    ...(customOutbounds.length ? { customOutbounds } : {}),
    filterLowRate: opts['Filter Low Rate'],
    filterHighRate: opts['Filter High Rate'],
    filterInfoNodes: opts['Filter Info Nodes'],
    allNodesInServiceGroups: opts['All Nodes in Service Groups'],
    regionAutoGroups: opts['Region Auto Groups'],
    rateNodeGroups: opts['Rate Node Groups'],
    residentialNodeGroup: opts['Residential Node Group'],
    preferIpv4Nodes: opts['Prefer IPv4 Nodes'],
    preferIpv6Nodes: opts['Prefer IPv6 Nodes'],
    dnsCn,
    dnsForeign,
    defaultOutbounds: settings.groupDefaults || {},
  };
  let config = injectSingboxNodes(template, rawNodes, injectOptions);
  const warnings = [];
  const actualDefaults = { ...(settings.groupDefaults || {}) };
  for (const [group, requested] of Object.entries(settings.groupDefaults || {})) {
    const selected = config.outbounds.find((outbound) => outbound.tag === group)?.default;
    if (selected !== requested) {
      warnings.push({ group, requested, selected: selected || null });
      if (selected) actualDefaults[group] = selected;
    }
  }
  if (
    warnings.some(
      ({ group, selected }) =>
        selected && ['Apple Bulk', 'Microsoft Bulk', 'Games Bulk', 'PikPak Bulk'].includes(group),
    )
  ) {
    const correctedSettings = { ...settings, groupDefaults: actualDefaults };
    const corrected = buildSingboxTemplate({ settings: correctedSettings, cdn, mixedPort, dnsCn, dnsForeign });
    config = injectSingboxNodes(corrected, rawNodes, { ...injectOptions, defaultOutbounds: actualDefaults });
  }
  validateSingboxConfig(config, { strictDns: opts['Strict DNS Check'] });
  return { config, text: JSON.stringify(config, null, 2) + '\n', skipped, warnings };
}

function parseArgs(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--check') flags.check = true;
    else if (arg === '--cdn') flags.cdn = true;
    else if (arg === '--mixed-port' && args[i + 1]) flags.mixedPort = Number(args[++i]);
    else if (['--settings', '--subscription', '--output', '--dns-cn', '--dns-foreign'].includes(arg) && args[i + 1]) {
      flags[arg.slice(2).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = args[++i];
    } else {
      throw new Error(`未知或缺少值的参数：${arg}`);
    }
  }
  return flags;
}

function cli(args) {
  const flags = parseArgs(args);
  const input = flags.settings ? readYaml(flags.settings) : {};
  if (Object.hasOwn(input, 'x-myClashRules')) {
    throw new Error('不再支持 x-myClashRules，请迁移为 x-myProxyRules');
  }
  const settings = input['x-myProxyRules'] || input;
  const subscription = flags.subscription ? readYaml(flags.subscription) : null;
  const output = path.resolve(
    flags.output ||
      (subscription
        ? path.join(ROOT, '.local/singbox-expanded.json')
        : flags.cdn
          ? path.join(ROOT, 'Config/singboxTemplate.cdn.json')
          : DEFAULT_OUTPUT),
  );
  const relativeOutput = path.relative(ROOT, output);
  const insideRepo =
    relativeOutput !== '' && !relativeOutput.startsWith('..' + path.sep) && !path.isAbsolute(relativeOutput);
  const privateInput = Boolean(subscription || settings.customProxies?.length);
  if (privateInput && insideRepo && relativeOutput !== '.local' && !relativeOutput.startsWith('.local' + path.sep)) {
    throw new Error('订阅或真实节点只能输出到仓库内 .local/，或显式指定仓库外路径');
  }

  const { text, skipped } = buildSingbox({
    settings,
    subscription,
    cdn: Boolean(flags.cdn),
    mixedPort: flags.mixedPort ?? null,
    dnsCn: flags.dnsCn || 'ali',
    dnsForeign: flags.dnsForeign || 'cloudflare',
  });

  if (flags.check) {
    if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== text) {
      throw new Error(`sing-box 模板 ${path.basename(output)} 已过期，请运行 ./tools/npmw run build`);
    }
    console.log(`Verified ${path.basename(output)}`);
  } else {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, text, { mode: 0o600 });
    if (skipped.length) {
      console.warn(`已跳过 ${skipped.length} 个不支持的节点：${skipped.join('；')}`);
    }
    console.log(`Generated ${output}`);
  }
}

if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildSingbox, buildSingboxTemplate, groupDnsTag, validateSingboxConfig, TEMPLATE_PLACEHOLDER };
