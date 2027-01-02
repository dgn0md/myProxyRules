'use strict';

function normalizeMixedPort(value) {
  if (value === undefined || value === null || value === '' || value === false || value === 'false') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`无效混合端口：${value}`);
    }
    const num = Number(trimmed);
    if (!Number.isSafeInteger(num) || num < 0 || num > 65535) {
      throw new Error(`无效混合端口：${value}`);
    }
    return num;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 65535) {
    throw new Error(`无效混合端口：${String(value)}`);
  }
  return value;
}

function buildGroupFilterConfig(api, options = api.ruleOptionsEnable) {
  const definitions = new Map(
    [...api.regionDefinitions, ...api.rateRegionDefinitions, ...api.homeRegionDefinitions].map((region) => [
      region.name,
      region,
    ]),
  );
  const filterNonRegion = options['Filter Info Nodes'];
  const announcements = filterNonRegion ? [api.announcementFilter.source] : [];
  const softInfo = filterNonRegion ? [api.excludeFilter.source] : [];
  const excludedRates = [];
  if (options['Filter Low Rate']) excludedRates.push(api.rateRegionDefinitions[0].regex.source);
  if (options['Filter High Rate']) excludedRates.push(api.rateRegionDefinitions[1].regex.source);
  return { api, definitions, announcements, softInfo, excludedRates };
}

function applyProviderGroupFilters(group, baseName, filterCtx, extraExcludes = []) {
  const { api, definitions, announcements, softInfo, excludedRates } = filterCtx;
  const def = definitions.get(baseName);
  if (def) group.filter = `(?i)${includeZeroWidthAbbreviations(regionFilterSource(def))}`;

  const configuredExclude = group['exclude-filter']?.replace(/^\(\?i\)\(([\s\S]*)\)$/, '$1').replace(/^\(\?i\)/, '');
  const regexExcludes = [...(configuredExclude ? [configuredExclude] : []), ...announcements, ...excludedRates];
  if (baseName === 'Other') {
    regexExcludes.push(...api.regionDefinitions.map(regionFilterSource));
    regexExcludes.push(...softInfo);
  } else if (baseName === 'Low Rate' || baseName === 'High Rate' || baseName === 'Residential') {
    regexExcludes.push(...softInfo);
  }
  const excludes = [
    ...(regexExcludes.length ? [includeZeroWidthAbbreviations(regexExcludes.join('|'))] : []),
    ...extraExcludes,
  ];
  if (excludes.length) {
    group['exclude-filter'] = `(?i)(${excludes.join('|')})`;
  } else {
    delete group['exclude-filter'];
  }
}

function includeZeroWidthAbbreviations(source) {
  return source.replace(/\\b\(([A-Z]+(?:\|[A-Z]+)*)\)\\b/g, (_match, aliases) => {
    const variants = aliases.split('|').map((alias) => [...alias].join('\u200b*'));
    return `\\b(${variants.join('|')})\\b`;
  });
}

function regionFilterSource(def) {
  return def.exactCodeRegex ? `${def.regex.source}|(?-i:${def.exactCodeRegex.source})` : def.regex.source;
}

/**
 * Compile all possible region/rate/home groups from synthetic seed nodes so static provider
 * templates and Stash overrides inherit the exact same routing and DNS graph as mihomoScript.js.
 */
function compileSeedConfig(api, markerLabel = 'seed') {
  const names = api.regionDefinitions
    .flatMap((r) => [`${r.name} 1x`, `${r.name} 0.5x 家宽`, `${r.name} 3x`])
    .concat(['🇩🇪 Germany 家宽', 'Unclassified fixture', 'Unclassified fixture 2']);
  const seedMarker = Symbol(markerLabel);
  const seeds = names.map((name, i) => ({
    name,
    type: 'ss',
    server: `192.0.2.${i + 1}`,
    port: 443,
    cipher: 'aes-128-gcm',
    password: 'template',
    [seedMarker]: true,
  }));
  const config = api.main({ proxies: seeds });
  const seedNames = new Set(config.proxies.filter((p) => p[seedMarker]).map((p) => p.name));
  return { config, seedNames, seedMarker };
}

function domesticPrefixProviderNames(api) {
  return (api.domesticPrefixRules || []).map((rule) => rule.split(',')[1]).filter(Boolean);
}

function extractPcdnBlockedSuffixes(hosts = {}) {
  const suffixes = [];
  for (const [pattern, value] of Object.entries(hosts)) {
    if (Array.isArray(value) && value[0] === '0.0.0.0') {
      suffixes.push(pattern);
    }
  }
  return suffixes;
}

function preferFirst(members, first) {
  const list = Array.isArray(first) ? first : [first];
  const target = list.find((name) => name && members.includes(name));
  return target ? [target, ...members.filter((name) => name !== target)] : [...members];
}

function groupDnsTag(groupName) {
  const slug = groupName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `dns_${slug || 'group'}`;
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

function collectReferencedDnsServers(dns, dialTargets = [], baseSet = []) {
  const used = new Set(baseSet);
  if (dns?.final) used.add(dns.final);
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (typeof node.server === 'string') used.add(node.server);
    if (Array.isArray(node.rules)) walk(node.rules);
  };
  walk(dns?.rules);
  for (const target of dialTargets || []) {
    const resolver =
      typeof target?.domain_resolver === 'string' ? target.domain_resolver : target?.domain_resolver?.server;
    if (resolver) used.add(resolver);
  }
  return used;
}

function assertGoRe2Compatible(pattern, label = 'pattern') {
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inClass && next && /[1-9]/.test(next)) {
        throw new Error(`${label} 不允许使用 Go RE2 不支持的反向引用 \\${next}`);
      }
      if (!inClass && next === 'K') {
        throw new Error(`${label} 不允许使用 Go RE2 不支持的 \\K`);
      }
      i++;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === ']' && inClass) {
      inClass = false;
      continue;
    }
    if (!inClass && ch === '(' && pattern[i + 1] === '?') {
      const tail = pattern.slice(i + 2);
      if (/^(?:=|!|<=|<!)/.test(tail)) {
        throw new Error(`${label} 不允许使用 Go RE2 不支持的环视语法`);
      }
      if (/^<[^=!]/.test(tail)) {
        throw new Error(`${label} 不允许使用 Go RE2 不支持的命名捕获组语法 (?<name>...)`);
      }
      if (tail.startsWith('>')) {
        throw new Error(`${label} 不允许使用 Go RE2 不支持的原子组语法 (?>...)`);
      }
    }
  }
}

function formatSmartPolicyPriority(entries, { invert = false } = {}) {
  if (!Array.isArray(entries)) throw new Error('smartPolicyPriority 必须是数组');
  if (!entries.length) return '';
  return entries
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new Error(`smartPolicyPriority[${index}] 必须是包含 pattern 与 priority 的对象`);
      }
      const { pattern, priority } = entry;
      if (typeof pattern !== 'string' || !pattern || /[:;\r\n]/.test(pattern)) {
        throw new Error(`smartPolicyPriority[${index}].pattern 必须是非空字符串且不含 ":"、";" 或换行`);
      }
      assertGoRe2Compatible(pattern, `smartPolicyPriority[${index}].pattern`);
      new RegExp(pattern);
      if (typeof priority !== 'number' || !Number.isFinite(priority) || priority <= 0) {
        throw new Error(`smartPolicyPriority[${index}].priority 必须是正有限数值`);
      }
      const rawFactor = invert ? 1 / priority : priority;
      const factor = Number(rawFactor.toFixed(4));
      if (factor <= 0 || !Number.isFinite(factor)) {
        throw new Error(`smartPolicyPriority[${index}].priority 换算后超出有效范围`);
      }
      return `${pattern}:${factor}`;
    })
    .join(';');
}

function normalizeChainRelayNodes(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new Error('chainRelayNodes 必须是节点名称数组');
  }
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new Error('chainRelayNodes 中的每一项必须是字符串');
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function escapeRegExpLiteral(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripSourceSuffix(name) {
  const idx = name.lastIndexOf(' · ');
  return idx !== -1 ? name.slice(0, idx).trim() : name;
}

function buildChainRelayFilterRegex(nodes) {
  const normalized = normalizeChainRelayNodes(nodes);
  if (!normalized.length) return '';
  const variants = [];
  const seen = new Set();
  for (const name of normalized) {
    for (const candidate of [name, stripSourceSuffix(name)]) {
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate);
        variants.push(escapeRegExpLiteral(candidate));
      }
    }
  }
  const pattern = `^(?:${variants.join('|')})$`;
  assertGoRe2Compatible(pattern, 'chainRelayNodes filter');
  return pattern;
}

function matchChainRelayNodeTags(candidates, requested) {
  const normalized = normalizeChainRelayNodes(requested);
  if (!normalized.length) return [];
  const cleanText = (s) =>
    String(s || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .trim();
  const suffixes = new Set();
  let hasUnsuffixed = false;
  for (const tag of candidates) {
    const idx = tag.lastIndexOf(' · ');
    if (idx !== -1) suffixes.add(tag.slice(idx + 3));
    else hasUnsuffixed = true;
  }
  const singleSource = (suffixes.size === 1 && !hasUnsuffixed) || (suffixes.size === 0 && hasUnsuffixed);
  const byExact = new Map();
  const byClean = new Map();
  const byBase = new Map();
  for (const tag of candidates) {
    if (!byExact.has(tag)) byExact.set(tag, tag);
    const cleaned = cleanText(tag);
    if (!byClean.has(cleaned)) byClean.set(cleaned, tag);
    if (singleSource) {
      const base = stripSourceSuffix(cleaned);
      if (!byBase.has(base)) byBase.set(base, tag);
    }
  }
  const matched = [];
  const seen = new Set();
  for (const req of normalized) {
    const reqClean = cleanText(req);
    const found =
      byExact.get(req) || byClean.get(reqClean) || (singleSource ? byBase.get(stripSourceSuffix(reqClean)) : null);
    if (found && !seen.has(found)) {
      seen.add(found);
      matched.push(found);
    }
  }
  return matched;
}

module.exports = {
  applyProviderGroupFilters,
  assertGoRe2Compatible,
  buildChainRelayFilterRegex,
  buildGroupFilterConfig,
  collectReferencedDnsServers,
  collectReferencedRuleSets,
  compileSeedConfig,
  domesticPrefixProviderNames,
  extractPcdnBlockedSuffixes,
  formatSmartPolicyPriority,
  groupDnsTag,
  includeZeroWidthAbbreviations,
  matchChainRelayNodeTags,
  normalizeChainRelayNodes,
  normalizeMixedPort,
  preferFirst,
  regionFilterSource,
  stripSourceSuffix,
};
