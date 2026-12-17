'use strict';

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

function preferFirst(members, first) {
  return first && members.includes(first) ? [first, ...members.filter((name) => name !== first)] : [...members];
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

function collectReferencedDnsServers(dns, endpoints = [], baseSet = []) {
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
  for (const endpoint of endpoints || []) {
    const resolver =
      typeof endpoint?.domain_resolver === 'string' ? endpoint.domain_resolver : endpoint?.domain_resolver?.server;
    if (resolver) used.add(resolver);
  }
  return used;
}

module.exports = {
  collectReferencedDnsServers,
  collectReferencedRuleSets,
  compileSeedConfig,
  domesticPrefixProviderNames,
  groupDnsTag,
  includeZeroWidthAbbreviations,
  preferFirst,
  regionFilterSource,
};
