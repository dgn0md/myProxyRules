// CDN 镜像副本：与 Script/substoreSingbox.js 功能完全一致。
/**
 * myProxyRules sing-box (1.12+ / 1.14+) Sub-Store 节点注入与跨平台适配脚本
 * 项目地址：dgn0md/myProxyRules
 * 许可：MIT License；Copyright (c) 2026 dgn0md、AIsouler。
 *
 * Raw 脚本：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/substoreSingbox.js
 * CDN 脚本：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/substoreSingbox.cdn.js
 */

const TEMPLATE_PLACEHOLDER = '__TEMPLATE_PLACEHOLDER__';
const AUTO_GROUP = 'Auto (ex CN&HK)';
const SIRI_GROUP = 'Siri AI';
const US_GROUP = '🇺🇸 United States';
const RESTRICTED_SERVICE_GROUPS = new Set([SIRI_GROUP, 'Google', 'AI', 'TikTok', 'Meta']);
const ALLOW_DIRECT_GROUPS = new Set([
  'Apple Services',
  'Apple Bulk',
  'Microsoft Bulk',
  'Games Bulk',
  'PikPak Bulk',
  'Google FCM',
  'Microsoft',
  'Game Services',
  'Emby',
  'PikPak',
  'BT/PT',
  'Spotify',
  'EHentai',
]);
const DEFAULT_PREFERENCES = {
  'Apple Bulk': 'Direct',
  'Microsoft Bulk': 'Direct',
  'Games Bulk': 'Direct',
  'PikPak Bulk': 'Direct',
  [SIRI_GROUP]: US_GROUP,
  'Apple Services': US_GROUP,
  Google: US_GROUP,
  AI: US_GROUP,
  TikTok: US_GROUP,
  Meta: US_GROUP,
  Crypto: '🇯🇵 Japan',
  PayPal: US_GROUP,
  Patreon: '🇭🇰 Hong Kong',
  EHentai: US_GROUP,
  [AUTO_GROUP]: null,
  Manual: null,
};

const DNS_CN_SERVERS = {
  ali: { server: '223.5.5.5', server_name: 'dns.alidns.com' },
  tencent: { server: '1.12.12.12', server_name: 'doh.pub' },
};

const DNS_FOREIGN_SERVERS = {
  cloudflare: { server: '1.1.1.1', server_name: 'cloudflare-dns.com' },
  google: { server: '8.8.8.8', server_name: 'dns.google' },
};

const INVISIBLE_CHARS_REGEX =
  /[\u00AD\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u115F\u1160\u3164\uFFA0]/g;

const FLAG_REGEX = /[\u{1F1E6}-\u{1F1FF}]{2}/u;

const ANNOUNCEMENT_FILTER =
  /(官网|官方网站|官网地址|网址|网站|订阅地址|面板|panel|公告|宣传|延迟\s*≠\s*速度|无脑选|剩余流量|已用流量|套餐到期|到期时间|过期时间|距离下次重置|下次重置|流量重置|\b(traffic|expire|remaining)\s*[:：]|https?:\/\/\S+|www\.\S+|(^|[^A-Za-z0-9_-])([A-Za-z0-9-]+\.)+[A-Za-z][A-Za-z]+(\/\S*)?)/i;

const EXCLUDE_FILTER =
  /群|返利|循环|官网|客服|网站|网址|获取|订阅|流量|到期|机场|下次|版本|官址|过期|已用|联系|邮箱|工单|贩卖|通知|倒卖|防止|国内|地址|频道|电报|无法|说明|提示|访问|支持|教程|关注|更新|作者|加入|超时|收藏|优惠|福利|邀请|好友|失联|选择|剩余|公益|发布|DIZTNA|通路|登录|禁止|定时|渠道|牢记|永久|余额|阁下|本站|刷新|导航|建议|重置|以下|过滤|⚠️|@|t\.me\/\+|\bexpire\b|\bhttps?:\/\/|\.com|\btraffic\b/iu;

const AUTO_EXCLUDE_REGEX = /🇭🇰|香港|\b(HK|HKG)\b|hong\s*kong|🇨🇳|大陆|内地|\b(CN|CHN|PRC)\b|\bChina\b|\bMainland\b/i;

function defineRegion(name, flag, nameRegex, exactCodeRegex = null) {
  return {
    name,
    flag,
    nameRegex,
    exactCodeRegex,
    regex: new RegExp(`${flag}|${nameRegex.source}`, 'i'),
  };
}

const REGION_DEFINITIONS = [
  defineRegion('🇭🇰 Hong Kong', '🇭🇰', /香港|\b(HK|HKG)\b|hong\s*kong/i),
  defineRegion('🇯🇵 Japan', '🇯🇵', /日本|东京|大阪|京都|\b(JP|JPN)\b|japan/i),
  defineRegion(
    US_GROUP,
    '🇺🇸',
    /美国|纽约|洛杉矶|旧金山|芝加哥|休斯顿|迈阿密|西雅图|波士顿|华盛顿|拉斯维加斯|圣何塞|\b(US|USA)\b|america|united\s*states/i,
  ),
  defineRegion('🇸🇬 Singapore', '🇸🇬', /新加坡|狮城|\b(SG|SGP)\b|singapore/i),
  defineRegion('🇹🇼 Taiwan', '🇹🇼', /台湾|台北|高雄|\b(TW|TWN)\b|taiwan/i),
  defineRegion('🇰🇷 South Korea', '🇰🇷', /韩国|首尔|釜山|\b(KR|KOR)\b|south\s*korea|korea/i),
  defineRegion('🇦🇺 Australia', '🇦🇺', /澳大利亚|澳洲|悉尼|墨尔本|珀斯|\b(AU|AUS)\b|australia/i),
  defineRegion('🇮🇩 Indonesia', '🇮🇩', /印度尼西亚|印尼|雅加达|\b(IDN)\b|indonesia/i, /\b(ID)\b/),
  defineRegion('🇮🇳 India', '🇮🇳', /印度($|[^尼])|孟买|新德里|\b(IND)\b|india/i, /\b(IN)\b/),
  defineRegion('🇨🇦 Canada', '🇨🇦', /加拿大|多伦多|温哥华|蒙特利尔|\b(CA|CAN)\b|canada/i),
  defineRegion('🇩🇪 Germany', '🇩🇪', /德国|法兰克福|柏林|\b(DE|DEU)\b|germany/i),
  defineRegion('🇬🇧 United Kingdom', '🇬🇧', /英国|伦敦|曼彻斯特|\b(UK|GB|GBR)\b|united\s*kingdom|britain|england/i),
  defineRegion('🇫🇷 France', '🇫🇷', /法国|巴黎|\b(FR|FRA)\b|france/i),
  defineRegion('🇳🇱 Netherlands', '🇳🇱', /荷兰|阿姆斯特丹|\b(NL|NLD)\b|netherlands|holland/i),
  defineRegion('🇪🇸 Spain', '🇪🇸', /西班牙|马德里|\b(ES|ESP)\b|spain/i),
  defineRegion('🇷🇺 Russia', '🇷🇺', /俄罗斯|莫斯科|\b(RU|RUS)\b|russia/i),
  defineRegion('🇺🇦 Ukraine', '🇺🇦', /乌克兰|基辅|\b(UA|UKR)\b|ukraine/i),
  defineRegion('🇹🇷 Turkey', '🇹🇷', /土耳其|伊斯坦布尔|\b(TR|TUR)\b|turkey|türkiye/i),
  defineRegion('🇳🇴 Norway', '🇳🇴', /挪威|奥斯陆|\b(NOR)\b|norway/i, /\b(NO)\b/),
  defineRegion('🇨🇭 Switzerland', '🇨🇭', /瑞士|苏黎世|\b(CH|CHE)\b|switzerland|swiss/i),
  defineRegion('🇸🇪 Sweden', '🇸🇪', /瑞典|斯德哥尔摩|\b(SE|SWE)\b|sweden/i),
  defineRegion('🇮🇪 Ireland', '🇮🇪', /爱尔兰|都柏林|\b(IE|IRL)\b|ireland/i),
  defineRegion('🇵🇭 Philippines', '🇵🇭', /菲律宾|马尼拉|\b(PH|PHL)\b|philippines/i),
  defineRegion('🇻🇳 Vietnam', '🇻🇳', /越南|河内|胡志明|\b(VN|VNM)\b|vietnam/i),
  defineRegion('🇹🇭 Thailand', '🇹🇭', /泰国|曼谷|\b(TH|THA)\b|thailand/i),
  defineRegion('🇲🇾 Malaysia', '🇲🇾', /马来西亚|吉隆坡|\b(MY|MYS)\b|malaysia/i),
];

const RATE_DEFINITIONS = [
  {
    name: 'Low Rate',
    regex: new RegExp(
      '(^|[^A-Za-z0-9.])([*×✕✖⨯⨉xX] *(0(\\.[0-5][0-9]*)?|\\.[0-5][0-9]*)|(0(\\.[0-5][0-9]*)?|\\.[0-5][0-9]*) *(倍(率)?|[*×✕✖⨯⨉xX]))($|[^A-Za-z0-9.])|低倍|免费|\\bfree\\b',
      'i',
    ),
  },
  {
    name: 'High Rate',
    regex: new RegExp(
      '(^|[^A-Za-z0-9.])([*×✕✖⨯⨉xX] *(([2-9][0-9]*|[1-9][0-9]+)(\\.[0-9]+)?|1\\.[0-9]*[1-9][0-9]*)|(([2-9][0-9]*|[1-9][0-9]+)(\\.[0-9]+)?|1\\.[0-9]*[1-9][0-9]*) *(倍(率)?|[*×✕✖⨯⨉xX]))($|[^A-Za-z0-9.])',
      'i',
    ),
  },
];

const HOME_DEFINITIONS = [
  {
    name: 'Residential',
    regex: /家宽|住宅|原生(\s*IP)?|家庭宽带|家庭网络|\bISP\b|\bRES\b|residential|home\s*broadband|native\s*IP/i,
  },
];

const EXCLUDED_SERVICE_REGIONS = new Set([
  '🇭🇰 Hong Kong',
  '🇲🇴 Macau',
  '🇨🇳 Mainland China',
  '🇨🇳 China',
  '🇷🇺 Russia',
  '🇧🇾 Belarus',
  '🇨🇺 Cuba',
  '🇮🇷 Iran',
  '🇰🇵 North Korea',
  'Crimea',
  'Donetsk',
  'Luhansk',
]);

const SERVICE_REGION_NAMES = new Set(
  REGION_DEFINITIONS.filter((r) => !EXCLUDED_SERVICE_REGIONS.has(r.name)).map((r) => r.name),
);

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
  const rawType = rawArgs.type ?? 'subscription';
  const type = /^1$|col|组合/i.test(String(rawType)) ? 'collection' : 'subscription';
  return {
    type,
    name: rawArgs.name ? String(rawArgs.name) : '',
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
    dnsCn: rawArgs.dnsCn ? String(rawArgs.dnsCn).toLowerCase() : undefined,
    dnsForeign: rawArgs.dnsForeign ? String(rawArgs.dnsForeign).toLowerCase() : undefined,
    customOutbounds: Array.isArray(rawArgs.customOutbounds) ? rawArgs.customOutbounds : [],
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
  const flag = originalTag.match(FLAG_REGEX)?.[0];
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

function preferFirst(members, first) {
  return first && members.includes(first) ? [first, ...members.filter((item) => item !== first)] : [...members];
}

function groupDnsTag(groupName) {
  const slug = groupName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `dns_${slug || 'group'}`;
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

function disambiguateReservedTag(tag, reservedTags, uniqueTags, seenNormalized) {
  if (!reservedTags?.has(tag)) return tag;
  let candidate = `${tag} Node`;
  let index = 2;
  while (reservedTags.has(candidate) || uniqueTags.has(candidate) || seenNormalized.has(candidate)) {
    candidate = `${tag} Node ${index++}`;
  }
  return candidate;
}

function prepareOutbounds(rawOutbounds, opts, cache, reservedTags = new Set()) {
  const lowRateRegex = opts.filterLowRate ? RATE_DEFINITIONS[0].regex : null;
  const highRateRegex = opts.filterHighRate ? RATE_DEFINITIONS[1].regex : null;
  const skipTypes = new Set(['direct', 'block', 'dns', 'selector', 'urltest']);

  const renameMap = new Map();
  const normalized = [];
  const uniqueTags = new Set();
  const seenNormalized = new Set();

  for (const item of rawOutbounds || []) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.type || '').toLowerCase();
    if (!type || skipTypes.has(type)) continue;
    const rawTag = item.tag ?? item.name;
    if (typeof rawTag !== 'string' || !rawTag.trim()) continue;

    const matchableName = stripInvisible(rawTag);
    if (lowRateRegex?.test(matchableName) || highRateRegex?.test(matchableName)) continue;

    if (opts.filterInfoNodes) {
      if (ANNOUNCEMENT_FILTER.test(matchableName)) continue;
      const isRegion = classifyNode(rawTag, cache, matchableName).some((r) => COUNTRY_REGION_SET.has(r));
      if (!isRegion && EXCLUDE_FILTER.test(matchableName)) continue;
    }

    const sanitized = sanitizeAirportOutbound(item);
    const clean = normalizeNode(sanitized, cache, matchableName);
    if (seenNormalized.has(clean.tag)) continue;
    seenNormalized.add(clean.tag);

    const finalTag = disambiguateReservedTag(clean.tag, reservedTags, uniqueTags, seenNormalized);
    if (finalTag !== clean.tag) {
      cache.set(finalTag, classifyNode(clean.tag, cache, matchableName));
      clean.tag = finalTag;
    }
    if (clean.tag !== rawTag) renameMap.set(rawTag, clean.tag);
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
    nodes = nodes.map((node) => ({ ...node, domain_resolver: { server: 'dns_cn', strategy: ipStrategy } }));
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
    if (!opts.regionAutoGroups) {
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
        idle_timeout: '30m',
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
  }

  if (opts.dnsCn) {
    const spec = DNS_CN_SERVERS[opts.dnsCn];
    if (!spec) throw new Error(`未知国内 DoH 提供商：${opts.dnsCn}`);
    const cnServer = config.dns?.servers?.find((s) => s.tag === 'dns_cn');
    if (cnServer) {
      cnServer.server = spec.server;
      cnServer.tls = { enabled: true, server_name: spec.server_name };
    }
  }

  if (opts.dnsForeign) {
    const spec = DNS_FOREIGN_SERVERS[opts.dnsForeign];
    if (!spec) throw new Error(`未知海外 DoH 提供商：${opts.dnsForeign}`);
    for (const server of config.dns?.servers || []) {
      if (server.type === 'https' && server.tag !== 'dns_cn') {
        server.server = spec.server;
        server.tls = { enabled: true, server_name: spec.server_name };
      }
    }
  }

  if (opts.directDomestic === false) {
    const domesticPrefixSets = new Set(['synology', 'nvidia_cn', 'microsoft_cn', 'domestic_custom_domains']);
    const isDomesticPrefixRule = (rule) =>
      Array.isArray(rule.rule_set) && rule.rule_set.every((s) => domesticPrefixSets.has(s));
    const isGeolocationCnRule = (rule) =>
      Array.isArray(rule.rule_set) && rule.rule_set.length === 1 && rule.rule_set[0] === 'geolocation-cn';
    const isDomesticLogicalRule = (rule) =>
      rule.type === 'logical' &&
      rule.mode === 'and' &&
      Array.isArray(rule.rules) &&
      rule.rules.some((r) => Array.isArray(r.rule_set) && r.rule_set.includes('cn'));

    config.route.rules = config.route.rules.filter(
      (rule) => !isDomesticPrefixRule(rule) && !isGeolocationCnRule(rule) && !isDomesticLogicalRule(rule),
    );
    config.dns.rules = config.dns.rules.filter((rule) => !isDomesticPrefixRule(rule) && !isDomesticLogicalRule(rule));
  }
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
  if (!shouldEnable) return;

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
    if (rule.outbound === 'Direct' && Array.isArray(rule.rule_set)) {
      for (const s of rule.rule_set) directRuleSets.add(s);
    }
  }

  const quicRule = {
    type: 'logical',
    mode: 'and',
    rules: [
      { network: 'udp' },
      { port: 443 },
      { type: 'logical', mode: 'or', rules: [{ rule_set: [...directRuleSets] }], invert: true },
    ],
    action: 'reject',
  };
  const insertAfter = config.route.rules.findIndex((r) => r.port === 853 && r.action === 'reject');
  config.route.rules.splice(insertAfter !== -1 ? insertAfter + 1 : 0, 0, quicRule);
}

function rewriteDegradedGroup(config, groupTag) {
  const dnsTag = groupTag === SIRI_GROUP ? 'dns_siri' : groupDnsTag(groupTag);

  config.route.rules = config.route.rules.map((rule) => {
    if (rule.outbound !== groupTag) return rule;
    const copy = { ...rule, action: 'reject' };
    delete copy.outbound;
    return copy;
  });

  const degradedRuleSets = new Set();
  config.dns.rules = config.dns.rules.map((rule) => {
    if (rule.server !== dnsTag) return rule;
    if (Array.isArray(rule.rule_set)) {
      for (const rs of rule.rule_set) degradedRuleSets.add(rs);
    }
    const copy = { ...rule, action: 'predefined', rcode: 'NXDOMAIN' };
    delete copy.server;
    return copy;
  });

  if (degradedRuleSets.size) {
    config.dns.rules = config.dns.rules
      .map((rule) => {
        if (
          rule.type !== 'logical' ||
          rule.mode !== 'and' ||
          rule.server !== 'dns_fakeip' ||
          !Array.isArray(rule.rules)
        ) {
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

  config.dns.servers = config.dns.servers.filter((s) => s.tag !== dnsTag && s.detour !== groupTag);
}

function collectReferencedSets(value, used = new Set()) {
  if (!value || typeof value !== 'object') return used;
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedSets(item, used);
    return used;
  }
  if (Array.isArray(value.rule_set)) {
    for (const tag of value.rule_set) used.add(tag);
  }
  for (const entry of Object.values(value)) {
    if (entry && typeof entry === 'object') collectReferencedSets(entry, used);
  }
  return used;
}

function collectReferencedDns(dns) {
  const used = new Set(['dns_cn']);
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

function injectSingboxNodes(template, rawOutbounds, rawArgs = {}) {
  const config = JSON.parse(JSON.stringify(template));
  const opts = parseArgs(rawArgs);
  const cache = new Map();
  const reservedTags = new Set([
    ...config.outbounds.map((o) => o.tag),
    ...TEMPLATE_REGION_TAGS,
    'Custom Nodes',
    'Chain Exit',
    'Chain Relay',
    TEMPLATE_PLACEHOLDER,
  ]);

  const subscriptionNodes = prepareOutbounds(rawOutbounds, opts, cache, reservedTags);
  const subscriptionTags = subscriptionNodes.map((n) => n.tag);

  // Support optional custom outbounds (e.g., Chain Proxy / custom nodes).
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

  const customTags = customNodes.map((n) => n.tag);
  const allNodeTags = [...subscriptionTags, ...customTags];
  const { regionGroups, selectRegionNames } = buildRegionGroups(subscriptionNodes, customNodes, opts, cache);
  const eligibleServiceRegions = selectRegionNames.filter((name) => SERVICE_REGION_NAMES.has(name));

  // Locate existing non-region, non-direct, non-placeholder policy groups in template order.
  const directTags = new Set(
    config.outbounds.filter((o) => o.type === 'direct' && o.tag !== TEMPLATE_PLACEHOLDER).map((o) => o.tag),
  );
  const baseGroupTags = config.outbounds.filter((o) => o.tag === 'Manual' || o.tag === AUTO_GROUP).map((o) => o.tag);

  const autoNodeTags = subscriptionTags
    .concat(customTags)
    .filter((tag) => !AUTO_EXCLUDE_REGEX.test(stripInvisible(tag)));
  const activeBaseTags = baseGroupTags.filter((tag) => tag !== AUTO_GROUP || autoNodeTags.length > 0);
  const hasAuto = activeBaseTags.includes(AUTO_GROUP);

  const customGroupTag = customNodes.length ? (hasChain ? 'Chain Exit' : 'Custom Nodes') : null;
  const customGroupNames = customGroupTag ? [customGroupTag] : [];

  const serviceMembers = [
    'Proxy',
    ...customGroupNames,
    ...activeBaseTags,
    ...selectRegionNames,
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
    if (ob.tag === 'Custom Nodes' || ob.tag === 'Chain Exit') {
      if (customNodes.length) {
        preservedOutbounds.push({ ...ob, tag: customGroupTag, outbounds: customTags, default: customTags[0] });
      }
      continue;
    }
    if (ob.tag === 'Chain Relay') {
      if (hasChain && customNodes.length) {
        preservedOutbounds.push({ ...ob, outbounds: subscriptionTags, default: subscriptionTags[0] });
      }
      continue;
    }
    if (ob.tag === 'Proxy') {
      const members = preferFirst(
        [...selectRegionNames, ...activeBaseTags, ...customGroupNames],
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
      const members = ['Proxy', 'Direct', ...selectRegionNames];
      preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      continue;
    }
    if (RESTRICTED_SERVICE_GROUPS.has(ob.tag)) {
      if (!eligibleServiceRegions.length) {
        degradedGroups.push(ob.tag);
        continue;
      }
      const members = preferFirst(eligibleServiceRegions, DEFAULT_PREFERENCES[ob.tag]);
      preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
      continue;
    }

    const allowDirect = ALLOW_DIRECT_GROUPS.has(ob.tag) || ob.outbounds?.includes('Direct');
    const rawMembers = allowDirect ? [...serviceMembers, 'Direct'] : [...serviceMembers];
    const members = preferFirst(rawMembers, DEFAULT_PREFERENCES[ob.tag]);
    preservedOutbounds.push({ ...ob, outbounds: members, default: members[0] });
  }

  // If customNodes were provided externally when template didn't pre-declare Custom Nodes group, create it.
  if (customNodes.length && !existingCustomGroup) {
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

  if (!hasAuto) {
    const defaultDns = config.dns?.servers?.find((s) => s.tag === 'dns_default');
    if (defaultDns && defaultDns.detour === AUTO_GROUP) defaultDns.detour = 'Proxy';
  }

  for (const groupTag of degradedGroups) {
    rewriteDegradedGroup(config, groupTag);
  }

  applyOverrides(config, opts);
  syncQuicBlockRule(config, opts);

  const usedDns = collectReferencedDns(config.dns);
  config.dns.servers = config.dns.servers.filter((s) => usedDns.has(s.tag));

  const usedSets = collectReferencedSets([config.route.rules, config.dns.rules]);
  config.route.rule_set = config.route.rule_set.filter((rs) => usedSets.has(rs.tag));

  return config;
}

async function operator(inputContent) {
  const args = parseArgs(typeof $arguments !== 'undefined' ? $arguments : {});
  if (!args.name) {
    throw new Error('缺少 Sub-Store 订阅参数 #name=订阅名称');
  }
  const isFileContext = Boolean(
    inputContent && typeof inputContent === 'object' && ('$content' in inputContent || '$files' in inputContent),
  );
  const rawTemplate = isFileContext
    ? inputContent.$content || (Array.isArray(inputContent.$files) ? inputContent.$files[0] : undefined)
    : (inputContent ??
      (typeof $content !== 'undefined' ? $content : undefined) ??
      (typeof $files !== 'undefined' && Array.isArray($files) ? $files[0] : undefined));
  if (typeof rawTemplate !== 'string' || !rawTemplate.trim()) {
    throw new Error('未读取到 sing-box 模板内容，请先在 Sub-Store 文件中关联 singboxTemplate.json');
  }
  const template = JSON.parse(rawTemplate);
  const rawOutbounds = await produceArtifact({
    type: args.type,
    name: args.name,
    platform: 'sing-box',
    produceType: 'internal',
  });
  const parsedOutbounds = typeof rawOutbounds === 'string' ? JSON.parse(rawOutbounds) : rawOutbounds;
  const nodeList = Array.isArray(parsedOutbounds) ? parsedOutbounds : parsedOutbounds?.outbounds || [];
  const result = injectSingboxNodes(template, nodeList, typeof $arguments !== 'undefined' ? $arguments : {});
  const output = JSON.stringify(result, null, 2);
  if (isFileContext) {
    inputContent.$content = output;
    return inputContent;
  }
  if (typeof $content !== 'undefined') {
    $content = output;
  }
  return output;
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
    classifyNode,
    injectSingboxNodes,
    operator,
    parseArgs,
    prepareOutbounds,
    stripInvisible,
  };
}
