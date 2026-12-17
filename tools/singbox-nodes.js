/**
 * myProxyRules sing-box 节点处理核心。
 * 许可：MIT License；Copyright (c) 2026 dgn0md。
 */
'use strict';

const { load } = require('./build');
const { rewriteDnsProviders } = require('./singbox-dns');
const {
  collectReferencedDnsServers,
  collectReferencedRuleSets,
  domesticPrefixProviderNames,
  groupDnsTag,
  preferFirst,
} = require('./shared-utils');
const sourceApi = load();
const TEMPLATE_PLACEHOLDER = '__TEMPLATE_PLACEHOLDER__';
const AUTO_GROUP = sourceApi.autoGroup;
const SIRI_GROUP = sourceApi.siriGroup;
const US_GROUP = sourceApi.usGroup;
const WARP_GROUP = sourceApi.warpGroup;
const AUTOMATION_GROUP = sourceApi.automationGroup;
const AUTOMATION_INBOUND = sourceApi.automationInboundName;
const WARP_STRICT_GROUPS = sourceApi.warpStrictGroups;
const RESTRICTED_SERVICE_GROUPS = new Set(
  sourceApi.displayOrder.filter((spec) => spec.members === 'regions').map((spec) => spec.name),
);
const ALLOW_DIRECT_GROUPS = new Set(sourceApi.displayOrder.filter((spec) => spec.allowDirect).map((spec) => spec.name));
const DEFAULT_PREFERENCES = Object.fromEntries(sourceApi.displayOrder.map((spec) => [spec.name, spec.first ?? null]));
const INVISIBLE_CHARS_REGEX = sourceApi.invisibleCharsRegex;
const FLAG_REGEX = sourceApi.flagRegex;
const ANNOUNCEMENT_FILTER = sourceApi.announcementFilter;
const EXCLUDE_FILTER = sourceApi.excludeFilter;
const AUTO_EXCLUDE_REGEX = sourceApi.autoExcludeRegex;
const REGION_DEFINITIONS = sourceApi.regionDefinitions;
const RATE_DEFINITIONS = sourceApi.rateRegionDefinitions;
const HOME_DEFINITIONS = sourceApi.homeRegionDefinitions;
const EXCLUDED_SERVICE_REGIONS = sourceApi.excludedServiceRegionNames;
const SERVICE_REGION_NAMES = sourceApi.serviceRegionNames;

const COUNTRY_REGION_SET = new Set(REGION_DEFINITIONS);
const COUNTRY_REGION_NAMES = new Set(REGION_DEFINITIONS.map((r) => r.name));
const RATE_REGION_SET = new Set(RATE_DEFINITIONS);
const HOME_REGION_SET = new Set(HOME_DEFINITIONS);
const ALL_REGION_DEFINITIONS = [...REGION_DEFINITIONS, ...RATE_DEFINITIONS, ...HOME_DEFINITIONS];
const TEMPLATE_REGION_TAGS = new Set(
  [...ALL_REGION_DEFINITIONS.map((r) => r.name), 'Other'].flatMap((name) => [name, `${name}-Auto`]),
);

function parseBoolArg(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  throw new Error(`无效布尔参数值：${value}`);
}

function parseOptionalInt(value) {
  if (value === undefined || value === null || value === '' || value === false || value === 'false') return null;
  if (value === '0' || value === 0) return 0;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`无效端口号：${value}`);
  }
  return num;
}

function parseArgs(rawArgs = {}) {
  return {
    mixedPort: parseOptionalInt(rawArgs.mixedPort),
    allowLan: rawArgs.allowLan !== undefined ? parseBoolArg(rawArgs.allowLan, false) : undefined,
    ipv6: rawArgs.ipv6 !== undefined ? parseBoolArg(rawArgs.ipv6, true) : undefined,
    blockProxyQuic: rawArgs.blockProxyQuic !== undefined ? parseBoolArg(rawArgs.blockProxyQuic, false) : undefined,
    directDomestic: rawArgs.directDomestic !== undefined ? parseBoolArg(rawArgs.directDomestic, true) : undefined,
    filterLowRate: parseBoolArg(rawArgs.filterLowRate, false),
    filterHighRate: parseBoolArg(rawArgs.filterHighRate, false),
    filterInfoNodes: parseBoolArg(rawArgs.filterInfoNodes, true),
    allNodesInServiceGroups: parseBoolArg(rawArgs.allNodesInServiceGroups, false),
    regionAutoGroups: parseBoolArg(rawArgs.regionAutoGroups, true),
    rateNodeGroups: parseBoolArg(rawArgs.rateNodeGroups, true),
    residentialNodeGroup: parseBoolArg(rawArgs.residentialNodeGroup, true),
    preferIpv4Nodes: parseBoolArg(rawArgs.preferIpv4Nodes, false),
    preferIpv6Nodes: parseBoolArg(rawArgs.preferIpv6Nodes, false),
    dnsCn: Array.isArray(rawArgs.dnsCn)
      ? rawArgs.dnsCn
      : rawArgs.dnsCn
        ? String(rawArgs.dnsCn).toLowerCase()
        : undefined,
    dnsForeign: Array.isArray(rawArgs.dnsForeign)
      ? rawArgs.dnsForeign
      : rawArgs.dnsForeign
        ? String(rawArgs.dnsForeign).toLowerCase()
        : undefined,
    customOutbounds: Array.isArray(rawArgs.customOutbounds) ? rawArgs.customOutbounds : [],
    customEndpoints: Array.isArray(rawArgs.customEndpoints) ? rawArgs.customEndpoints : [],
    defaultOutbounds: rawArgs.defaultOutbounds || {},
  };
}

function stripInvisible(name) {
  return typeof name === 'string' ? name.replace(INVISIBLE_CHARS_REGEX, '') : name;
}

function classifyNode(tag, cache = new Map(), matchName) {
  if (cache.has(tag)) return cache.get(tag);
  const matchableName = matchName ?? stripInvisible(tag);
  const regions = [];
  for (const region of REGION_DEFINITIONS) {
    if (region.nameRegex.test(matchableName) || region.exactCodeRegex?.test(matchableName)) regions.push(region);
  }
  if (!regions.length && FLAG_REGEX.test(matchableName)) {
    for (const region of REGION_DEFINITIONS) if (matchableName.includes(region.flag)) regions.push(region);
  }
  for (const region of RATE_DEFINITIONS) if (region.regex.test(matchableName)) regions.push(region);
  for (const region of HOME_DEFINITIONS) if (region.regex.test(matchableName)) regions.push(region);
  cache.set(tag, regions);
  return regions;
}

function normalizeNode(outbound, cache = new Map(), matchName) {
  const originalTag = outbound.tag ?? outbound.name;
  const flag = (matchName ?? originalTag).match(FLAG_REGEX)?.[0];
  const nameWithoutFlag = (flag ? originalTag.replace(flag, '') : originalTag).replace(/\s+/g, ' ').trim();
  const matchedRegions = classifyNode(originalTag, cache, matchName);
  const regionFlag = matchedRegions.find((region) => region.flag)?.flag || flag;
  const normalizedTag = regionFlag ? `${regionFlag} ${nameWithoutFlag}` : nameWithoutFlag;
  if (normalizedTag !== originalTag) cache.set(normalizedTag, matchedRegions);
  return { ...outbound, tag: normalizedTag };
}

function repairDetour(outbound, renameMap, liveTags) {
  const target = outbound.detour;
  if (!target) return outbound;
  if (renameMap.has(target)) return { ...outbound, detour: renameMap.get(target) };
  if (liveTags.has(target)) return outbound;
  const copy = { ...outbound };
  delete copy.detour;
  return copy;
}

const UNTRUSTED_NODE_FIELDS = [
  'domain_strategy',
  'bind_interface',
  'routing_mark',
  'inet4_bind_address',
  'inet6_bind_address',
  'override_address',
  'override_port',
];
const VALID_IP_STRATEGIES = new Set(['prefer_ipv4', 'prefer_ipv6', 'ipv4_only', 'ipv6_only']);

function sanitizeAirportOutbound(outbound) {
  const clean = { ...outbound };
  delete clean.name;
  delete clean.__classificationName;
  for (const field of UNTRUSTED_NODE_FIELDS) delete clean[field];
  if (clean.tls && typeof clean.tls === 'object' && 'certificate_sha256' in clean.tls) {
    const tls = { ...clean.tls };
    delete tls.certificate_sha256;
    clean.tls = tls;
  }
  if (clean.domain_resolver !== undefined) {
    const dr = clean.domain_resolver;
    const validDr =
      dr &&
      typeof dr === 'object' &&
      dr.server === 'dns_cn' &&
      (dr.strategy === undefined || VALID_IP_STRATEGIES.has(dr.strategy));
    if (!validDr) delete clean.domain_resolver;
  }
  return clean;
}

function prepareOutbounds(rawOutbounds, opts, cache, reservedTags = new Set()) {
  const lowRateRegex = opts.filterLowRate ? RATE_DEFINITIONS[0].regex : null;
  const highRateRegex = opts.filterHighRate ? RATE_DEFINITIONS[1].regex : null;
  const skipTypes = new Set(['direct', 'block', 'dns', 'selector', 'urltest']);

  const renameMap = new Map();
  const normalized = [];
  const uniqueTags = new Set();
  const finalTagByName = new Map();

  for (const item of rawOutbounds || []) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.type || '').toLowerCase();
    if (!type || skipTypes.has(type)) continue;
    const rawTag = item.tag ?? item.name;
    if (typeof rawTag !== 'string' || !rawTag.trim()) continue;

    const matchableName = stripInvisible(item.__classificationName || rawTag);
    if (lowRateRegex?.test(matchableName) || highRateRegex?.test(matchableName)) continue;

    if (opts.filterInfoNodes) {
      if (ANNOUNCEMENT_FILTER.test(matchableName)) continue;
      const isRegion = classifyNode(rawTag, cache, matchableName).some((r) => COUNTRY_REGION_SET.has(r));
      if (!isRegion && EXCLUDE_FILTER.test(matchableName)) continue;
    }

    const sanitized = sanitizeAirportOutbound(item);
    const clean = normalizeNode(sanitized, cache, matchableName);
    const existing = finalTagByName.get(clean.tag);
    if (existing !== undefined) {
      renameMap.set(rawTag, existing);
      continue;
    }
    const baseTag = clean.tag;
    let index = 1;
    while (reservedTags.has(clean.tag) || uniqueTags.has(clean.tag)) {
      clean.tag = index === 1 ? `${baseTag} Node` : `${baseTag} Node ${index}`;
      index++;
    }
    finalTagByName.set(baseTag, clean.tag);
    if (clean.tag !== baseTag) cache.set(clean.tag, classifyNode(baseTag, cache, matchableName));
    if (clean.tag !== rawTag) renameMap.set(rawTag, clean.tag);
    const classificationTag = item.__classificationName
      ? normalizeNode({ ...sanitized, tag: item.__classificationName }, cache, matchableName).tag
      : clean.tag;
    opts.matchNames?.set(clean.tag, stripInvisible(classificationTag));
    uniqueTags.add(clean.tag);
    normalized.push(clean);
  }

  if (!normalized.length) {
    throw new Error('订阅中未找到任何可用代理节点，请检查订阅内容或过滤参数');
  }

  let nodes = normalized.map((node) => repairDetour(node, renameMap, uniqueTags));
  const ipStrategy =
    opts.preferIpv4Nodes && !opts.preferIpv6Nodes
      ? 'prefer_ipv4'
      : opts.preferIpv6Nodes && !opts.preferIpv4Nodes
        ? 'prefer_ipv6'
        : null;
  if (ipStrategy) {
    nodes = nodes.map((node) => ({
      ...node,
      domain_resolver: { server: 'dns_cn', strategy: ipStrategy },
      fallback_delay: '150ms',
    }));
  }
  return nodes;
}

function buildRegionGroups(nodes, customNodes, opts, cache) {
  const membersByRegion = Object.fromEntries(ALL_REGION_DEFINITIONS.map((r) => [r.name, []]));
  const otherTags = [];

  const addNode = (node) => {
    const matched = classifyNode(node.tag, cache);
    const isCountry = matched.some((r) => COUNTRY_REGION_SET.has(r));
    for (const r of matched) membersByRegion[r.name].push(node.tag);
    if (!isCountry) otherTags.push(node.tag);
  };
  for (const node of nodes) addNode(node);
  for (const node of customNodes) addNode(node);

  const regionEntries = (name, members) => {
    if (!opts.regionAutoGroups || members.length <= 1) {
      return [{ tag: name, type: 'selector', outbounds: members, default: members[0] }];
    }
    const autoName = `${name}-Auto`;
    const isCountry = COUNTRY_REGION_NAMES.has(name);
    const selectMembers = isCountry ? [autoName, ...members] : [...members, autoName];
    return [
      { tag: name, type: 'selector', outbounds: selectMembers, default: selectMembers[0] },
      {
        tag: autoName,
        type: 'urltest',
        outbounds: members,
        url: 'https://www.apple.com/library/test/success.html',
        interval: '10m',
        tolerance: 50,
        idle_timeout: '15m',
      },
    ];
  };

  const groups = [];
  const selectNames = [];
  for (const def of ALL_REGION_DEFINITIONS) {
    const members = membersByRegion[def.name];
    if (!members.length) continue;
    if (!opts.rateNodeGroups && RATE_REGION_SET.has(def)) continue;
    if (!opts.residentialNodeGroup && HOME_REGION_SET.has(def)) continue;
    selectNames.push(def.name);
    groups.push(...regionEntries(def.name, members));
  }
  if (otherTags.length) {
    selectNames.push('Other');
    groups.push(...regionEntries('Other', otherTags));
  }
  return { regionGroups: groups, selectRegionNames: selectNames };
}

function applyOverrides(config, opts) {
  if (opts.mixedPort === 0) {
    config.inbounds = config.inbounds.filter((ib) => ib.type !== 'mixed');
  } else if (opts.mixedPort != null) {
    const listen = opts.allowLan ? '::' : '127.0.0.1';
    const existing = config.inbounds.find((ib) => ib.type === 'mixed');
    if (existing) {
      existing.listen = listen;
      existing.listen_port = opts.mixedPort;
    } else {
      config.inbounds.push({ tag: 'mixed-in', type: 'mixed', listen, listen_port: opts.mixedPort });
    }
  } else if (opts.allowLan !== undefined) {
    const existing = config.inbounds.find((ib) => ib.type === 'mixed');
    if (existing) existing.listen = opts.allowLan ? '::' : '127.0.0.1';
  }

  if (opts.ipv6 !== undefined) {
    const tun = config.inbounds.find((ib) => ib.type === 'tun');
    if (tun) {
      tun.address = opts.ipv6 ? ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'] : ['172.19.0.1/30'];
    }
    const fakeip = config.dns?.servers?.find((s) => s.type === 'fakeip');
    if (fakeip) {
      if (opts.ipv6) fakeip.inet6_range = '2001:2::/48';
      else delete fakeip.inet6_range;
    }
    if (opts.ipv6) delete config.dns.strategy;
    else config.dns.strategy = 'ipv4_only';
    if (!opts.ipv6 && Array.isArray(config.endpoints)) {
      config.endpoints = config.endpoints.map((ep) => ({
        ...ep,
        ...(Array.isArray(ep.address) ? { address: ep.address.filter((addr) => !String(addr).includes(':')) } : {}),
        ...(Array.isArray(ep.peers)
          ? {
              peers: ep.peers.map((peer) => ({
                ...peer,
                ...(Array.isArray(peer.allowed_ips)
                  ? { allowed_ips: peer.allowed_ips.filter((cidr) => !String(cidr).includes(':')) }
                  : {}),
              })),
            }
          : {}),
      }));
    }
  }

  if (opts.dnsCn !== undefined || opts.dnsForeign !== undefined) {
    rewriteDnsProviders(config, { dnsCn: opts.dnsCn, dnsForeign: opts.dnsForeign });
  }

  if (opts.directDomestic === false) {
    const domesticPrefixSets = new Set(domesticPrefixProviderNames(sourceApi));
    const isDomesticPrefixRule = (rule) =>
      (Array.isArray(rule.rule_set) && rule.rule_set.every((s) => domesticPrefixSets.has(s))) ||
      (rule.type === 'logical' &&
        rule.mode === 'and' &&
        Array.isArray(rule.rules) &&
        rule.rules.some(
          (sub) => !sub.invert && Array.isArray(sub.rule_set) && sub.rule_set.every((s) => domesticPrefixSets.has(s)),
        ));
    const isGeolocationCnRule = (rule) =>
      (Array.isArray(rule.rule_set) && rule.rule_set[0] === 'geolocation-cn') ||
      (rule.type === 'logical' &&
        rule.mode === 'and' &&
        Array.isArray(rule.rules) &&
        rule.rules.some((sub) => sub.type === 'logical' && sub.mode === 'or') &&
        rule.rules.some(
          (sub) =>
            Array.isArray(sub.rule_set) && (sub.rule_set.includes('geolocation-cn') || sub.rule_set.includes('cn_ip')),
        ));
    const isDomesticLogicalRule = (rule) =>
      rule.type === 'logical' &&
      rule.mode === 'and' &&
      Array.isArray(rule.rules) &&
      rule.rules.some((r) => Array.isArray(r.rule_set) && r.rule_set.includes('cn'));

    config.route.rules = config.route.rules.filter(
      (rule) => !isDomesticPrefixRule(rule) && !isGeolocationCnRule(rule) && !isDomesticLogicalRule(rule),
    );
    const removedEvalTags = new Set();
    const shouldDropDomesticDns = (rule) => isDomesticPrefixRule(rule) || isDomesticLogicalRule(rule);
    const nextDnsRules = [];
    for (const rule of config.dns.rules) {
      if (shouldDropDomesticDns(rule)) {
        if (rule.action === 'evaluate' && rule.tag) removedEvalTags.add(rule.tag);
        continue;
      }
      if (typeof rule.match_response === 'string' && removedEvalTags.has(rule.match_response)) {
        continue;
      }
      nextDnsRules.push(rule);
    }
    config.dns.rules = nextDnsRules;
  }
}

function buildProxyQuicBlockRule(config) {
  const bulkMap = {
    'Apple Bulk': 'apple_bulk_direct',
    'Microsoft Bulk': 'microsoft_bulk_direct',
    'Games Bulk': 'overseas_games_bulk_direct',
    'PikPak Bulk': 'pikpak_bulk_direct',
  };
  const directRuleSets = new Set(['cn']);
  for (const ob of config.outbounds) {
    if (bulkMap[ob.tag] && ob.outbounds?.[0] === 'Direct') {
      directRuleSets.add(bulkMap[ob.tag]);
    }
  }
  for (const rule of config.route.rules) {
    if (rule.outbound === 'Direct' && !rule.inbound && Array.isArray(rule.rule_set)) {
      for (const s of rule.rule_set) directRuleSets.add(s);
    }
  }
  return {
    type: 'logical',
    mode: 'and',
    rules: [{ network: 'udp' }, { port: 443 }, { rule_set: [...directRuleSets], invert: true }],
    action: 'reject',
  };
}

function findQuicInsertIndex(rules) {
  const dnsIdx = rules.findIndex((r) => r.protocol === 'dns' && r.action === 'hijack-dns');
  if (dnsIdx !== -1) return dnsIdx + 1;
  const sniffIdx = rules.findIndex((r) => r.action === 'sniff');
  if (sniffIdx !== -1) return sniffIdx + 1;
  const reject853Idx = rules.findIndex((r) => r.port === 853 && r.action === 'reject');
  return reject853Idx !== -1 ? reject853Idx + 1 : 0;
}

function applyNoUdpQuicFallback(config) {
  const outboundMap = new Map([...(config.outbounds || []), ...(config.endpoints || [])].map((ob) => [ob.tag, ob]));
  const memo = new Map();
  const outboundSupportsNonDirectUdp = (tag, visiting = new Set()) => {
    if (memo.has(tag)) return memo.get(tag);
    if (tag === 'Direct') return true;
    const ob = outboundMap.get(tag);
    if (!ob || visiting.has(tag)) return false;
    if (ob.type === 'direct') return true;
    visiting.add(tag);
    let supported = false;
    if (ob.type === 'selector') {
      if (ob.default === 'Direct') {
        supported = true;
      } else {
        supported = (ob.outbounds || [])
          .filter((member) => member !== 'Direct')
          .some((member) => outboundSupportsNonDirectUdp(member, visiting));
      }
    } else if (ob.type === 'urltest') {
      supported = (ob.outbounds || []).some((member) => outboundSupportsNonDirectUdp(member, visiting));
    } else {
      supported =
        ob.type !== 'http' && ob.network !== 'tcp' && (!ob.detour || outboundSupportsNonDirectUdp(ob.detour, visiting));
    }
    visiting.delete(tag);
    memo.set(tag, supported);
    return supported;
  };

  const isDirectTarget = (tag) => {
    if (!tag || tag === 'Direct') return true;
    const ob = outboundMap.get(tag);
    return ob?.type === 'direct' || (ob?.type === 'selector' && ob.default === 'Direct');
  };

  const nonDirectTargets = new Set();
  for (const rule of config.route.rules) {
    if (rule.outbound && !isDirectTarget(rule.outbound)) nonDirectTargets.add(rule.outbound);
  }
  if (config.route?.final && !isDirectTarget(config.route.final)) {
    nonDirectTargets.add(config.route.final);
  }

  if (nonDirectTargets.size > 0 && [...nonDirectTargets].every((target) => !outboundSupportsNonDirectUdp(target))) {
    config.route.rules.splice(findQuicInsertIndex(config.route.rules), 0, buildProxyQuicBlockRule(config));
    return;
  }

  const nextRules = [];
  for (const rule of config.route.rules) {
    if (
      rule.outbound &&
      !isDirectTarget(rule.outbound) &&
      Array.isArray(rule.rule_set) &&
      rule.rule_set.length > 0 &&
      rule.network !== 'tcp' &&
      !outboundSupportsNonDirectUdp(rule.outbound)
    ) {
      const prev = nextRules.at(-1);
      const alreadyGuarded =
        prev?.type === 'logical' &&
        prev.mode === 'and' &&
        prev.action === 'reject' &&
        Array.isArray(prev.rules) &&
        prev.rules.some((sub) => sub.network === 'udp') &&
        prev.rules.some((sub) => sub.port === 443) &&
        prev.rules.some(
          (sub) => Array.isArray(sub.rule_set) && JSON.stringify(sub.rule_set) === JSON.stringify(rule.rule_set),
        );
      if (!alreadyGuarded) {
        nextRules.push({
          type: 'logical',
          mode: 'and',
          rules: [{ network: 'udp' }, { port: 443 }, { rule_set: [...rule.rule_set] }],
          action: 'reject',
        });
      }
    } else if (
      rule.outbound === AUTOMATION_GROUP &&
      rule.type === 'logical' &&
      rule.mode === 'or' &&
      Array.isArray(rule.rules) &&
      !outboundSupportsNonDirectUdp(rule.outbound)
    ) {
      nextRules.push({
        type: 'logical',
        mode: 'and',
        rules: [{ network: 'udp' }, { port: 443 }, { type: 'logical', mode: 'or', rules: rule.rules }],
        action: 'reject',
      });
    } else if (
      rule.outbound &&
      !isDirectTarget(rule.outbound) &&
      Array.isArray(rule.inbound) &&
      rule.inbound.length > 0 &&
      !rule.rule_set &&
      rule.network !== 'tcp' &&
      !outboundSupportsNonDirectUdp(rule.outbound)
    ) {
      nextRules.push({
        type: 'logical',
        mode: 'and',
        rules: [{ network: 'udp' }, { port: 443 }, { inbound: [...rule.inbound] }],
        action: 'reject',
      });
    }
    nextRules.push(rule);
  }
  config.route.rules = nextRules;
}

function syncQuicBlockRule(config, opts) {
  const isQuicBlockRule = (rule) =>
    rule.type === 'logical' &&
    rule.mode === 'and' &&
    rule.action === 'reject' &&
    Array.isArray(rule.rules) &&
    rule.rules.some((r) => r.network === 'udp') &&
    rule.rules.some((r) => r.port === 443);

  const existingIndex = config.route.rules.findIndex(isQuicBlockRule);
  const shouldEnable = opts.blockProxyQuic !== undefined ? opts.blockProxyQuic : existingIndex !== -1;
  if (existingIndex !== -1) config.route.rules.splice(existingIndex, 1);
  if (!shouldEnable) {
    applyNoUdpQuicFallback(config);
    return;
  }

  config.route.rules.splice(findQuicInsertIndex(config.route.rules), 0, buildProxyQuicBlockRule(config));
}

function rewriteDegradedGroup(config, groupTag) {
  const dnsTag = groupTag === SIRI_GROUP ? 'dns_siri' : groupDnsTag(groupTag);
  const degradedServerTags = new Set(
    (config.dns.servers || []).filter((s) => s.tag === dnsTag || s.detour === groupTag).map((s) => s.tag),
  );

  config.route.rules = config.route.rules.map((rule) => {
    if (rule.outbound !== groupTag) return rule;
    const copy = { ...rule, action: 'reject' };
    delete copy.outbound;
    return copy;
  });

  const degradedRuleSets = new Set();
  const degradedEvalTags = new Set();
  const replacedRuleSetKeys = new Set();
  const nextDnsRules = [];
  for (const rule of config.dns.rules) {
    if (typeof rule.server === 'string' && degradedServerTags.has(rule.server)) {
      if (Array.isArray(rule.rule_set)) {
        for (const rs of rule.rule_set) degradedRuleSets.add(rs);
      }
      if (rule.action === 'evaluate') {
        if (rule.tag) degradedEvalTags.add(rule.tag);
        const key = JSON.stringify(rule.rule_set || []);
        if (!replacedRuleSetKeys.has(key)) {
          replacedRuleSetKeys.add(key);
          nextDnsRules.push({ rule_set: [...(rule.rule_set || [])], action: 'predefined', rcode: 'NXDOMAIN' });
        }
      } else {
        const copy = { ...rule, action: 'predefined', rcode: 'NXDOMAIN' };
        delete copy.server;
        nextDnsRules.push(copy);
      }
      continue;
    }
    if (typeof rule.match_response === 'string' && degradedEvalTags.has(rule.match_response)) {
      continue;
    }
    if (
      rule.action === 'predefined' &&
      rule.rcode === 'SERVFAIL' &&
      Array.isArray(rule.rule_set) &&
      replacedRuleSetKeys.has(JSON.stringify(rule.rule_set))
    ) {
      continue;
    }
    nextDnsRules.push(rule);
  }
  config.dns.rules = nextDnsRules;

  if (degradedRuleSets.size) {
    const isFakeIpOrHttpsShortCircuit = (rule) =>
      rule.type === 'logical' &&
      rule.mode === 'and' &&
      Array.isArray(rule.rules) &&
      (rule.server === 'dns_fakeip' ||
        (rule.action === 'predefined' &&
          rule.rcode === 'NOERROR' &&
          rule.rules.some(
            (sub) =>
              Array.isArray(sub.query_type) && (sub.query_type.includes('HTTPS') || sub.query_type.includes('SVCB')),
          )));
    config.dns.rules = config.dns.rules
      .map((rule) => {
        if (!isFakeIpOrHttpsShortCircuit(rule)) {
          return rule;
        }
        const nextSubRules = [];
        for (const sub of rule.rules) {
          if (Array.isArray(sub.rule_set) && !sub.invert) {
            const filtered = sub.rule_set.filter((rs) => !degradedRuleSets.has(rs));
            if (!filtered.length) return null;
            nextSubRules.push({ ...sub, rule_set: filtered });
          } else {
            nextSubRules.push(sub);
          }
        }
        return { ...rule, rules: nextSubRules };
      })
      .filter(Boolean);
  }

  config.dns.servers = config.dns.servers.filter((s) => !degradedServerTags.has(s.tag));
}

function injectSingboxNodes(template, rawOutbounds, rawArgs = {}) {
  const config = JSON.parse(JSON.stringify(template));
  const opts = parseArgs(rawArgs);
  opts.matchNames = new Map();
  const cache = new Map();
  const warpSelectorTemplate = config.outbounds.find((o) => o.tag === WARP_GROUP);
  const templateWarpTags = new Set(warpSelectorTemplate?.outbounds || []);
  const reservedTags = new Set([
    ...config.outbounds.map((o) => o.tag),
    ...(config.endpoints || []).map((e) => e.tag),
    ...TEMPLATE_REGION_TAGS,
    'Custom Nodes',
    'Chain Exit',
    'Chain Relay',
    'Proxy-Auto',
    AUTOMATION_GROUP,
    WARP_GROUP,
    TEMPLATE_PLACEHOLDER,
  ]);

  const subscriptionNodes = prepareOutbounds(rawOutbounds, opts, cache, reservedTags);
  const subscriptionTags = subscriptionNodes.map((n) => n.tag);

  // Support optional custom outbounds & custom endpoints (e.g., Chain Proxy / custom nodes).
  const hasChain = config.outbounds.some((o) => o.tag === 'Chain Relay');
  const existingCustomGroup = config.outbounds.find((o) => o.tag === 'Custom Nodes' || o.tag === 'Chain Exit');
  const usedTags = new Set([...subscriptionTags, ...reservedTags]);
  const customNodes = [];
  for (const rawCustom of opts.customOutbounds) {
    if (!rawCustom || typeof rawCustom !== 'object') continue;
    const normalized = normalizeNode(sanitizeAirportOutbound(rawCustom), cache);
    let tag = normalized.tag;
    if (usedTags.has(tag)) {
      const flag = tag.match(FLAG_REGEX)?.[0];
      let body = (flag ? tag.replace(flag, '') : tag).trim();
      while (usedTags.has(tag)) {
        body = `Custom-${body}`;
        tag = flag ? `${flag} ${body}` : body;
      }
      cache.set(tag, classifyNode(normalized.tag, cache));
    }
    usedTags.add(tag);
    customNodes.push({
      ...normalized,
      tag,
      ...(hasChain ? { detour: 'Chain Relay' } : {}),
    });
  }

  const customEndpoints = [];
  for (const rawEp of opts.customEndpoints) {
    if (!rawEp || typeof rawEp !== 'object') continue;
    const cleanEp = { ...rawEp };
    delete cleanEp.name;
    const rawTag = String(cleanEp.tag || '').trim();
    if (!rawTag) continue;
    const normalized = normalizeNode({ ...cleanEp, tag: rawTag }, cache);
    let tag = normalized.tag;
    if (usedTags.has(tag)) {
      const flag = tag.match(FLAG_REGEX)?.[0];
      let body = (flag ? tag.replace(flag, '') : tag).trim();
      while (usedTags.has(tag)) {
        body = `Custom-${body}`;
        tag = flag ? `${flag} ${body}` : body;
      }
      cache.set(tag, classifyNode(normalized.tag, cache));
    }
    usedTags.add(tag);
    customEndpoints.push({
      ...normalized,
      tag,
      ...(hasChain ? { detour: 'Chain Relay' } : {}),
    });
  }

  const customTags = [...customNodes.map((n) => n.tag), ...customEndpoints.map((ep) => ep.tag)];
  const allNodeTags = [...subscriptionTags, ...customTags];
  const { regionGroups, selectRegionNames } = buildRegionGroups(
    subscriptionNodes,
    hasChain ? [] : [...customNodes, ...customEndpoints],
    opts,
    cache,
  );
  const eligibleServiceRegions = selectRegionNames.filter((name) => SERVICE_REGION_NAMES.has(name));

  const allByTag = new Map([...subscriptionNodes, ...customNodes, ...customEndpoints].map((node) => [node.tag, node]));
  const udpMemo = new Map();
  const outboundSupportsUdp = (node, visiting = new Set()) => {
    if (!node) return false;
    if (udpMemo.has(node.tag)) return udpMemo.get(node.tag);
    if (visiting.has(node.tag)) return false;
    if (node.type === 'http' || node.network === 'tcp') {
      udpMemo.set(node.tag, false);
      return false;
    }
    if (!node.detour) {
      udpMemo.set(node.tag, true);
      return true;
    }
    visiting.add(node.tag);
    const upstream = allByTag.get(node.detour);
    const supported = upstream ? outboundSupportsUdp(upstream, visiting) : true;
    visiting.delete(node.tag);
    udpMemo.set(node.tag, supported);
    return supported;
  };
  const regionNodes = hasChain ? subscriptionNodes : [...subscriptionNodes, ...customNodes, ...customEndpoints];
  const selectRegionSet = new Set(selectRegionNames);
  const udpCapableRegions = new Set();
  for (const node of regionNodes) {
    if (!outboundSupportsUdp(node)) continue;
    const matchName = opts.matchNames.get(node.tag) || stripInvisible(node.tag);
    for (const region of classifyNode(node.tag, cache, matchName)) {
      if (selectRegionSet.has(region.name)) udpCapableRegions.add(region.name);
    }
  }
  const activeWarpEndpoints = (config.endpoints || []).filter(
    (ep) => templateWarpTags.has(ep.tag) && udpCapableRegions.has(ep.detour),
  );
  const activeWarpTags = activeWarpEndpoints.map((ep) => ep.tag);
  const activeStrictWarpTags = activeWarpEndpoints
    .filter((ep) => SERVICE_REGION_NAMES.has(ep.detour))
    .map((ep) => ep.tag);
  const activeWarpGroupTags = activeWarpTags.length ? [WARP_GROUP] : [];
  const activeWarpPoolTags = [...activeWarpGroupTags, ...activeWarpTags];

  // Locate existing non-region, non-direct, non-placeholder policy groups in template order.
  const directTags = new Set(
    config.outbounds.filter((o) => o.type === 'direct' && o.tag !== TEMPLATE_PLACEHOLDER).map((o) => o.tag),
  );
  const baseGroupTags = config.outbounds.filter((o) => o.tag === 'Manual' || o.tag === AUTO_GROUP).map((o) => o.tag);

  const autoNodeTags = (hasChain ? subscriptionTags : subscriptionTags.concat(customTags)).filter(
    (tag) => !AUTO_EXCLUDE_REGEX.test(opts.matchNames.get(tag) || stripInvisible(tag)),
  );
  const activeBaseTags = baseGroupTags.filter((tag) => tag !== AUTO_GROUP || autoNodeTags.length > 0);
  const hasAuto = activeBaseTags.includes(AUTO_GROUP);

  const customGroupTag = customTags.length ? (hasChain ? 'Chain Exit' : 'Custom Nodes') : null;
  const customGroupNames = customGroupTag ? [customGroupTag] : [];
  const chainOptionNames = hasChain && customTags.length ? ['Chain Exit', 'Proxy-Auto'] : [];

  const serviceMembers = [
    'Proxy',
    ...customGroupNames,
    ...(chainOptionNames.length ? ['Proxy-Auto'] : []),
    ...activeBaseTags,
    ...selectRegionNames,
    ...activeWarpPoolTags,
    ...(opts.allNodesInServiceGroups ? allNodeTags : []),
  ];

  const preservedOutbounds = [];
  const degradedGroups = [];

  for (const ob of config.outbounds) {
    if (ob.tag === TEMPLATE_PLACEHOLDER) continue;
    if (TEMPLATE_REGION_TAGS.has(ob.tag)) continue;
    if (ob.type === 'direct') {
      preservedOutbounds.push(ob);
      continue;
    }
    if (ob.tag === 'Direct') {
      preservedOutbounds.push({ ...ob, outbounds: [...directTags], default: [...directTags][0] });
      continue;
    }
    if (ob.tag === WARP_GROUP) {
      if (activeWarpTags.length) {
        const members = preferFirst(activeWarpTags, `${US_GROUP} WARP`);
        preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      }
      continue;
    }
    if (ob.tag === 'Custom Nodes' || ob.tag === 'Chain Exit') {
      if (customTags.length) {
        preservedOutbounds.push({ ...ob, tag: customGroupTag, outbounds: customTags, default: customTags[0] });
      }
      continue;
    }
    if (ob.tag === 'Chain Relay') {
      if (hasChain && customTags.length) {
        const relayMembers = ['Proxy-Auto', ...(hasAuto ? [AUTO_GROUP] : []), ...eligibleServiceRegions];
        preservedOutbounds.push({ ...ob, outbounds: relayMembers, default: relayMembers[0] });
      }
      continue;
    }
    if (ob.tag === 'Proxy-Auto') {
      if (hasChain && customTags.length) {
        preservedOutbounds.push({ ...ob, outbounds: subscriptionTags });
      }
      continue;
    }
    if (ob.tag === 'Proxy') {
      const members = preferFirst(
        [
          ...selectRegionNames,
          ...activeBaseTags,
          ...customGroupNames,
          ...(chainOptionNames.length ? ['Proxy-Auto'] : []),
          ...activeWarpGroupTags,
        ],
        hasAuto ? AUTO_GROUP : null,
      );
      preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      continue;
    }
    if (ob.tag === 'Manual') {
      preservedOutbounds.push({ ...ob, outbounds: allNodeTags, default: allNodeTags[0] });
      continue;
    }
    if (ob.tag === AUTO_GROUP) {
      if (autoNodeTags.length) {
        preservedOutbounds.push({ ...ob, outbounds: autoNodeTags });
      }
      continue;
    }
    if (ob.tag === 'Final') {
      const members = ['Proxy', 'Direct', ...selectRegionNames, ...activeWarpGroupTags, ...chainOptionNames];
      preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      continue;
    }
    if (ob.tag === AUTOMATION_GROUP) {
      const combined = [
        ...eligibleServiceRegions,
        ...(chainOptionNames.length ? ['Proxy-Auto'] : []),
        ...activeStrictWarpTags,
        'Proxy',
      ];
      const members = preferFirst(combined, opts.defaultOutbounds[ob.tag] ?? DEFAULT_PREFERENCES[ob.tag]);
      preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      continue;
    }
    if (RESTRICTED_SERVICE_GROUPS.has(ob.tag)) {
      let combined;
      if (ob.tag === SIRI_GROUP) {
        combined = [...eligibleServiceRegions, ...chainOptionNames];
      } else if (WARP_STRICT_GROUPS.has(ob.tag)) {
        combined = [
          ...eligibleServiceRegions,
          ...customGroupNames,
          ...(chainOptionNames.length ? ['Proxy-Auto'] : []),
          ...activeStrictWarpTags,
        ];
      } else {
        combined = [
          ...eligibleServiceRegions,
          ...customGroupNames,
          ...(chainOptionNames.length ? ['Proxy-Auto'] : []),
          ...activeWarpPoolTags,
        ];
      }
      if (!combined.length) {
        degradedGroups.push(ob.tag);
        continue;
      }
      const members = preferFirst(combined, opts.defaultOutbounds[ob.tag] ?? DEFAULT_PREFERENCES[ob.tag]);
      preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      continue;
    }

    const allowDirect = ALLOW_DIRECT_GROUPS.has(ob.tag) || ob.outbounds?.includes('Direct');
    const rawMembers = allowDirect ? [...serviceMembers, 'Direct'] : [...serviceMembers];
    const members = preferFirst(rawMembers, opts.defaultOutbounds[ob.tag] ?? DEFAULT_PREFERENCES[ob.tag]);
    preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
  }

  // If customNodes/customEndpoints were provided externally when template didn't pre-declare Custom Nodes group, create it.
  if (customTags.length && !existingCustomGroup) {
    preservedOutbounds.splice(1, 0, {
      tag: customGroupTag,
      type: 'selector',
      outbounds: customTags,
      default: customTags[0],
    });
  }

  const finalIndex = preservedOutbounds.findIndex((o) => o.tag === 'Final');
  const directIndex = preservedOutbounds.findIndex((o) => o.tag === 'Direct');
  const insertAt = directIndex !== -1 ? directIndex + 1 : finalIndex + 1;
  preservedOutbounds.splice(insertAt, 0, ...regionGroups);
  config.outbounds = [...preservedOutbounds, ...subscriptionNodes, ...customNodes];

  const finalEndpoints = [...activeWarpEndpoints, ...customEndpoints];
  if (finalEndpoints.length) config.endpoints = finalEndpoints;
  else delete config.endpoints;

  if (!hasAuto) {
    for (const server of config.dns?.servers || []) {
      if (server.detour === AUTO_GROUP) server.detour = 'Proxy';
    }
  }

  for (const groupTag of degradedGroups) {
    rewriteDegradedGroup(config, groupTag);
  }

  applyOverrides(config, opts);
  syncQuicBlockRule(config, opts);

  const usedDns = collectReferencedDnsServers(config.dns, config.endpoints, ['dns_cn']);
  config.dns.servers = config.dns.servers.filter((s) => usedDns.has(s.tag));

  const usedSets = collectReferencedRuleSets([config.route.rules, config.dns.rules]);
  config.route.rule_set = config.route.rule_set.filter((rs) => usedSets.has(rs.tag));

  return config;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ALL_REGION_DEFINITIONS,
    ANNOUNCEMENT_FILTER,
    AUTO_EXCLUDE_REGEX,
    EXCLUDE_FILTER,
    EXCLUDED_SERVICE_REGIONS,
    HOME_DEFINITIONS,
    INVISIBLE_CHARS_REGEX,
    RATE_DEFINITIONS,
    REGION_DEFINITIONS,
    SERVICE_REGION_NAMES,
    WARP_GROUP,
    WARP_STRICT_GROUPS,
    classifyNode,
    injectSingboxNodes,
    parseArgs,
    prepareOutbounds,
    stripInvisible,
  };
}
