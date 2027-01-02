'use strict';

const DNS_CN_SERVERS = {
  ali: {
    server: '223.5.5.5',
    server_name: 'dns.alidns.com',
    dohUrl: 'https://dns.alidns.com/dns-query',
    bootstrapUrl: 'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com',
    bootstrapIps: ['https://223.5.5.5/dns-query', 'https://223.6.6.6/dns-query'],
    cidrs: ['223.5.5.5/32', '223.6.6.6/32'],
  },
  tencent: {
    server: '1.12.12.12',
    server_name: 'doh.pub',
    dohUrl: 'https://doh.pub/dns-query',
    bootstrapUrl: 'https://1.12.12.12/dns-query#DIRECT&name-cert-verify=doh.pub',
    bootstrapIps: ['https://1.12.12.12/dns-query', 'https://120.53.53.53/dns-query'],
    cidrs: ['1.12.12.12/32', '120.53.53.53/32'],
  },
};

const DNS_FOREIGN_SERVERS = {
  cloudflare: {
    server: '1.1.1.1',
    server_name: 'cloudflare-dns.com',
    dohUrl: 'https://cloudflare-dns.com/dns-query',
    ipDohUrl: 'https://1.1.1.1/dns-query',
    cidrs: ['1.1.1.1/32', '1.0.0.1/32'],
  },
  quad9: {
    server: '9.9.9.9',
    server_name: 'dns.quad9.net',
    dohUrl: 'https://dns.quad9.net/dns-query',
    ipDohUrl: 'https://9.9.9.9/dns-query',
    cidrs: ['9.9.9.9/32', '149.112.112.112/32'],
  },
};

const DEFAULT_DNS_CN = ['ali', 'tencent'];
const DEFAULT_DNS_FOREIGN = ['cloudflare', 'quad9'];

function normalizeDnsProviders(input, catalog, defaults, label) {
  if (input === undefined || input === null || input === '') {
    return [...defaults];
  }
  const rawList = Array.isArray(input) ? input : String(input).split(',');
  const normalized = [];
  const seen = new Set();
  for (const item of rawList) {
    const key = String(item ?? '')
      .trim()
      .toLowerCase();
    if (!key) continue;
    if (!Object.hasOwn(catalog, key)) {
      throw new Error(`未知${label}提供商：${key}`);
    }
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(key);
    }
  }
  if (!normalized.length) {
    throw new Error(`至少需要选择一个${label}提供商`);
  }
  return normalized;
}

function serverTagFor(baseTag, provider, index) {
  return index === 0 ? baseTag : `${baseTag}_${provider}`;
}

function makeHttpsServer(tag, spec, detour = undefined) {
  return {
    tag,
    type: 'https',
    server: spec.server,
    path: '/dns-query',
    tls: { enabled: true, server_name: spec.server_name },
    ...(detour ? { detour } : {}),
  };
}

function buildDnsServerGroup(baseTag, providers, catalog, detour = undefined) {
  const tags = [];
  const servers = [];
  providers.forEach((provider, index) => {
    const tag = serverTagFor(baseTag, provider, index);
    tags.push(tag);
    servers.push(makeHttpsServer(tag, catalog[provider], detour));
  });
  return { tags, servers };
}

function emitDnsServerRules(rules, matchRule, targetTags, nextEvalId, { isFinal = false } = {}) {
  if (targetTags.length === 1) {
    if (!isFinal) {
      rules.push({ ...matchRule, server: targetTags[0] });
    }
    return;
  }
  const id = nextEvalId();
  const evalTags = targetTags.map((_, index) => `eval_${id}_${index}`);
  targetTags.forEach((tag, index) => {
    rules.push({ ...matchRule, action: 'evaluate', server: tag, tag: evalTags[index] });
  });
  for (const evalTag of evalTags) {
    rules.push({ match_response: evalTag, response_rcode: 'NOERROR', action: 'respond', race: true });
  }
  for (const evalTag of evalTags) {
    rules.push({ match_response: evalTag, action: 'respond' });
  }
  if (!isFinal) {
    rules.push({ ...matchRule, action: 'predefined', rcode: 'SERVFAIL' });
  }
}

function extractMatchFields(rule) {
  const match = {};
  for (const [key, value] of Object.entries(rule)) {
    if (
      key === 'action' ||
      key === 'server' ||
      key === 'tag' ||
      key === 'rcode' ||
      key === 'race' ||
      key === 'match_response' ||
      key === 'response_rcode'
    ) {
      continue;
    }
    match[key] = value;
  }
  return match;
}

function sameRuleCondition(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function rewriteDnsProviders(config, { dnsCn, dnsForeign } = {}) {
  if (dnsCn === undefined && dnsForeign === undefined) return;
  if (!config?.dns || !Array.isArray(config.dns.servers) || !Array.isArray(config.dns.rules)) return;

  const cnProviders =
    dnsCn !== undefined ? normalizeDnsProviders(dnsCn, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH') : null;
  const foreignProviders =
    dnsForeign !== undefined
      ? normalizeDnsProviders(dnsForeign, DNS_FOREIGN_SERVERS, DEFAULT_DNS_FOREIGN, '海外 DoH')
      : null;

  const groups = [];
  const tagToGroup = new Map();
  let cnGroup = null;
  const foreignKeys = Object.keys(DNS_FOREIGN_SERVERS);

  for (const server of config.dns.servers) {
    if (server.type === 'fakeip') {
      groups.push({ kind: 'fakeip', server });
      continue;
    }
    if (server.type !== 'https') {
      groups.push({ kind: 'other', server });
      continue;
    }
    if (server.tag === 'dns_chain_relay') {
      groups.push({ kind: 'chain_relay', baseTag: 'dns_chain_relay', detour: server.detour, server });
      continue;
    }
    if (server.tag === 'dns_cn' || (cnGroup && server.tag.startsWith('dns_cn_'))) {
      if (!cnGroup) {
        cnGroup = { kind: 'cn', baseTag: 'dns_cn', detour: undefined, oldTags: [], servers: [] };
        groups.push(cnGroup);
      }
      cnGroup.oldTags.push(server.tag);
      cnGroup.servers.push(server);
      tagToGroup.set(server.tag, cnGroup);
      continue;
    }
    let matchedGroup = null;
    for (const existing of groups) {
      if (
        existing.kind === 'foreign' &&
        existing.detour === server.detour &&
        foreignKeys.some((key) => `${existing.baseTag}_${key}` === server.tag)
      ) {
        matchedGroup = existing;
        break;
      }
    }
    if (!matchedGroup) {
      matchedGroup = { kind: 'foreign', baseTag: server.tag, detour: server.detour, oldTags: [], servers: [] };
      groups.push(matchedGroup);
    }
    matchedGroup.oldTags.push(server.tag);
    matchedGroup.servers.push(server);
    tagToGroup.set(server.tag, matchedGroup);
  }

  const newServers = [];
  const newTagsByBase = new Map();
  for (const group of groups) {
    if (group.kind === 'fakeip' || group.kind === 'other') {
      newServers.push(group.server);
    } else if (group.kind === 'chain_relay') {
      if (foreignProviders) {
        newServers.push(makeHttpsServer(group.baseTag, DNS_FOREIGN_SERVERS[foreignProviders[0]], group.detour));
      } else {
        newServers.push(group.server);
      }
    } else if (group.kind === 'cn') {
      if (cnProviders) {
        const built = buildDnsServerGroup(group.baseTag, cnProviders, DNS_CN_SERVERS);
        newTagsByBase.set(group.baseTag, built.tags);
        newServers.push(...built.servers);
      } else {
        newTagsByBase.set(group.baseTag, group.oldTags);
        newServers.push(...group.servers);
      }
    } else {
      if (foreignProviders) {
        const built = buildDnsServerGroup(group.baseTag, foreignProviders, DNS_FOREIGN_SERVERS, group.detour);
        newTagsByBase.set(group.baseTag, built.tags);
        newServers.push(...built.servers);
      } else {
        newTagsByBase.set(group.baseTag, group.oldTags);
        newServers.push(...group.servers);
      }
    }
  }

  let evalSeq = 0;
  const nextEvalId = () => evalSeq++;
  const oldRules = config.dns.rules;
  const newRules = [];
  let sawFinalRaceBlock = false;

  for (let i = 0; i < oldRules.length; i++) {
    const rule = oldRules[i];
    if (rule.action === 'evaluate' && tagToGroup.has(rule.server)) {
      const group = tagToGroup.get(rule.server);
      const matchRule = extractMatchFields(rule);
      const evalTags = new Set([rule.tag]);
      let j = i + 1;
      while (j < oldRules.length) {
        const next = oldRules[j];
        if (
          next.action === 'evaluate' &&
          tagToGroup.get(next.server) === group &&
          sameRuleCondition(extractMatchFields(next), matchRule)
        ) {
          evalTags.add(next.tag);
          j++;
        } else {
          break;
        }
      }
      while (j < oldRules.length && evalTags.has(oldRules[j].match_response)) {
        j++;
      }
      if (
        j < oldRules.length &&
        oldRules[j].action === 'predefined' &&
        oldRules[j].rcode === 'SERVFAIL' &&
        sameRuleCondition(extractMatchFields(oldRules[j]), matchRule)
      ) {
        j++;
      }
      const isFinal = Object.keys(matchRule).length === 0 && group.baseTag === 'dns_default';
      if (isFinal) sawFinalRaceBlock = true;
      emitDnsServerRules(newRules, matchRule, newTagsByBase.get(group.baseTag), nextEvalId, { isFinal });
      i = j - 1;
      continue;
    }

    if ((!rule.action || rule.action === 'route') && typeof rule.server === 'string' && tagToGroup.has(rule.server)) {
      const group = tagToGroup.get(rule.server);
      const matchRule = extractMatchFields(rule);
      emitDnsServerRules(newRules, matchRule, newTagsByBase.get(group.baseTag), nextEvalId);
      continue;
    }

    newRules.push(rule);
  }

  if (newTagsByBase.has('dns_default') && newTagsByBase.get('dns_default').length > 1 && !sawFinalRaceBlock) {
    emitDnsServerRules(newRules, {}, newTagsByBase.get('dns_default'), nextEvalId, { isFinal: true });
  }

  config.dns.servers = newServers;
  config.dns.rules = newRules;
  if (newTagsByBase.has('dns_default')) {
    config.dns.final = 'dns_default';
  }
}

module.exports = {
  DEFAULT_DNS_CN,
  DEFAULT_DNS_FOREIGN,
  DNS_CN_SERVERS,
  DNS_FOREIGN_SERVERS,
  buildDnsServerGroup,
  emitDnsServerRules,
  makeHttpsServer,
  normalizeDnsProviders,
  rewriteDnsProviders,
  serverTagFor,
};
