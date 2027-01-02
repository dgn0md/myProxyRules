'use strict';

const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { EMPTY_SHA256, replaceMarker, stampSha256 } = require('./artifact-sha');
const { load: loadMihomoApi, applySettings } = require('./build');
const {
  applyProviderGroupFilters,
  buildChainRelayFilterRegex,
  buildGroupFilterConfig,
  compileSeedConfig,
  domesticPrefixProviderNames,
  extractPcdnBlockedSuffixes,
  formatSmartPolicyPriority,
} = require('./shared-utils');
const {
  DNS_CN_SERVERS,
  DNS_FOREIGN_SERVERS,
  DEFAULT_DNS_CN,
  DEFAULT_DNS_FOREIGN,
  normalizeDnsProviders,
} = require('./singbox-dns');

const ROOT = path.resolve(__dirname, '..');
const RULES_DIR = path.join(ROOT, 'Rules');
const RAW_OUTPUT = path.join(ROOT, 'Config/myProxyRules.stoverride');
const CDN_OUTPUT = path.join(ROOT, 'Config/myProxyRules.cdn.stoverride');

const REPO_RULES_RAW_PREFIX = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';
const REPO_RULES_CDN_PREFIX = 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/';

const RAW_HASH_FIELD = /^([ \t]*# 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;
const CDN_LINK =
  /^([ \t]*# CDN 覆写：https:\/\/cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Config\/myProxyRules\.cdn\.stoverride)$/gm;
const CDN_HASH_FIELD = /^([ \t]*# 缓存 CDN SHA-256：)[0-9a-f]{64}$/gm;

const MIHOMO_ONLY_GROUP_KEYS = [
  'icon',
  'expected-status',
  'empty-fallback',
  'max-failed-times',
  'timeout',
  'exclude-type',
  'include-all-providers',
];

const STASH_SMART_OMITTED_KEYS = ['url', 'interval', 'lazy', 'tolerance'];

const REPLACE_KEYS = new Set(['hosts', 'dns', 'proxy-groups', 'rule-providers', 'rules']);

function extractDomainPayloadFromList(content) {
  const payload = [];
  const seen = new Set();
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let entry = null;
    if (line.startsWith('DOMAIN,')) {
      entry = line.slice('DOMAIN,'.length).split(',')[0].trim();
    } else if (line.startsWith('DOMAIN-SUFFIX,')) {
      const value = line.slice('DOMAIN-SUFFIX,'.length).split(',')[0].trim();
      if (value) entry = `+.${value}`;
    }
    if (entry && !seen.has(entry)) {
      seen.add(entry);
      payload.push(entry);
    }
  }
  return payload;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function transformProxyGroups(api, mihomo, seedNames, chainedNames = [], smartPolicyPriority = '') {
  const filterCtx = buildGroupFilterConfig(api, api.ruleOptionsEnable);

  // include-all 会把注入的带 dialer-proxy 节点也纳入，经中转组形成循环依赖，须精确锚定排除。
  const chainedExclude = chainedNames.map((name) => `^${escapeRegex(name)}$`);
  const relayFilter =
    api.ruleOptionsEnable['Chain Proxy'] && api.customNodes.length && api.chainRelayNodes.length
      ? buildChainRelayFilterRegex(api.chainRelayNodes)
      : '';
  const relayExcludeFilter = chainedExclude.length ? `(?i)(${chainedExclude.join('|')})` : null;
  let pendingChainRelayAuto = null;
  const groups = [];
  for (const rawGroup of mihomo['proxy-groups']) {
    if (rawGroup.name === 'GLOBAL') continue;
    const group = { ...rawGroup };
    for (const key of MIHOMO_ONLY_GROUP_KEYS) delete group[key];
    if (group.type === 'select') delete group.url;
    // Stash 5.1+ smart 组按真实流量选优并按需轻量探测，不使用 url/interval/lazy/tolerance；policy-priority 越小越优先。
    if (group.type === 'url-test') {
      group.type = 'smart';
      for (const key of STASH_SMART_OMITTED_KEYS) delete group[key];
      if (smartPolicyPriority) group['policy-priority'] = smartPolicyPriority;
    }

    if (relayFilter && group.name === api.dialerProxyName) {
      if (api.chainRelayNodes.length > 1) {
        const autoName = `${api.dialerProxyName}-Auto`;
        group.proxies = [autoName];
        group['include-all'] = true;
        group.filter = relayFilter;
        if (relayExcludeFilter) group['exclude-filter'] = relayExcludeFilter;
        groups.push(group);
        pendingChainRelayAuto = {
          name: autoName,
          type: 'smart',
          'include-all': true,
          filter: relayFilter,
          ...(relayExcludeFilter ? { 'exclude-filter': relayExcludeFilter } : {}),
          ...(smartPolicyPriority ? { 'policy-priority': smartPolicyPriority } : {}),
        };
      } else {
        delete group.proxies;
        group['include-all'] = true;
        group.filter = relayFilter;
        if (relayExcludeFilter) group['exclude-filter'] = relayExcludeFilter;
        groups.push(group);
      }
      continue;
    }

    if (group.name === 'Direct') {
      group.proxies = ['DIRECT'];
      groups.push(group);
      continue;
    }

    if (group.name === 'AdBlock' && Array.isArray(group.proxies)) {
      group.proxies = group.proxies.map((member) => (member === 'PASS' ? 'Direct' : member));
    }

    const members = group.proxies || [];
    if (members.some((name) => seedNames.has(name))) {
      const remaining = members.filter((name) => !seedNames.has(name));
      if (remaining.length) group.proxies = remaining;
      else delete group.proxies;

      group['include-all'] = true;
      const baseName = group.name.replace(/-Auto$/, '');
      applyProviderGroupFilters(group, baseName, filterCtx, chainedExclude);
    }

    groups.push(group);
    if (pendingChainRelayAuto && group.name === 'Chain Exit') {
      groups.push(pendingChainRelayAuto);
      pendingChainRelayAuto = null;
    }
  }
  if (pendingChainRelayAuto) groups.push(pendingChainRelayAuto);
  return groups;
}

function resolveStashDnsConfig(dnsCn, dnsForeign) {
  const cnList =
    dnsCn !== undefined && dnsCn !== null
      ? normalizeDnsProviders(dnsCn, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH')
      : DEFAULT_DNS_CN;
  const foreignList =
    dnsForeign !== undefined && dnsForeign !== null
      ? normalizeDnsProviders(dnsForeign, DNS_FOREIGN_SERVERS, DEFAULT_DNS_FOREIGN, '海外 DoH')
      : DEFAULT_DNS_FOREIGN;

  return {
    bootstrapDns: cnList.flatMap((k) => DNS_CN_SERVERS[k].bootstrapIps),
    domesticDns: cnList.map((k) => DNS_CN_SERVERS[k].dohUrl),
    foreignDns: foreignList.map((k) => DNS_FOREIGN_SERVERS[k].dohUrl),
    dohDirectRules: [
      ...cnList.map((k) => `DOMAIN,${DNS_CN_SERVERS[k].server_name},Direct`),
      ...cnList.flatMap((k) => DNS_CN_SERVERS[k].cidrs.map((cidr) => `IP-CIDR,${cidr},Direct,no-resolve`)),
    ],
    foreignHosts: foreignList.map((k) => DNS_FOREIGN_SERVERS[k].server_name),
    foreignCidrs: foreignList.flatMap((k) => DNS_FOREIGN_SERVERS[k].cidrs),
  };
}

function transformRules(api, mihomo, defaultDnsEgress, dnsConfig = resolveStashDnsConfig()) {
  const blockQuic = api.ruleOptionsEnable['Block Proxy QUIC'];
  const providers = mihomo['rule-providers'] || {};
  const cleanedBody = [];
  for (const rule of mihomo.rules) {
    if (rule === 'DST-PORT,853,REJECT') continue;
    if (/^DST-PORT,53,/.test(rule)) continue;
    if (rule === 'RULE-SET,block_foreign_quic,REJECT') continue;
    if (/^AND,\(\(NETWORK,UDP\),\(DST-PORT,443\)/.test(rule)) continue;
    if (rule === 'RULE-SET,domestic_cn,Direct') {
      cleanedBody.push(
        'AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn)))),Direct',
      );
      continue;
    }
    const nonCnMatch = /^RULE-SET,([^,]+_noncn),([^,]+)$/.exec(rule);
    if (nonCnMatch && providers[nonCnMatch[1]]?.type === 'inline') {
      const baseName = nonCnMatch[1].slice(0, -'_noncn'.length);
      cleanedBody.push(`AND,((RULE-SET,${baseName}),(NOT,((DOMAIN-SUFFIX,cn)))),${nonCnMatch[2]}`);
      continue;
    }
    cleanedBody.push(rule);
  }

  const rules = [
    'DST-PORT,853,REJECT,pre-matching',
    ...dnsConfig.dohDirectRules,
    ...dnsConfig.foreignHosts.map((host) => `DOMAIN,${host},${defaultDnsEgress}`),
    ...dnsConfig.foreignCidrs.map((cidr) => `IP-CIDR,${cidr},${defaultDnsEgress},no-resolve`),
  ];
  if (blockQuic) {
    const quicCondition = mihomo['rule-providers']?.block_foreign_quic?.payload?.[0];
    if (!quicCondition) {
      throw new Error('Block Proxy QUIC 已启用但缺少 block_foreign_quic 条件');
    }
    rules.push(`${quicCondition},REJECT,pre-matching`);
  }
  rules.push(...cleanedBody);
  return rules;
}

function ensureDomainProvider(name, mihomoProviders, inlineDomainProviders, listCache) {
  const existing = mihomoProviders[name];
  if (existing && existing.behavior === 'domain') return name;

  const dnsName = `${name}_dns`;
  if (inlineDomainProviders.has(dnsName)) return dnsName;

  if (!listCache.has(name)) {
    const filePath = path.join(RULES_DIR, `${name}.list`);
    if (fs.existsSync(filePath)) {
      listCache.set(name, extractDomainPayloadFromList(fs.readFileSync(filePath, 'utf8')));
    } else {
      listCache.set(name, []);
    }
  }
  const payload = listCache.get(name);
  if (!payload.length) return null;

  inlineDomainProviders.set(dnsName, {
    type: 'inline',
    behavior: 'domain',
    payload,
  });
  return dnsName;
}

function buildStashDns(api, mihomo, dnsConfig = resolveStashDnsConfig()) {
  const options = api.ruleOptionsEnable;
  const mihomoProviders = mihomo['rule-providers'];
  const inlineDomainProviders = new Map();
  const listCache = new Map();
  const policy = {};
  const { domesticDns, foreignDns, bootstrapDns } = dnsConfig;

  const setRuleSetPolicy = (providerName, resolvers) => {
    const domainProvider = ensureDomainProvider(providerName, mihomoProviders, inlineDomainProviders, listCache);
    if (!domainProvider) return;
    const key = `rule-set:${domainProvider}`;
    if (!Object.hasOwn(policy, key)) policy[key] = Array.isArray(resolvers) ? [...resolvers] : resolvers;
  };

  policy['use-application-dns.net'] = 'rcode://name_error';
  policy['rule-set:private'] = 'rcode://success';

  if (options['Block PCDN']) {
    for (const suffix of extractPcdnBlockedSuffixes(mihomo.hosts)) {
      policy[suffix] = 'rcode://name_error';
    }
  }

  for (const spec of api.bulkServiceSpecs.filter((s) => s.earlyDirectBulk)) {
    if (!options[spec.name]) continue;
    const bulkGroup = mihomo['proxy-groups']?.find((group) => group.name === spec.name);
    const resolvers = bulkGroup?.proxies?.[0] === 'Direct' ? domesticDns : foreignDns;
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  for (const spec of api.appleSpecs) {
    const key = spec.option ?? spec.name;
    if (!options[key]) continue;
    const appleGroup = mihomo['proxy-groups']?.find((group) => group.name === spec.name);
    const resolvers = spec.allowReject && appleGroup?.proxies?.[0] === 'REJECT' ? 'rcode://name_error' : foreignDns;
    for (const name of Object.keys(spec.earlyDomains || {})) setRuleSetPolicy(name, resolvers);
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  if (options.AdBlock) {
    policy['rule-set:category-ads-all'] = 'rcode://name_error';
    policy['rule-set:httpdns'] = 'rcode://name_error';
  }

  for (const spec of api.bulkServiceSpecs.filter((s) => !s.earlyDirectBulk)) {
    if (!options[spec.name]) continue;
    const bulkGroup = mihomo['proxy-groups']?.find((group) => group.name === spec.name);
    const resolvers = bulkGroup?.proxies?.[0] === 'Direct' ? domesticDns : foreignDns;
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  const domestic = options['Direct Domestic Services'];
  if (domestic) {
    for (const name of domesticPrefixProviderNames(api)) {
      setRuleSetPolicy(name, domesticDns);
    }
  }

  for (const name of Object.keys(api.wifiCallingProviders)) {
    setRuleSetPolicy(name, foreignDns);
  }

  for (const spec of api.serviceSpecs) {
    if (!options[spec.name] || spec.members === 'block') continue;
    const serviceGroup = mihomo['proxy-groups']?.find((group) => group.name === spec.name);
    const resolvers = spec.localDns || serviceGroup?.proxies?.[0] === 'Direct' ? domesticDns : foreignDns;
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  for (const name of Object.keys(api.appleGeneralProviders)) {
    setRuleSetPolicy(name, foreignDns);
  }

  // Note: Stash nameserver-policy only accepts behavior: domain rule-sets.
  // Sukka's domestic_cdn is published only as behavior: classical (Clash/domainset/domestic_cdn.txt returns 404),
  // so dns_domestic_cdn is intentionally omitted from nameserver-policy in Stash and remains routed Direct.
  // Match domestic_cn = cn AND NOT category-cn-expat AND NOT geolocation-!cn via sequential first-match rule-set order.
  setRuleSetPolicy('geolocation-cn', domesticDns);
  setRuleSetPolicy('category-stun', foreignDns);
  if (domestic) {
    setRuleSetPolicy('category-cn-expat', foreignDns);
    setRuleSetPolicy('geolocation-!cn', foreignDns);
    setRuleSetPolicy('cn', domesticDns);
  } else {
    setRuleSetPolicy('geolocation-!cn', foreignDns);
  }

  const fakeIpFilter = [
    'private',
    'fakeip_filter',
    ...(options['Apple Location'] ? ['apple_location'] : []),
    'apple_siri_domains',
    'wificalling_us',
  ]
    .map((name) => ensureDomainProvider(name, mihomoProviders, inlineDomainProviders, listCache))
    .filter(Boolean)
    .map((name) => `rule-set:${name}`);

  const dns = {
    enable: true,
    ipv6: options.IPv6,
    'use-hosts': true,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/15',
    'follow-rule': true,
    'default-nameserver': [...bootstrapDns],
    'proxy-server-nameserver': [...domesticDns],
    'fake-ip-filter': fakeIpFilter,
    nameserver: [...foreignDns],
    'nameserver-policy': policy,
  };

  return { dns, inlineDomainProviders };
}

function rewriteProviderUrl(url, cdn) {
  if (!cdn) return url;
  if (url.startsWith(REPO_RULES_RAW_PREFIX)) {
    return REPO_RULES_CDN_PREFIX + url.slice(REPO_RULES_RAW_PREFIX.length);
  }
  return url;
}

const RULE_SET_ROUTE_RE = /\bRULE-SET\s*,\s*([A-Za-z0-9_!@.-]+)/gi;
const RULE_SET_DNS_RE = /\brule-set:([A-Za-z0-9_!@.,-]+)/gi;

function collectReferences(value, references = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(RULE_SET_ROUTE_RE)) references.add(match[1]);
    for (const match of value.matchAll(RULE_SET_DNS_RE)) {
      for (const name of match[1].split(',')) {
        if (name) references.add(name);
      }
    }
    return references;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectReferences(item, references);
    return references;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      collectReferences(key, references);
      collectReferences(entry, references);
    }
  }
  return references;
}

function transformRuleProviders(mihomoProviders, inlineDomainProviders, rules, dns, { cdn = false } = {}) {
  const providers = {};
  for (const [name, provider] of Object.entries(mihomoProviders)) {
    if (provider.type === 'inline') {
      providers[name] = {
        type: 'inline',
        behavior: provider.behavior,
        payload: [...provider.payload],
      };
    } else if (provider.type === 'http') {
      providers[name] = {
        type: 'http',
        behavior: provider.behavior,
        format: provider.format,
        url: rewriteProviderUrl(provider.url, cdn),
        interval: provider.interval,
      };
    }
  }
  for (const [name, provider] of inlineDomainProviders) {
    providers[name] = provider;
  }

  const references = collectReferences([rules, dns]);
  const pending = [...references];
  while (pending.length) {
    const provider = providers[pending.pop()];
    if (provider?.type !== 'inline') continue;
    for (const dep of collectReferences(provider.payload)) {
      if (!references.has(dep)) {
        references.add(dep);
        pending.push(dep);
      }
    }
  }
  for (const name of Object.keys(providers)) {
    if (!references.has(name)) delete providers[name];
  }
  return providers;
}

function applyYamlQuoting(node, parentKey = null) {
  if (YAML.isMap(node)) {
    for (const pair of node.items) {
      const keyName = YAML.isScalar(pair.key) ? String(pair.key.value) : null;
      if (YAML.isScalar(pair.key) && typeof pair.key.value === 'string') {
        const k = pair.key.value;
        if (k.includes(':') || k.startsWith('+') || k.startsWith('.') || k.startsWith('*')) {
          pair.key.type = YAML.Scalar.QUOTE_SINGLE;
        }
      }
      if (pair.value) applyYamlQuoting(pair.value, keyName);
    }
  } else if (YAML.isSeq(node)) {
    for (const item of node.items) {
      applyYamlQuoting(item, parentKey);
    }
  } else if (YAML.isScalar(node) && typeof node.value === 'string') {
    if (
      parentKey === 'filter' ||
      parentKey === 'exclude-filter' ||
      ((parentKey === 'payload' || parentKey === 'fake-ip-filter') &&
        (node.value.startsWith('+') || node.value.includes(':')))
    ) {
      node.type = YAML.Scalar.QUOTE_SINGLE;
    }
  }
}

function stampStashText(rawText, { cdn = false, custom = false, rawSha256 = null } = {}) {
  if (custom) return rawText;
  if (!cdn) {
    return stampSha256(rawText, RAW_HASH_FIELD, 'Stash 配置必须且只能包含一个 Raw SHA-256 标识').text;
  }
  const withRawSha = replaceMarker(
    rawText,
    RAW_HASH_FIELD,
    (_line, prefix) => prefix + rawSha256,
    'Stash CDN 配置必须且只能包含一个 Raw SHA-256 标识',
  );
  const withCdnMarker = replaceMarker(
    withRawSha,
    CDN_LINK,
    (line) => `${line}\n# 缓存 CDN SHA-256：${EMPTY_SHA256}`,
    'Stash 源配置必须且只能包含一个 CDN 覆写链接',
  );
  return stampSha256(withCdnMarker, CDN_HASH_FIELD, 'Stash CDN 配置必须且只能包含一个 CDN SHA-256 标识').text;
}

function renderStoverride(config, { cdn = false, custom = false } = {}) {
  const header = [
    `# myProxyRules Stash 覆写配置（${cdn ? 'CDN 版' : 'Raw 版'}）`,
    '# 项目地址：dgn0md/myProxyRules',
    '# 许可：MIT License；Copyright (c) 2026 dgn0md。',
    custom ? '# 导出模式：myProxyRules 本地工作台自定义配置' : `# 最新 Raw SHA-256：${EMPTY_SHA256}`,
    '# Raw 覆写：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/myProxyRules.stoverride',
    '# CDN 覆写：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/myProxyRules.cdn.stoverride',
    '# 仅适用于 Stash 5.1+（自动组使用原生 smart），直接叠加在已有订阅上使用；完全替换订阅原 hosts / dns / proxy-groups / rule-providers / rules。',
    '# 本覆写启用 dns.follow-rule: true 并将 DoH 端点路由前置，不提供本地命令行或开关编译能力。',
  ].join('\n');

  const doc = new YAML.Document(config);
  applyYamlQuoting(doc.contents);
  for (const pair of doc.contents.items) {
    if (REPLACE_KEYS.has(pair.key.value)) {
      pair.key.comment = '!replace';
    } else if (pair.key.value === 'proxies') {
      pair.key.comment = '!append';
    }
  }
  const text = header + '\n\n' + doc.toString({ lineWidth: 0 });
  return custom ? text : stampStashText(text, { cdn: false });
}

function buildStashOverride({
  cdn = false,
  custom = false,
  settings = {},
  dnsCn = null,
  dnsForeign = null,
  smartPolicyPriority = null,
} = {}) {
  const isCustom =
    custom ||
    Boolean(
      (settings && Object.keys(settings).length) ||
      (dnsCn !== null && dnsCn !== undefined) ||
      (dnsForeign !== null && dnsForeign !== undefined) ||
      (smartPolicyPriority !== null && smartPolicyPriority !== undefined),
    );
  const api = loadMihomoApi();
  applySettings(api, settings);
  const stashPolicyPriority = formatSmartPolicyPriority(smartPolicyPriority ?? api.smartPolicyPriority, {
    invert: true,
  });
  const { config: mihomo, seedNames } = compileSeedConfig(api, 'stash-seed');
  const options = api.ruleOptionsEnable;
  const defaultDnsEgress = options[api.autoGroup] ? api.autoGroup : 'Proxy';
  const dnsConfig = resolveStashDnsConfig(dnsCn, dnsForeign);

  // Stash 已通过 dns.nameserver-policy 返回 NXDOMAIN 拦截 PCDN，移除 0.0.0.0 hosts 黑洞以免产生冗余本地连接尝试。
  const hosts = structuredClone(mihomo.hosts);
  for (const [name, address] of Object.entries(hosts)) {
    if (Array.isArray(address) && address[0] === '0.0.0.0') delete hosts[name];
  }
  const injectedProxies = mihomo.proxies
    .filter((proxy) => !seedNames.has(proxy.name) && proxy.type !== 'direct' && proxy.type !== 'dns')
    .map((proxy) => {
      if (proxy.type !== 'wireguard') return proxy;
      const copy = { ...proxy };
      delete copy['remote-dns-resolve'];
      delete copy.dns;
      return copy;
    });
  const proxyGroups = transformProxyGroups(
    api,
    mihomo,
    seedNames,
    injectedProxies.filter((proxy) => proxy['dialer-proxy']).map((proxy) => proxy.name),
    stashPolicyPriority,
  );
  const rules = transformRules(api, mihomo, defaultDnsEgress, dnsConfig);
  const { dns, inlineDomainProviders } = buildStashDns(api, mihomo, dnsConfig);
  const ruleProviders = transformRuleProviders(mihomo['rule-providers'], inlineDomainProviders, rules, dns, { cdn });

  const config = {
    name: 'myProxyRules',
    desc: 'myProxyRules 全量精细分流覆写（同源生成，完全替换订阅原 DNS 与规则）',
    category: '分流规则',
    mode: 'rule',
    ipv6: options.IPv6,
    'log-level': 'warning',
    'unified-delay': true,
    'tcp-concurrent': true,
    hosts,
    dns,
    ...(injectedProxies.length ? { proxies: injectedProxies } : {}),
    'proxy-groups': proxyGroups,
    'rule-providers': ruleProviders,
    rules,
  };

  let text = renderStoverride(config, { cdn, custom: isCustom });
  if (cdn && !isCustom) {
    const rawText = renderStoverride(
      {
        ...config,
        'rule-providers': transformRuleProviders(mihomo['rule-providers'], inlineDomainProviders, rules, dns, {
          cdn: false,
        }),
      },
      { cdn: false, custom: false },
    );
    const rawSha256 = stampSha256(rawText, RAW_HASH_FIELD, 'Stash Raw 配置必须且只能包含一个 Raw SHA-256 标识').sha256;
    text = stampStashText(text, { cdn: true, custom: false, rawSha256 });
  }
  return {
    config: structuredClone(config),
    text,
  };
}

function parseArgs(args) {
  let cdn = false;
  let check = false;
  for (const arg of args) {
    if (arg === '--cdn') cdn = true;
    else if (arg === '--check') check = true;
    else throw new Error(`未知或不支持的参数：${arg}（用法：node tools/build-stash.js [--cdn] [--check]）`);
  }
  return { cdn, check };
}

function writeStashOverride({ cdn = false, check = false } = {}) {
  const output = cdn ? CDN_OUTPUT : RAW_OUTPUT;
  const result = buildStashOverride({ cdn });
  if (check) {
    if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== result.text) {
      throw new Error(`${path.relative(ROOT, output)} 已过期，请运行 ./tools/npmw run build`);
    }
    console.log(`Verified ${path.basename(output)}`);
  } else {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, result.text, { mode: 0o600 });
    console.log(`Generated ${output}`);
  }
  return result;
}

if (require.main === module) {
  try {
    const flags = parseArgs(process.argv.slice(2));
    writeStashOverride(flags);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  buildStashOverride,
  extractDomainPayloadFromList,
  writeStashOverride,
};
