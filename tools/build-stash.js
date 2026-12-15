'use strict';

const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { load: loadMihomoApi, applySettings } = require('./build');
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
const BM7_RAW_PREFIX = 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/';
const BM7_CDN_PREFIX = 'https://cdn.jsdelivr.net/gh/blackmatrix7/ios_rule_script@master/';

const BOOTSTRAP_DNS = [
  'https://223.5.5.5/dns-query',
  'https://223.6.6.6/dns-query',
  'https://1.12.12.12/dns-query',
  'https://120.53.53.53/dns-query',
];
const DOMESTIC_DNS = ['https://dns.alidns.com/dns-query', 'https://doh.pub/dns-query'];
const FOREIGN_DNS = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query'];
const DOH_DIRECT_RULES = [
  'DOMAIN,dns.alidns.com,Direct',
  'DOMAIN,doh.pub,Direct',
  'IP-CIDR,223.5.5.5/32,Direct,no-resolve',
  'IP-CIDR,223.6.6.6/32,Direct,no-resolve',
  'IP-CIDR,1.12.12.12/32,Direct,no-resolve',
  'IP-CIDR,120.53.53.53/32,Direct,no-resolve',
];
const PCDN_BLOCKED_SUFFIXES = [
  '+.mcdn.bilivideo.com',
  '+.mcdn.bilivideo.cn',
  '+.edge.mountaintoys.cn',
  '+.h2.smtcdns.net',
];

const MIHOMO_ONLY_GROUP_KEYS = [
  'icon',
  'expected-status',
  'empty-fallback',
  'max-failed-times',
  'timeout',
  'exclude-type',
  'include-all-providers',
];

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

function compileMihomoSeedConfig(api) {
  const names = api.regionDefinitions
    .flatMap((r) => [`${r.name} 1x`, `${r.name} 0.5x 家宽`, `${r.name} 3x`])
    .concat(['🇩🇪 Germany 家宽', 'Unclassified fixture', 'Unclassified fixture 2']);
  const seedMarker = Symbol('stash-seed');
  const seeds = names.map((name, i) => ({
    name,
    type: 'ss',
    server: `192.0.2.${i + 1}`,
    port: 443,
    cipher: 'aes-128-gcm',
    password: 'template',
    [seedMarker]: true,
  }));
  const mihomo = api.main({ proxies: seeds });
  const seedNames = new Set(mihomo.proxies.filter((p) => p[seedMarker]).map((p) => p.name));
  return { mihomo, seedNames };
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

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function transformProxyGroups(api, mihomo, seedNames, chainedNames = []) {
  const definitions = new Map(
    [...api.regionDefinitions, ...api.rateRegionDefinitions, ...api.homeRegionDefinitions].map((region) => [
      region.name,
      region,
    ]),
  );
  const filterNonRegion = api.ruleOptionsEnable['Filter Info Nodes'];
  const announcements = filterNonRegion ? [api.announcementFilter.source] : [];
  const softInfo = filterNonRegion ? [api.excludeFilter.source] : [];
  const excludedRates = [];
  if (api.ruleOptionsEnable['Filter Low Rate']) excludedRates.push(api.rateRegionDefinitions[0].regex.source);
  if (api.ruleOptionsEnable['Filter High Rate']) excludedRates.push(api.rateRegionDefinitions[1].regex.source);

  // include-all 会把注入的带 dialer-proxy 节点也纳入，经中转组形成循环依赖，须排除。
  const chainedExclude = chainedNames.map(escapeRegex);
  const groups = [];
  for (const rawGroup of mihomo['proxy-groups']) {
    if (rawGroup.name === 'GLOBAL') continue;
    const group = { ...rawGroup };
    for (const key of MIHOMO_ONLY_GROUP_KEYS) delete group[key];
    if (group.type === 'select') delete group.url;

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
      const def = definitions.get(baseName);
      if (def) group.filter = `(?i)${includeZeroWidthAbbreviations(regionFilterSource(def))}`;

      const configuredExclude = group['exclude-filter']
        ?.replace(/^\(\?i\)\(([\s\S]*)\)$/, '$1')
        .replace(/^\(\?i\)/, '');
      const excludes = [
        ...(configuredExclude ? [configuredExclude] : []),
        ...announcements,
        ...excludedRates,
        ...chainedExclude,
      ];
      if (baseName === 'Other') {
        excludes.push(...api.regionDefinitions.map(regionFilterSource));
        excludes.push(...softInfo);
      } else if (baseName === 'Low Rate' || baseName === 'High Rate' || baseName === 'Residential') {
        excludes.push(...softInfo);
      }
      if (excludes.length) {
        group['exclude-filter'] = `(?i)(${includeZeroWidthAbbreviations(excludes.join('|'))})`;
      } else {
        delete group['exclude-filter'];
      }
    }

    groups.push(group);
  }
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

  const bootstrapMap = {
    ali: ['https://223.5.5.5/dns-query', 'https://223.6.6.6/dns-query'],
    tencent: ['https://1.12.12.12/dns-query', 'https://120.53.53.53/dns-query'],
  };
  const cnDoHMap = {
    ali: 'https://dns.alidns.com/dns-query',
    tencent: 'https://doh.pub/dns-query',
  };
  const cnDirectRulesMap = {
    ali: [
      'DOMAIN,dns.alidns.com,Direct',
      'IP-CIDR,223.5.5.5/32,Direct,no-resolve',
      'IP-CIDR,223.6.6.6/32,Direct,no-resolve',
    ],
    tencent: [
      'DOMAIN,doh.pub,Direct',
      'IP-CIDR,1.12.12.12/32,Direct,no-resolve',
      'IP-CIDR,120.53.53.53/32,Direct,no-resolve',
    ],
  };
  const foreignDoHMap = {
    cloudflare: 'https://cloudflare-dns.com/dns-query',
    google: 'https://dns.google/dns-query',
  };
  const foreignHostMap = {
    cloudflare: 'cloudflare-dns.com',
    google: 'dns.google',
  };

  // Preserve exact historical ordering when both defaults are selected.
  const defaultCnSelected = cnList.length === 2 && cnList[0] === 'ali' && cnList[1] === 'tencent';
  const defaultForeignSelected =
    foreignList.length === 2 && foreignList[0] === 'cloudflare' && foreignList[1] === 'google';

  return {
    bootstrapDns: defaultCnSelected ? [...BOOTSTRAP_DNS] : cnList.flatMap((k) => bootstrapMap[k]),
    domesticDns: defaultCnSelected ? [...DOMESTIC_DNS] : cnList.map((k) => cnDoHMap[k]),
    foreignDns: defaultForeignSelected ? [...FOREIGN_DNS] : foreignList.map((k) => foreignDoHMap[k]),
    dohDirectRules: defaultCnSelected
      ? [...DOH_DIRECT_RULES]
      : [...cnList.map((k) => cnDirectRulesMap[k][0]), ...cnList.flatMap((k) => cnDirectRulesMap[k].slice(1))],
    foreignHosts: foreignList.map((k) => foreignHostMap[k]),
  };
}

function transformRules(api, mihomo, defaultDnsEgress, dnsConfig = resolveStashDnsConfig()) {
  const blockQuic = api.ruleOptionsEnable['Block Proxy QUIC'];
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
    cleanedBody.push(rule);
  }

  const rules = [
    'DST-PORT,853,REJECT,pre-matching',
    ...dnsConfig.dohDirectRules,
    ...dnsConfig.foreignHosts.map((host) => `DOMAIN,${host},${defaultDnsEgress}`),
  ];
  if (blockQuic) {
    rules.push('RULE-SET,block_foreign_quic,REJECT,pre-matching');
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
    if (!Object.hasOwn(policy, key)) policy[key] = [...resolvers];
  };

  policy['use-application-dns.net'] = 'rcode://name_error';
  policy['rule-set:private'] = 'rcode://success';

  if (options['Block PCDN']) {
    for (const suffix of PCDN_BLOCKED_SUFFIXES) {
      policy[suffix] = 'rcode://name_error';
    }
  }

  for (const spec of api.appleSpecs) {
    const key = spec.option ?? spec.name;
    if (!options[key]) continue;
    const appleGroup = mihomo['proxy-groups']?.find((group) => group.name === spec.name);
    const resolvers = spec.bulkProvider && appleGroup?.proxies?.[0] === 'Direct' ? domesticDns : foreignDns;
    for (const name of Object.keys(spec.earlyDomains || {})) setRuleSetPolicy(name, resolvers);
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  if (options.AdBlock) {
    policy['rule-set:category-ads-all'] = 'rcode://name_error';
    policy['rule-set:httpdns'] = 'rcode://name_error';
  }

  for (const spec of api.bulkServiceSpecs) {
    if (!options[spec.name]) continue;
    const bulkGroup = mihomo['proxy-groups']?.find((group) => group.name === spec.name);
    const resolvers = bulkGroup?.proxies?.[0] === 'Direct' ? domesticDns : foreignDns;
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  const domestic = options['Direct Domestic Services'];
  if (domestic) {
    for (const name of ['synology', 'nvidia_cn', 'microsoft_cn', 'domestic_custom_domains']) {
      setRuleSetPolicy(name, domesticDns);
    }
  }

  for (const spec of api.serviceSpecs) {
    if (!options[spec.name] || spec.members === 'block') continue;
    const resolvers = spec.localDns ? domesticDns : foreignDns;
    for (const name of Object.keys(spec.domains || {})) setRuleSetPolicy(name, resolvers);
  }

  for (const name of Object.keys(api.appleGeneralProviders)) {
    setRuleSetPolicy(name, foreignDns);
  }

  // Match domestic_cn = cn AND NOT category-cn-expat AND NOT geolocation-!cn via sequential first-match rule-set order.
  setRuleSetPolicy('geolocation-cn', domesticDns);
  if (domestic) {
    setRuleSetPolicy('category-cn-expat', foreignDns);
    setRuleSetPolicy('geolocation-!cn', foreignDns);
    setRuleSetPolicy('cn', domesticDns);
  } else {
    setRuleSetPolicy('geolocation-!cn', foreignDns);
  }
  setRuleSetPolicy('category-stun', foreignDns);

  const fakeIpFilter = ['private', 'fakeip_filter', 'apple_siri_domains']
    .map((name) => ensureDomainProvider(name, mihomoProviders, inlineDomainProviders, listCache))
    .filter(Boolean)
    .map((name) => `rule-set:${name}`);

  const dns = {
    enable: true,
    ipv6: options.IPv6,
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
  if (url.startsWith(BM7_RAW_PREFIX)) {
    return BM7_CDN_PREFIX + url.slice(BM7_RAW_PREFIX.length);
  }
  return url;
}

const RULE_SET_ROUTE_RE = /\bRULE-SET\s*,\s*([A-Za-z0-9_!@.-]+)/gi;
const RULE_SET_DNS_RE = /\brule-set:([A-Za-z0-9_!@.-]+)/gi;

function collectReferences(value, references = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(RULE_SET_ROUTE_RE)) references.add(match[1]);
    for (const match of value.matchAll(RULE_SET_DNS_RE)) references.add(match[1]);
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

function renderStoverride(config, { cdn = false } = {}) {
  const header = [
    `# myProxyRules Stash 覆写配置（${cdn ? 'CDN 版' : 'Raw 版'}）`,
    '# 项目地址：dgn0md/myProxyRules',
    '# 许可：MIT License；Copyright (c) 2026 dgn0md。',
    '# Raw 覆写：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/myProxyRules.stoverride',
    '# CDN 覆写：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/myProxyRules.cdn.stoverride',
    '# 仅适用于 Stash，直接叠加在已有订阅上使用；完全替换订阅原 hosts / dns / proxy-groups / rule-providers / rules。',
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
  return header + '\n\n' + doc.toString({ lineWidth: 0 });
}

function buildStashOverride({ cdn = false, settings = {}, dnsCn = null, dnsForeign = null } = {}) {
  const api = loadMihomoApi();
  applySettings(api, settings);
  const { mihomo, seedNames } = compileMihomoSeedConfig(api);
  const options = api.ruleOptionsEnable;
  const defaultDnsEgress = options[api.autoGroup] ? api.autoGroup : 'Proxy';
  const dnsConfig = resolveStashDnsConfig(dnsCn, dnsForeign);

  const hosts = JSON.parse(JSON.stringify(mihomo.hosts));
  if (!options['Block PCDN']) {
    for (const [name, address] of Object.entries(hosts)) {
      if (Array.isArray(address) && address[0] === '0.0.0.0') delete hosts[name];
    }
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

  return {
    config: JSON.parse(JSON.stringify(config)),
    text: renderStoverride(config, { cdn }),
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
