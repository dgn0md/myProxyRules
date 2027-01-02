'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { privateOutputPath, writePrivateOutput } = require('./private-output');
const net = require('node:net');
const { load: loadMihomoApi, applySettings, readYaml } = require('./build');
const { convertClashProxy, isClashProxy } = require('./clash-to-singbox');
const {
  collectReferencedDnsServers,
  collectReferencedRuleSets,
  domesticPrefixProviderNames,
  extractPcdnBlockedSuffixes,
  groupDnsTag,
  normalizeMixedPort,
  preferFirst,
} = require('./shared-utils');
const {
  DEFAULT_DNS_CN,
  DEFAULT_DNS_FOREIGN,
  DNS_CN_SERVERS,
  DNS_FOREIGN_SERVERS,
  buildDnsServerGroup,
  emitDnsServerRules,
  makeHttpsServer,
  normalizeDnsProviders,
} = require('./singbox-dns');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUTPUT = path.join(ROOT, 'Config/singboxTemplate.json');
const REPO_SRS_RAW_PREFIX = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/sing-box/';
const REPO_SRS_CDN_PREFIX = 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/sing-box/';
const BETT_RAW_PREFIX = 'https://raw.githubusercontent.com/appshubcc/bett-rules/sing/geo/';
const BETT_CDN_PREFIX = 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@sing/geo/';
const SUKKA_DOMESTIC_CDN_URL = 'https://ruleset.skk.moe/sing-box/non_ip/domestic_cdn.json';
const TEMPLATE_PLACEHOLDER = '__TEMPLATE_PLACEHOLDER__';

const HEAVY_RULE_SET_OFFSETS_MIN = {
  cn: 10,
  'geolocation-!cn': 20,
  'geolocation-cn': 30,
  cn_ip: 40,
  apple: 50,
  'category-ads-all': 60,
};

function formatDailyInterval(offsetMinutes) {
  const totalMinutes = 24 * 60 + offsetMinutes;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins ? `${hours}h${mins}m` : `${hours}h`;
}

function staggerRuleSetIntervals(ruleSets) {
  const reserved = new Set(Object.values(HEAVY_RULE_SET_OFFSETS_MIN));
  let nextSlot = 0;
  return ruleSets.map((ruleSet) => {
    if (ruleSet.type !== 'remote') return ruleSet;
    let offset;
    if (Object.hasOwn(HEAVY_RULE_SET_OFFSETS_MIN, ruleSet.tag)) {
      offset = HEAVY_RULE_SET_OFFSETS_MIN[ruleSet.tag];
    } else {
      while (reserved.has(nextSlot)) nextSlot++;
      offset = nextSlot++;
    }
    return { ...ruleSet, update_interval: formatDailyInterval(offset) };
  });
}

function applyGroupDefaults(api, groupDefaults = {}) {
  const mergedDefaults = { ...api.groupDefaults, ...(groupDefaults || {}) };
  if (!mergedDefaults || typeof mergedDefaults !== 'object' || Array.isArray(mergedDefaults)) {
    throw new Error('groupDefaults 必须为策略组到默认出口的对象');
  }
  const customGroupName = api.customNodes.length
    ? api.ruleOptionsEnable['Chain Proxy']
      ? 'Chain Exit'
      : 'Custom Nodes'
    : null;
  const customExitNames =
    api.ruleOptionsEnable['Chain Proxy'] && api.customNodes.length > 1
      ? api.buildCustomGroup([], api.customNodes).customProxies.map((node) => node.name)
      : [];
  api.validateGroupDefaults(mergedDefaults, api.ruleOptionsEnable, customGroupName, customExitNames);
  const displayByName = new Map(api.displayOrder.map((item) => [item.name, item]));
  for (const [name, selected] of Object.entries(mergedDefaults)) {
    const spec = displayByName.get(name);
    spec.first = selected;
    spec.fallbackFirsts = [];
    delete spec.chainDefault;
  }
}

function convertProviderToSingboxRuleSet(name, provider, { cdn = false } = {}) {
  if (!provider || provider.type === 'inline') return null;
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
    const isPrefer = strategy === 'prefer_ipv4' || strategy === 'prefer_ipv6';
    return {
      tag: proxy.name,
      type: 'direct',
      domain_resolver: strategy ? { server: 'dns_cn', strategy } : 'dns_cn',
      ...(isPrefer ? { fallback_delay: '150ms' } : {}),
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
  const healthInterval = `${api.urlTestBaseOption.interval / 60}m`;
  const healthTolerance = api.urlTestBaseOption.tolerance;

  const endpoints = [];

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
        interval: healthInterval,
        tolerance: healthTolerance,
        idle_timeout: '15m',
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

  const baseGroupSpecs = active.filter((spec) => spec.members === 'nodes');
  const baseGroupNames = baseGroupSpecs.map((spec) => spec.name);
  const hasAuto = baseGroupNames.includes(api.autoGroup);
  const autoOptions = [api.proxyAutoGroup, ...(hasAuto ? [api.autoGroup] : [])];

  const customGroupName = chainEnabled ? 'Chain Exit' : 'Custom Nodes';
  const proxyAutoOutbound = {
    tag: api.proxyAutoGroup,
    type: 'urltest',
    outbounds: [TEMPLATE_PLACEHOLDER],
    url: healthUrl,
    interval: healthInterval,
    tolerance: healthTolerance,
    idle_timeout: '15m',
  };
  const chainOutbounds =
    chainEnabled && api.customNodes.length
      ? [
          {
            tag: api.dialerProxyName,
            type: 'selector',
            outbounds: [...autoOptions, ...selectRegionNames],
            default: autoOptions[0],
          },
          {
            tag: 'Chain Exit',
            type: 'selector',
            outbounds: [TEMPLATE_PLACEHOLDER],
            default: TEMPLATE_PLACEHOLDER,
          },
          proxyAutoOutbound,
        ]
      : [];
  const customOutbounds =
    !chainEnabled && api.customNodes.length
      ? [
          {
            tag: customGroupName,
            type: 'selector',
            outbounds: [TEMPLATE_PLACEHOLDER],
            default: TEMPLATE_PLACEHOLDER,
          },
        ]
      : [];
  const customGroupNames = api.customNodes.length ? [customGroupName] : [];
  const chainActive = chainOutbounds.length > 0;
  const manualOnly = baseGroupNames.filter((name) => name !== api.autoGroup);

  const proxyOutboundsList = preferFirst(
    [
      ...autoOptions,
      ...(chainActive ? customGroupNames : []),
      ...selectRegionNames,
      ...(!chainActive ? customGroupNames : []),
      ...manualOnly,
    ],
    hasAuto ? api.autoGroup : api.proxyAutoGroup,
  );
  const proxyGroup = {
    tag: 'Proxy',
    type: 'selector',
    outbounds: proxyOutboundsList,
    default: proxyOutboundsList[0],
  };

  const serviceMembers = [
    ...autoOptions,
    ...(chainActive ? customGroupNames : []),
    ...selectRegionNames,
    ...(!chainActive ? customGroupNames : []),
    ...manualOnly,
    ...(includeNodes ? [TEMPLATE_PLACEHOLDER] : []),
  ];

  const activeSet = new Set(active);
  const policyGroups = [];
  let autoAndChainPlaced = false;
  const placeAutoAndChainOutbounds = () => {
    if (autoAndChainPlaced) return;
    autoAndChainPlaced = true;
    if (chainOutbounds.length) policyGroups.push(...chainOutbounds);
    else policyGroups.push(proxyAutoOutbound);
  };
  for (const spec of api.displayOrder.filter((item) => activeSet.has(item))) {
    if (spec.members === 'block') continue; // AdBlock uses route action: "reject" in sing-box 1.12+
    if (spec.allowReject && spec.first === 'REJECT') continue; // Route rule uses action: "reject" when defaulted to REJECT
    if (spec.members !== 'nodes') placeAutoAndChainOutbounds();
    let members;
    if (spec.members === 'nodes') {
      members = [TEMPLATE_PLACEHOLDER];
    } else {
      members = spec.allowDirect ? [...serviceMembers, 'Direct'] : [...serviceMembers];
    }
    const defaultTarget = [
      ...(chainActive && spec.chainDefault === 'exit' ? [customGroupName] : []),
      ...(spec.first ? [spec.first] : []),
      ...(spec.fallbackFirsts || []),
    ];
    const ordered = preferFirst(members, defaultTarget);
    if (spec.name === api.autoGroup) {
      policyGroups.push({
        tag: spec.name,
        type: 'urltest',
        outbounds: ordered,
        url: healthUrl,
        interval: healthInterval,
        tolerance: healthTolerance,
        idle_timeout: '15m',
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
  placeAutoAndChainOutbounds();

  // Keep Siri AI selector when Apple Intelligence route is disabled so non-bulk Apple DNS can route via Siri AI.
  if (!policyGroups.some((g) => g.tag === api.siriGroup)) {
    const siriMembers = preferFirst(
      [
        ...autoOptions,
        ...(chainActive ? customGroupNames : []),
        ...selectRegionNames,
        ...(!chainActive ? customGroupNames : []),
        ...manualOnly,
      ],
      [...(chainActive ? [customGroupName] : []), api.usGroup, api.autoGroup, api.proxyAutoGroup],
    );
    policyGroups.splice(Math.min(2, policyGroups.length), 0, {
      tag: api.siriGroup,
      type: 'selector',
      outbounds: siriMembers,
      ...(siriMembers.length ? { default: siriMembers[0] } : {}),
    });
  }

  const finalMembers = [
    'Proxy',
    'Direct',
    ...autoOptions,
    ...(chainActive ? customGroupNames : []),
    ...selectRegionNames,
    ...(!chainActive ? customGroupNames : []),
  ];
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
    endpoints,
  };
}

function collectRuleSetMap(api, active, { cdn = false } = {}) {
  const providerEntries = new Map();
  const register = (name, provider) => {
    if (!provider || provider.type === 'inline') return;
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

  const activeSet = new Set(active);
  for (const spec of api.displayOrder) {
    const isActive = activeSet.has(spec);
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
  const earlyBulkRules = [];
  const bulkRules = [];
  const serviceRules = [];
  const appleIp = [];
  const mccIp = [];
  const serviceIp = [];

  const groupFirst = new Map();
  for (const spec of active) groupFirst.set(spec.name, spec.first);

  const pushDomainSets = (bucket, domains, target, { excludeCn = false } = {}) => {
    const entries = Object.entries(domains || {});
    if (!entries.length) return;
    if (excludeCn && target !== 'REJECT') {
      const domainSets = entries.filter(([, p]) => p?.behavior === 'domain').map(([k]) => k);
      const otherSets = entries.filter(([, p]) => p?.behavior !== 'domain').map(([k]) => k);
      if (domainSets.length) {
        bucket.push({
          type: 'logical',
          mode: 'and',
          rules: [{ rule_set: domainSets }, { domain_suffix: ['cn'], invert: true }],
          outbound: target,
        });
      }
      if (otherSets.length) {
        bucket.push({ rule_set: otherSets, outbound: target });
      }
      return;
    }
    const sets = entries.map(([k]) => k);
    if (target === 'REJECT') {
      bucket.push({ rule_set: sets, action: 'reject' });
    } else {
      bucket.push({ rule_set: sets, outbound: target });
    }
  };

  for (const spec of api.appleSpecs) {
    if (!enabled.has(spec)) continue;
    const target = spec.allowReject && spec.first === 'REJECT' ? 'REJECT' : spec.name;
    pushDomainSets(appleEarly, spec.earlyDomains, target);
    pushDomainSets(appleEarly, spec.domains, target);
  }

  for (const spec of api.serviceSpecs) {
    if (!enabled.has(spec)) continue;
    const target = spec.members === 'block' ? 'REJECT' : spec.name;
    const bucket = spec.members === 'block' ? blockRules : serviceRules;
    pushDomainSets(bucket, spec.domains, target, { excludeCn: Boolean(spec.excludeCn) });
  }

  for (const spec of api.bulkServiceSpecs) {
    if (!enabled.has(spec)) continue;
    pushDomainSets(spec.earlyDirectBulk ? earlyBulkRules : bulkRules, spec.domains, spec.name);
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

  const siriSpec = api.appleSpecs.find((s) => s.name === api.siriGroup);
  const appleProxySpec = api.appleSpecs.find((s) => s.name === api.appleProxyGroup);
  const authStunSpec = api.serviceSpecs.find((s) => s.name === 'Auth/STUN');
  const authStunTarget = enabled.has(authStunSpec) ? authStunSpec.name : 'Proxy';
  const domesticPrefixSetNames = domesticPrefixProviderNames(api);
  const appleGeneralTarget = enabled.has(appleProxySpec) ? api.appleProxyGroup : 'Proxy';
  const appleGeneralSets = Object.keys(api.appleGeneralProviders);

  const rules = [];
  rules.push({ port: 53, action: 'hijack-dns' });
  rules.push({ port: 853, action: 'reject' });
  if (sniffing) {
    rules.push({
      action: 'sniff',
      sniffer: ['http', 'tls', 'quic', 'dns'],
      timeout: '100ms',
    });
  }
  rules.push({ protocol: 'dns', action: 'hijack-dns' });

  const bodyRules = [
    ...earlyBulkRules,
    ...appleEarly,
    ...blockRules,
    { rule_set: ['private'], outbound: 'Direct' },
    ...bulkRules,
    ...(domestic ? [{ rule_set: domesticPrefixSetNames, outbound: 'Direct' }] : []),
    { rule_set: ['wificalling_us'], outbound: api.usGroup },
    { rule_set: ['wificalling_hk'], outbound: api.hkGroup },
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
    { rule_set: ['category-stun'], outbound: authStunTarget },
    { rule_set: ['geolocation-!cn'], outbound: 'Proxy' },
    ...appleIp,
    { rule_set: ['private_ip'], outbound: 'Direct' },
    ...mccIp,
    ...serviceIp,
    { rule_set: ['cn_ip'], outbound: 'Direct' },
  ];

  if (blockQuic) {
    const bulkExceptions = api.bulkServiceSpecs
      .filter((spec) => enabled.has(spec) && groupFirst.get(spec.name) === 'Direct')
      .map((spec) => spec.bulkProvider);
    const directRuleSets = new Set(bulkExceptions);
    for (const rule of bodyRules) {
      if (rule.outbound === 'Direct' && !rule.inbound && Array.isArray(rule.rule_set)) {
        for (const setName of rule.rule_set) directRuleSets.add(setName);
      }
    }
    const quicCondition = domestic
      ? {
          type: 'logical',
          mode: 'or',
          invert: true,
          rules: [
            ...(directRuleSets.size ? [{ rule_set: [...directRuleSets] }] : []),
            {
              type: 'logical',
              mode: 'and',
              rules: [{ rule_set: ['cn'] }, { rule_set: ['category-cn-expat', 'geolocation-!cn'], invert: true }],
            },
          ],
        }
      : { rule_set: [...directRuleSets], invert: true };
    rules.push({
      type: 'logical',
      mode: 'and',
      rules: [{ network: 'udp' }, { port: 443 }, quicCondition],
      action: 'reject',
    });
  }

  rules.push(...bodyRules);
  return rules;
}

function buildIsomorphicHybridDns(
  api,
  options,
  active,
  { dnsCn = DEFAULT_DNS_CN, dnsForeign = DEFAULT_DNS_FOREIGN, extraServers = [] } = {},
) {
  const cnProviders = normalizeDnsProviders(dnsCn, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH');
  const foreignProviders = normalizeDnsProviders(dnsForeign, DNS_FOREIGN_SERVERS, DEFAULT_DNS_FOREIGN, '海外 DoH');

  const enabled = new Set(active);
  const ipv6 = options.IPv6;
  const domestic = options['Direct Domestic Services'];
  const blockPcdn = options['Block PCDN'];
  const adBlockEnabled = enabled.has(api.serviceSpecs.find((s) => s.name === 'AdBlock'));
  const appleLocationSpec = api.appleSpecs.find((s) => s.name === api.appleLocationGroup);
  const siriSpec = api.appleSpecs.find((s) => s.name === api.siriGroup);
  const appleProxySpec = api.appleSpecs.find((s) => s.name === api.appleProxyGroup);
  const appleLocationEnabled = enabled.has(appleLocationSpec);
  const siriEnabled = enabled.has(siriSpec);
  const defaultDnsDetour = options[api.autoGroup] ? api.autoGroup : 'Proxy';

  const cnGroup = buildDnsServerGroup('dns_cn', cnProviders, DNS_CN_SERVERS);
  const defaultGroup = buildDnsServerGroup('dns_default', foreignProviders, DNS_FOREIGN_SERVERS, defaultDnsDetour);
  const proxyGroup = buildDnsServerGroup('dns_proxy', foreignProviders, DNS_FOREIGN_SERVERS, 'Proxy');
  const siriGroup = buildDnsServerGroup('dns_siri', foreignProviders, DNS_FOREIGN_SERVERS, api.siriGroup);

  const servers = [
    ...cnGroup.servers,
    {
      tag: 'dns_fakeip',
      type: 'fakeip',
      inet4_range: '198.18.0.0/15',
      ...(ipv6 ? { inet6_range: '2001:2::/48' } : {}),
    },
    ...defaultGroup.servers,
    ...proxyGroup.servers,
    ...siriGroup.servers,
    ...extraServers,
  ];

  const serverTags = new Set(servers.map((s) => s.tag));
  const groupTagLists = new Map();
  const addGroupServers = (groupName) => {
    if (groupTagLists.has(groupName)) return groupTagLists.get(groupName);
    const baseTag = groupDnsTag(groupName);
    const built = buildDnsServerGroup(baseTag, foreignProviders, DNS_FOREIGN_SERVERS, groupName);
    for (const server of built.servers) {
      if (!serverTags.has(server.tag)) {
        serverTags.add(server.tag);
        servers.push(server);
      }
    }
    groupTagLists.set(groupName, built.tags);
    return built.tags;
  };

  let evalSeq = 0;
  const nextEvalId = () => evalSeq++;

  const rules = [
    { rule_set: ['private'], action: 'predefined', rcode: 'NOERROR' },
    { domain: ['use-application-dns.net'], action: 'predefined', rcode: 'NXDOMAIN' },
  ];
  if (blockPcdn) {
    const pcdnSuffixes = extractPcdnBlockedSuffixes(api.buildDnsAndHosts('Proxy').hosts).map((suffix) =>
      suffix.replace(/^\+\./, ''),
    );
    rules.push({ domain_suffix: pcdnSuffixes, action: 'predefined', rcode: 'NXDOMAIN' });
  }

  // Keep a service's address and real-DNS decisions together. A later overlapping
  // provider must not preempt either decision, including after a group loses its nodes.
  const preSiriFakeIpExclusionRule = {
    rule_set: [
      'fakeip_filter',
      ...(appleLocationEnabled ? ['apple_location'] : []),
      'apple_siri_domains',
      'wificalling_us',
      ...(siriEnabled ? ['apple_siri_regex'] : []),
    ],
    invert: true,
  };
  const postSiriFakeIpExclusionRule = siriEnabled
    ? { rule_set: ['fakeip_filter', 'wificalling_us'], invert: true }
    : { rule_set: ['fakeip_filter', 'apple_siri_domains', 'wificalling_us'], invert: true };
  let activeFakeIpExclusionRule = preSiriFakeIpExclusionRule;
  const pushFakeIpAndHttpsRules = (sets, { excludeCn = false } = {}) => {
    const setCondition = excludeCn
      ? { type: 'logical', mode: 'and', rules: [{ rule_set: sets }, { domain_suffix: ['cn'], invert: true }] }
      : { rule_set: sets };
    rules.push({
      type: 'logical',
      mode: 'and',
      rules: [{ query_type: ['A', 'AAAA'] }, setCondition, activeFakeIpExclusionRule],
      server: 'dns_fakeip',
    });
    rules.push({
      type: 'logical',
      mode: 'and',
      rules: [{ query_type: ['HTTPS', 'SVCB'] }, setCondition, activeFakeIpExclusionRule],
      action: 'predefined',
      rcode: 'NOERROR',
    });
  };
  const addHybridRule = (sets, targetTags, { excludeCn = false } = {}) => {
    pushFakeIpAndHttpsRules(sets, { excludeCn });
    const matchRule = excludeCn
      ? { type: 'logical', mode: 'and', rules: [{ rule_set: sets }, { domain_suffix: ['cn'], invert: true }] }
      : { rule_set: sets };
    emitDnsServerRules(rules, matchRule, targetTags, nextEvalId);
  };
  const addBulkRule = (spec) => {
    const targetTags = spec.first === 'Direct' ? cnGroup.tags : addGroupServers(spec.name);
    addHybridRule([spec.bulkProvider], targetTags);
  };

  for (const spec of api.bulkServiceSpecs.filter((s) => s.earlyDirectBulk)) {
    if (enabled.has(spec)) addBulkRule(spec);
  }
  if (appleLocationEnabled) {
    if (appleLocationSpec.first === 'REJECT') {
      rules.push({ rule_set: ['apple_location'], action: 'predefined', rcode: 'NXDOMAIN' });
    } else {
      emitDnsServerRules(rules, { rule_set: ['apple_location'] }, siriGroup.tags, nextEvalId);
    }
  }
  if (siriEnabled) {
    emitDnsServerRules(rules, { rule_set: ['apple_siri_domains', 'apple_siri_regex'] }, siriGroup.tags, nextEvalId);
    activeFakeIpExclusionRule = postSiriFakeIpExclusionRule;
    addHybridRule(['apple_icloud_content'], siriGroup.tags);
  }
  if (enabled.has(appleProxySpec)) {
    addHybridRule(Object.keys(appleProxySpec.earlyDomains), siriGroup.tags);
  }
  if (adBlockEnabled) {
    rules.push({ rule_set: ['category-ads-all', 'httpdns'], action: 'predefined', rcode: 'NXDOMAIN' });
  }
  for (const spec of api.bulkServiceSpecs.filter((s) => !s.earlyDirectBulk)) {
    if (enabled.has(spec)) addBulkRule(spec);
  }
  if (domestic) {
    addHybridRule(domesticPrefixProviderNames(api), cnGroup.tags);
  }
  emitDnsServerRules(rules, { rule_set: ['wificalling_us'] }, addGroupServers(api.usGroup), nextEvalId);
  emitDnsServerRules(rules, { rule_set: ['wificalling_hk'] }, addGroupServers(api.hkGroup), nextEvalId);
  let pendingPhaseBBatch = [];
  const flushPhaseBBatch = () => {
    if (!pendingPhaseBBatch.length) return;
    const mergedSets = pendingPhaseBBatch.flatMap((entry) => entry.sets);
    pushFakeIpAndHttpsRules(mergedSets);
    for (const entry of pendingPhaseBBatch) {
      emitDnsServerRules(rules, { rule_set: entry.sets }, entry.targetTags, nextEvalId);
    }
    pendingPhaseBBatch = [];
  };
  for (const spec of api.serviceSpecs) {
    if (!enabled.has(spec) || spec.members === 'block') continue;
    const entries = Object.entries(spec.domains || {});
    if (!entries.length) continue;
    const targetTags = spec.localDns || spec.first === 'Direct' ? cnGroup.tags : addGroupServers(spec.name);
    if (spec.excludeCn) {
      flushPhaseBBatch();
      const domainSets = entries.filter(([, p]) => p?.behavior === 'domain').map(([k]) => k);
      const otherSets = entries.filter(([, p]) => p?.behavior !== 'domain').map(([k]) => k);
      if (domainSets.length) addHybridRule(domainSets, targetTags, { excludeCn: true });
      if (otherSets.length) addHybridRule(otherSets, targetTags);
    } else if (spec.members === 'regions') {
      flushPhaseBBatch();
      addHybridRule(
        entries.map(([k]) => k),
        targetTags,
      );
    } else {
      pendingPhaseBBatch.push({ sets: entries.map(([k]) => k), targetTags });
    }
  }
  flushPhaseBBatch();
  addHybridRule(Object.keys(api.appleGeneralProviders), siriGroup.tags);

  // Phase C/D shared catch-all: A/AAAA -> fakeip and HTTPS/SVCB -> empty NOERROR unless fakeip_filter or Siri;
  // fakeip_filter, other qtypes, and internal dial lookups (which skip fakeip) continue to Phase C/D DoH rules below.
  rules.push({
    type: 'logical',
    mode: 'and',
    rules: [{ query_type: ['A', 'AAAA'] }, activeFakeIpExclusionRule],
    server: 'dns_fakeip',
  });
  rules.push({
    type: 'logical',
    mode: 'and',
    rules: [{ query_type: ['HTTPS', 'SVCB'] }, activeFakeIpExclusionRule],
    action: 'predefined',
    rcode: 'NOERROR',
  });

  // Phase C: domestic fallback DoH (for fakeip_filter, non-A/AAAA qtypes, and Direct outbound internal resolution).
  emitDnsServerRules(rules, { rule_set: ['dns_domestic_cdn'] }, cnGroup.tags, nextEvalId);
  emitDnsServerRules(rules, { rule_set: ['geolocation-cn'] }, cnGroup.tags, nextEvalId);
  if (domestic) {
    emitDnsServerRules(
      rules,
      {
        type: 'logical',
        mode: 'and',
        rules: [{ rule_set: ['cn'] }, { rule_set: ['category-cn-expat', 'geolocation-!cn'], invert: true }],
      },
      cnGroup.tags,
      nextEvalId,
    );
  }

  // Phase D: foreign fallback & remaining non-Fake-IP queries -> detour DoH.
  const authStunSpec = api.serviceSpecs.find((s) => s.name === 'Auth/STUN');
  const authStunDnsTags = enabled.has(authStunSpec) ? addGroupServers(authStunSpec.name) : proxyGroup.tags;
  emitDnsServerRules(rules, { rule_set: ['category-stun'] }, authStunDnsTags, nextEvalId);
  emitDnsServerRules(rules, { rule_set: ['geolocation-!cn'] }, proxyGroup.tags, nextEvalId);
  emitDnsServerRules(rules, {}, defaultGroup.tags, nextEvalId, { isFinal: true });

  return {
    servers,
    rules,
    final: defaultGroup.tags[0],
    cache_capacity: 1024,
    optimistic: { enabled: true, timeout: '10m' },
    ...(ipv6 ? {} : { strategy: 'ipv4_only' }),
  };
}

function validateSingboxConfig(config, { strictDns = true } = {}) {
  const outboundTags = new Set();
  const endpointTags = new Set();
  const forbiddenDialFields = [
    'domain_strategy',
    'bind_interface',
    'routing_mark',
    'inet4_bind_address',
    'inet6_bind_address',
    'override_address',
    'override_port',
  ];
  for (const outbound of config.outbounds || []) {
    if (!outbound?.tag) throw new Error('存在缺少 tag 的 outbound');
    if (outbound.type === 'block' || outbound.type === 'dns') {
      throw new Error(`outbound ${outbound.tag} 使用了 sing-box 1.13+ 已移除的类型：${outbound.type}`);
    }
    if (outboundTags.has(outbound.tag)) {
      throw new Error(`outbound tag 重复：${outbound.tag}`);
    }
    outboundTags.add(outbound.tag);
    for (const forbidden of forbiddenDialFields) {
      if (outbound[forbidden] !== undefined) {
        throw new Error(`outbound ${outbound.tag} 含不受信任或已废弃字段：${forbidden}`);
      }
    }
  }
  for (const endpoint of config.endpoints || []) {
    if (!endpoint?.tag) throw new Error('存在缺少 tag 的 endpoint');
    if (outboundTags.has(endpoint.tag) || endpointTags.has(endpoint.tag)) {
      throw new Error(`endpoint tag 重复或与 outbound 冲突：${endpoint.tag}`);
    }
    endpointTags.add(endpoint.tag);
    for (const forbidden of forbiddenDialFields) {
      if (endpoint[forbidden] !== undefined) {
        throw new Error(`endpoint ${endpoint.tag} 含不受信任或已废弃字段：${forbidden}`);
      }
    }
  }
  const allTargetTags = new Set([...outboundTags, ...endpointTags]);
  for (const inbound of config.inbounds || []) {
    for (const forbidden of ['sniff', 'sniff_override_destination', 'sniff_timeout', 'domain_strategy', 'stack']) {
      if (inbound[forbidden] !== undefined) {
        throw new Error(`inbound ${inbound.tag || inbound.type} 含已废弃或移除字段：${forbidden}`);
      }
    }
  }
  if (config.dns?.independent_cache !== undefined) {
    throw new Error('dns.independent_cache 在 sing-box 1.14+ 已废弃');
  }
  if (config.experimental?.cache_file?.store_rdrc !== undefined) {
    throw new Error('experimental.cache_file.store_rdrc 在 sing-box 1.14+ 已废弃');
  }
  for (const ruleSet of config.route?.rule_set || []) {
    if (ruleSet.download_detour !== undefined) {
      throw new Error(`rule_set ${ruleSet.tag} 使用了 sing-box 1.14+ 已废弃字段 download_detour`);
    }
  }
  const evalTags = new Set();
  for (const dnsRule of config.dns?.rules || []) {
    if (dnsRule.strategy !== undefined) {
      throw new Error('dns.rules[].strategy 在 sing-box 1.14+ 已废弃');
    }
    if (dnsRule.rule_set_ip_cidr_accept_empty !== undefined) {
      throw new Error('dns.rules[].rule_set_ip_cidr_accept_empty 在 sing-box 1.14+ 已废弃');
    }
    if (dnsRule.action === 'evaluate') {
      if (!dnsRule.tag) throw new Error('dns.rules evaluate 规则缺少 tag');
      if (evalTags.has(dnsRule.tag)) throw new Error(`dns.rules evaluate tag 重复：${dnsRule.tag}`);
      evalTags.add(dnsRule.tag);
    }
    if (typeof dnsRule.match_response === 'string' && !evalTags.has(dnsRule.match_response)) {
      throw new Error(`dns.rules match_response 引用了未定义的 evaluate tag：${dnsRule.match_response}`);
    }
  }
  const httpClientTags = new Set();
  for (const client of config.http_clients || []) {
    if (!client?.tag) throw new Error('存在缺少 tag 的 http_client');
    httpClientTags.add(client.tag);
    if (client.detour && !allTargetTags.has(client.detour)) {
      throw new Error(`http_client ${client.tag} 引用了不存在的 detour ${client.detour}`);
    }
  }
  if (config.route?.default_http_client && !httpClientTags.has(config.route.default_http_client)) {
    throw new Error(`route.default_http_client 引用了不存在的 http_client：${config.route.default_http_client}`);
  }
  for (const outbound of config.outbounds || []) {
    for (const member of outbound.outbounds || []) {
      if (!allTargetTags.has(member)) throw new Error(`策略组 ${outbound.tag} 引用了不存在的出口 ${member}`);
    }
    if (outbound.default && !outbound.outbounds?.includes(outbound.default)) {
      throw new Error(`策略组 ${outbound.tag} 的默认出口不存在于候选列表`);
    }
    if (outbound.detour && !allTargetTags.has(outbound.detour)) {
      throw new Error(`出口 ${outbound.tag} 引用了不存在的 detour ${outbound.detour}`);
    }
  }
  for (const endpoint of config.endpoints || []) {
    if (endpoint.detour && !allTargetTags.has(endpoint.detour)) {
      throw new Error(`endpoint ${endpoint.tag} 引用了不存在的 detour ${endpoint.detour}`);
    }
  }
  // Check the final graph across both outbounds and endpoints, including custom chain selectors.
  const dependencies = new Map([
    ...(config.outbounds || []).map((outbound) => [
      outbound.tag,
      outbound.outbounds || (outbound.detour ? [outbound.detour] : []),
    ]),
    ...(config.endpoints || []).map((endpoint) => [endpoint.tag, endpoint.detour ? [endpoint.detour] : []]),
  ]);
  const checked = new Set();
  const checking = new Set();
  for (const tag of allTargetTags) {
    const pending = [{ tag, done: false }];
    while (pending.length) {
      const entry = pending.pop();
      if (checked.has(entry.tag)) continue;
      if (entry.done) {
        checking.delete(entry.tag);
        checked.add(entry.tag);
      } else {
        if (checking.has(entry.tag)) throw new Error(`出口依赖存在循环：${entry.tag}`);
        checking.add(entry.tag);
        pending.push({ tag: entry.tag, done: true });
        for (const target of dependencies.get(entry.tag) || []) pending.push({ tag: target, done: false });
      }
    }
  }
  for (const rule of config.route?.rules || []) {
    if (rule.outbound && !allTargetTags.has(rule.outbound)) throw new Error(`路由引用了不存在的出口 ${rule.outbound}`);
  }
  if (!allTargetTags.has(config.route?.final)) throw new Error('默认路由出口不存在');
  const ruleSetTags = new Set((config.route?.rule_set || []).map((r) => r.tag));
  const dnsTags = new Set((config.dns?.servers || []).map((s) => s.tag));

  if (strictDns) {
    if (!config.route?.default_domain_resolver || !dnsTags.has(config.route.default_domain_resolver)) {
      throw new Error('严格 DNS 校验：route.default_domain_resolver 必须指向有效加密 DNS');
    }
    const dnsServerMap = new Map((config.dns?.servers || []).map((s) => [s.tag, s]));
    for (const outbound of config.outbounds || []) {
      if (outbound.domain_resolver === undefined) continue;
      const resolverTag =
        typeof outbound.domain_resolver === 'string' ? outbound.domain_resolver : outbound.domain_resolver?.server;
      const isChainRelayDns =
        outbound.detour === 'Chain Relay' && dnsServerMap.get(resolverTag)?.detour === 'Chain Relay';
      if (resolverTag !== 'dns_cn' && !isChainRelayDns) {
        throw new Error(
          `严格 DNS 校验：outbound ${outbound.tag} 的 domain_resolver 必须指向 dns_cn 或 Chain Relay 加密 DNS`,
        );
      }
    }
    for (const endpoint of config.endpoints || []) {
      if (endpoint.domain_resolver === undefined) continue;
      const resolverTag =
        typeof endpoint.domain_resolver === 'string' ? endpoint.domain_resolver : endpoint.domain_resolver?.server;
      if (resolverTag === 'dns_cn') continue;
      const server = dnsServerMap.get(resolverTag);
      if (endpoint.detour === 'Chain Relay' && server?.detour === 'Chain Relay') continue;
      const allIpPeers =
        Array.isArray(endpoint.peers) &&
        endpoint.peers.length > 0 &&
        endpoint.peers.every((peer) => net.isIP(String(peer?.address || '')) !== 0);
      if (!server || server.detour !== endpoint.tag || !allIpPeers) {
        throw new Error(
          `严格 DNS 校验：endpoint ${endpoint.tag} 的 domain_resolver 必须指向 dns_cn、Chain Relay 或仅含 IP peer 的同出口加密 DNS`,
        );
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
      if (server.detour && !allTargetTags.has(server.detour)) {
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
  dnsCn = DEFAULT_DNS_CN,
  dnsForeign = DEFAULT_DNS_FOREIGN,
  api: providedApi = null,
} = {}) {
  const api = providedApi || loadMihomoApi();
  if (!providedApi) applySettings(api, settings);
  applyGroupDefaults(api, settings.groupDefaults);

  const options = api.ruleOptionsEnable;
  if (options['Chain Proxy'] && !api.customNodes.length) throw new Error('启用链式代理需要自定义节点');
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
          mtu: 1500,
          auto_route: true,
          strict_route: true,
          udp_timeout: '2m',
        },
      ]
    : [];
  const normalizedPort = normalizeMixedPort(mixedPort);
  if (normalizedPort != null && normalizedPort !== 0) {
    inbounds.push({
      tag: 'mixed-in',
      type: 'mixed',
      listen: allowLan ? '::' : '127.0.0.1',
      listen_port: normalizedPort,
    });
  }

  const { outbounds, endpoints } = buildTemplateOutbounds(api, options, active);
  const routes = collectSingboxRoutes(api, options, active);
  const dns = buildIsomorphicHybridDns(api, options, active, { dnsCn, dnsForeign });

  const usedDnsServers = collectReferencedDnsServers(dns, [...outbounds, ...endpoints], ['dns_cn']);
  dns.servers = dns.servers.filter((server) => usedDnsServers.has(server.tag));

  const ruleSetMap = collectRuleSetMap(api, active, { cdn });
  const usedRuleSets = collectReferencedRuleSets([routes, dns.rules]);
  const ruleSets = [];
  for (const [name, spec] of ruleSetMap) {
    if (usedRuleSets.has(name)) ruleSets.push(spec);
  }

  const staggeredRuleSets = staggerRuleSetIntervals(ruleSets);

  const config = {
    log: { level: 'warn', timestamp: true },
    http_clients: [{ tag: 'rule-download', detour: 'Proxy' }],
    experimental: {
      cache_file: { enabled: true, store_fakeip: false },
    },
    dns,
    inbounds,
    ...(endpoints.length ? { endpoints } : {}),
    outbounds,
    route: {
      auto_detect_interface: true,
      default_domain_resolver: 'dns_cn',
      default_http_client: 'rule-download',
      rules: routes,
      rule_set: staggeredRuleSets,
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
  dnsCn = DEFAULT_DNS_CN,
  dnsForeign = DEFAULT_DNS_FOREIGN,
  sources = null,
  skipUnsupportedNodes = false,
} = {}) {
  const api = loadMihomoApi();
  applySettings(api, settings);
  const template = buildSingboxTemplate({ settings, cdn, mixedPort, dnsCn, dnsForeign, api });
  if (!subscription && !sources) {
    return { config: template, text: JSON.stringify(template, null, 2) + '\n', skipped: [] };
  }
  const opts = api.ruleOptionsEnable;
  const { injectSingboxNodes } = require('./singbox-nodes');

  let rawNodes;
  let skipped = [];
  const { mergeSubscriptions, unsupportedField } = require('./singbox-subscriptions');
  if (sources) {
    ({ outbounds: rawNodes, skipped } = mergeSubscriptions(sources, api, opts, { skipUnsupportedNodes }));
  } else if (
    (Array.isArray(subscription) && subscription.some(isClashProxy)) ||
    (!Array.isArray(subscription) && Array.isArray(subscription.proxies) && !Array.isArray(subscription.outbounds))
  ) {
    const single = Array.isArray(subscription) ? { proxies: subscription } : subscription;
    ({ outbounds: rawNodes, skipped } = mergeSubscriptions(
      [{ id: 'single', label: '订阅', subscription: single }],
      api,
      opts,
      {
        qualifyNames: false,
        skipUnsupportedNodes,
      },
    ));
  } else {
    rawNodes = Array.isArray(subscription) ? subscription : subscription.outbounds || [];
  }

  const SKIPPED_CUSTOM_TYPES = new Set(['direct', 'block', 'dns', 'selector', 'urltest']);
  const customOutbounds = [];
  const customEndpoints = [];
  for (const entry of settings.customProxies || []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      const error = new Error('自定义节点格式无效');
      error.issues = [{ source: '自定义节点', reason: '节点条目必须是对象', node: entry }];
      throw error;
    }
    if (!isClashProxy(entry)) {
      const tag = entry.tag ?? entry.name;
      const type = String(entry.type || '').toLowerCase();
      if (typeof tag !== 'string' || !tag.trim() || !type || SKIPPED_CUSTOM_TYPES.has(type)) {
        const error = new Error('自定义节点包含无效节点条目');
        error.issues = [{ source: '自定义节点', reason: '节点缺少有效 tag/name 或 type', node: entry }];
        throw error;
      }
      if (type === 'wireguard') customEndpoints.push(entry);
      else customOutbounds.push(entry);
      continue;
    }
    const unsupported = unsupportedField(entry, { allowWireGuard: true });
    if (unsupported) {
      const error = new Error('自定义节点包含无法转换的字段');
      error.issues = [{ source: '自定义节点', reason: `无法保留节点字段：${unsupported}`, node: entry }];
      throw error;
    }
    const res = convertClashProxy(entry);
    if (res.endpoint) {
      customEndpoints.push(res.endpoint);
      continue;
    }
    if (!res.outbound) {
      const error = new Error('自定义节点转换失败');
      error.issues = [{ source: '自定义节点', reason: res.skipped || '节点无效', node: entry }];
      throw error;
    }
    customOutbounds.push(res.outbound);
  }

  const injectOptions = {
    allowLan: opts['Allow LAN'],
    ...(customOutbounds.length ? { customOutbounds } : {}),
    ...(customEndpoints.length ? { customEndpoints } : {}),
    ...(api.chainRelayNodes.length ? { chainRelayNodes: api.chainRelayNodes } : {}),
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
    defaultOutbounds: { ...api.groupDefaults, ...(settings.groupDefaults || {}) },
  };
  let config = injectSingboxNodes(template, rawNodes, injectOptions);
  if (opts['Chain Proxy'] && customOutbounds.length + customEndpoints.length > 1) {
    const chainExitGroup = config.outbounds.find((ob) => ob.tag === 'Chain Exit');
    const actualCustomExitNames = chainExitGroup?.outbounds || [];
    const customGroupName = 'Chain Exit';
    api.validateGroupDefaults(
      { ...api.groupDefaults, ...(settings.groupDefaults || {}) },
      opts,
      customGroupName,
      actualCustomExitNames,
    );
  }
  const activeGroupNames = new Set(
    api.displayOrder.filter((spec) => opts[spec.option ?? spec.name]).map((spec) => spec.name),
  );
  const warnings = [];
  const requestedDefaults = { ...api.groupDefaults, ...(settings.groupDefaults || {}) };
  const actualDefaults = { ...requestedDefaults };
  const rejectedByRoute = new Set(
    api.displayOrder
      .filter(
        (spec) => activeGroupNames.has(spec.name) && spec.allowReject && requestedDefaults[spec.name] === 'REJECT',
      )
      .map((spec) => spec.name),
  );
  for (const [group, requested] of Object.entries(requestedDefaults)) {
    if (!activeGroupNames.has(group) || rejectedByRoute.has(group)) continue;
    const selected = config.outbounds.find((outbound) => outbound.tag === group)?.default;
    if (selected !== requested) {
      warnings.push({ group, requested, selected: selected || null });
      if (selected) actualDefaults[group] = selected;
    }
  }
  const allowDirectGroupNames = new Set(api.displayOrder.filter((spec) => spec.allowDirect).map((spec) => spec.name));
  if (
    warnings.some(
      ({ group, requested, selected }) =>
        selected &&
        allowDirectGroupNames.has(group) &&
        (group === 'Direct Bulk' || requested === 'Direct' || selected === 'Direct'),
    )
  ) {
    const correctedSettings = { ...settings, groupDefaults: actualDefaults };
    const correctedApi = loadMihomoApi();
    applySettings(correctedApi, correctedSettings);
    const corrected = buildSingboxTemplate({
      settings: correctedSettings,
      cdn,
      mixedPort,
      dnsCn,
      dnsForeign,
      api: correctedApi,
    });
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
    else if (arg === '--skip-unsupported') flags.skipUnsupported = true;
    else if (arg === '--mixed-port' && args[i + 1] && !args[i + 1].startsWith('--')) flags.mixedPort = args[++i];
    else if (
      ['--settings', '--subscription', '--output', '--dns-cn', '--dns-foreign'].includes(arg) &&
      args[i + 1] &&
      !args[i + 1].startsWith('--')
    ) {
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
  const settings = input['x-myProxyRules'] || input;
  const subscription = flags.subscription ? readYaml(flags.subscription) : null;
  if (flags.subscription && !subscription) throw new Error('订阅内容为空或格式无效');
  const requestedOutput = path.resolve(
    flags.output ||
      (subscription
        ? path.join(ROOT, '.local/singbox-expanded.json')
        : flags.cdn
          ? path.join(ROOT, 'Config/singboxTemplate.cdn.json')
          : DEFAULT_OUTPUT),
  );
  const privateInput = Boolean(subscription || settings.customProxies?.length);
  const output = privateInput ? privateOutputPath(requestedOutput) : requestedOutput;

  const { text, skipped } = buildSingbox({
    settings,
    subscription,
    cdn: Boolean(flags.cdn),
    mixedPort: flags.mixedPort ?? null,
    dnsCn: flags.dnsCn || DEFAULT_DNS_CN,
    dnsForeign: flags.dnsForeign || DEFAULT_DNS_FOREIGN,
    skipUnsupportedNodes: Boolean(flags.skipUnsupported),
  });

  if (flags.check) {
    if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== text) {
      throw new Error(`sing-box 模板 ${path.basename(output)} 已过期，请运行 ./tools/npmw run build`);
    }
    console.log(`Verified ${path.basename(output)}`);
  } else {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    if (privateInput) writePrivateOutput(output, text);
    else fs.writeFileSync(output, text, { mode: 0o600 });
    if (skipped.length) {
      const summary = skipped.map((item) => (typeof item === 'string' ? item : `${item.source}：${item.reason}`));
      console.warn(`已跳过 ${skipped.length} 个不支持的节点：${summary.join('；')}`);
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
