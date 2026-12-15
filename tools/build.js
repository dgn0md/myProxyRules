'use strict';
// YAML is a static Mihomo document. This compiler applies the JS options before serialization.
const fs = require('node:fs');
const path = require('node:path');
const { privateOutputPath, writePrivateOutput } = require('./private-output');
const vm = require('node:vm');
const YAML = require('yaml');
const { EMPTY_SHA256 } = require('./artifact-sha');
const { updateConfigSha256 } = require('./config-sha');
const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'Script/mihomoScript.js');
// Mihomo loads a standalone script. Select the bindings the static compiler also needs.
const EXPORT_SUFFIX = `
;globalThis.api = {
  main, ruleOptionsEnable, customNodes, regionDefinitions, rateRegionDefinitions,
  homeRegionDefinitions, announcementFilter, excludeFilter, groupBaseOption, healthCheckExpectedStatus, nodeIpPreference,
  bulkServiceSpecs, serviceSpecs, appleSpecs, appleGeneralProviders, baseRuleProviders,
  domesticPrefixRules, autoGroup, siriGroup, appleProxyGroup, appleBulkGroup,
  microsoftBulkGroup, gamesBulkGroup, pikpakBulkGroup, usGroup, autoExcludeRegex,
  serviceRegionNames, directProxies, dialerProxyName, displayOrder, baseGroupSpecs,
  excludedServiceRegionNames, invisibleCharsRegex, flagRegex, rewriteSubscriptionServers,
  warpProfiles, groupDefaults, warpGroup, warpStrictGroups, normalizeWarpProfiles,
  validateGroupDefaults, warpDefaultServer, warpDefaultPort, warpDefaultPublicKey, warpDefaultMtu
};`;
let compiled = null;

function compileScript() {
  const stat = fs.statSync(SCRIPT);
  if (compiled && compiled.mtimeMs === stat.mtimeMs && compiled.size === stat.size) {
    return compiled;
  }
  const source = fs.readFileSync(SCRIPT, 'utf8');
  const script = new vm.Script(source + EXPORT_SUFFIX, { filename: 'mihomoScript.js' });
  const optionsBlock = /const ruleOptionsEnable = \{([\s\S]*?)\n\};/.exec(source)[1];
  // Inline comments describe the same switches in generated YAML.
  const descriptions = {};
  for (const line of optionsBlock.split('\n')) {
    const entry = /^\s*(?:'([^']+)'|"([^"]+)"|(\S+)): (?:true|false),\s*\/\/ (.*)$/.exec(line);
    if (entry) descriptions[entry[1] || entry[2] || entry[3]] = entry[4];
  }
  compiled = { mtimeMs: stat.mtimeMs, size: stat.size, script, descriptions };
  return compiled;
}

function load() {
  const sandbox = {};
  vm.createContext(sandbox);
  compileScript().script.runInContext(sandbox, { timeout: 5000 });
  return sandbox.api;
}
function readYaml(file) {
  const doc = YAML.parseDocument(fs.readFileSync(file, 'utf8'), { uniqueKeys: true });
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  return doc.toJS();
}
// Index legacy keys by their canonical switch. Only listed strings can be treated as aliases.
const OPTION_ALIASES = new Map(
  [
    ['Google FCM', ['FCM']],
    ['Game Services', ['Games']],
    ['X (Twitter)', ['Twitter']],
    ['Manual', ['手动选择']],
    ['Auto (ex CN&HK)', ['排除大陆香港自动选', '自动选择', '自动选择ex(大陆&香港)']],
    ['Game Services', ['海外游戏', 'Steam']],
    [
      'Apple Intelligence',
      ['Siri Ai/Apple Intelligence', 'Apple智能分流', 'Siri AI', 'Apple智能', 'Siri', 'Apple地区检测'],
    ],
    ['Apple Bulk', ['Apple Bulk Direct', '苹果大流量直连', '苹果上传下载直连', 'Apple下载直连', 'Apple模型下载直连']],
    ['Microsoft Bulk', ['Microsoft Bulk Direct', '微软大流量直连']],
    ['Games Bulk', ['Games Bulk Direct', '海外游戏大流量直连']],
    ['PikPak Bulk', ['PikPak Bulk Direct', 'PikPak大流量直连']],
    ['Strict DNS Check', ['严格DNS校验', '严格加密DNS']],
    ['Direct Domestic Services', ['国内服务优先直连']],
    ['Domain Sniffing', ['域名嗅探']],
    ['Allow LAN', ['局域网访问']],
    ['Block PCDN', ['PCDN拦截']],
    ['Region Auto Groups', ['地区测速组', '生成地区自动选择组']],
    ['Hide Manual Region Groups', ['隐藏地区手选组', '隐藏地区手动选择组']],
    ['Rate Node Groups', ['倍率节点组', '生成高低倍率组']],
    ['Residential Node Group', ['家宽节点组', '生成家宽节点组']],
    ['All Nodes in Service Groups', ['服务组含全节点', '分流组添加所有节点']],
    ['Filter Low Rate', ['过滤低倍率', '过滤低倍率节点']],
    ['Filter High Rate', ['过滤高倍率', '过滤高倍率节点']],
    ['Filter Info Nodes', ['过滤公告信息项', '过滤非地区节点']],
    ['Block Proxy QUIC', ['拦截代理QUIC', '屏蔽代理QUIC流量']],
    ['Prefer IPv4 Nodes', ['节点IPv4优先', '代理IPV4优先']],
    ['Prefer IPv6 Nodes', ['节点IPv6优先', '代理IPV6优先']],
    ['Chain Proxy', ['链式代理']],
    ['Cloudflare WARP', ['WARP', 'Cloudflare WARP 出口池']],
    [
      'Apple Services',
      ['AppleProxy', 'Apple Product地区', 'AppleNews', 'AppleTV', 'AppleFitness', 'AppleSports', 'AppleBooks'],
    ],
  ].flatMap(([option, aliases]) => aliases.map((alias) => [alias, option])),
);

// These retired settings are accepted for migration and omitted from generated metadata.
const REMOVED_OPTIONS = new Set([
  'AppleRelay',
  '负载均衡',
  '微软默认直连',
  '微软服务默认直连',
  '接管DNS53',
  '拦截外部明文DNS',
  '国内CDN解析',
  '国内CDNDNS',
  '微软下载解析',
  '微软下载DNS',
  'Steam下载解析',
  'Steam下载DNS',
  '拦截SiriQUIC',
  '极简分流',
  '极简国内外分流模式',
  'Apple其他默认直连',
  'Apple服务默认直连',
  'Apple其他服务',
  'Other Apple Service',
  'Apple',
  'Apple媒体代理',
  'Apple海外媒体',
]);

function migrateOptions(options, defaults) {
  const values = new Map();
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') throw new Error(`${key} 必须填写 true 或 false`);
    if (REMOVED_OPTIONS.has(key)) continue;
    const target = OPTION_ALIASES.get(key);
    if (target) {
      // An explicit canonical value wins. Otherwise any enabled legacy alias enables the option.
      if (!Object.hasOwn(options, target)) values.set(target, value || values.get(target) === true);
    } else {
      if (!Object.hasOwn(defaults, key)) throw new Error(`未知配置项：${key}`);
      values.set(key, value);
    }
  }
  return values;
}

function applySettings(api, settings) {
  const options = api.ruleOptionsEnable;
  for (const [key, value] of migrateOptions(settings.options || {}, options)) options[key] = value;
  if (settings.customProxies) {
    if (!Array.isArray(settings.customProxies)) throw new Error('customProxies 必须为节点数组');
    api.customNodes.push(...settings.customProxies);
  }
  if (settings.warpProfiles) {
    if (!Array.isArray(settings.warpProfiles)) throw new Error('warpProfiles 必须为数组');
    api.warpProfiles.push(...settings.warpProfiles);
  }
  if (settings.groupDefaults) {
    if (typeof settings.groupDefaults !== 'object' || Array.isArray(settings.groupDefaults)) {
      throw new Error('groupDefaults 必须为对象');
    }
    Object.assign(api.groupDefaults, settings.groupDefaults);
  }
}
function buildProviderConfig(api, settings) {
  // Compile all possible region/rate/home groups, then replace seed members with runtime provider filters.
  // Seeds are never serialized or dialed. Expanded-subscription mode instead uses actual node names.
  const names = api.regionDefinitions
    .flatMap((r) => [`${r.name} 1x`, `${r.name} 0.5x 家宽`, `${r.name} 3x`])
    .concat(['🇩🇪 Germany 家宽', 'Unclassified fixture', 'Unclassified fixture 2']);
  const seedMarker = Symbol();
  const seeds = names.map((name, i) => ({
    name,
    type: 'ss',
    server: `192.0.2.${i + 1}`,
    port: 443,
    cipher: 'aes-128-gcm',
    password: 'template',
    [seedMarker]: true,
  }));
  const out = api.main({ proxies: seeds });
  const seedNames = new Set(out.proxies.filter((p) => p[seedMarker]).map((p) => p.name));
  out.proxies = out.proxies.filter((p) => !seedNames.has(p.name));
  const definitions = new Map(
    [...api.regionDefinitions, ...api.rateRegionDefinitions, ...api.homeRegionDefinitions].map((region) => [
      region.name,
      region,
    ]),
  );
  // Match U+200B between letters of existing region abbreviations without renaming
  // provider nodes or changing their dialer-proxy references.
  const includeZeroWidthAbbreviations = (source) =>
    source.replace(/\\b\(([A-Z]+(?:\|[A-Z]+)*)\)\\b/g, (_match, aliases) => {
      const variants = aliases.split('|').map((alias) => [...alias].join('\u200b*'));
      return `\\b(${variants.join('|')})\\b`;
    });
  const regionFilterSource = (def) =>
    def.exactCodeRegex ? `${def.regex.source}|(?-i:${def.exactCodeRegex.source})` : def.regex.source;
  const filterNonRegion = api.ruleOptionsEnable['Filter Info Nodes'];
  const announcements = filterNonRegion ? [api.announcementFilter.source] : [];
  const softInfo = filterNonRegion ? [api.excludeFilter.source] : [];
  const excludedRates = [];
  if (api.ruleOptionsEnable['Filter Low Rate']) excludedRates.push(api.rateRegionDefinitions[0].regex.source);
  if (api.ruleOptionsEnable['Filter High Rate']) excludedRates.push(api.rateRegionDefinitions[1].regex.source);
  for (const group of out['proxy-groups']) {
    const members = group.proxies || [];
    if (!members.some((p) => seedNames.has(p))) continue;
    group.proxies = members.filter((p) => !seedNames.has(p));
    group['include-all-providers'] = true;
    group['exclude-type'] = 'DIRECT|REJECT|REMATCH|DNS';
    const baseName = group.name.replace(/-Auto$/, '');
    const def = definitions.get(baseName);
    if (def) group.filter = `(?i)${includeZeroWidthAbbreviations(regionFilterSource(def))}`;
    const configuredExclude = group['exclude-filter']?.replace(/^\(\?i\)\(([\s\S]*)\)$/, '$1').replace(/^\(\?i\)/, '');
    const excludes = [...(configuredExclude ? [configuredExclude] : []), ...announcements, ...excludedRates];
    if (baseName === 'Other') {
      excludes.push(...api.regionDefinitions.map(regionFilterSource));
      excludes.push(...softInfo);
    } else if (baseName === 'Low Rate' || baseName === 'High Rate' || baseName === 'Residential') {
      excludes.push(...softInfo);
    }
    if (excludes.length) group['exclude-filter'] = `(?i)(${includeZeroWidthAbbreviations(excludes.join('|'))})`;
    if (!group.proxies.length) delete group.proxies;
  }
  const provider = settings.subscription || {};
  // Provider names are filtered by Mihomo at runtime. Remove a contradictory mainland
  // flag before its filters run when the name explicitly identifies Taiwan.
  const taiwanName = '(台湾|台北|高雄|\\b(TW|TWN)\\b|taiwan)';
  const taiwanFlagCorrection = [
    { pattern: `(?i)🇨🇳(.*${taiwanName})`, target: '$1' },
    { pattern: `(?i)(${taiwanName}.*)🇨🇳`, target: '$1' },
  ];
  const ipPreference = api.nodeIpPreference(api.ruleOptionsEnable);
  const providerList =
    Array.isArray(settings.subscriptions) && settings.subscriptions.length
      ? settings.subscriptions
      : [{ name: 'Subscription', url: provider.url || 'https://example.invalid/replace-with-your-subscription' }];
  const usedProviderKeys = new Set();
  out['proxy-providers'] = {};
  for (let i = 0; i < providerList.length; i++) {
    const entry = providerList[i];
    const baseKey =
      providerList.length === 1
        ? 'Subscription'
        : String(entry.name || `Subscription_${i + 1}`)
            .trim()
            .replace(/[^A-Za-z0-9_-]+/g, '_') || `Subscription_${i + 1}`;
    let key = baseKey;
    let suffix = 2;
    while (usedProviderKeys.has(key)) key = `${baseKey}_${suffix++}`;
    usedProviderKeys.add(key);
    out['proxy-providers'][key] = {
      type: 'http',
      url: entry.url || 'https://example.invalid/replace-with-your-subscription',
      path: `./proxy_provider/${key.toLowerCase()}.yaml`,
      interval: 86400,
      proxy: 'DIRECT',
      'exclude-type': 'DIRECT|REJECT|REMATCH|DNS',
      'health-check': {
        enable: true,
        url: api.groupBaseOption.url,
        'expected-status': api.healthCheckExpectedStatus,
        interval: 600,
        lazy: true,
      },
      override: {
        'proxy-name': taiwanFlagCorrection,
        ...(ipPreference && { 'ip-version': ipPreference }),
      },
    };
  }
  // Keep legacy single-provider local path deterministic.
  if (providerList.length === 1 && out['proxy-providers'].Subscription) {
    out['proxy-providers'].Subscription.path = './proxy_provider/subscription.yaml';
  }
  // Provider mode cannot inspect private DNS/hosts in a remote subscription. Use expanded mode for such providers.
  return out;
}
function renderYaml(config, api) {
  const { descriptions } = compileScript();
  const header = [
    '# myProxyRules Mihomo 全量静态配置',
    '# 来源：最初基于 AIsouler/MyClash（commit 4861619be366c7bacabfed6d581bb8c450de1ca1），现由本项目独立维护。',
    '# 许可：MIT License；Copyright (c) 2026 dgn0md、AIsouler。',
    `# 最新 Raw SHA-256：${EMPTY_SHA256}`,
    '# Raw 配置：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Config/mihomoConfig.yaml',
    '# CDN 配置：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Config/mihomoConfig.cdn.yaml',
    '# 仅适用于 Mihomo。关闭客户端 DNS 覆写。第一次使用请填 proxy-providers.Subscription.url。',
    '# 此 YAML 的开关由生成器读取，Mihomo 不执行 x-myProxyRules。修改开关并推送后由 GitHub Actions 重新生成。',
    '# 机场非节点设置不会继承；需处理实际节点与节点 hosts 映射时使用 --subscription .local/subscription.yaml。',
    '# 严格模式无明文上游 DNS；需 TUN/网关接管才覆盖系统流量。不可达时不降级。',
    '# 请勿将真实订阅链接/节点提交到 Git。true 是正确拼写，ture 会被拒绝。',
  ].join('\n');
  const metadata = {
    options: { ...api.ruleOptionsEnable },
    customProxies: JSON.parse(JSON.stringify(api.customNodes)),
    warpProfiles: JSON.parse(JSON.stringify(api.warpProfiles)),
    groupDefaults: JSON.parse(JSON.stringify(api.groupDefaults)),
  };
  const doc = new YAML.Document({ 'x-myProxyRules': metadata, ...JSON.parse(JSON.stringify(config)) });
  const options = doc.getIn(['x-myProxyRules', 'options'], true);
  for (const pair of options.items) pair.value.comment = ' ' + (descriptions[pair.key.value] || '');
  const comments = {
    dns: 'DNS：显式直连域名规则、各大流量直连组（Apple/Microsoft/Games/PikPak Bulk，默认 Direct 时）、geolocation-cn、domestic_cn（cn 排除出海域与非大陆域，含 .cn）、白名单和代理节点域名引导使用阿里/腾讯 DoH；非下载/上传传输类 Apple 域名随 Siri 组解析，其他服务组目标经对应组选择出口；普通默认查询使用 Cloudflare 和 Google 的 HTTPS/TCP DoH。domestic_cn 的 DNS policy 随 Direct Domestic Services 开关启停。default-nameserver 使用阿里/腾讯 IP DoH 仅作域名端点启动解析。',
    tun: 'TUN 接管 TCP/UDP 53；strict-route 在支持的平台防多网卡旁路。关闭 TUN 需上级 DNS 接管。',
    'proxy-providers': '填入 Clash/Mihomo 订阅 URL；静态 provider 模式不能读取机场的顶层 DNS/hosts。',
    proxies: '自定义节点与五种直连出口；链式落地须在 x-myProxyRules.customProxies 配置并重新生成。',
    'proxy-groups': '全量服务/地区/倍率/家宽组。静态地区无节点时回退 REJECT；脚本只生成有节点的组。',
    'rule-providers': '远程 MRS/文本规则每日更新；DNS 白名单独立于路由；本地 inline 规则随配置更新。',
    rules:
      '顺序：DNS 接管 → 代理 QUIC 拒绝（豁免国内、显式直连与默认 Direct 的 Bulk 组）→ Apple Bulk/Siri AI/Apple Services 精确入口 → 广告 → 私网 → Microsoft/Games/PikPak Bulk → 国内前置直连/服务域名 → 通用 Apple 兜底（Apple Services）→ 国内 CDN/国内厂商/海外域名 → Apple IP → 私网 IP → MCC 无域名 TCP/80 IP → 其他服务 IP → CN IP → 兜底。',
  };
  for (const [key, comment] of Object.entries(comments)) {
    const value = doc.get(key, true);
    if (value) value.commentBefore = ' ' + comment;
  }
  return updateConfigSha256(header + '\n\n' + doc.toString({ lineWidth: 120 })).text;
}
function applyMihomoDnsAndOverrides(
  config,
  api,
  { cdn = false, mixedPort = null, dnsCn = null, dnsForeign = null } = {},
) {
  const {
    DNS_CN_SERVERS,
    DNS_FOREIGN_SERVERS,
    DEFAULT_DNS_CN,
    DEFAULT_DNS_FOREIGN,
    normalizeDnsProviders,
  } = require('./singbox-dns');
  if (mixedPort === 0) {
    delete config['mixed-port'];
  } else if (mixedPort != null) {
    config['mixed-port'] = mixedPort;
  }
  if (cdn && config['rule-providers']) {
    const rawPrefix = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';
    const cdnPrefix = 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/';
    for (const provider of Object.values(config['rule-providers'])) {
      if (provider?.type === 'http' && typeof provider.url === 'string' && provider.url.startsWith(rawPrefix)) {
        provider.url = cdnPrefix + provider.url.slice(rawPrefix.length);
      }
    }
  }
  if (dnsCn !== null && dnsCn !== undefined) {
    const selectedCn = normalizeDnsProviders(dnsCn, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH');
    const cnUrlMap = {
      ali: 'https://dns.alidns.com/dns-query#DIRECT',
      tencent: 'https://doh.pub/dns-query#DIRECT',
    };
    const bootstrapMap = {
      ali: 'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com',
      tencent: 'https://1.12.12.12/dns-query#DIRECT&name-cert-verify=doh.pub',
    };
    const nextCn = selectedCn.map((k) => cnUrlMap[k]);
    const oldCnSet = new Set(Object.values(cnUrlMap));
    config.dns['default-nameserver'] = selectedCn.map((k) => bootstrapMap[k]);
    config.dns['proxy-server-nameserver'] = [...nextCn];
    for (const [key, val] of Object.entries(config.dns['nameserver-policy'] || {})) {
      if (Array.isArray(val) && val.length && val.every((entry) => oldCnSet.has(entry))) {
        config.dns['nameserver-policy'][key] = [...nextCn];
      }
    }
  }
  if (dnsForeign !== null && dnsForeign !== undefined) {
    const selectedForeign = normalizeDnsProviders(dnsForeign, DNS_FOREIGN_SERVERS, DEFAULT_DNS_FOREIGN, '海外 DoH');
    const foreignHostMap = {
      cloudflare: 'https://cloudflare-dns.com/dns-query',
      google: 'https://dns.google/dns-query',
    };
    const rewriteForeignList = (list) => {
      if (!Array.isArray(list) || !list.length) return list;
      const sample = list[0];
      const hashIdx = typeof sample === 'string' ? sample.indexOf('#') : -1;
      const fragment = hashIdx !== -1 ? sample.slice(hashIdx) : '#Proxy';
      const isForeignList = list.every(
        (entry) =>
          typeof entry === 'string' &&
          (entry.startsWith(foreignHostMap.cloudflare) || entry.startsWith(foreignHostMap.google)),
      );
      if (!isForeignList) return list;
      return selectedForeign.map((k) => `${foreignHostMap[k]}${fragment}`);
    };
    config.dns.nameserver = rewriteForeignList(config.dns.nameserver);
    for (const [key, val] of Object.entries(config.dns['nameserver-policy'] || {})) {
      if (Array.isArray(val)) config.dns['nameserver-policy'][key] = rewriteForeignList(val);
    }
    if (selectedForeign.length) {
      for (const proxy of config.proxies || []) {
        if (proxy?.type === 'wireguard' && Array.isArray(proxy.dns)) {
          proxy.dns = [selectedForeign[0] === 'google' ? 'https://8.8.8.8/dns-query' : 'https://1.1.1.1/dns-query'];
        }
      }
    }
  }
  return config;
}
function build({ settings = {}, subscription, cdn = false, mixedPort = null, dnsCn = null, dnsForeign = null } = {}) {
  const api = load();
  applySettings(api, settings);
  const config = subscription ? api.main(subscription) : buildProviderConfig(api, settings);
  applyMihomoDnsAndOverrides(config, api, { cdn, mixedPort, dnsCn, dnsForeign });
  return { config: JSON.parse(JSON.stringify(config)), text: renderYaml(config, api) };
}
function parseArgs(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    if (name === '--check') flags.check = true;
    else if (
      ['--settings', '--subscription', '--output'].includes(name) &&
      args[i + 1] &&
      !args[i + 1].startsWith('--')
    )
      flags[name.slice(2)] = args[++i];
    else throw new Error(`未知或缺少值的参数：${name}`);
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
  const subscriptionUrl = input['proxy-providers']?.Subscription?.url || input['proxy-providers']?.订阅?.url;
  if (subscriptionUrl) settings.subscription = { url: subscriptionUrl };
  const subscription = flags.subscription ? readYaml(flags.subscription) : undefined;
  if (flags.subscription && !subscription) throw new Error('订阅内容为空或格式无效');
  const result = build({ settings, subscription });
  const requestedOutput = path.resolve(
    flags.output || path.join(ROOT, flags.subscription ? '.local/expanded.yaml' : 'Config/mihomoConfig.yaml'),
  );
  const privateInput = Boolean(
    flags.subscription ||
    settings.customProxies?.length ||
    settings.warpProfiles?.length ||
    (settings.subscription?.url &&
      settings.subscription.url !== 'https://example.invalid/replace-with-your-subscription'),
  );
  const output = privateInput ? privateOutputPath(requestedOutput) : requestedOutput;

  if (flags.check) {
    if (!fs.existsSync(output) || fs.readFileSync(output, 'utf8') !== result.text)
      throw new Error('生成配置与脚本不一致；请等待或手动运行 GitHub Actions：Sync script and generate config');
    console.log('Generated YAML is up to date.');
  } else {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    if (privateInput) writePrivateOutput(output, result.text);
    else fs.writeFileSync(output, result.text, { mode: 0o600 });
    console.log(`Generated ${output}`);
  }
}
module.exports = {
  load,
  build,
  applySettings,
  applyMihomoDnsAndOverrides,
  readYaml,
  optionDescriptions: () => ({ ...compileScript().descriptions }),
};
if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
