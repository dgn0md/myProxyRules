/**
 * myProxyRules Mihomo 配置全量覆写脚本
 * 项目地址：dgn0md/myProxyRules
 * 来源：最初基于 AIsouler/MyClash（commit 4861619be366c7bacabfed6d581bb8c450de1ca1），现由本项目独立维护。
 * 许可：MIT License；Copyright (c) 2026 dgn0md、AIsouler。
 *
 * 最新 Raw SHA-256：f12c4497da4099e41250c346d7a88dfaf7c5a37490cf5d2429824e6a104375b3
 * Raw 脚本：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js
 * CDN 脚本：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js
 *
 * 缓存 CDN SHA-256：9979625c7e18f3ccd3e68a053c40ac22a45363cf99c4c056be0634a980879398
 */

// --- 静态配置区域 ---

// 适配 Bettbox 自定义配置参数
const Compatible_With_Bettbox = { ruleOptionsEnable: true };
const appleAiGroupName = 'Siri Ai/Apple Intelligence';
const appleProxyGroupName = 'AppleProxy';
const appleBulkDirectGroupName = 'Apple Bulk Direct';
const microsoftBulkDirectGroupName = 'Microsoft Bulk Direct';
const overseasGamesBulkDirectGroupName = 'Games Bulk Direct';
const pikpakBulkDirectGroupName = 'PikPak Bulk Direct';
const autoSelectExMainlandHongKongGroupName = 'Auto (ex CN&HK)';
const autoSelectExMainlandHongKongOptionName = 'Auto (ex CN&HK)';

/**
 * 自定义配置选项
 * true = 启用
 * false = 禁用
 */
const ruleOptionsEnable = {
  // 基础策略组
  Manual: true, // 是否启用手动选择策略组
  'Auto (ex CN&HK)': true, // 是否启用排除大陆和香港节点的自动选择策略组

  // 以下为分流策略配置
  FCM: true, // GoogleFCM服务
  YouTube: true, // YouTube视频平台
  Google: true, // Google服务
  AI: true, // 国外AI服务
  GitHub: true, // GitHub代码托管平台
  Microsoft: true, // Microsoft服务
  Telegram: true, // Telegram通讯软件
  Games: true, // 海外游戏平台与服务
  TikTok: true, // TikTok视频平台
  Twitter: true, // Twitter社交平台
  Meta: true, // Meta服务
  Line: true, // Line通讯软件
  Netflix: true, // Netflix视频平台
  Emby: true, // Emby媒体服务
  PikPak: true, // PikPak网盘服务
  'BT/PT': true, // BT/PT Tracker服务
  Spotify: true, // Spotify音乐服务
  Crypto: true, // 加密货币相关服务
  PayPal: true, // PayPal支付服务
  Patreon: true, // Patreon创作者赞助平台
  EHentai: true, // E-Hentai网站
  AdBlock: true, // 广告拦截

  // Apple 精细分流组：AI/Siri、产品地区与独立大流量直连各司其职；普通 Apple 流量统一归入 AppleProxy。
  'Apple Intelligence': true, // PCC、Apple Intelligence、Siri、地区检测及部分共享端点，默认美国；无允许地区候选时拒绝
  AppleProxy: true, // AppleProxy 精确/动态集合、通用 Apple 兜底与 Apple IP，默认美国并可选直连
  'Apple Bulk Direct': true, // 通过 Rules/apple_bulk_direct.list 独立维护 OS/App Store/Apple TV/iTunes/Apple Music 大文件下载与 iCloud 纯数据面（含区域 icloud-content.com 分片节点与 cvws）及全球/大陆 CDN CNAME 直连
  'Microsoft Bulk Direct': true, // Windows/Office/Store 下载域名与已确认的 MCC 缓存 IP，共用此策略组
  'Games Bulk Direct': true, // 通过 Rules/overseas_games_bulk_direct.list 独立维护 Steam/Xbox/Epic/PSN/主流游戏下载 CDN 直连
  'PikPak Bulk Direct': true, // 通过 Rules/pikpak_bulk_direct.list 独立维护 PikPak 动态下载 CDN 直连
  'Strict DNS Check': true, // 校验脚本生成的加密 DNS；不从机场配置继承 DNS
  'Direct Domestic Services': true, // 保留 13 组国内厂商、+.cn 及非 Apple 国内直连集（与 Apple 分流解绑）
  TUN: true, // 接管 DNS 所必需；关闭仅适合上级路由器已经接管 DNS 的环境
  'Domain Sniffing': true, // 从 HTTP/TLS/QUIC 补充缺失域名，避免纯 IP 入站误走服务 IP 规则
  IPv6: true, // DNS AAAA 与全局 IPv6 同步；关闭后不返回 AAAA
  'Allow LAN': false, // 是否将 mixed-port 暴露给局域网
  'Block PCDN': true, // 将 Bilibili PCDN hosts 加入黑洞规则

  // 以下为非分流策略配置
  'Region Auto Groups': true, // 是否生成地区自动选择策略组
  'Hide Manual Region Groups': false, // 是否隐藏地区手动选择策略组
  'Rate Node Groups': true, // 是否生成低倍率/高倍率策略组
  'Residential Node Group': true, // 是否生成家宽（住宅/原生 IP）节点策略组
  'All Nodes in Service Groups': false, // 是否为分流策略组添加所有节点
  'Filter Low Rate': false, // 是否过滤低倍率节点
  'Filter High Rate': false, // 是否过滤高倍率节点
  'Filter Info Nodes': true, // 是否过滤公告、信息和无地区节点
  'Block Proxy QUIC': false, // 默认放行代理目标的 UDP/443；开启时拒绝并保留国内和显式直连例外
  'Prefer IPv4 Nodes': false, // 是否将订阅节点统一为 IPv4 优先（与“Prefer IPv6 Nodes”同时开启时不生效）
  'Prefer IPv6 Nodes': false, // 是否将订阅节点统一为 IPv6 优先（与“Prefer IPv4 Nodes”同时开启时不生效）
  'Chain Proxy': false, // 是否启用链式代理（自定义节点作为落地节点，经“Chain Relay”策略组中转）
};

// 定义前置规则
const prefixRules = [
  // 私有网络直连
  'RULE-SET,private,Direct',

  // 国内专用直连
  'RULE-SET,synology,Direct',
  'RULE-SET,nvidia_cn,Direct',
  'RULE-SET,microsoft_cn,Direct',
  'RULE-SET,domestic_custom_domains,Direct',
];
const geolocationCnRule = 'RULE-SET,geolocation-cn,Direct';
const cnSuffixDirectRule = 'RULE-SET,cn_tld,Direct';

// 此处添加自定义节点，填入下方[]内（可选，留空则不生成“Custom Nodes”策略组）
// 自定义节点不参与节点过滤与 hosts 改写；与订阅节点（标准化后）重名时自动添加“Custom-”前缀
// 示例：
// const customizeProxies = [
//   {
//     name: 'Custom-Japan-01',
//     type: 'vmess',
//     server: '5.6.7.8',
//     port: 443,
//     uuid: 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx',
//     alterId: 0,
//     cipher: 'auto',
//     tls: true,
//     servername: 'example.com',
//     network: 'ws',
//     'ws-opts': {
//       path: '/path',
//       headers: { Host: 'example.com' },
//     },
//   },
// ];
const customizeProxies = [];

// 链式代理启用时，自定义节点的 dialer-proxy 引用目标
const dialerProxyName = 'Chain Relay';

// 识别公告、面板和网址。该过滤优先于地区识别，避免带国家名的公告行进入地区组。
// 保持为 Mihomo Go regexp 兼容语法（不使用 lookaround 或非捕获组）。
const announcementFilter =
  /(官网|官方网站|官网地址|网址|网站|订阅地址|面板|panel|公告|宣传|延迟\s*≠\s*速度|无脑选|https?:\/\/\S+|www\.\S+|(^|[^A-Za-z0-9_-])([A-Za-z0-9-]+\.)+[A-Za-z][A-Za-z]+(\/\S*)?)/i;

// 定义全局软排除节点的正则表达式，用于排除非地区信息节点。
const excludeFilter =
  /群|返利|循环|官网|客服|网站|网址|获取|订阅|流量|到期|机场|下次|版本|官址|过期|已用|联系|邮箱|工单|贩卖|通知|倒卖|防止|国内|地址|频道|电报|无法|说明|提示|访问|支持|教程|关注|更新|作者|加入|超时|收藏|优惠|福利|邀请|好友|失联|选择|剩余|公益|发布|DIZTNA|通路|登录|禁止|定时|渠道|牢记|永久|余额|阁下|本站|刷新|导航|建议|重置|以下|过滤|⚠️|@|t\.me\/\+|\bexpire\b|\bhttps?:\/\/|\.com|\btraffic\b/iu;

// 直连节点
const directProxies = [
  {
    name: '🇨🇳 Direct | Dual-Stack',
    type: 'direct',
  },
  {
    name: '🇨🇳 Direct | IPv4 Prefer',
    type: 'direct',
    'ip-version': 'ipv4-prefer',
  },
  {
    name: '🇨🇳 Direct | IPv6 Prefer',
    type: 'direct',
    'ip-version': 'ipv6-prefer',
  },
  {
    name: '🇨🇳 Direct | IPv4 Only',
    type: 'direct',
    'ip-version': 'ipv4',
  },
  {
    name: '🇨🇳 Direct | IPv6 Only',
    type: 'direct',
    'ip-version': 'ipv6',
  },
];
const directProxyNames = directProxies.map(({ name }) => name);

// 图标 URL 公共前缀
const iconBaseUrl = 'https://fastly.jsdelivr.net/gh/dgn0md/myProxyRules@main/Icons/svg/';

// 规则集 URL 公共前缀
const ruleSetBaseUrl = 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/';
const repoRuleSetBaseUrl = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';

// 定义地区策略组。regex 只使用 Mihomo Go regexp 支持的语法；
// nameRegex 用于名称文字与国旗冲突时选择正确国旗；exactCodeRegex 用于区分大小写的短国家码（避免 in/id/no 等英文词误匹配）。
function defineRegion(name, flag, nameRegex, icon = `${iconBaseUrl}common/World_Map.svg`, exactCodeRegex = null) {
  return {
    name,
    flag,
    nameRegex,
    exactCodeRegex,
    regex: new RegExp(`${flag}|${nameRegex.source}`, 'i'),
    icon,
  };
}

const regionDefinitions = [
  defineRegion('🇭🇰 Hong Kong', '🇭🇰', /香港|\b(HK|HKG)\b|hong\s*kong/i, `${iconBaseUrl}flag/Hong_Kong.svg`),
  defineRegion('🇯🇵 Japan', '🇯🇵', /日本|东京|大阪|京都|\b(JP|JPN)\b|japan/i, `${iconBaseUrl}flag/Japan.svg`),
  defineRegion(
    '🇺🇸 United States',
    '🇺🇸',
    /美国|纽约|洛杉矶|旧金山|芝加哥|休斯顿|迈阿密|西雅图|波士顿|华盛顿|拉斯维加斯|圣何塞|\b(US|USA)\b|america|united\s*states/i,
    `${iconBaseUrl}flag/United_States.svg`,
  ),
  defineRegion('🇸🇬 Singapore', '🇸🇬', /新加坡|狮城|\b(SG|SGP)\b|singapore/i, `${iconBaseUrl}flag/Singapore.svg`),
  defineRegion('🇹🇼 Taiwan', '🇹🇼', /台湾|台北|高雄|\b(TW|TWN)\b|taiwan/i, `${iconBaseUrl}flag/China_Taiwan.svg`),
  defineRegion(
    '🇰🇷 South Korea',
    '🇰🇷',
    /韩国|首尔|釜山|\b(KR|KOR)\b|south\s*korea|korea/i,
    `${iconBaseUrl}flag/South_Korea.svg`,
  ),
  defineRegion(
    '🇦🇺 Australia',
    '🇦🇺',
    /澳大利亚|澳洲|悉尼|墨尔本|珀斯|\b(AU|AUS)\b|australia/i,
    `${iconBaseUrl}flag/Australia.svg`,
  ),
  defineRegion(
    '🇮🇩 Indonesia',
    '🇮🇩',
    /印度尼西亚|印尼|雅加达|\b(IDN)\b|indonesia/i,
    `${iconBaseUrl}flag/Indonesia.svg`,
    /\b(ID)\b/,
  ),
  defineRegion(
    '🇮🇳 India',
    '🇮🇳',
    /印度($|[^尼])|孟买|新德里|\b(IND)\b|india/i,
    `${iconBaseUrl}flag/India.svg`,
    /\b(IN)\b/,
  ),
  defineRegion(
    '🇨🇦 Canada',
    '🇨🇦',
    /加拿大|多伦多|温哥华|蒙特利尔|\b(CA|CAN)\b|canada/i,
    `${iconBaseUrl}flag/Canada.svg`,
  ),
  defineRegion('🇩🇪 Germany', '🇩🇪', /德国|法兰克福|柏林|\b(DE|DEU)\b|germany/i, `${iconBaseUrl}flag/Germany.svg`),
  defineRegion(
    '🇬🇧 United Kingdom',
    '🇬🇧',
    /英国|伦敦|曼彻斯特|\b(UK|GB|GBR)\b|united\s*kingdom|britain|england/i,
    `${iconBaseUrl}flag/United_Kingdom.svg`,
  ),
  defineRegion('🇫🇷 France', '🇫🇷', /法国|巴黎|\b(FR|FRA)\b|france/i, `${iconBaseUrl}flag/France.svg`),
  defineRegion(
    '🇳🇱 Netherlands',
    '🇳🇱',
    /荷兰|阿姆斯特丹|\b(NL|NLD)\b|netherlands|holland/i,
    `${iconBaseUrl}flag/Netherlands.svg`,
  ),
  defineRegion('🇪🇸 Spain', '🇪🇸', /西班牙|马德里|\b(ES|ESP)\b|spain/i, `${iconBaseUrl}flag/Spain.svg`),
  defineRegion('🇷🇺 Russia', '🇷🇺', /俄罗斯|莫斯科|\b(RU|RUS)\b|russia/i, `${iconBaseUrl}flag/Russia.svg`),
  defineRegion('🇺🇦 Ukraine', '🇺🇦', /乌克兰|基辅|\b(UA|UKR)\b|ukraine/i, `${iconBaseUrl}flag/Ukraine.svg`),
  defineRegion('🇹🇷 Turkey', '🇹🇷', /土耳其|伊斯坦布尔|\b(TR|TUR)\b|turkey|türkiye/i, `${iconBaseUrl}flag/Turkey.svg`),
  defineRegion('🇳🇴 Norway', '🇳🇴', /挪威|奥斯陆|\b(NOR)\b|norway/i, `${iconBaseUrl}flag/Norway.svg`, /\b(NO)\b/),
  defineRegion(
    '🇨🇭 Switzerland',
    '🇨🇭',
    /瑞士|苏黎世|\b(CH|CHE)\b|switzerland|swiss/i,
    `${iconBaseUrl}flag/Switzerland.svg`,
  ),
  defineRegion('🇸🇪 Sweden', '🇸🇪', /瑞典|斯德哥尔摩|\b(SE|SWE)\b|sweden/i, `${iconBaseUrl}flag/Sweden.svg`),
  defineRegion('🇮🇪 Ireland', '🇮🇪', /爱尔兰|都柏林|\b(IE|IRL)\b|ireland/i, `${iconBaseUrl}flag/Ireland.svg`),
  defineRegion('🇵🇭 Philippines', '🇵🇭', /菲律宾|马尼拉|\b(PH|PHL)\b|philippines/i, `${iconBaseUrl}flag/Philippines.svg`),
  defineRegion('🇻🇳 Vietnam', '🇻🇳', /越南|河内|胡志明|\b(VN|VNM)\b|vietnam/i, `${iconBaseUrl}flag/Vietnam.svg`),
  defineRegion('🇹🇭 Thailand', '🇹🇭', /泰国|曼谷|\b(TH|THA)\b|thailand/i, `${iconBaseUrl}flag/Thailand.svg`),
  defineRegion('🇲🇾 Malaysia', '🇲🇾', /马来西亚|吉隆坡|\b(MY|MYS)\b|malaysia/i, `${iconBaseUrl}flag/Malaysia.svg`),
];

// 按节点名称排除大陆与香港候选；不匹配“中国台湾”，以保留台湾节点。
// 该表达式同时用于展开订阅与静态 provider，语法保持 Mihomo Go regexp 兼容。
const autoSelectExMainlandHongKongNodeNameRegex =
  /🇭🇰|香港|\b(HK|HKG)\b|hong\s*kong|🇨🇳|大陆|内地|\b(CN|CHN|PRC)\b|\bChina\b|\bMainland\b/i;

// 定义倍率策略组
const lowRateRegionName = 'Low Rate';
const highRateRegionName = 'High Rate';

const rateRegionDefinitions = [
  {
    name: lowRateRegionName,
    regex: new RegExp(
      '(^|[^A-Za-z0-9.])([*×✕✖⨯⨉xX] *(0(\\.[0-5][0-9]*)?|\\.[0-5][0-9]*)|(0(\\.[0-5][0-9]*)?|\\.[0-5][0-9]*) *(倍(率)?|[*×✕✖⨯⨉xX]))($|[^A-Za-z0-9.])|低倍|免费|\\bfree\\b',
      'i',
    ),
    icon: `${iconBaseUrl}common/Available.svg`,
  },
  {
    name: highRateRegionName,
    regex: new RegExp(
      '(^|[^A-Za-z0-9.])([*×✕✖⨯⨉xX] *(([2-9][0-9]*|[1-9][0-9]+)(\\.[0-9]+)?|1\\.[0-9]*[1-9][0-9]*)|(([2-9][0-9]*|[1-9][0-9]+)(\\.[0-9]+)?|1\\.[0-9]*[1-9][0-9]*) *(倍(率)?|[*×✕✖⨯⨉xX]))($|[^A-Za-z0-9.])',
      'i',
    ),
    icon: `${iconBaseUrl}common/Airport.svg`,
  },
];

// 定义家宽（住宅/原生 IP）节点策略组
const homeRegionName = 'Residential';

const homeRegionDefinitions = [
  {
    name: homeRegionName,
    regex: /家宽|住宅|原生(\s*IP)?|家庭宽带|家庭网络|\bISP\b|\bRES\b|residential|home\s*broadband|native\s*IP/i,
    icon: `${iconBaseUrl}common/Home.svg`,
  },
];

// This group is selected from proxy names only. It is a candidate set, not proof of egress country.
const unitedStatesRegion = regionDefinitions.find(({ name }) => name === '🇺🇸 United States');
// Match exact region-group names: keep Taiwan eligible even when a proxy name contains “中国台湾”.
const excludedServiceRegionNames = new Set([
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
const serviceRegionNames = new Set(
  regionDefinitions.filter(({ name }) => !excludedServiceRegionNames.has(name)).map(({ name }) => name),
);
const regionRestrictedServiceNames = new Set(['Google', 'AI', 'TikTok', 'Meta', appleAiGroupName]);

// 全部策略组定义（地区 + 倍率 + 家宽），统一用于节点匹配与归类
const allRegionDefinitions = [...regionDefinitions, ...rateRegionDefinitions, ...homeRegionDefinitions];
const countryRegionSet = new Set(regionDefinitions);
const countryRegionNameSet = new Set(regionDefinitions.map(({ name }) => name));
const rateRegionSet = new Set(rateRegionDefinitions);
const homeRegionSet = new Set(homeRegionDefinitions);

// Rule Providers 通用配置
const ruleProviderCommonDomain = {
  type: 'http',
  format: 'mrs',
  interval: 86400,
  behavior: 'domain',
};
const ruleProviderCommonIpcidr = {
  type: 'http',
  format: 'mrs',
  interval: 86400,
  behavior: 'ipcidr',
};

function geositeProvider(source, localName = source) {
  return {
    ...ruleProviderCommonDomain,
    url: `${ruleSetBaseUrl}geosite/${source}.mrs`,
    path: `./ruleset/${localName}.mrs`,
    'path-in-bundle': `geo/geosite/${source}.mrs`,
  };
}

function geoipProvider(source, localName = `${source}_ip`) {
  return {
    ...ruleProviderCommonIpcidr,
    url: `${ruleSetBaseUrl}geoip/${source}.mrs`,
    path: `./ruleset/${localName}.mrs`,
    'path-in-bundle': `geo/geoip/${source}.mrs`,
  };
}

function repoRuleProvider(name) {
  return {
    type: 'http',
    format: 'text',
    interval: 86400,
    behavior: 'classical',
    url: `${repoRuleSetBaseUrl}${name}.list`,
    path: `./ruleset/${name}.list`,
  };
}

// MCC ISP 缓存由 Windows 本机确认并维护；它是 IP 数据而不是域名集合。
function repoIpRuleProvider(name) {
  return {
    ...ruleProviderCommonIpcidr,
    format: 'text',
    url: `${repoRuleSetBaseUrl}${name}.list`,
    path: `./ruleset/${name}.list`,
  };
}

function inlineDomainProvider(payload) {
  return {
    type: 'inline',
    behavior: 'domain',
    payload: [...payload],
  };
}

function inlineClassicalProvider(payload) {
  return {
    type: 'inline',
    format: 'text',
    behavior: 'classical',
    payload: [...payload],
  };
}

// 大陆核心服务与基础设施厂商动态集合；无 @!cn 的国内厂商/大类已由 geolocation-cn 覆盖，
// 此处仅保留带同源 @!cn 海外子集的 13 组核心厂商，按 domestic AND NOT domestic_noncn 汇总为单一规则集供路由与 DNS 复用。
const domesticServiceModules = [
  'alibaba',
  'bilibili',
  'bytedance',
  'chinamobile',
  'chinatelecom',
  'chinaunicom',
  'huaweicloud',
  'jd',
  'netease',
  'sina',
  'tencent',
  'xiaomi',
  'xiaohongshu',
];

function buildDomesticServiceRoutes(providers) {
  const routesEnabled = ruleOptionsEnable['Direct Domestic Services'];
  if (!routesEnabled) return [];
  const vendorPayloads = [];
  for (const source of domesticServiceModules) {
    const name = `domestic_${source}`;
    const overseas = `${name}_noncn`;
    const overseasFile = `${source}@!cn`;
    providers[name] = geositeProvider(source, name);
    providers[overseas] = geositeProvider(overseasFile, overseas);
    vendorPayloads.push(`AND,((RULE-SET,${name}),(NOT,((RULE-SET,${overseas}))))`);
  }
  providers.domestic_vendors = inlineClassicalProvider(vendorPayloads);
  return ['RULE-SET,domestic_vendors,Direct'];
}

// 定义基础 Rule Providers
const baseRuleProviders = {
  // --- 直连规则集 ---

  private: geositeProvider('private'),
  private_ip: geoipProvider('private'),
  synology: geositeProvider('synology'),
  nvidia_cn: geositeProvider('nvidia@cn'),
  microsoft_cn: geositeProvider('microsoft@cn'),
  domestic_custom_domains: repoRuleProvider('domestic_custom_domains'),
  'geolocation-cn': geositeProvider('geolocation-cn'),
  cn_tld: inlineDomainProvider(['+.cn']),
  cn_ip: geoipProvider('cn'),

  // --- 代理规则集 ---

  'category-stun': geositeProvider('category-stun'),
  'geolocation-!cn': geositeProvider('geolocation-!cn'),

  // --- 其他规则集 ---

  fakeip_filter: geositeProvider('fakeip-filter'),
  apple_siri_domains: repoRuleProvider('apple_siri_domains'),
  cn: geositeProvider('cn'),
  douyin: geositeProvider('douyin'),
};

const healthCheckExpectedStatus = 200;

// 策略组公共配置
const groupBaseOption = {
  timeout: 5000,
  url: 'https://www.apple.com/library/test/success.html',
  'max-failed-times': 3,
  'empty-fallback': 'REJECT',
};

// select策略组通用配置
const selectBaseOption = {
  ...groupBaseOption,
  type: 'select',
};

// url-test策略组通用配置
const urlTestBaseOption = {
  ...groupBaseOption,
  type: 'url-test',
  'expected-status': healthCheckExpectedStatus,
  interval: 600,
  lazy: true,
  tolerance: 50,
  'exclude-type': 'DIRECT',
  icon: `${iconBaseUrl}common/Auto.svg`,
  hidden: true,
};

// 定义基础策略组
const baseGroups = [
  {
    name: 'Manual',
    baseOption: selectBaseOption,
    includeAll: true,
    icon: `${iconBaseUrl}common/Static.svg`,
  },
  {
    name: autoSelectExMainlandHongKongGroupName,
    option: autoSelectExMainlandHongKongOptionName,
    baseOption: urlTestBaseOption,
    includeAll: true,
    excludeProxyNameRegex: autoSelectExMainlandHongKongNodeNameRegex,
    excludeFilter: autoSelectExMainlandHongKongNodeNameRegex.source,
    icon: `${iconBaseUrl}common/Auto.svg`,
  },
];

// 各服务大流量纯数据面直连组（独立于对应控制域代理组，仓库单独维护并模块化引用）
const serviceBulkDirectDefinitions = [
  {
    name: microsoftBulkDirectGroupName,
    option: microsoftBulkDirectGroupName,
    provider: 'microsoft_bulk_direct',
    icon: `${iconBaseUrl}common/Microsoft.svg`,
  },
  {
    name: overseasGamesBulkDirectGroupName,
    option: overseasGamesBulkDirectGroupName,
    provider: 'overseas_games_bulk_direct',
    icon: `${iconBaseUrl}common/Game.svg`,
  },
  {
    name: pikpakBulkDirectGroupName,
    option: pikpakBulkDirectGroupName,
    provider: 'pikpak_bulk_direct',
    icon: `${iconBaseUrl}common/PikPak.svg`,
  },
];
const allBulkDirectGroupSpecs = [
  {
    name: appleBulkDirectGroupName,
    option: appleBulkDirectGroupName,
    provider: 'apple_bulk_direct',
  },
  ...serviceBulkDirectDefinitions,
];

// 定义分流策略组配置
const serviceConfigs = [
  ...baseGroups,
  ...serviceBulkDirectDefinitions.map(({ name, option, provider, icon }) => ({
    name,
    option,
    baseOption: selectBaseOption,
    direct: true,
    defaultSelected: 'Direct',
    providers: {
      [provider]: repoRuleProvider(provider),
      ...(name === microsoftBulkDirectGroupName ? { mcc_ip: repoIpRuleProvider('mcc_ip') } : {}),
    },
    icon,
    rules: [`RULE-SET,${provider},${name}`],
    ...(name === microsoftBulkDirectGroupName
      ? {
          ipRules: [`AND,((NETWORK,TCP),(DST-PORT,80),(RULE-SET,mcc_ip,no-resolve),(NOT,((DOMAIN-REGEX,.+)))),${name}`],
        }
      : {}),
  })),
  {
    name: 'FCM',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      googlefcm: geositeProvider('googlefcm'),
      // Firebase lists these exact Android device endpoints alongside mtalk.
      googlefcm_device: repoRuleProvider('googlefcm_device'),
    },
    icon: `${iconBaseUrl}common/FCM.svg`,
    rules: ['RULE-SET,googlefcm,FCM', 'RULE-SET,googlefcm_device,FCM'],
  },
  {
    name: 'YouTube',
    baseOption: selectBaseOption,
    providers: { youtube: geositeProvider('youtube') },
    icon: `${iconBaseUrl}common/YouTube.svg`,
    rules: ['RULE-SET,youtube,YouTube'],
  },
  {
    name: 'AI',
    baseOption: selectBaseOption,
    defaultSelected: '🇺🇸 United States',
    providers: {
      ai: geositeProvider('category-ai-!cn', 'ai'),
      // 补充 category-ai-!cn 尚未收录的海外 AI 域名及 Cloudflare/Azure/Google AI CDN CNAME 正则
      ai_custom: repoRuleProvider('ai_custom'),
      openai_ip: geoipProvider('openai'),
    },
    icon: `${iconBaseUrl}common/ChatGPT.svg`,
    rules: ['RULE-SET,ai,AI', 'RULE-SET,ai_custom,AI'],
    proxyIpRequired: true,
    ipRules: ['RULE-SET,openai_ip,AI,no-resolve'],
  },
  {
    name: 'Google',
    baseOption: selectBaseOption,
    defaultSelected: '🇺🇸 United States',
    providers: {
      google: geositeProvider('google'),
      google_ip: geoipProvider('google'),
    },
    icon: `${iconBaseUrl}common/Google.svg`,
    rules: ['RULE-SET,google,Google'],
    proxyIpRequired: true,
    ipRules: ['RULE-SET,google_ip,Google,no-resolve'],
  },
  {
    name: 'GitHub',
    baseOption: selectBaseOption,
    providers: {
      github: geositeProvider('github'),
      github_cdn_regex: repoRuleProvider('github_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/GitHub.svg`,
    rules: ['RULE-SET,github,GitHub', 'RULE-SET,github_cdn_regex,GitHub'],
  },
  {
    name: 'Microsoft',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      microsoft: geositeProvider('microsoft'),
      // Microsoft 365 Worldwide endpoints absent from the general Microsoft provider.
      microsoft_365: repoRuleProvider('microsoft_365'),
      microsoft_ip: geoipProvider('microsoft'),
    },
    icon: `${iconBaseUrl}common/Microsoft.svg`,
    rules: ['RULE-SET,microsoft,Microsoft', 'RULE-SET,microsoft_365,Microsoft'],
    ipRules: ['RULE-SET,microsoft_ip,Microsoft,no-resolve'],
  },
  {
    name: 'Telegram',
    baseOption: selectBaseOption,
    providers: {
      telegram: geositeProvider('telegram'),
      telegram_cdn_regex: repoRuleProvider('telegram_cdn_regex'),
      telegram_ip: geoipProvider('telegram'),
    },
    icon: `${iconBaseUrl}common/Telegram.svg`,
    rules: ['RULE-SET,telegram,Telegram', 'RULE-SET,telegram_cdn_regex,Telegram'],
    proxyIpRequired: true,
    ipRules: ['RULE-SET,telegram_ip,Telegram,no-resolve'],
  },
  {
    name: 'Games',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      overseas_games: geositeProvider('category-games-!cn', 'overseas_games'),
      overseas_games_cdn_regex: repoRuleProvider('overseas_games_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Game.svg`,
    rules: ['RULE-SET,overseas_games,Games', 'RULE-SET,overseas_games_cdn_regex,Games'],
  },
  {
    name: 'TikTok',
    baseOption: selectBaseOption,
    defaultSelected: '🇺🇸 United States',
    providers: {
      tiktok: geositeProvider('tiktok'),
      tiktok_custom: repoRuleProvider('tiktok_custom'),
      tiktok_ip: geoipProvider('tiktok'),
    },
    icon: `${iconBaseUrl}common/TikTok.svg`,
    rules: ['RULE-SET,tiktok,TikTok', 'RULE-SET,tiktok_custom,TikTok'],
    proxyIpRequired: true,
    ipRules: ['RULE-SET,tiktok_ip,TikTok,no-resolve'],
  },
  {
    name: 'Twitter',
    baseOption: selectBaseOption,
    providers: {
      twitter: geositeProvider('twitter'),
      twitter_cdn_regex: repoRuleProvider('twitter_cdn_regex'),
      twitter_ip: geoipProvider('twitter'),
    },
    icon: `${iconBaseUrl}common/X.svg`,
    rules: ['RULE-SET,twitter,Twitter', 'RULE-SET,twitter_cdn_regex,Twitter'],
    proxyIpRequired: true,
    ipRules: ['RULE-SET,twitter_ip,Twitter,no-resolve'],
  },
  {
    name: 'Meta',
    baseOption: selectBaseOption,
    defaultSelected: '🇺🇸 United States',
    providers: {
      meta: geositeProvider('meta'),
      meta_cdn_regex: repoRuleProvider('meta_cdn_regex'),
      facebook_ip: geoipProvider('facebook'),
    },
    icon: `${iconBaseUrl}common/Meta.svg`,
    rules: ['RULE-SET,meta,Meta', 'RULE-SET,meta_cdn_regex,Meta'],
    proxyIpRequired: true,
    ipRules: ['RULE-SET,facebook_ip,Meta,no-resolve'],
  },
  {
    name: 'Line',
    baseOption: selectBaseOption,
    providers: {
      line: geositeProvider('line'),
      line_cdn_regex: repoRuleProvider('line_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Line.svg`,
    rules: ['RULE-SET,line,Line', 'RULE-SET,line_cdn_regex,Line'],
  },
  {
    name: 'Netflix',
    baseOption: selectBaseOption,
    providers: {
      netflix: geositeProvider('netflix'),
      netflix_cdn_regex: repoRuleProvider('netflix_cdn_regex'),
      netflix_ip: geoipProvider('netflix'),
    },
    icon: `${iconBaseUrl}common/Netflix.svg`,
    rules: ['RULE-SET,netflix,Netflix', 'RULE-SET,netflix_cdn_regex,Netflix'],
    ipRules: ['RULE-SET,netflix_ip,Netflix,no-resolve'],
  },
  {
    name: 'Emby',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      emby: geositeProvider('category-emby', 'emby'),
      emby_custom: repoRuleProvider('emby_custom'),
    },
    icon: `${iconBaseUrl}common/Emby.svg`,
    rules: ['RULE-SET,emby,Emby', 'RULE-SET,emby_custom,Emby'],
  },
  {
    name: 'PikPak',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      pikpak: geositeProvider('pikpak'),
      pikpak_cdn_regex: repoRuleProvider('pikpak_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/PikPak.svg`,
    rules: ['RULE-SET,pikpak,PikPak', 'RULE-SET,pikpak_cdn_regex,PikPak'],
  },
  {
    name: 'BT/PT',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      tracker: geositeProvider('tracker'),
      public_tracker: geositeProvider('category-public-tracker', 'public_tracker'),
    },
    icon: `${iconBaseUrl}common/QBittorrent.svg`,
    rules: ['RULE-SET,tracker,BT/PT', 'RULE-SET,public_tracker,BT/PT'],
  },
  {
    name: 'Spotify',
    baseOption: selectBaseOption,
    direct: true,
    providers: {
      spotify: geositeProvider('spotify'),
      spotify_cdn_regex: repoRuleProvider('spotify_cdn_regex'),
      spotify_ip: geoipProvider('spotify'),
    },
    icon: `${iconBaseUrl}common/Spotify.svg`,
    rules: ['RULE-SET,spotify,Spotify', 'RULE-SET,spotify_cdn_regex,Spotify'],
    ipRules: ['RULE-SET,spotify_ip,Spotify,no-resolve'],
  },
  {
    name: 'Crypto',
    baseOption: selectBaseOption,
    defaultSelected: '🇯🇵 Japan',
    providers: {
      cryptocurrency: geositeProvider('category-cryptocurrency', 'cryptocurrency'),
      // Bybit 地区 API 端点与主流交易所 CDN CNAME 正则
      crypto_custom: repoRuleProvider('crypto_custom'),
    },
    icon: `${iconBaseUrl}common/Bitcoin.svg`,
    rules: ['RULE-SET,cryptocurrency,Crypto', 'RULE-SET,crypto_custom,Crypto'],
  },
  {
    name: 'PayPal',
    baseOption: selectBaseOption,
    defaultSelected: '🇺🇸 United States',
    providers: {
      paypal: geositeProvider('paypal'),
      paypal_cdn_regex: repoRuleProvider('paypal_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/PayPal.svg`,
    rules: ['RULE-SET,paypal,PayPal', 'RULE-SET,paypal_cdn_regex,PayPal'],
  },
  {
    name: 'Patreon',
    baseOption: selectBaseOption,
    defaultSelected: '🇭🇰 Hong Kong',
    providers: {
      patreon: geositeProvider('patreon'),
      patreon_cdn_regex: repoRuleProvider('patreon_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Patreon.svg`,
    rules: ['RULE-SET,patreon,Patreon', 'RULE-SET,patreon_cdn_regex,Patreon'],
  },
  {
    name: 'EHentai',
    baseOption: selectBaseOption,
    direct: true,
    defaultSelected: '🇺🇸 United States',
    providers: {
      ehentai: geositeProvider('ehentai'),
      ehentai_cdn_regex: repoRuleProvider('ehentai_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/EHentai.svg`,
    rules: ['RULE-SET,ehentai,EHentai', 'RULE-SET,ehentai_cdn_regex,EHentai'],
  },
  {
    name: 'AdBlock',
    baseOption: selectBaseOption,
    reject: true,
    priority: true,
    providers: {
      'category-ads-all': geositeProvider('category-ads-all'),
      httpdns: geositeProvider('httpdns'),
    },
    icon: `${iconBaseUrl}common/AdBlock.svg`,
    rules: ['RULE-SET,category-ads-all,AdBlock', 'RULE-SET,httpdns,AdBlock'],
  },
];

// 来源：Apple 企业网络文档 https://support.apple.com/en-us/101555（2026-11-13 核对）。
// 按用户选择覆盖国际 icloud-content.com 的全部主机；共享内容并非 AI 专用。
// DOMAIN-SUFFIX 不匹配 icloud-content.com.cn，不靠地区代码推断大陆，也不按 IP 地理位置判断。
// 同时覆盖地区根域、edge 以及其他命名结构；照片/文件等普通国际 iCloud 内容也会代理。
// 不代理整个 apple.com / cloudflare.com / icloud.com 或 17/8。
const appleSiriDomainsRuleProvider = baseRuleProviders.apple_siri_domains;
const appleIcloudContentRuleProvider = repoRuleProvider('apple_icloud_content');
const appleProxyCustomRuleProvider = repoRuleProvider('apple_proxy_custom');

// 仓库独立维护的 Apple 大流量直连集合（单文件模块化引用，含全球及中国大陆 CDN CNAME）
const appleBulkDirectRuleProvider = repoRuleProvider('apple_bulk_direct');

const appleGeneralRuleProviders = {
  apple: geositeProvider('apple'),
  apple_cdn_regex: repoRuleProvider('apple_cdn_regex'),
};

const appleEndpointDefinitions = [
  {
    name: appleBulkDirectGroupName,
    option: appleBulkDirectGroupName,
  },
  {
    name: appleAiGroupName,
    option: 'Apple Intelligence',
  },
  {
    name: appleProxyGroupName,
    option: appleProxyGroupName,
  },
];
const appleSiriRegexRuleProvider = repoRuleProvider('apple_siri_regex');
const appleMediaRegexRuleProvider = repoRuleProvider('apple_media_regex');
const appleProxyRuleProvider = {
  type: 'http',
  format: 'yaml',
  interval: 86400,
  behavior: 'classical',
  url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/AppleProxy/AppleProxy.yaml',
  path: './ruleset/apple_proxy.yaml',
};
const appleIpRuleProvider = geoipProvider('apple');
const appleTvRuleProvider = geositeProvider('apple-tvplus', 'apple_tv');
for (const { name, option } of appleEndpointDefinitions) {
  serviceConfigs.push({
    name,
    option,
    baseOption: selectBaseOption,
    direct: true,
    defaultSelected: name === appleBulkDirectGroupName ? 'Direct' : '🇺🇸 United States',
    icon: `${iconBaseUrl}common/Apple.svg`,
    ...(name === appleProxyGroupName
      ? {
          providers: {
            apple_proxy: appleProxyRuleProvider,
            apple_ip: appleIpRuleProvider,
          },
          proxyIpRequired: true,
          ipRules: [`RULE-SET,apple_ip,${appleProxyGroupName},no-resolve`],
        }
      : {}),
  });
}

/**
 * 适配 Bettbox 策略组开关
 * 声明哪些开关属于策略组：基础策略组 + 全部分流策略组。
 */
Compatible_With_Bettbox.policyGroupOptions = serviceConfigs.map((svc) => svc.option || svc.name);

// ---节点过滤、重命名及验证---

/**
 * 零宽/不可见字符：部分机场会在节点名中逐字符插入这类字符（如 H\u200BK），会打断地区、倍率等正则匹配。
 *
 * 刻意排除三类「有语义」的字符，避免误伤：
 * - U+200C / U+200D（ZWNJ / ZWJ）：参与连字与 emoji 组合，删掉会改变字形；
 * - U+FE00–U+FE0F 及 U+E0100–U+E01EF（变体选择符）：控制 emoji 呈现方式。
 * 其余零宽/不可见字符不含任何语义，只用于干扰匹配，可安全忽略。
 */
const invisibleCharsRegex = /[\u00AD\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u115F\u1160\u3164\uFFA0]/g;

/**
 * 取节点名「可用于匹配」的形式：剥离零宽/不可见字符
 */
function toMatchableName(name) {
  return typeof name === 'string' ? name.replace(invisibleCharsRegex, '') : name;
}

/**
 * 节点匹配缓存，避免重复执行正则
 */
const regionMatchCache = new Map();
const flagRegex = /[\u{1F1E6}-\u{1F1FF}]{2}/u;
function getMatchedRegions(proxyName, cache = regionMatchCache, precomputedMatchableName) {
  if (cache.has(proxyName)) {
    return cache.get(proxyName);
  }

  const matchableName = precomputedMatchableName ?? toMatchableName(proxyName);
  const regions = [];
  for (const region of regionDefinitions) {
    if (region.nameRegex.test(matchableName) || region.exactCodeRegex?.test(matchableName)) regions.push(region);
  }

  if (!regions.length && flagRegex.test(matchableName)) {
    for (const region of regionDefinitions) if (matchableName.includes(region.flag)) regions.push(region);
  }
  for (const region of rateRegionDefinitions) if (region.regex.test(matchableName)) regions.push(region);
  for (const region of homeRegionDefinitions) if (region.regex.test(matchableName)) regions.push(region);
  cache.set(proxyName, regions);

  return regions;
}

/**
 * 标准化节点名称：补全地区国旗、折叠多余空格，并预缓存匹配结果
 */
function normalizeProxyName(proxy, cache = regionMatchCache, precomputedMatchableName) {
  const originalName = proxy.name;

  const flag = originalName.match(flagRegex)?.[0];

  const nameWithoutFlag = (flag ? originalName.replace(flag, '') : originalName).replace(/\s+/g, ' ').trim();

  const matchedRegions = getMatchedRegions(originalName, cache, precomputedMatchableName);

  const regionFlag = matchedRegions.find((region) => region.flag)?.flag || flag;

  const normalizedName = regionFlag ? `${regionFlag} ${nameWithoutFlag}` : nameWithoutFlag;

  if (normalizedName !== originalName) {
    cache.set(normalizedName, matchedRegions);
  }

  return normalizedName === originalName ? proxy : { ...proxy, name: normalizedName };
}

/**
 * 修复 dialer-proxy 引用：目标被重命名则更新，被移除或不存在则删除引用
 */
function fixDialerProxy(proxy, renameMap, normalizedProxyNames) {
  const target = proxy['dialer-proxy'];
  if (!target) return proxy;

  if (renameMap.has(target)) {
    return { ...proxy, 'dialer-proxy': renameMap.get(target) };
  }

  if (normalizedProxyNames.has(target)) {
    return proxy;
  }

  const copy = { ...proxy };
  delete copy['dialer-proxy'];
  return copy;
}

/**
 * 读取代理 IP 版本偏好：仅其中一个开关开启时返回对应偏好，
 * 同时开启或同时关闭时返回 null（不应用任何偏好，节点保持原样）
 */
function getIpVersionPreference() {
  const ipv4PreferEnabled = ruleOptionsEnable['Prefer IPv4 Nodes'];
  const ipv6PreferEnabled = ruleOptionsEnable['Prefer IPv6 Nodes'];

  if (ipv4PreferEnabled && !ipv6PreferEnabled) return 'ipv4-prefer';
  if (ipv6PreferEnabled && !ipv4PreferEnabled) return 'ipv6-prefer';
  return null;
}

/**
 * 过滤并标准化节点：剔除内置/信息节点、按配置过滤、去重、修复 dialer-proxy 引用，空列表时抛错
 */
function filterAndNormalizeProxies(config, classificationCache = new Map()) {
  classificationCache.clear();

  const filterLowRateProxiesEnabled = ruleOptionsEnable['Filter Low Rate'];
  const filterHighRateProxiesEnabled = ruleOptionsEnable['Filter High Rate'];
  const filterNonRegionProxiesEnabled = ruleOptionsEnable['Filter Info Nodes'];

  const lowRateRegex = filterLowRateProxiesEnabled
    ? rateRegionDefinitions.find((r) => r.name === lowRateRegionName)?.regex
    : null;
  const highRateRegex = filterHighRateProxiesEnabled
    ? rateRegionDefinitions.find((r) => r.name === highRateRegionName)?.regex
    : null;

  const originalProxies = config.proxies || [];
  const hasDialerProxy = originalProxies.some((proxy) => proxy['dialer-proxy']);
  const renameMap = hasDialerProxy ? new Map() : null;
  const normalizedProxies = [];
  const uniqueNames = new Set();

  for (const rawProxy of originalProxies) {
    const type = String(rawProxy.type ?? '').toLowerCase();
    if (type === 'direct' || type === 'reject' || type === 'rematch') continue;

    const matchableName = toMatchableName(rawProxy.name);
    if (lowRateRegex?.test(matchableName) || highRateRegex?.test(matchableName)) continue;

    if (filterNonRegionProxiesEnabled) {
      if (announcementFilter.test(matchableName)) continue;
      const isRegionProxy = getMatchedRegions(rawProxy.name, classificationCache, matchableName).some((region) =>
        countryRegionSet.has(region),
      );
      if (!isRegionProxy && excludeFilter.test(matchableName)) continue;
    }

    const normalized = normalizeProxyName(rawProxy, classificationCache, matchableName);
    if (renameMap && normalized.name !== rawProxy.name) {
      renameMap.set(rawProxy.name, normalized.name);
    }
    if (!uniqueNames.has(normalized.name)) {
      uniqueNames.add(normalized.name);
      normalizedProxies.push(normalized);
    }
  }

  let filteredProxies = normalizedProxies;
  if (renameMap) {
    filteredProxies = normalizedProxies.map((proxy) => fixDialerProxy(proxy, renameMap, uniqueNames));
  }

  if (!filteredProxies.length) {
    throw new Error('配置文件中未找到任何代理节点，请使用机场提供的配置文件进行覆写');
  }

  const ipVersionPreference = getIpVersionPreference();
  if (ipVersionPreference) {
    return filteredProxies.map((proxy) =>
      proxy['ip-version'] === ipVersionPreference ? proxy : { ...proxy, 'ip-version': ipVersionPreference },
    );
  }

  return filteredProxies;
}

// ---构建地区组和倍率组---

/**
 * 构建地区策略组，可附带自动选择组
 */
function createRegionGroup(name, icon, proxies) {
  const generateRegionAutoSelectEnabled = ruleOptionsEnable['Region Auto Groups'];
  const hideManualSelectGroupEnabled = ruleOptionsEnable['Hide Manual Region Groups'];

  if (generateRegionAutoSelectEnabled) {
    const urlTestName = `${name}-Auto`;
    const isCountryRegion = countryRegionNameSet.has(name);
    return [
      {
        ...selectBaseOption,
        name,
        icon,
        proxies: isCountryRegion ? [urlTestName, ...proxies] : [...proxies, urlTestName],
        hidden: hideManualSelectGroupEnabled,
      },
      {
        ...urlTestBaseOption,
        name: urlTestName,
        proxies,
      },
    ];
  }
  return [
    {
      ...selectBaseOption,
      name,
      icon,
      proxies,
      hidden: hideManualSelectGroupEnabled,
    },
  ];
}

/**
 * 将节点按地区/倍率归类，构建地区策略组、倍率策略组与“其他节点”组
 */
function buildRegionGroups(filteredProxies, customProxies, classificationCache = regionMatchCache) {
  const generateRateGroupEnabled = ruleOptionsEnable['Rate Node Groups'];
  const generateHomeGroupEnabled = ruleOptionsEnable['Residential Node Group'];

  const regionGroups = Object.fromEntries(allRegionDefinitions.map(({ name }) => [name, []]));
  const otherProxies = [];

  const addProxy = (proxy) => {
    const matchedRegions = getMatchedRegions(proxy.name, classificationCache);
    const isRegionProxy = matchedRegions.some((region) => countryRegionSet.has(region));

    for (const region of matchedRegions) {
      regionGroups[region.name].push(proxy.name);
    }

    if (!isRegionProxy) {
      otherProxies.push(proxy.name);
    }
  };
  for (const proxy of filteredProxies) addProxy(proxy);
  for (const proxy of customProxies) addProxy(proxy);

  const generatedRegionGroups = allRegionDefinitions
    .filter(
      (r) =>
        regionGroups[r.name].length > 0 &&
        (generateRateGroupEnabled || !rateRegionSet.has(r)) &&
        (generateHomeGroupEnabled || !homeRegionSet.has(r)),
    )
    .flatMap((r) => createRegionGroup(r.name, r.icon, regionGroups[r.name]));

  if (otherProxies.length > 0) {
    generatedRegionGroups.push(...createRegionGroup('Other', `${iconBaseUrl}common/World_Map.svg`, otherProxies));
  }

  return generatedRegionGroups;
}

// ---构建自定义节点组---

/**
 * 处理自定义节点：标准化名称、与订阅节点重名时添加“Custom-”前缀、内部去重，
 * 并构建“Custom Nodes”策略组。
 * 自定义节点不参与订阅节点过滤，也不参与 hosts 改写及 DNS 域名处理。
 */
function buildCustomizeGroups(
  filteredProxies,
  customizeList = customizeProxies,
  classificationCache = regionMatchCache,
) {
  const chainEnabled = ruleOptionsEnable['Chain Proxy'];

  if (!customizeList.length) {
    if (chainEnabled) {
      throw new Error('启用失败，请在脚本中添加自定义节点后尝试');
    }
    return { customProxies: [], customProxyNames: [], customGroup: null };
  }

  const usedNames = new Set();
  for (const proxy of filteredProxies) usedNames.add(proxy.name);
  const customPrefix = 'Custom-';
  const customProxies = [];
  const customProxyNames = [];

  for (const proxy of customizeList) {
    const normalized = normalizeProxyName(proxy, classificationCache);
    let name = normalized.name;
    if (usedNames.has(name)) {
      const flag = name.match(flagRegex)?.[0];
      let body = (flag ? name.replace(flag, '') : name).trim();
      while (usedNames.has(name)) {
        body = `${customPrefix}${body}`;
        name = flag ? `${flag} ${body}` : body;
      }
      classificationCache.set(name, getMatchedRegions(normalized.name, classificationCache));
    }
    usedNames.add(name);

    let customProxy = name === normalized.name ? normalized : { ...normalized, name };
    if (chainEnabled && customProxy['dialer-proxy'] !== dialerProxyName) {
      customProxy = { ...customProxy, 'dialer-proxy': dialerProxyName };
    }
    customProxies.push(customProxy);
    customProxyNames.push(name);
  }

  const customGroup = {
    ...selectBaseOption,
    name: chainEnabled ? 'Chain Exit' : 'Custom Nodes',
    proxies: customProxyNames,
    icon: `${iconBaseUrl}common/Server.svg`,
  };

  return {
    customProxies,
    customProxyNames,
    customGroup,
  };
}

// ---构建基础策略组和分流策略组---

/** 构建功能分流规则、IP 兜底规则与实际使用的规则集。 */
function buildFunctionalRulesAndProviders() {
  const functionalRules = [];
  const functionalIpRules = [];
  const priorityRules = [];
  const finalRuleProviders = { ...baseRuleProviders };
  const fallbackProxyIpRules = [];

  // 必须代理的服务 IP 不随服务组开关消失；组关闭时使用默认代理。
  for (const svc of serviceConfigs) {
    if (!svc.proxyIpRequired || ruleOptionsEnable[svc.option || svc.name]) continue;
    for (const rule of svc.ipRules) {
      const [, provider] = rule.split(',');
      finalRuleProviders[provider] = svc.providers[provider];
      fallbackProxyIpRules.push(`RULE-SET,${provider},Proxy,no-resolve`);
    }
  }

  functionalIpRules.push(...fallbackProxyIpRules);
  for (const svc of serviceConfigs) {
    if (!ruleOptionsEnable[svc.option || svc.name]) continue;

    (svc.priority ? priorityRules : functionalRules).push(...(svc.rules || []));
    functionalIpRules.push(...(svc.ipRules || []));
    Object.assign(finalRuleProviders, svc.providers || {});
  }

  return { functionalRules, functionalIpRules, priorityRules, finalRuleProviders };
}

/**
 * 构建基础/分流策略组/部分节点组、GLOBAL 组与规则集，并汇总分流规则
 */
function buildFunctionalGroups(filteredProxies, generatedRegionGroups, customizeInfo) {
  const addAllNodesToServiceGroupsEnabled = ruleOptionsEnable['All Nodes in Service Groups'];
  const chainEnabled = ruleOptionsEnable['Chain Proxy'];
  const hideManualSelectGroupEnabled = ruleOptionsEnable['Hide Manual Region Groups'];

  const functionalGroups = [];
  const { functionalRules, functionalIpRules, priorityRules, finalRuleProviders } = buildFunctionalRulesAndProviders();

  const { customProxyNames = [], customGroup = null } = customizeInfo || {};
  const filteredProxyNames = filteredProxies.map((p) => p.name);
  const allProxiesNames = [...filteredProxyNames, ...customProxyNames];
  const groupNamesOfSelect = generatedRegionGroups.filter((g) => g.type === 'select').map((g) => g.name);
  const serviceRegionGroupNames = groupNamesOfSelect.filter((name) => serviceRegionNames.has(name));
  const baseGroupNames = baseGroups.filter((g) => ruleOptionsEnable[g.option || g.name]).map((g) => g.name);
  const customGroupNames = customGroup ? [customGroup.name] : [];

  const chainGroup =
    chainEnabled && customGroup
      ? {
          ...selectBaseOption,
          name: dialerProxyName,
          proxies: filteredProxyNames,
          icon: `${iconBaseUrl}common/Bypass.svg`,
        }
      : null;

  functionalGroups.push({
    ...selectBaseOption,
    name: 'Proxy',
    proxies: [...groupNamesOfSelect, ...baseGroupNames, ...customGroupNames],
    icon: `${iconBaseUrl}common/Proxy.svg`,
  });

  for (const svc of serviceConfigs) {
    if (!ruleOptionsEnable[svc.option || svc.name]) continue;

    const groupProxies = regionRestrictedServiceNames.has(svc.name)
      ? serviceRegionGroupNames.length
        ? [...serviceRegionGroupNames]
        : ['REJECT']
      : svc.includeAll
        ? allProxiesNames.filter((name) => !svc.excludeProxyNameRegex?.test(toMatchableName(name)))
        : svc.reject
          ? ['REJECT', 'REJECT-DROP', 'PASS']
          : [
              'Proxy',
              ...customGroupNames,
              ...baseGroupNames,
              ...groupNamesOfSelect,
              ...(addAllNodesToServiceGroupsEnabled ? allProxiesNames : []),
              ...(svc.direct ? ['Direct'] : []),
            ];

    const selected = groupProxies.includes(svc.defaultSelected) ? svc.defaultSelected : undefined;
    const orderedProxies =
      selected !== undefined ? [selected, ...groupProxies.filter((entry) => entry !== selected)] : groupProxies;

    functionalGroups.push({
      ...svc.baseOption,
      name: svc.name,
      ...(svc.icon && { icon: svc.icon }),
      proxies: orderedProxies,
      ...(svc.excludeFilter && { 'exclude-filter': `(?i)(${svc.excludeFilter})` }),
    });
  }

  functionalGroups.push({
    ...selectBaseOption,
    name: 'Final',
    proxies: ['Proxy', 'Direct', ...groupNamesOfSelect],
    icon: `${iconBaseUrl}common/Stack.svg`,
  });

  const directGroup = {
    ...selectBaseOption,
    name: 'Direct',
    proxies: [...directProxyNames],
    icon: `${iconBaseUrl}flag/China.svg`,
    hidden: hideManualSelectGroupEnabled,
  };

  const globalGroup = {
    ...selectBaseOption,
    name: 'GLOBAL',
    proxies: [
      ...functionalGroups.map((g) => g.name),
      ...customGroupNames,
      ...(chainGroup ? [chainGroup.name] : []),
      directGroup.name,
      ...generatedRegionGroups.map((g) => g.name),
    ],
    icon: `${iconBaseUrl}common/Global.svg`,
  };

  return {
    globalGroup,
    functionalGroups,
    functionalRules,
    functionalIpRules,
    priorityRules,
    finalRuleProviders,
    chainGroup,
    directGroup,
  };
}

// ---dns和hosts相关处理---

// 国内外 DNS 定义
// 国内 DNS 白名单与代理节点引导使用阿里和腾讯 DoH。普通默认查询使用 Cloudflare 和 Google 的 HTTPS/TCP DoH。
// 节点域名必须在代理可用前解析，因此使用可直连的国内 DoH；不可达时失败，不降级为明文。
const chinaDNS = ['https://dns.alidns.com/dns-query#DIRECT', 'https://doh.pub/dns-query#DIRECT'];
const foreignDNS = ['https://cloudflare-dns.com/dns-query#Proxy', 'https://dns.google/dns-query#Proxy'];
// Mihomo 的 default-nameserver 要求 IP 字面量；以阿里和腾讯 IP DoH 端点启动解析并校验证书域名。
const bootstrapDNS = [
  'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com',
  'https://1.12.12.12/dns-query#DIRECT&name-cert-verify=doh.pub',
];
const defaultDNS = [...bootstrapDNS];
const proxyServerDNS = [...chinaDNS];
function dnsForGroup(groupName) {
  const encodedGroupName = groupName.replace(/&/g, '%26');
  return foreignDNS.map((dns) => dns.replace('#Proxy', `#${encodedGroupName}`));
}

/**
 * hosts 匹配优先级：精确 > +. > . > *（同级按出现顺序）
 */
function hostSpecificity(pattern) {
  if (pattern.startsWith('+.')) return 2;
  if (pattern.startsWith('.')) return 1;
  if (pattern.includes('*')) return 0;
  return 3;
}

/**
 * 判断域名规则（精确/通配）是否匹配节点域名集合，忽略大小写
 */
function matchDomainPattern(pattern, domains) {
  pattern = pattern.toLowerCase();

  // 精确匹配
  if (!pattern.includes('*') && !pattern.startsWith('+.') && !pattern.startsWith('.')) {
    return typeof domains === 'string'
      ? domains.toLowerCase() === pattern
      : [...domains].some((d) => d.toLowerCase() === pattern);
  }

  const domainList = typeof domains === 'string' ? [domains.toLowerCase()] : [...domains].map((d) => d.toLowerCase());

  // +.example.com
  if (pattern.startsWith('+.')) {
    const suffix = pattern.slice(2);
    return domainList.some((domain) => domain === suffix || domain.endsWith(`.${suffix}`));
  }

  // .example.com
  if (pattern.startsWith('.')) {
    const suffix = pattern.slice(1);
    return domainList.some((domain) => domain !== suffix && domain.endsWith(`.${suffix}`));
  }

  // *.example.com、example.*.com 等
  const patternParts = pattern.split('.');
  return domainList.some((domain) => {
    const domainParts = domain.split('.');
    return (
      patternParts.length === domainParts.length &&
      patternParts.every((part, index) => part === '*' || part === domainParts[index])
    );
  });
}

/**
 * 预编译 hosts 条目，返回「域名 → 命中条目」的查找函数。
 * 精确 / `+.` / `.` 三类按模式建索引，通配模式按标签段数分桶比对；
 * 同类型命中时取 hosts 中靠前者，与「按优先级排序后线性查找」的结果保持一致。
 * 入参需已按 hostSpecificity 降序排列（同一键只保留最先出现的一条）
 */
function createHostFinder(hostEntries) {
  const exact = new Map();
  const plus = new Map();
  const dot = new Map();
  const wildcardsByLength = new Map();

  hostEntries.forEach((entry, index) => {
    const pattern = entry[0].toLowerCase();
    const level = hostSpecificity(pattern);
    if (level === 0) {
      const parts = pattern.split('.');
      let bucket = wildcardsByLength.get(parts.length);
      if (!bucket) {
        bucket = [];
        wildcardsByLength.set(parts.length, bucket);
      }
      bucket.push({ parts, entry });
      return;
    }
    const [map, key] =
      level === 3 ? [exact, pattern] : level === 2 ? [plus, pattern.slice(2)] : [dot, pattern.slice(1)];
    if (!map.has(key)) map.set(key, { entry, index });
  });

  const hasSuffixMaps = plus.size > 0 || dot.size > 0;
  const hasWildcards = wildcardsByLength.size > 0;

  return (domain) => {
    const exactEntry = exact.get(domain)?.entry;
    if (exactEntry) return exactEntry;

    if (hasSuffixMaps) {
      let bestPlus = null;
      let bestDot = null;
      for (let pos = 0; ;) {
        const suffix = pos === 0 ? domain : domain.slice(pos);
        if (plus.size > 0) {
          const item = plus.get(suffix);
          if (item && (!bestPlus || item.index < bestPlus.index)) bestPlus = item;
        }
        if (pos > 0 && dot.size > 0) {
          const item = dot.get(suffix);
          if (item && (!bestDot || item.index < bestDot.index)) bestDot = item;
        }
        const nextDot = domain.indexOf('.', pos);
        if (nextDot === -1) break;
        pos = nextDot + 1;
      }
      if (bestPlus) return bestPlus.entry;
      if (bestDot) return bestDot.entry;
    }

    if (hasWildcards) {
      const domainParts = domain.split('.');
      const bucket = wildcardsByLength.get(domainParts.length);
      if (bucket) {
        for (const { parts, entry } of bucket) {
          let matched = true;
          for (let i = 0; i < parts.length; i++) {
            if (parts[i] !== '*' && parts[i] !== domainParts[i]) {
              matched = false;
              break;
            }
          }
          if (matched) return entry;
        }
      }
    }

    return undefined;
  };
}

/**
 * 根据订阅 hosts 映射改写节点 server，改写后无需再复制 hosts 进新配置。
 * 支持链式映射（如 a: b、b: c 时节点 a 改写为 c）；
 * 回环映射（a: b、b: a）由内核校验拒绝，此处仅以已访问集合防御性终止
 */
function applyHostsToProxies(proxies, hosts) {
  if (!hosts || typeof hosts !== 'object') return proxies;

  const hostEntries = Object.entries(hosts)
    .filter(
      ([, value]) => (typeof value === 'string' && value.length > 0) || (Array.isArray(value) && value.length > 0),
    )
    .sort((a, b) => hostSpecificity(b[0]) - hostSpecificity(a[0]));

  if (hostEntries.length === 0) return proxies;

  const targetOf = (value) => {
    if (Array.isArray(value)) value = value.find((v) => typeof v === 'string' && v.length > 0);
    return typeof value === 'string' && value.length > 0 ? value : null;
  };

  const findHost = createHostFinder(hostEntries);
  const resolveCache = new Map();
  const resolve = (server) => {
    const lowerServer = server.toLowerCase();
    if (resolveCache.has(lowerServer)) {
      const cached = resolveCache.get(lowerServer);
      return cached === null ? server : cached;
    }

    const seen = new Set();
    let current = lowerServer;
    let resolved = null;
    while (!seen.has(current)) {
      seen.add(current);
      const entry = findHost(current);
      const target = entry && targetOf(entry[1]);
      if (!target) break;
      resolved = target;
      current = target.toLowerCase();
    }
    resolveCache.set(lowerServer, resolved);
    return resolved === null ? server : resolved;
  };

  return proxies.map((proxy) => {
    if (typeof proxy.server !== 'string') return proxy;
    const server = resolve(proxy.server);
    return server === proxy.server ? proxy : { ...proxy, server };
  });
}

/**
 * 构建脚本拥有的 DNS 与 hosts，并按机场 hosts 映射改写节点 server。
 * 输入配置中除节点及用于改写节点地址的 hosts 映射外，其余设置都不进入输出。
 * hosts改写条件（满足任意一个条件即可）：
 * 1. proxy-server-nameserver 有且仅有一个 DNS 并且该 DNS 包含非空的 listen 值
 * 2. proxy-server-nameserver 有且仅有一个 DNS 并且该 DNS 包含 127.0.0.1 并且 listen 包含 0.0.0.0
 */
function buildDnsAndHostsConfig(config, filteredProxies) {
  const originalDnsConfig = config.dns || {};

  const proxyServerNameservers = originalDnsConfig['proxy-server-nameserver'] || [];
  const listenValue = originalDnsConfig['listen'];

  const shouldRewriteByHosts =
    proxyServerNameservers.length === 1 &&
    typeof listenValue === 'string' &&
    listenValue.length > 0 &&
    (proxyServerNameservers.some((dns) => String(dns).toLowerCase().includes(listenValue.toLowerCase())) ||
      (listenValue.includes('0.0.0.0') &&
        proxyServerNameservers.some((dns) => String(dns).toLowerCase().includes('127.0.0.1'))));

  const mappedProxies = shouldRewriteByHosts ? applyHostsToProxies(filteredProxies, config.hosts) : filteredProxies;

  const defaultNameserverGroup = ruleOptionsEnable[autoSelectExMainlandHongKongOptionName]
    ? autoSelectExMainlandHongKongGroupName
    : 'Proxy';

  const dns = {
    enable: true,
    ipv6: true,
    'use-hosts': true,
    'cache-algorithm': 'lru',
    'cache-max-size': 1,
    'use-system-hosts': true,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/15',
    'fake-ip-range6': '2001:2::1/48',
    'fake-ip-filter': ['rule-set:private', 'rule-set:fakeip_filter', 'rule-set:apple_siri_domains'],
    'default-nameserver': [...defaultDNS],
    'proxy-server-nameserver': [...proxyServerDNS],
    'proxy-server-nameserver-policy': {},
    nameserver: dnsForGroup(defaultNameserverGroup),
    'nameserver-policy': {
      'rule-set:private': 'system',
    },
    // 显式直连域名规则使用国内加密 DNS；未命中显式 policy 的普通查询走默认国外 DNS。
  };

  const hosts = {
    'dns.alidns.com': ['223.5.5.5', '223.6.6.6'],
    'doh.pub': ['1.12.12.12', '120.53.53.53'],
    'cloudflare-dns.com': ['1.1.1.1', '1.0.0.1'],
    'dns.google': ['8.8.8.8', '8.8.4.4'],

    // 解决谷歌商店无法下载的问题
    'services.googleapis.cn': 'services.googleapis.com',

    // 屏蔽哔哩哔哩PCDN，解决访问视频/直播卡顿问题
    '+.mcdn.bilivideo.com': ['0.0.0.0'],
    '+.mcdn.bilivideo.cn': ['0.0.0.0'],
    '+.edge.mountaintoys.cn': ['0.0.0.0'],
    '+.h2.smtcdns.net': ['0.0.0.0'],
  };

  return { dns, hosts, proxies: mappedProxies };
}

// --- 主入口 ---

/**
 * 主入口：覆写机场订阅配置，生成完整 mihomo 配置
 */
function main(config) {
  const newConfig = {};

  const classificationCache = new Map();
  const filteredProxies = filterAndNormalizeProxies(config, classificationCache);

  const { customProxies, customProxyNames, customGroup } = buildCustomizeGroups(
    filteredProxies,
    customizeProxies,
    classificationCache,
  );

  const generatedRegionGroups = buildRegionGroups(filteredProxies, customProxies, classificationCache);

  const {
    globalGroup,
    functionalGroups,
    functionalRules,
    functionalIpRules,
    priorityRules,
    finalRuleProviders,
    chainGroup,
    directGroup,
  } = buildFunctionalGroups(filteredProxies, generatedRegionGroups, { customProxyNames, customGroup });

  const { dns, hosts, proxies: mappedProxies } = buildDnsAndHostsConfig(config, filteredProxies);

  newConfig['dns'] = dns;
  newConfig['hosts'] = hosts;
  newConfig['mixed-port'] = 7890;
  newConfig['allow-lan'] = true;
  newConfig['ipv6'] = true;
  newConfig['mode'] = 'rule';
  newConfig['log-level'] = 'info';
  newConfig['bind-address'] = '*';
  newConfig['unified-delay'] = true;
  newConfig['tcp-concurrent'] = true;
  newConfig['disable-keep-alive'] = true;
  newConfig['find-process-mode'] = 'strict';

  newConfig['profile'] = {
    'store-selected': true,
    'store-fake-ip': true,
  };

  newConfig['ntp'] = {
    enable: true,
    'write-to-system': false,
    server: 'ntp.aliyun.com',
    port: 123,
    interval: 60,
  };

  newConfig['tun'] = {
    enable: true,
    stack: 'mips',
    'auto-route': true,
    'strict-route': true,
    'auto-redirect': true,
    'auto-detect-interface': true,
    'dns-hijack': ['any:53', 'tcp://any:53'],
  };

  newConfig['proxies'] = [...mappedProxies, ...customProxies, ...directProxies];
  newConfig['proxy-groups'] = [
    globalGroup,
    ...functionalGroups,
    ...(customGroup ? [customGroup] : []),
    ...(chainGroup ? [chainGroup] : []),
    directGroup,
    ...generatedRegionGroups,
  ];
  newConfig['rule-providers'] = finalRuleProviders;

  const appleIpRules = functionalIpRules.filter((rule) => rule.startsWith('RULE-SET,apple_ip,'));
  const mccIpRules = functionalIpRules.filter((rule) => rule.includes('(RULE-SET,mcc_ip,no-resolve)'));
  const otherFunctionalIpRules = functionalIpRules.filter(
    (rule) => !rule.startsWith('RULE-SET,apple_ip,') && !rule.includes('(RULE-SET,mcc_ip,no-resolve)'),
  );
  const domesticServiceRules = buildDomesticServiceRoutes(finalRuleProviders);
  // Keep Apple and service-specific IP exits ahead of the generic CN IP fallback; private IPs remain direct first.
  newConfig['rules'] = [
    ...priorityRules,
    ...prefixRules,
    ...functionalRules,
    ...domesticServiceRules,
    geolocationCnRule,
    cnSuffixDirectRule,
    'RULE-SET,category-stun,Proxy',
    'RULE-SET,geolocation-!cn,Proxy',
    ...appleIpRules,
    'RULE-SET,private_ip,Direct,no-resolve',
    ...mccIpRules,
    ...otherFunctionalIpRules,
    'RULE-SET,cn_ip,Direct,no-resolve',
    'MATCH,Final',
  ];

  return finalizeMyProxyRules(newConfig);
}

/**
 * 配置收尾处理：统一补齐项目 DNS、Apple 例外与流量偏好配置。
 * 静态 YAML 由 tools/build.js 调用同一个 main() 生成，确保规则来源一致。
 */
function applyRuntimeConfigOptions(config, options) {
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') throw new Error(`配置项 ${key} 必须为 true 或 false（不是 ture 或字符串）`);
  }
  config['allow-lan'] = options['Allow LAN'];
  config['bind-address'] = options['Allow LAN'] ? '*' : '127.0.0.1';
  config.ipv6 = options.IPv6;
  config.dns.ipv6 = options.IPv6;
  config.tun.enable = options.TUN;
  config.tun.stack = 'mips';
  // 补充未经过内置 DNS/Fake-IP 映射的连接域名，并将纯 IP 目标改写为嗅探域名交由出口重新解析。
  config.sniffer = {
    enable: options['Domain Sniffing'],
    'force-dns-mapping': true,
    'parse-pure-ip': true,
    'override-destination': true,
    sniff: {
      HTTP: { ports: [80, '8080-8880'] },
      TLS: { ports: [443, 8443] },
      QUIC: { ports: [443, 8443] },
    },
  };
  // DNS 仅监听回环；客户端/路由器需将本机 DNS 导入 TUN。
  config.dns.listen = '127.0.0.1:1053';
  config.dns['prefer-h3'] = false;
  config.dns['respect-rules'] = false; // 每个 DNS 显式选出口，避免解析节点时递归进入代理
}

function prioritizePreferredGroups(config) {
  const groups = config['proxy-groups'];
  // 首项决定首次加载时的选择；已有客户端选择缓存仍由内核保留。
  for (const [name, preferred] of [
    ['GLOBAL', unitedStatesRegion.name],
    ['Proxy', autoSelectExMainlandHongKongGroupName],
  ]) {
    const group = groups.find((entry) => entry.name === name);
    if (!group || !groups.some((entry) => entry.name === preferred)) continue;
    group.proxies = [preferred, ...group.proxies.filter((entry) => entry !== preferred)];
    delete group['default-selected'];
  }
}

function selectEligibleRegionProxies(groups) {
  const candidates = groups
    .filter((entry) => entry.type === 'select' && serviceRegionNames.has(entry.name))
    .map((entry) => entry.name);
  const selected = candidates.includes(unitedStatesRegion.name) ? unitedStatesRegion.name : candidates[0];
  return selected ? [selected, ...candidates.filter((candidate) => candidate !== selected)] : ['REJECT'];
}

function sameDnsResolvers(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function applyAppleRouting(config, options) {
  const groups = config['proxy-groups'];
  const specialRules = [];
  const specialIpRules = [];
  const eligibleRegionNames = groups
    .filter((entry) => entry.type === 'select' && serviceRegionNames.has(entry.name))
    .map((entry) => entry.name);
  for (const { name, option } of appleEndpointDefinitions) {
    if (!options[option]) continue;
    let group = groups.find((g) => g.name === name);
    if (!group) {
      group = {
        ...selectBaseOption,
        name,
        icon: `${iconBaseUrl}common/Apple.svg`,
        proxies:
          name === appleAiGroupName
            ? ['REJECT']
            : name === appleBulkDirectGroupName
              ? ['Direct', 'Proxy', ...eligibleRegionNames]
              : ['Proxy', ...eligibleRegionNames, 'Direct'],
      };
      groups.splice(1, 0, group);
      groups[0].proxies.push(name);
    }
    if (name === appleBulkDirectGroupName) {
      group.proxies = ['Direct', ...group.proxies.filter((p) => p !== 'Direct')];
      delete group['default-selected'];
      config['rule-providers'].apple_bulk_direct = appleBulkDirectRuleProvider;
      specialRules.push(`RULE-SET,apple_bulk_direct,${appleBulkDirectGroupName}`);
    } else if (name === appleAiGroupName) {
      // Keep Apple AI/Siri on eligible country groups; prefer the US when available.
      group.proxies = selectEligibleRegionProxies(groups);
      delete group['default-selected'];
      const siriProviders = {
        apple_siri_domains: appleSiriDomainsRuleProvider,
        apple_icloud_content: appleIcloudContentRuleProvider,
        apple_siri_regex: appleSiriRegexRuleProvider,
      };
      Object.assign(config['rule-providers'], siriProviders);
      specialRules.push(...Object.keys(siriProviders).map((provider) => `RULE-SET,${provider},${appleAiGroupName}`));
      if (!config.dns['fake-ip-filter'].includes('rule-set:apple_siri_regex')) {
        config.dns['fake-ip-filter'].push('rule-set:apple_siri_regex');
      }
    } else {
      // Default first item is the US candidate group; do not rely on default-selected support.
      const selected = group.proxies.includes(unitedStatesRegion.name) ? unitedStatesRegion.name : 'Proxy';
      group.proxies = [selected, ...group.proxies.filter((p) => p !== selected)];
      delete group['default-selected'];
      config['rule-providers'].apple_proxy_custom = appleProxyCustomRuleProvider;
      // TV+ 动态规则与其他产品共享同一地区选择器。
      config['rule-providers'].apple_proxy = appleProxyRuleProvider;
      if (!config['rule-providers'].apple_ip) {
        config['rule-providers'].apple_ip = appleIpRuleProvider;
        specialIpRules.push(`RULE-SET,apple_ip,${appleProxyGroupName},no-resolve`);
      }
      config['rule-providers'].apple_tv = appleTvRuleProvider;
      config['rule-providers'].apple_media_regex = appleMediaRegexRuleProvider;
      specialRules.push(
        `RULE-SET,apple_proxy_custom,${appleProxyGroupName}`,
        `RULE-SET,apple_tv,${appleProxyGroupName}`,
        `RULE-SET,apple_media_regex,${appleProxyGroupName}`,
      );
    }
  }
  if (options[appleProxyGroupName]) {
    // 宽泛 AppleProxy 成员最后匹配，保留上方下载直连、Siri 与共享 iCloud 域名的精确边界。
    specialRules.push(`RULE-SET,apple_proxy,${appleProxyGroupName}`);
  }
  // 通用 Apple 集合与伴生 CDN 放在 AdBlock 之后、国内兜底之前，统一并入 AppleProxy（或回退默认代理），避免 .cn Apple 域漏入直连。
  const appleGeneralTarget = options[appleProxyGroupName] ? appleProxyGroupName : 'Proxy';
  config['rule-providers'].apple = appleGeneralRuleProviders.apple;
  config['rule-providers'].apple_cdn_regex = appleGeneralRuleProviders.apple_cdn_regex;
  const appleTailRules = [`RULE-SET,apple,${appleGeneralTarget}`, `RULE-SET,apple_cdn_regex,${appleGeneralTarget}`];

  return { specialRules, specialIpRules, appleTailRules };
}

function applyDnsPolicies(config, options, { specialRules, specialIpRules, appleTailRules }) {
  const groups = config['proxy-groups'];
  const dnsWhitelistProviders = {
    dns_domestic_cdn: {
      type: 'http',
      behavior: 'classical',
      format: 'text',
      interval: 86400,
      url: 'https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt',
      path: './ruleset/dns_domestic_cdn.list',
    },
  };

  // 默认加载直连 CDN 规则集（路由直连与国内 DNS 一体化）。
  Object.assign(config['rule-providers'], dnsWhitelistProviders);

  const rejectTargets = new Set(['REJECT', 'REJECT-DROP', 'PASS']);
  if (!options['Block PCDN']) {
    for (const name of Object.keys(config.hosts))
      if (Array.isArray(config.hosts[name]) && config.hosts[name][0] === '0.0.0.0') delete config.hosts[name];
  }
  let dnsOutbound = 'Built-in DNS';
  const usedNames = new Set([...config.proxies, ...groups].map((entry) => entry.name));
  while (usedNames.has(dnsOutbound)) dnsOutbound = `my-${dnsOutbound}`;
  config.proxies.push({ name: dnsOutbound, type: 'dns' });
  const safetyRules = [`DST-PORT,53,${dnsOutbound}`, 'DST-PORT,853,REJECT'];
  const directDomesticCdnRules = ['RULE-SET,dns_domestic_cdn,Direct'];

  const specialRuleSet = new Set(specialRules);
  const specialIpRuleSet = new Set(specialIpRules);
  const serviceBulkDirectRules = serviceBulkDirectDefinitions
    .filter(({ option }) => options[option])
    .map(({ name, provider }) => `RULE-SET,${provider},${name}`);
  const serviceBulkDirectRuleSet = new Set(serviceBulkDirectRules);
  const domesticPrefixRuleSet = new Set(prefixRules.slice(1));
  const remainingRules = [];
  for (const rule of config.rules) {
    if (specialRuleSet.has(rule) || specialIpRuleSet.has(rule) || serviceBulkDirectRuleSet.has(rule)) continue;
    if (
      !options['Direct Domestic Services'] &&
      (domesticPrefixRuleSet.has(rule) || rule === geolocationCnRule || rule === cnSuffixDirectRule)
    )
      continue;
    remainingRules.push(rule);
  }
  if (serviceBulkDirectRules.length) {
    // 置于 private 之后、microsoft_cn 与各代理服务组之前，确保切线时不被国内微软集或通用服务组截走。
    const privateRuleIndex = remainingRules.indexOf('RULE-SET,private,Direct');
    remainingRules.splice(privateRuleIndex >= 0 ? privateRuleIndex + 1 : 0, 0, ...serviceBulkDirectRules);
  }
  if (directDomesticCdnRules.length || appleTailRules.length) {
    const domesticInsertIndex = remainingRules.findIndex(
      (rule) =>
        rule === 'RULE-SET,domestic_vendors,Direct' ||
        rule === geolocationCnRule ||
        rule === 'RULE-SET,category-stun,Proxy' ||
        rule === 'RULE-SET,geolocation-!cn,Proxy',
    );
    const targetIndex = domesticInsertIndex >= 0 ? domesticInsertIndex : remainingRules.length;
    remainingRules.splice(targetIndex, 0, ...appleTailRules, ...directDomesticCdnRules);
  }
  if (specialIpRules.length) {
    const privateIpIndex = remainingRules.indexOf('RULE-SET,private_ip,Direct,no-resolve');
    const cnIpIndex = remainingRules.indexOf('RULE-SET,cn_ip,Direct,no-resolve');
    const insertIndex = privateIpIndex >= 0 ? privateIpIndex : cnIpIndex >= 0 ? cnIpIndex : remainingRules.length;
    remainingRules.splice(insertIndex, 0, ...specialIpRules);
  }
  config.rules = [...safetyRules, ...specialRules, ...remainingRules];

  // Mihomo continues to lower-priority rules when a selected proxy cannot carry UDP.
  // Place a fail-closed UDP/443 rule after each proxy route, scoped to the same matcher,
  // so later rules cannot silently turn an unsupported proxy request into DIRECT.
  const proxyTargets = new Set([
    ...groups.map(({ name }) => name),
    ...config.proxies.filter(({ type }) => type !== 'dns' && type !== 'direct').map(({ name }) => name),
  ]);
  const udp443RejectFallback = (rule, target, noResolve) => {
    const suffix = `,${target}${noResolve ? ',no-resolve' : ''}`;
    const matcher = rule.slice(0, rule.lastIndexOf(suffix));
    const udpConditions = ',(NETWORK,UDP),(DST-PORT,443)';
    const condition =
      matcher.startsWith('AND,(') && matcher.endsWith(')')
        ? `${matcher.slice(0, -1)}${udpConditions})`
        : `AND,((${matcher})${udpConditions})`;
    return `${condition},REJECT`;
  };
  const withUdp443Fallback = [];
  for (const rule of config.rules) {
    const parts = rule.split(',');
    const noResolve = parts.at(-1) === 'no-resolve';
    const target = noResolve ? parts.at(-2) : parts.at(-1);
    if (rule.startsWith('MATCH,')) {
      // Preserve the normal final policy when it supports UDP, then reject if it does not.
      const matchTarget = rule.split(',')[1];
      withUdp443Fallback.push(
        `AND,((NETWORK,UDP),(DST-PORT,443)),${matchTarget}`,
        'AND,((NETWORK,UDP),(DST-PORT,443)),REJECT',
      );
    }
    withUdp443Fallback.push(rule);
    if (
      proxyTargets.has(target) &&
      target !== 'Direct' &&
      !rule.startsWith('MATCH,') &&
      !rule.startsWith('AND,((NETWORK,TCP),')
    )
      withUdp443Fallback.push(udp443RejectFallback(rule, target, noResolve));
  }
  config.rules = withUdp443Fallback;

  if (options['Block Proxy QUIC']) {
    // Refuse UDP/443 before proxy routes while keeping the generated direct rules usable.
    const directTarget = /,Direct(?=,no-resolve$|$)/;
    const bulkDirectExceptions = allBulkDirectGroupSpecs
      .filter(({ name, option }) => {
        const group = groups.find((entry) => entry.name === name);
        return Boolean(options[option] && group?.proxies?.[0] === 'Direct');
      })
      .map(({ provider }) => `RULE-SET,${provider}`);
    const exceptions = [
      'RULE-SET,cn',
      ...bulkDirectExceptions,
      ...config.rules.filter((rule) => directTarget.test(rule)).map((rule) => rule.replace(directTarget, '')),
    ];
    const directMatches = exceptions.map((rule) => `(${rule})`).join(',');
    config['rule-providers'].block_foreign_quic = inlineClassicalProvider([
      `AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((OR,(${directMatches})))))`,
    ]);
    config.rules.splice(safetyRules.length, 0, 'RULE-SET,block_foreign_quic,REJECT');
  }

  const domainRuleSetEgress = new Map();
  const literalDomainEgress = new Map();
  for (const rule of config.rules) {
    const ruleSetMatch =
      /^RULE-SET,([^,]+),([^,]+)(?:,|$)/.exec(rule) ||
      /^AND,\(\(RULE-SET,([^,)]+)\),\(NOT,\(\(RULE-SET,[^,)]+\)\)\)\),([^,]+)(?:,|$)/.exec(rule);
    if (ruleSetMatch) {
      const [, providerName, target] = ruleSetMatch;
      const provider = config['rule-providers'][providerName];
      if (!provider || (provider.behavior !== 'domain' && provider.behavior !== 'classical')) continue;
      if (rejectTargets.has(target)) continue;
      if (!domainRuleSetEgress.has(providerName)) domainRuleSetEgress.set(providerName, target);
      continue;
    }
    const literalMatch = /^(DOMAIN|DOMAIN-SUFFIX),([^,]+),([^,]+)(?:,|$)/.exec(rule);
    if (literalMatch) {
      const [, type, domain, target] = literalMatch;
      if (rejectTargets.has(target)) continue;
      const policyKey = type === 'DOMAIN-SUFFIX' ? `+.${domain}` : domain;
      if (!literalDomainEgress.has(policyKey)) literalDomainEgress.set(policyKey, target);
    }
  }

  // 非下载/上传传输类的 Apple 域名集合共享 Siri 的 DNS 选择器；各大流量直连集合随对应组首项就近或跟随代理组解析。
  const bulkDirectProviderSet = new Set(allBulkDirectGroupSpecs.map(({ provider }) => provider));
  const isBulkDirectProvider = (name) => bulkDirectProviderSet.has(name);
  const isAppleProxyDnsProvider = (name) =>
    (name === 'apple' || name.startsWith('apple_')) && name !== 'apple_bulk_direct';
  if (
    [...domainRuleSetEgress.keys()].some(isAppleProxyDnsProvider) &&
    !groups.some((group) => group.name === appleAiGroupName)
  ) {
    groups.splice(1, 0, {
      ...selectBaseOption,
      name: appleAiGroupName,
      icon: `${iconBaseUrl}common/Apple.svg`,
      proxies: selectEligibleRegionProxies(groups),
    });
    groups[0].proxies.push(appleAiGroupName);
  }
  const groupByName = new Map(groups.map((group) => [group.name, group]));
  const dnsForRoute = (dnsEgressGroupName) => {
    if (dnsEgressGroupName === 'Direct') return [...chinaDNS];
    const proxies = groupByName.get(dnsEgressGroupName)?.proxies;
    if (proxies?.length && proxies.every((proxy) => rejectTargets.has(proxy))) {
      return 'rcode://name_error';
    }
    return dnsForGroup(dnsEgressGroupName);
  };

  const orderedDnsPolicyEntries = [];
  const existingDnsPolicy = config.dns['nameserver-policy'] || {};
  const literalEntries = new Map();
  const extraRuleSetEntries = new Map();
  for (const [key, value] of Object.entries(existingDnsPolicy)) {
    if (key.startsWith('rule-set:')) {
      if (key !== 'rule-set:private') extraRuleSetEntries.set(key, value);
    } else {
      literalEntries.set(key, value);
    }
  }
  // 显式域名规则的 DNS policy 与目标一致：直连使用国内加密 DNS，服务组经同一选择组查询 DNS。
  for (const [policyKey, target] of literalDomainEgress) {
    if (target === 'Direct') {
      literalEntries.set(policyKey, [...chinaDNS]);
      continue;
    }
    if (!groupByName.has(target)) continue;
    literalEntries.set(policyKey, dnsForRoute(target));
  }
  // 禁用 Firefox 等浏览器的内置 DoH 旁路（返回 NXDOMAIN 迫使其回退到系统/TUN DNS）。
  literalEntries.set('use-application-dns.net', 'rcode://name_error');
  orderedDnsPolicyEntries.push(...literalEntries.entries());

  // Mihomo 按 policy 顺序匹配，与 rules 优先级保持一致：
  // private → Apple/微软/海外游戏/PikPak 大流量直连与 Apple 精确例外 → 广告/HTTPDNS → 前置直连 → 明确海外服务集合 → 通用 Apple 集合 → 国内 CDN / 国内厂商 / geolocation-cn / .cn → STUN / geolocation-!cn。
  if (Object.hasOwn(existingDnsPolicy, 'rule-set:private')) {
    orderedDnsPolicyEntries.push(['rule-set:private', existingDnsPolicy['rule-set:private']]);
  }
  const resolveProviderDns = (providerName, target) => {
    if (isBulkDirectProvider(providerName)) {
      if (target === 'Direct' || groupByName.get(target)?.proxies?.[0] === 'Direct') {
        return [...chinaDNS];
      }
      return dnsForRoute(target);
    }
    // Microsoft 与 FCM 默认走代理（Fake-IP 透传远端解析），手动切换为直连时使用大陆 DoH。
    if (providerName === 'geolocation-cn' || target === 'Microsoft' || target === 'FCM') {
      return [...chinaDNS];
    }
    return dnsForRoute(isAppleProxyDnsProvider(providerName) ? appleAiGroupName : target);
  };
  const addedRuleSetKeys = new Set(['rule-set:private']);
  const pushRuleSetPolicy = (key, value) => {
    addedRuleSetKeys.add(key);
    orderedDnsPolicyEntries.push([key, value]);
  };
  const deferredTailProviders = new Set([
    'dns_domestic_cdn',
    'domestic_vendors',
    'geolocation-cn',
    'cn_tld',
    'category-stun',
    'geolocation-!cn',
  ]);
  for (const [providerName, target] of domainRuleSetEgress) {
    if (addedRuleSetKeys.has(`rule-set:${providerName}`) || deferredTailProviders.has(providerName)) {
      continue;
    }
    pushRuleSetPolicy(`rule-set:${providerName}`, resolveProviderDns(providerName, target));
  }
  for (const [key, value] of extraRuleSetEntries) {
    if (!addedRuleSetKeys.has(key)) pushRuleSetPolicy(key, value);
  }
  if (config['rule-providers'].dns_domestic_cdn) {
    pushRuleSetPolicy('rule-set:dns_domestic_cdn', [...chinaDNS]);
  }
  // Domestic vendor DNS policy follows the domestic-service route switch via the shared AND NOT rule-set.
  if (config['rule-providers'].domestic_vendors) {
    pushRuleSetPolicy('rule-set:domestic_vendors', [...chinaDNS]);
  }
  // geolocation-cn is the existing mainland domain DNS match set. Keep its policy even
  // when the domestic-route switch removes its routing rule; specific policies must win.
  if (config['rule-providers']['geolocation-cn']) {
    pushRuleSetPolicy('rule-set:geolocation-cn', [...chinaDNS]);
  }
  if (domainRuleSetEgress.has('cn_tld')) {
    pushRuleSetPolicy('rule-set:cn_tld', [...chinaDNS]);
  }
  if (domainRuleSetEgress.has('category-stun')) {
    pushRuleSetPolicy(
      'rule-set:category-stun',
      resolveProviderDns('category-stun', domainRuleSetEgress.get('category-stun')),
    );
  }
  if (domainRuleSetEgress.has('geolocation-!cn')) {
    pushRuleSetPolicy(
      'rule-set:geolocation-!cn',
      resolveProviderDns('geolocation-!cn', domainRuleSetEgress.get('geolocation-!cn')),
    );
  }

  const compactDnsPolicyEntries = [];
  for (const [key, resolvers] of orderedDnsPolicyEntries) {
    const previous = compactDnsPolicyEntries[compactDnsPolicyEntries.length - 1];
    if (
      key.startsWith('rule-set:') &&
      previous?.[0].startsWith('rule-set:') &&
      sameDnsResolvers(previous[1], resolvers)
    ) {
      previous[0] += `,${key.slice('rule-set:'.length)}`;
    } else {
      compactDnsPolicyEntries.push([key, resolvers]);
    }
  }
  config.dns['nameserver-policy'] = Object.fromEntries(compactDnsPolicyEntries);
}

function validateStrictDnsSettings(config, options) {
  const groups = config['proxy-groups'];
  if (options['Strict DNS Check']) {
    config.dns['use-system-hosts'] = false;
    // 不向系统 DNS 查询 LAN 名称；局域网名称通过用户 hosts 显式维护。
    config.dns['nameserver-policy']['rule-set:private'] = 'rcode://success';
    const validOutbounds = new Set(['DIRECT', ...groups.map((group) => group.name)]);
    const encrypted = (value, field) => {
      for (const server of Array.isArray(value) ? value : [value]) {
        if (typeof server !== 'string') throw new Error(`严格DNS校验：${field} 必须使用加密 DNS`);
        if (/^rcode:\/\/(success|name_error|refused)$/i.test(server)) continue;
        const parts = server.split('#');
        const [rawOutbound, ...parameters] = parts[1]?.split('&') || [];
        let outbound = rawOutbound;
        if (rawOutbound) {
          try {
            outbound = decodeURIComponent(rawOutbound);
          } catch {
            throw new Error(`严格DNS校验：脚本生成的 ${field} 含不受支持或明文 DNS；严格模式不会降级。`);
          }
        }
        if (
          parts.length > 2 ||
          !/^(https|tls|quic):\/\/[^\s#@]+$/i.test(parts[0]) ||
          /skip-cert-verify|@/i.test(server) ||
          (parts.length === 2 && !validOutbounds.has(outbound)) ||
          parameters.some((parameter) => !/^name-cert-verify=[a-z0-9.-]+$/i.test(parameter))
        )
          throw new Error(`严格DNS校验：脚本生成的 ${field} 含不受支持或明文 DNS；严格模式不会降级。`);
      }
    };
    for (const field of ['default-nameserver', 'proxy-server-nameserver', 'nameserver', 'direct-nameserver'])
      encrypted(config.dns[field] || [], field);
    for (const field of ['nameserver-policy', 'proxy-server-nameserver-policy'])
      for (const [domain, server] of Object.entries(config.dns[field] || {})) encrypted(server, `${field}.${domain}`);
    // 没有 fallback / system / 明文启动 DNS；直连解析遵守 Apple/AI 的专属 policy。
    delete config.dns.fallback;
    delete config.dns['fallback-filter'];
  }
}

function cleanupUnusedRuleProviders(config) {
  // 规则依赖按实际引用保留；DNS 使用的规则集也必须保留（不能只扫描 rules）。
  const references = collectRuleSetReferences([config.rules, config.dns]);
  const pending = [...references];
  while (pending.length) {
    const provider = config['rule-providers'][pending.pop()];
    if (provider?.type !== 'inline') continue;
    for (const dependency of collectRuleSetReferences(provider.payload)) {
      if (references.has(dependency)) continue;
      references.add(dependency);
      pending.push(dependency);
    }
  }
  for (const key of Object.keys(config['rule-providers'])) {
    if (!references.has(key)) delete config['rule-providers'][key];
  }
}

function finalizeMyProxyRules(config) {
  const options = ruleOptionsEnable;
  applyRuntimeConfigOptions(config, options);
  prioritizePreferredGroups(config);
  const appleRules = applyAppleRouting(config, options);
  applyDnsPolicies(config, options, appleRules);
  validateStrictDnsSettings(config, options);
  cleanupUnusedRuleProviders(config);
  return config;
}

const ruleSetRouteReference = /\bRULE-SET\s*,\s*([A-Za-z0-9_!@.-]+)/gi;
const ruleSetDnsReference = /\brule-set:([A-Za-z0-9_!@.-]+(?:,[A-Za-z0-9_!@.-]+)*)/gi;

/** Collect provider references from rules and DNS without serializing their full structures. */
function collectRuleSetReferences(value, references = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(ruleSetRouteReference)) references.add(match[1]);
    for (const match of value.matchAll(ruleSetDnsReference))
      for (const name of match[1].split(',')) references.add(name);
    return references;
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectRuleSetReferences(entry, references);
    return references;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      collectRuleSetReferences(key, references);
      collectRuleSetReferences(entry, references);
    }
  }
  return references;
}
