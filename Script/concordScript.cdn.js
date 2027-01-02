/**
 * myProxyRules Concord 配置全量覆写脚本
 * 项目地址：dgn0md/myProxyRules
 * 来源：最初基于 AIsouler/MyClash（commit 4861619be366c7bacabfed6d581bb8c450de1ca1），现由本项目独立维护。
 * 许可：MIT License；Copyright (c) 2026 dgn0md、AIsouler。
 *
 * 最新 Raw SHA-256：33b5fb8a4b77976acbf20ed1430df8d1603ad06996aff68f0923fba9d1a92cda
 * Raw 脚本：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/concordScript.js
 * CDN 脚本：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/concordScript.cdn.js
 *
 * 缓存 CDN SHA-256：33c4d94a0cfc9a2bb9c86a663c55358b7c3cb1e8372945931ddfbbfefd043d33
 */

// --- 客户端选项和节点设置 ---

const appleLocationGroup = 'Apple Location';
const siriGroup = 'Siri AI';
const appleProxyGroup = 'Apple Services';
const directBulkGroup = 'Direct Bulk';
const proxyBulkGroup = 'Proxy Bulk';
const authStunGroup = 'Auth/STUN';
const financeKycGroup = 'Finance/KYC';
const autoGroup = 'Auto (ex CN,HK)';
const proxyAutoGroup = 'Proxy-Auto';
const usGroup = '🇺🇸 United States';
const hkGroup = '🇭🇰 Hong Kong';

/**
 * 自定义布尔开关。键名供静态 YAML 与构建工具使用，行尾说明随 YAML 一起生成。
 */
const ruleOptionsEnable = {
  // 基础策略组
  Manual: true, // 生成 Manual，候选含全部保留节点
  'Auto (ex CN,HK)': true, // 生成排除大陆与香港节点的测速组，并作为 Proxy 和默认 DoH 的首选出口

  // 服务路由与对应的策略组
  'Google FCM': true, // Firebase Cloud Messaging，默认优先 Proxy-Auto，指定集合使用国内 DoH
  YouTube: true, // YouTube 专用集合先于通用 Google 集合
  Google: true, // Google 服务与 STUN，优先使用美国地区组
  AI: true, // 海外 AI 服务，优先使用美国地区组，保留 OpenAI IP 代理兜底
  'Auth/STUN': true, // 共享登录鉴权、人机验证与非 Google STUN，默认优先美国地区组（Chain Proxy 开启时默认 Chain Exit），不含 Direct
  GitHub: true, // GitHub 与关联 CDN
  Microsoft: true, // Microsoft 服务，默认优先 Auto (ex CN,HK)，指定集合使用国内 DoH
  Telegram: true, // Telegram 域名及 CDN，关闭组后保留 IP 代理兜底
  'Game Services': true, // 海外游戏平台和服务集合，可选 Direct，下载数据面另有独立组
  TikTok: true, // TikTok 与补充域名，优先使用美国地区组
  'X (Twitter)': true, // X / Twitter 域名及 CDN，关闭组后保留 IP 代理兜底
  Meta: true, // Meta 服务与关联 CDN，优先使用美国地区组
  Line: true, // Line 服务域名和关联 CDN
  Netflix: true, // Netflix 域名及 CDN，其专用 IP 规则随组启停
  Emby: true, // Emby 媒体服务及自维护补充集合，可选 Direct
  PikPak: true, // PikPak 服务与关联 CDN，可选 Direct，限定下载域另有独立组
  'BT/PT': true, // BT/PT Tracker 与公开 Tracker 集合，可选 Direct
  Spotify: true, // Spotify 服务及 CDN，可选 Direct，其专用 IP 规则随组启停
  Crypto: true, // 交易平台、地区 API 与关联 CDN，优先使用日本地区组
  'Finance/KYC': true, // 美区支付跨境（含原 PayPal）、美区银行券商、信用局与 KYC 身份核验，排除 .cn，默认优先美国地区组（Chain Proxy 开启时默认 Chain Exit），不含 Direct
  Patreon: true, // Patreon 服务与关联 CDN，默认优先 Auto (ex CN,HK)
  EHentai: true, // E-Hentai 服务和关联 CDN，优先美国地区组，可选 Direct
  AdBlock: true, // 生成广告和 HTTPDNS 拦截组，首项为 REJECT

  // Apple 服务与独立大流量组
  'Apple Location': true, // Apple CoreLocation 定位（gs-loc/cl*/iphone-ld 及相关 CDN CNAME），默认优先美国地区组，可选 Direct/REJECT（切 REJECT 时 Apple Maps 瓦片与资源将受影响）
  'Apple Intelligence': true, // PCC、Apple Intelligence、Siri、地区检测及部分共享端点，默认优先美国地区组（缺美国回退 Auto (ex CN,HK) → Proxy-Auto）
  'Apple Services': true, // Apple Services 精确/动态集合、通用 Apple 兜底与 Apple IP，默认美国并可选直连
  'Direct Bulk': true, // 统一大流量直连组（Apple/Microsoft/Games/PikPak 下载数据面与已确认的 MCC IP），默认直连
  'Proxy Bulk': true, // 海外非控制面大流量媒体/下载 CDN 组，默认优先 Proxy-Auto

  // DNS、直连与网络行为
  'Strict DNS Check': true, // 校验脚本生成的加密 DNS；不从机场配置继承 DNS
  'Direct Domestic Services': true, // 启用国内前置直连、geolocation-cn 与 domestic_cn（cn 排除出海域与非大陆域）路由，domestic_cn 的 DNS policy 同步启停
  TUN: true, // 接管 DNS 所必需；关闭仅适合上级路由器已经接管 DNS 的环境
  'Domain Sniffing': true, // 从 HTTP/TLS/QUIC 补充缺失域名，避免纯 IP 入站误走服务 IP 规则
  IPv6: true, // DNS AAAA 与全局 IPv6 同步；关闭后不返回 AAAA
  'Allow LAN': false, // 是否将显式配置的混合端口（mixed-port）暴露给局域网
  'Block PCDN': true, // 将 Bilibili PCDN hosts 加入黑洞规则

  // 节点分类、筛选与策略组展示
  'Region Auto Groups': true, // 是否生成地区自动选择策略组
  'Hide Manual Region Groups': false, // 隐藏节点分类手选组与 Direct
  'Rate Node Groups': true, // 是否生成低倍率/高倍率策略组
  'Residential Node Group': true, // 是否生成家宽（住宅/原生 IP）节点策略组
  'All Nodes in Service Groups': false, // 给所有服务组追加全部保留节点
  'Filter Low Rate': false, // 是否过滤低倍率节点
  'Filter High Rate': false, // 是否过滤高倍率节点
  'Filter Info Nodes': true, // 过滤公告和信息节点，保留名称正常的未分类节点

  // UDP/443 与节点连接设置
  'Block Proxy QUIC': false, // 开启时提前拒绝代理 UDP/443。关闭时交由代理出口处理，出口不支持时拒绝
  'Prefer IPv4 Nodes': false, // 是否将订阅节点统一为 IPv4 优先（与“Prefer IPv6 Nodes”同时开启时不生效）
  'Prefer IPv6 Nodes': false, // 是否将订阅节点统一为 IPv6 优先（与“Prefer IPv4 Nodes”同时开启时不生效）
  'Chain Proxy': false, // 是否启用链式代理（自定义节点作为落地节点，经“Chain Relay”策略组中转）
};

// 共用的路由锚点。专用域名在地理兜底之前匹配，IP 规则只在 no-resolve 模式下兜底。
const domesticPrefixRules = [
  'RULE-SET,synology,Direct',
  'RULE-SET,nvidia_cn,Direct',
  'RULE-SET,microsoft_cn,Direct',
  'RULE-SET,domestic_custom_domains,Direct',
  'RULE-SET,domestic_media_custom,Direct',
];
const cnDomainRule = 'RULE-SET,geolocation-cn,Direct';

// 此处添加自定义节点，填入下方[]内（可选，留空则不生成“Custom Nodes”策略组）
// 自定义节点不参与节点过滤与 hosts 改写；与订阅节点（标准化后）重名时自动添加“Custom-”前缀
// 示例：
// const customNodes = [
//   {
//     name: 'Custom-Japan-01',
//     type: 'vmess',
//     server: '198.51.100.10',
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
const customNodes = [];

// 链式代理启用时，自定义节点的 dialer-proxy 引用目标
const dialerProxyName = 'Chain Relay';

// 可选：指定 Chain Relay 候选节点白名单（节点名数组；留空时使用默认自动组与地区组）
const chainRelayNodes = [];

// 可选：指定策略组默认出口覆盖（例如 { AI: '🇯🇵 Japan', YouTube: '🇸🇬 Singapore' }）
const groupDefaults = {};

// 可选：smart 组（Concord / Stash 5.1+）节点权重，中性语义：priority > 1 优先，0 < priority < 1 降权
// 默认留空数组（不输出 policy-priority）；pattern 须为合法正则且不含 ':' / ';' / 换行或环视语法
// Concord 直接使用 priority（delay / factor），Stash 自动换算为 1 / priority（越小越优先）
// 示例：[{ pattern: '高倍|Premium', priority: 1.3 }, { pattern: '低倍|免费', priority: 0.6 }]
const smartPolicyPriority = [];

// 识别公告、面板和网址。该过滤优先于地区识别，避免带国家名的公告行进入地区组。
// 保持为 Mihomo Go regexp 兼容语法（不使用 lookaround 或非捕获组）。
const announcementFilter =
  /(官网|官方网站|官网地址|网址|网站|订阅地址|面板|panel|公告|宣传|延迟\s*≠\s*速度|无脑选|剩余流量|已用流量|套餐到期|到期时间|过期时间|距离下次重置|下次重置|流量重置|\b(traffic|expire|remaining)\s*[:：]|https?:\/\/\S+|www\.\S+|(^|[^A-Za-z0-9_-])([A-Za-z0-9-]+\.)+(com|net|org|io|me|cc|cn|co|info|biz|app|dev|xyz|top|vip|club|shop|site|online|cloud|pw|tk|ml|ga|cf|gq|gg|tv|im|la|ws|hk|tw|jp|sg|us|uk|de|fr|nl|ru|eu|asia|tech|link|live|fun|store|space|icu|cyou|work|zone|world|global|network|services|center|wiki|blog|news|page|one|run|plus|name|invalid|example|test)(\/\S*)?($|[^A-Za-z0-9._-])|(^|[^A-Za-z0-9_-])([A-Za-z0-9-]+\.)+[A-Za-z]{2,}\/\S+)/i;

const announcementKeywordRegex =
  /(官网|官方网站|官网地址|网址|网站|订阅地址|面板|panel|公告|宣传|延迟\s*≠\s*速度|无脑选|剩余流量|已用流量|套餐到期|到期时间|过期时间|距离下次重置|下次重置|流量重置|\b(traffic|expire|remaining)\s*[:：]|https?:\/\/\S+|www\.\S+)/i;
const announcementTlds = new Set([
  'com',
  'net',
  'org',
  'io',
  'me',
  'cc',
  'cn',
  'co',
  'info',
  'biz',
  'app',
  'dev',
  'xyz',
  'top',
  'vip',
  'club',
  'shop',
  'site',
  'online',
  'cloud',
  'pw',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'gg',
  'tv',
  'im',
  'la',
  'ws',
  'hk',
  'tw',
  'jp',
  'sg',
  'us',
  'uk',
  'de',
  'fr',
  'nl',
  'ru',
  'eu',
  'asia',
  'tech',
  'link',
  'live',
  'fun',
  'store',
  'space',
  'icu',
  'cyou',
  'work',
  'zone',
  'world',
  'global',
  'network',
  'services',
  'center',
  'wiki',
  'blog',
  'news',
  'page',
  'one',
  'run',
  'plus',
  'name',
  'invalid',
  'example',
  'test',
]);
// 短两字母国家码易与地区节点简写（如 HK.SG / Relay.hk / node.us）碰撞；仅在带路径时视为网址。
const ambiguousShortRegionTlds = new Set([
  'hk',
  'tw',
  'jp',
  'sg',
  'us',
  'uk',
  'de',
  'fr',
  'nl',
  'ru',
  'la',
  'io',
  'cc',
  'me',
  'tv',
  'ws',
  'im',
  'gg',
  'co',
  'cn',
]);

function isAnnouncementNode(text) {
  if (typeof text !== 'string' || !text) return false;
  if (announcementKeywordRegex.test(text)) return true;
  // 线性扫描避免 JS/QuickJS 中嵌套量词造成的 O(n^2) 回溯。
  const tokens = text.split(/[^A-Za-z0-9._\-/]+/);
  for (const raw of tokens) {
    if (!raw || !raw.includes('.')) continue;
    const slashIdx = raw.indexOf('/');
    const host = (slashIdx === -1 ? raw : raw.slice(0, slashIdx)).toLowerCase();
    const hasPath = slashIdx !== -1 && slashIdx < raw.length - 1;
    if (!host || host.startsWith('.') || host.endsWith('.') || host.includes('..')) continue;
    const parts = host.split('.');
    if (parts.length < 2) continue;
    if (parts.some((part) => !part || part.startsWith('_') || !/^[A-Za-z0-9-]+$/.test(part))) continue;
    const tld = parts[parts.length - 1];
    if (hasPath && /^[a-z]{2,}$/.test(tld)) {
      // 如 US.la/1 这种纯两字母地区缩写 + 数字路径不误判为公告链接
      if (
        parts.length === 2 &&
        parts[0].length <= 2 &&
        ambiguousShortRegionTlds.has(tld) &&
        /^\/\d+$/.test(raw.slice(slashIdx))
      ) {
        continue;
      }
      return true;
    }
    if (!announcementTlds.has(tld)) continue;
    if (parts.length === 2 && ambiguousShortRegionTlds.has(tld)) {
      // 单点两字母国家/常见简写域（如 HK.SG、node.us、Relay.hk、a.io）不误判为公告
      continue;
    }
    if (parts.length === 2 && tld === 'net' && /^[a-z]{2}$/.test(parts[0])) continue;
    return true;
  }
  return false;
}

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
function defineRegion(name, flag, nameRegex, icon = `${iconBaseUrl}common/Global.svg`, exactCodeRegex = null) {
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
  defineRegion(hkGroup, '🇭🇰', /香港|\b(HK|HKG)\b|hong\s*kong/i, `${iconBaseUrl}flag/Hong_Kong.svg`),
  defineRegion('🇯🇵 Japan', '🇯🇵', /日本|东京|大阪|京都|\b(JP|JPN)\b|japan/i, `${iconBaseUrl}flag/Japan.svg`),
  defineRegion(
    usGroup,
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
const autoExcludeRegex = /🇭🇰|香港|\b(HK|HKG)\b|hong\s*kong|🇨🇳|大陆|内地|\b(CN|CHN|PRC)\b|\bChina\b|\bMainland\b/i;

function isAutoExcludedName(name) {
  const cleaned = stripInvisible(name).replace(/\bchina[\s,_-]+taiwan\b|\btaiwan[\s,_-]+china\b/gi, 'Taiwan');
  return autoExcludeRegex.test(cleaned);
}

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

// 受限服务只按地区组名筛选候选。台湾组按自身名称保留，候选地区来自节点名称。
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
  };
}

function geoipProvider(source, localName = `${source}_ip`) {
  return {
    ...ruleProviderCommonIpcidr,
    url: `${ruleSetBaseUrl}geoip/${source}.mrs`,
    path: `./ruleset/${localName}.mrs`,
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

function inlineClassicalProvider(payload) {
  return {
    type: 'inline',
    format: 'text',
    behavior: 'classical',
    payload: [...payload],
  };
}

const heavyRuleProviderOffsetsSec = {
  cn: 600,
  'geolocation-!cn': 1200,
  'geolocation-cn': 1800,
  cn_ip: 2400,
  apple: 3000,
  'category-ads-all': 3600,
};

function staggerRuleProviderIntervals(providers) {
  const reserved = new Set(Object.values(heavyRuleProviderOffsetsSec));
  let nextMinute = 0;
  for (const [name, provider] of Object.entries(providers)) {
    if (!provider || provider.type !== 'http') continue;
    let offsetSec;
    if (Object.hasOwn(heavyRuleProviderOffsetsSec, name)) {
      offsetSec = heavyRuleProviderOffsetsSec[name];
    } else {
      while (reserved.has(nextMinute * 60)) nextMinute++;
      offsetSec = nextMinute++ * 60;
    }
    providers[name] = { ...provider, interval: 86400 + offsetSec };
  }
}

// 大陆通用域名动态差集：复用同源 bett-rules 的 cn（已包含 +.cn），
// 排除出海中国企业子集（category-cn-expat）与 geolocation-!cn，供路由与 DNS 复用。
function buildDomesticDirectRoutes(providers) {
  providers['category-cn-expat'] = geositeProvider('category-cn-expat');
  providers.domestic_cn = inlineClassicalProvider([
    'AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn))))',
  ]);
  return ['RULE-SET,domestic_cn,Direct'];
}

// 定义运营商 Wi-Fi Calling / ePDG 独立规则集
const wifiCallingProviders = {
  wificalling_us: repoRuleProvider('wificalling_us'),
  wificalling_hk: repoRuleProvider('wificalling_hk'),
};

// 定义基础 Rule Providers
const baseRuleProviders = {
  ...wifiCallingProviders,

  // --- 直连规则集 ---

  private: geositeProvider('private'),
  private_ip: geoipProvider('private'),
  synology: geositeProvider('synology'),
  nvidia_cn: geositeProvider('nvidia@cn'),
  microsoft_cn: geositeProvider('microsoft@cn'),
  domestic_custom_domains: repoRuleProvider('domestic_custom_domains'),
  domestic_media_custom: repoRuleProvider('domestic_media_custom'),
  'geolocation-cn': geositeProvider('geolocation-cn'),
  cn_ip: geoipProvider('cn'),

  // --- 代理规则集 ---

  'category-stun': geositeProvider('category-stun'),
  'geolocation-!cn': geositeProvider('geolocation-!cn'),

  // --- DNS 与协议保护 ---

  fakeip_filter: geositeProvider('fakeip-filter'),
  apple_siri_domains: repoRuleProvider('apple_siri_domains'),
  cn: geositeProvider('cn'),
};

const healthCheckExpectedStatus = 204;

// 策略组公共配置
const groupBaseOption = {
  timeout: 3000,
  url: 'https://cp.cloudflare.com/generate_204',
  'max-failed-times': 3,
  'empty-fallback': 'REJECT',
};

// select策略组通用配置
const selectBaseOption = {
  ...groupBaseOption,
  type: 'select',
};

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

const concordPolicyPriority = formatSmartPolicyPriority(smartPolicyPriority);

// smart策略组通用配置（Concord 原生支持，无需 LightGBM 参数）
const urlTestBaseOption = {
  ...groupBaseOption,
  type: 'smart',
  ...(concordPolicyPriority ? { 'policy-priority': concordPolicyPriority } : {}),
  'expected-status': healthCheckExpectedStatus,
  interval: 300,
  lazy: true,
  tolerance: 80,
  'exclude-type': 'DIRECT',
  icon: `${iconBaseUrl}common/Auto.svg`,
  hidden: true,
};

// --- 策略组目录 ---

// 基础组直接使用节点名。自动组以同一正则筛选展开订阅和静态 provider。
const baseGroupSpecs = [
  {
    name: 'Manual',
    members: 'nodes',
    icon: `${iconBaseUrl}common/Static.svg`,
  },
  {
    name: autoGroup,
    members: 'nodes',
    base: urlTestBaseOption,
    exclude: autoExcludeRegex,
    icon: `${iconBaseUrl}common/Auto.svg`,
  },
];

/** IP provider 默认随组启停，必须代理的集合在关闭该组时转给 Proxy。 */
function ipSet(source, fallback) {
  return { name: `${source}_ip`, provider: geoipProvider(source), fallback };
}

// 大流量规则先于对应服务的控制域。MCC 专用 IP 规则在私网 IP 之后单独匹配。
const bulkServiceSpecs = [
  {
    name: directBulkGroup,
    bulkProvider: 'direct_bulk',
    first: 'Direct',
    allowDirect: true,
    earlyDirectBulk: true,
    icon: `${iconBaseUrl}common/Download.svg`,
    mcc: repoIpRuleProvider('mcc_ip'),
  },
  {
    name: proxyBulkGroup,
    bulkProvider: 'proxy_bulk_cdn',
    first: proxyAutoGroup,
    fallbackFirsts: [autoGroup],
    allowDirect: false,
    icon: `${iconBaseUrl}common/Media.svg`,
  },
].map((spec) => ({
  ...spec,
  domains: { [spec.bulkProvider]: repoRuleProvider(spec.bulkProvider) },
}));

// 各组的域名 provider 按声明顺序匹配。AI 的补充域名需要优先于通用 Google 集合。
const serviceSpecs = [
  {
    name: 'Google FCM',
    first: proxyAutoGroup,
    fallbackFirsts: [autoGroup],
    allowDirect: true,
    localDns: true,
    domains: {
      googlefcm: geositeProvider('googlefcm'),
      // Firebase lists these exact Android device endpoints alongside mtalk.
      googlefcm_device: repoRuleProvider('googlefcm_device'),
    },
    icon: `${iconBaseUrl}common/FCM.svg`,
  },
  {
    name: 'YouTube',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: { youtube: geositeProvider('youtube') },
    icon: `${iconBaseUrl}common/YouTube.svg`,
  },
  {
    name: authStunGroup,
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    chainDefault: 'exit',
    allowDirect: false,
    domains: {
      // 共享鉴权/人机验证域先于 AI 与各业务组匹配；category-stun 仍留在 Google 之后以保持 Google STUN 归 Google。
      auth_custom: repoRuleProvider('auth_custom'),
    },
    icon: `${iconBaseUrl}common/Lock.svg`,
  },
  {
    name: 'AI',
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    chainDefault: 'exit',
    allowDirect: false,
    domains: {
      ai: geositeProvider('category-ai-!cn', 'ai'),
      // 补充 category-ai-!cn 尚未收录的海外 AI 域名及 Cloudflare/Azure/Google AI CDN CNAME 正则
      ai_custom: repoRuleProvider('ai_custom'),
    },
    icon: `${iconBaseUrl}common/ChatGPT.svg`,
    ip: ipSet('openai', 'Proxy'),
  },
  {
    name: 'Google',
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    chainDefault: 'exit',
    domains: {
      google: geositeProvider('google'),
    },
    icon: `${iconBaseUrl}common/Google.svg`,
    ip: ipSet('google', 'Proxy'),
  },
  {
    name: 'GitHub',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: {
      github: geositeProvider('github'),
      github_cdn_regex: repoRuleProvider('github_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/GitHub.svg`,
  },
  {
    name: 'Game Services',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    allowDirect: true,
    excludeCn: true,
    domains: {
      overseas_games: geositeProvider('category-games-!cn', 'overseas_games'),
      overseas_games_cdn_regex: repoRuleProvider('overseas_games_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Game.svg`,
  },
  {
    name: 'Microsoft',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    allowDirect: true,
    localDns: true,
    domains: {
      microsoft: geositeProvider('microsoft'),
      // Microsoft 365 Worldwide endpoints absent from the general Microsoft provider.
      microsoft_365: repoRuleProvider('microsoft_365'),
    },
    icon: `${iconBaseUrl}common/Microsoft.svg`,
    ip: ipSet('microsoft'),
  },
  {
    name: 'Telegram',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: {
      telegram: geositeProvider('telegram'),
      telegram_cdn_regex: repoRuleProvider('telegram_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Telegram.svg`,
    ip: ipSet('telegram', 'Proxy'),
  },
  {
    name: 'TikTok',
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    domains: {
      tiktok: geositeProvider('tiktok'),
      tiktok_custom: repoRuleProvider('tiktok_custom'),
    },
    icon: `${iconBaseUrl}common/TikTok.svg`,
    ip: ipSet('tiktok', 'Proxy'),
  },
  {
    name: 'X (Twitter)',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: {
      twitter: geositeProvider('twitter'),
      twitter_cdn_regex: repoRuleProvider('twitter_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/X.svg`,
    ip: ipSet('twitter', 'Proxy'),
  },
  {
    name: 'Meta',
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    domains: {
      meta: geositeProvider('meta'),
      meta_cdn_regex: repoRuleProvider('meta_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Meta.svg`,
    ip: ipSet('facebook', 'Proxy'),
  },
  {
    name: 'Line',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: {
      line: geositeProvider('line'),
      line_cdn_regex: repoRuleProvider('line_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Line.svg`,
  },
  {
    name: 'Netflix',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: {
      netflix: geositeProvider('netflix'),
      netflix_cdn_regex: repoRuleProvider('netflix_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Netflix.svg`,
    ip: ipSet('netflix'),
  },
  {
    name: 'Emby',
    first: proxyAutoGroup,
    fallbackFirsts: [autoGroup],
    allowDirect: true,
    domains: {
      emby: geositeProvider('category-emby', 'emby'),
      emby_custom: repoRuleProvider('emby_custom'),
    },
    icon: `${iconBaseUrl}common/Emby.svg`,
  },
  {
    name: 'PikPak',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    allowDirect: true,
    domains: {
      pikpak: geositeProvider('pikpak'),
      pikpak_cdn_regex: repoRuleProvider('pikpak_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/PikPak.svg`,
  },
  {
    name: 'BT/PT',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    allowDirect: true,
    excludeCn: true,
    domains: {
      tracker: geositeProvider('tracker'),
      public_tracker: geositeProvider('category-public-tracker', 'public_tracker'),
    },
    icon: `${iconBaseUrl}common/QBittorrent.svg`,
  },
  {
    name: 'Spotify',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    allowDirect: true,
    domains: {
      spotify: geositeProvider('spotify'),
      spotify_cdn_regex: repoRuleProvider('spotify_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Spotify.svg`,
    ip: ipSet('spotify'),
  },
  {
    name: 'Crypto',
    first: '🇯🇵 Japan',
    fallbackFirsts: ['🇸🇬 Singapore', '🇹🇼 Taiwan', autoGroup, proxyAutoGroup],
    domains: {
      cryptocurrency: geositeProvider('category-cryptocurrency', 'cryptocurrency'),
      // Bybit 地区 API 端点与主流交易所 CDN CNAME 正则
      crypto_custom: repoRuleProvider('crypto_custom'),
    },
    icon: `${iconBaseUrl}common/Bitcoin.svg`,
  },
  {
    name: financeKycGroup,
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    chainDefault: 'exit',
    allowDirect: false,
    excludeCn: true,
    domains: {
      stripe: geositeProvider('stripe'),
      paypal: geositeProvider('paypal'),
      schwab: geositeProvider('schwab'),
      ibkr: geositeProvider('ibkr'),
      finance_kyc: repoRuleProvider('finance_kyc'),
      finance_kyc_cdn_regex: repoRuleProvider('finance_kyc_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Mastercard.svg`,
  },
  {
    name: 'Patreon',
    first: autoGroup,
    fallbackFirsts: [proxyAutoGroup],
    domains: {
      patreon: geositeProvider('patreon'),
      patreon_cdn_regex: repoRuleProvider('patreon_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/Patreon.svg`,
  },
  {
    name: 'EHentai',
    allowDirect: true,
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    domains: {
      ehentai: geositeProvider('ehentai'),
      ehentai_cdn_regex: repoRuleProvider('ehentai_cdn_regex'),
    },
    icon: `${iconBaseUrl}common/EHentai.svg`,
  },
  {
    name: 'AdBlock',
    members: 'block',
    domains: {
      'category-ads-all': geositeProvider('category-ads-all'),
      httpdns: geositeProvider('httpdns'),
    },
    icon: `${iconBaseUrl}common/AdBlock.svg`,
  },
];

const appleGeneralProviders = {
  apple: geositeProvider('apple'),
  apple_cdn_regex: repoRuleProvider('apple_cdn_regex'),
};
const appleIcon = `${iconBaseUrl}common/Apple.svg`;

// Apple 精确规则先于广告。通用 Apple 兜底放在服务组之后，由 Apple Services 或 Proxy 承接。
const appleSpecs = [
  {
    name: appleLocationGroup,
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    allowDirect: true,
    allowReject: true,
    chainDefault: 'exit',
    icon: `${iconBaseUrl}common/FindMy.svg`,
    earlyDomains: {
      apple_location: repoRuleProvider('apple_location'),
    },
    fakeIpExclusions: ['rule-set:apple_location'],
  },
  {
    name: siriGroup,
    option: 'Apple Intelligence',
    members: 'regions',
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    chainDefault: 'exit',
    icon: appleIcon,
    earlyDomains: {
      apple_siri_domains: baseRuleProviders.apple_siri_domains,
      // 国际 iCloud 共享内容进入 Siri 路由，大流量集合中的上传下载在前面匹配。
      apple_icloud_content: repoRuleProvider('apple_icloud_content'),
      apple_siri_regex: repoRuleProvider('apple_siri_regex'),
    },
    fakeIpExclusions: ['rule-set:apple_siri_regex'],
  },
  {
    name: appleProxyGroup,
    first: usGroup,
    fallbackFirsts: [autoGroup, proxyAutoGroup],
    allowDirect: true,
    icon: appleIcon,
    earlyDomains: {
      apple_proxy_custom: repoRuleProvider('apple_proxy_custom'),
      apple_tv: geositeProvider('apple-tvplus', 'apple_tv'),
      apple_media_regex: repoRuleProvider('apple_media_regex'),
    },
    ip: ipSet('apple', 'Proxy'),
  },
];

const groupSpecs = [...baseGroupSpecs, ...bulkServiceSpecs, ...serviceSpecs, ...appleSpecs];
const bulkSpecs = bulkServiceSpecs.filter(({ bulkProvider }) => bulkProvider);
const optionKey = ({ name, option }) => option ?? name;
const reservedProxyNames = new Set([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'COMPATIBLE',
  'GLOBAL',
  'Proxy',
  'Final',
  'Direct',
  'Custom Nodes',
  'Chain Exit',
  dialerProxyName,
  proxyAutoGroup,
  ...directProxyNames,
  ...groupSpecs.map(({ name }) => name),
  ...[...allRegionDefinitions.map(({ name }) => name), 'Other'].flatMap((name) => [name, `${name}-Auto`]),
]);

const displayOrder = [...baseGroupSpecs, ...bulkServiceSpecs, ...appleSpecs, ...serviceSpecs];

const displayOrderByName = new Map(displayOrder.map((spec) => [spec.name, spec]));

// --- 订阅节点分类、过滤与命名 ---

/**
 * 零宽/不可见字符：部分机场会在节点名中逐字符插入这类字符（如 H\u200BK），会打断地区、倍率等正则匹配。
 *
 * 保留会参与呈现的字符：
 * - U+200C / U+200D（ZWNJ / ZWJ）：参与连字与 emoji 组合，删掉会改变字形；
 * - U+FE00–U+FE0F 及 U+E0100–U+E01EF（变体选择符）：控制 emoji 呈现方式。
 * 仅在分类时移除正则列出的字符，原节点名仍用于名称标准化。
 */
const invisibleCharsRegex = /[\u00AD\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u115F\u1160\u3164\uFFA0]/g;

/**
 * 取节点名「可用于匹配」的形式：剥离零宽/不可见字符
 */
function stripInvisible(name) {
  return typeof name === 'string' ? name.replace(invisibleCharsRegex, '') : name;
}

/**
 * 节点匹配缓存，避免重复执行正则
 */
const flagRegex = /[\u{1F1E6}-\u{1F1FF}]{2}/u;
function classifyNode(proxyName, cache = new Map(), matchName) {
  if (cache.has(proxyName)) {
    return cache.get(proxyName);
  }

  const matchableName = matchName ?? stripInvisible(proxyName);
  const regions = [];
  const hasFlag = flagRegex.test(matchableName);
  const matchedByName = [];
  const matchedByExactCode = [];
  for (const region of regionDefinitions) {
    if (region.nameRegex.test(matchableName)) matchedByName.push(region);
    else if (region.exactCodeRegex?.test(matchableName)) matchedByExactCode.push(region);
  }
  if (matchedByName.length) {
    regions.push(...matchedByName);
    if (!hasFlag) regions.push(...matchedByExactCode);
  } else if (hasFlag) {
    for (const region of regionDefinitions) if (matchableName.includes(region.flag)) regions.push(region);
    if (!regions.length) regions.push(...matchedByExactCode);
  } else {
    regions.push(...matchedByExactCode);
  }
  for (const region of rateRegionDefinitions) if (region.regex.test(matchableName)) regions.push(region);
  for (const region of homeRegionDefinitions) if (region.regex.test(matchableName)) regions.push(region);
  cache.set(proxyName, regions);

  return regions;
}

/**
 * 标准化节点名称：补全地区国旗、折叠多余空格，并预缓存匹配结果
 */
function normalizeNode(proxy, cache = new Map(), matchName) {
  const originalName = proxy.name;

  const flag = (matchName ?? originalName).match(flagRegex)?.[0];

  const nameWithoutFlag = (flag ? originalName.replace(flag, '') : originalName).replace(/\s+/g, ' ').trim();

  const matchedRegions = classifyNode(originalName, cache, matchName);

  const regionFlag = matchedRegions.find((region) => region.flag)?.flag || flag;

  const normalizedName = regionFlag ? `${regionFlag} ${nameWithoutFlag}` : nameWithoutFlag;

  if (normalizedName !== originalName) {
    cache.set(normalizedName, matchedRegions);
  }

  return normalizedName === originalName ? proxy : { ...proxy, name: normalizedName };
}

/** VMess 的 cipher 在 Mihomo 和 Concord 中均为必填；不规范订阅省略时按通用默认值 auto 补齐。 */
function ensureVmessCipher(proxy) {
  if (proxy?.type?.toLowerCase() !== 'vmess') return proxy;
  if (typeof proxy.cipher === 'string' && proxy.cipher.trim()) return proxy;
  return { ...proxy, cipher: 'auto' };
}

/**
 * 用标准化后的节点名保留中继引用，已过滤或不存在的中继由节点直接连接。
 */
function repairDialer(proxy, renameMap, liveNames) {
  const target = proxy['dialer-proxy'];
  if (!target) return proxy;

  if (renameMap.has(target)) {
    return { ...proxy, 'dialer-proxy': renameMap.get(target) };
  }

  if (liveNames.has(target)) {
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
function nodeIpPreference(options) {
  const ipv4 = options['Prefer IPv4 Nodes'];
  const ipv6 = options['Prefer IPv6 Nodes'];
  if (ipv4 && !ipv6) return 'ipv4-prefer';
  if (ipv6 && !ipv4) return 'ipv6-prefer';
  return null;
}

/**
 * 按订阅原顺序保留首个同名节点。节点名全部确定后，再修复 dialer-proxy 引用。
 */
function prepareNodes(subscription, classificationCache = new Map()) {
  const filterLowRateProxiesEnabled = ruleOptionsEnable['Filter Low Rate'];
  const filterHighRateProxiesEnabled = ruleOptionsEnable['Filter High Rate'];
  const filterNonRegionProxiesEnabled = ruleOptionsEnable['Filter Info Nodes'];

  const lowRateRegex = filterLowRateProxiesEnabled
    ? rateRegionDefinitions.find((r) => r.name === lowRateRegionName)?.regex
    : null;
  const highRateRegex = filterHighRateProxiesEnabled
    ? rateRegionDefinitions.find((r) => r.name === highRateRegionName)?.regex
    : null;

  const originalProxies = Array.isArray(subscription?.proxies) ? subscription.proxies : [];
  const renameMap = new Map();
  const canonicalNames = new Map();
  const normalizedProxies = [];
  const uniqueNames = new Set();

  for (const rawProxy of originalProxies) {
    if (typeof rawProxy?.name !== 'string' || !rawProxy.name.trim() || typeof rawProxy.type !== 'string') continue;
    const type = rawProxy.type.toLowerCase();
    if (!type || type === 'dns' || type === 'direct' || type === 'reject' || type === 'rematch') continue;

    const matchableName = stripInvisible(rawProxy.__classificationName || rawProxy.name);
    if (lowRateRegex?.test(matchableName) || highRateRegex?.test(matchableName)) continue;

    if (filterNonRegionProxiesEnabled) {
      if (isAnnouncementNode(matchableName)) continue;
      const isRegionProxy = classifyNode(rawProxy.name, classificationCache, matchableName).some((region) =>
        countryRegionSet.has(region),
      );
      if (!isRegionProxy && excludeFilter.test(matchableName)) continue;
    }

    const untrustedKeys =
      type === 'wireguard'
        ? ['__classificationName', 'interface-name', 'routing-mark', 'dns', 'remote-dns-resolve']
        : ['__classificationName', 'interface-name', 'routing-mark'];
    let sanitizedRaw = rawProxy;
    if (untrustedKeys.some((key) => Object.hasOwn(rawProxy, key))) {
      sanitizedRaw = { ...rawProxy };
      for (const key of untrustedKeys) delete sanitizedRaw[key];
    }
    const normalized = normalizeNode(ensureVmessCipher(sanitizedRaw), classificationCache, matchableName);
    let name = canonicalNames.get(normalized.name);
    if (name === undefined) {
      name = normalized.name;
      while (reservedProxyNames.has(name) || uniqueNames.has(name)) name += ' Node';
      canonicalNames.set(normalized.name, name);
      uniqueNames.add(name);
      if (name !== normalized.name) classificationCache.set(name, classifyNode(normalized.name, classificationCache));
      normalizedProxies.push(name === normalized.name ? normalized : { ...normalized, name });
    }
    if (name !== rawProxy.name) renameMap.set(rawProxy.name, name);
  }

  const filteredProxies = normalizedProxies.map((proxy) => repairDialer(proxy, renameMap, uniqueNames));

  if (!filteredProxies.length) {
    throw new Error('配置文件中未找到任何代理节点，请使用机场提供的配置文件进行覆写');
  }

  assertNoDialerCycle(filteredProxies, '订阅节点的 dialer-proxy 存在循环');

  const ipVersionPreference = nodeIpPreference(ruleOptionsEnable);
  if (ipVersionPreference) {
    return filteredProxies.map((proxy) =>
      proxy['ip-version'] === ipVersionPreference ? proxy : { ...proxy, 'ip-version': ipVersionPreference },
    );
  }

  return filteredProxies;
}

// --- 地区、倍率与家宽组 ---

/**
 * 国家/地区组优先测速组，倍率和家宽组优先显示实际节点。
 */
function regionGroupEntries(name, icon, proxies) {
  const generateRegionAutoSelectEnabled = ruleOptionsEnable['Region Auto Groups'];
  const hideManualSelectGroupEnabled = ruleOptionsEnable['Hide Manual Region Groups'];

  if (generateRegionAutoSelectEnabled && proxies.length > 1) {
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
function buildRegionGroups(filteredProxies, customProxies, classificationCache = new Map()) {
  const generateRateGroupEnabled = ruleOptionsEnable['Rate Node Groups'];
  const generateHomeGroupEnabled = ruleOptionsEnable['Residential Node Group'];

  const membersByRegion = Object.fromEntries(allRegionDefinitions.map(({ name }) => [name, []]));
  const otherProxies = [];

  const addProxy = (proxy) => {
    const matchedRegions = classifyNode(proxy.name, classificationCache);
    const isRegionProxy = matchedRegions.some((region) => countryRegionSet.has(region));

    for (const region of matchedRegions) {
      membersByRegion[region.name].push(proxy.name);
    }

    if (!isRegionProxy) {
      otherProxies.push(proxy.name);
    }
  };
  for (const proxy of filteredProxies) addProxy(proxy);
  for (const proxy of customProxies) addProxy(proxy);

  const regionGroups = allRegionDefinitions
    .filter(
      (r) =>
        membersByRegion[r.name].length > 0 &&
        (generateRateGroupEnabled || !rateRegionSet.has(r)) &&
        (generateHomeGroupEnabled || !homeRegionSet.has(r)),
    )
    .flatMap((r) => regionGroupEntries(r.name, r.icon, membersByRegion[r.name]));

  if (otherProxies.length > 0) {
    regionGroups.push(...regionGroupEntries('Other', `${iconBaseUrl}common/Global.svg`, otherProxies));
  }

  return regionGroups;
}

// --- 自定义节点与落地组 ---

function assertNoDialerCycle(proxies, messagePrefix) {
  const relays = new Map();
  for (const proxy of proxies) {
    if (proxy?.['dialer-proxy']) relays.set(proxy.name, proxy['dialer-proxy']);
  }
  for (const name of relays.keys()) {
    let current = name;
    const chain = new Set();
    while (relays.has(current)) {
      if (chain.has(current)) throw new Error(`${messagePrefix}：${current}`);
      chain.add(current);
      current = relays.get(current);
    }
    for (const visited of chain) relays.delete(visited);
  }
}

/**
 * 用 Custom- 前缀消解自定义节点与订阅节点或其他自定义节点的重名。
 * 仅订阅节点会执行过滤和 hosts 改写；开启链式代理时，自定义节点固定作为落地。
 */
function buildCustomGroup(filteredProxies, nodes = customNodes, classificationCache = new Map()) {
  const chainEnabled = ruleOptionsEnable['Chain Proxy'];

  if (!Array.isArray(nodes)) {
    throw new Error('customNodes 必须是节点数组');
  }

  if (!nodes.length) {
    if (chainEnabled) {
      throw new Error('启用失败，请在脚本中添加自定义节点后尝试');
    }
    return { customProxies: [], customGroup: null };
  }

  const usedNames = new Set([...reservedProxyNames, ...filteredProxies.map(({ name }) => name)]);
  const customPrefix = 'Custom-';
  const customProxies = [];

  for (let i = 0; i < nodes.length; i++) {
    const proxy = nodes[i];
    if (!proxy || typeof proxy !== 'object' || Array.isArray(proxy)) {
      throw new Error(`customNodes[${i}] 必须是节点对象`);
    }
    if (typeof proxy.name !== 'string' || !proxy.name.trim()) {
      throw new Error(`customNodes[${i}] 缺少有效的 name`);
    }
    if (typeof proxy.type !== 'string' || !proxy.type.trim()) {
      throw new Error(`customNodes[${i}] 缺少有效的 type`);
    }
    const normalized = normalizeNode(ensureVmessCipher(proxy), classificationCache);
    let name = normalized.name;
    if (usedNames.has(name)) {
      const flag = name.match(flagRegex)?.[0];
      let body = (flag ? name.replace(flag, '') : name).trim();
      while (usedNames.has(name)) {
        body = `${customPrefix}${body}`;
        name = flag ? `${flag} ${body}` : body;
      }
      classificationCache.set(name, classifyNode(normalized.name, classificationCache));
    }
    usedNames.add(name);

    let customProxy = name === normalized.name ? normalized : { ...normalized, name };
    if (chainEnabled && customProxy['dialer-proxy'] !== dialerProxyName) {
      customProxy = { ...customProxy, 'dialer-proxy': dialerProxyName };
    }
    customProxies.push(customProxy);
  }

  if (!chainEnabled) {
    assertNoDialerCycle(customProxies, '自定义节点的 dialer-proxy 存在循环');
  }

  const customGroup = {
    ...selectBaseOption,
    name: chainEnabled ? 'Chain Exit' : 'Custom Nodes',
    proxies: customProxies.map(({ name }) => name),
    icon: `${iconBaseUrl}common/Server.svg`,
  };

  return {
    customProxies,
    customGroup,
  };
}

// --- 地址校验与默认出口校检 ---

function isValidIpv4(value) {
  if (typeof value !== 'string') return false;
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
}

function isValidIpv6(value) {
  if (typeof value !== 'string' || !value.includes(':') || /[^0-9a-fA-F:]/.test(value)) return false;
  const doubleColons = value.split('::');
  if (doubleColons.length > 2) return false;
  if (doubleColons.length === 2) {
    const left = doubleColons[0] ? doubleColons[0].split(':') : [];
    const right = doubleColons[1] ? doubleColons[1].split(':') : [];
    if (left.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g)) || right.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) {
      return false;
    }
    return left.length + right.length < 8;
  }
  const groups = value.split(':');
  return groups.length === 8 && groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g));
}

function validateGroupDefaults(defaults, options, customGroupName = null, customExitNames = []) {
  if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults)) {
    throw new Error('groupDefaults 必须为策略组到默认出口的对象');
  }
  const autoOptions = [proxyAutoGroup, ...(options[autoGroup] ? [autoGroup] : [])];
  const allRegions = [
    ...regionDefinitions.map((r) => r.name),
    ...(options['Rate Node Groups'] ? rateRegionDefinitions.map((r) => r.name) : []),
    ...(options['Residential Node Group'] ? homeRegionDefinitions.map((r) => r.name) : []),
    'Other',
  ];

  for (const [name, selected] of Object.entries(defaults)) {
    const spec = displayOrderByName.get(name);
    if (!spec || spec.members === 'nodes' || spec.members === 'block') {
      throw new Error(`不支持设置默认出口的策略组：${name}`);
    }
    const allowed = [
      ...autoOptions,
      ...(options.Manual ? ['Manual'] : []),
      ...(customGroupName ? [customGroupName] : []),
      ...customExitNames,
      ...allRegions,
      ...(spec.allowDirect ? ['Direct'] : []),
      ...(spec.allowReject ? ['REJECT'] : []),
    ];
    if (typeof selected !== 'string' || !allowed.includes(selected)) {
      throw new Error(`策略组 ${name} 不允许默认出口 ${selected}`);
    }
  }
}

// --- 服务规则和策略组 ---

const ruleSetRoutes = (providers, target) => Object.keys(providers ?? {}).map((key) => `RULE-SET,${key},${target}`);

/** 从启用的策略组收集规则。关闭组保留的 IP 兜底先于启用组的 IP 规则。 */
function collectServiceRules(active) {
  const providers = { ...baseRuleProviders };
  const blockRules = [];
  const earlyBulkRules = [];
  const bulkRules = [];
  const serviceRules = [];
  const appleIp = [];
  const mccIp = [];
  const serviceIp = [];
  const enabled = new Set(active);

  function addIp({ earlyDomains, ip }, target) {
    providers[ip.name] = ip.provider;
    (earlyDomains ? appleIp : serviceIp).push(`RULE-SET,${ip.name},${target},no-resolve`);
  }

  for (const spec of groupSpecs) {
    if (!enabled.has(spec) && spec.ip?.fallback) addIp(spec, spec.ip.fallback);
  }

  for (const spec of active) {
    const { name, domains, ip, mcc, bulkProvider, earlyDirectBulk, members, earlyDomains, excludeCn } = spec;
    Object.assign(providers, domains);
    if (mcc) {
      providers.mcc_ip = mcc;
      mccIp.push(`AND,((NETWORK,TCP),(DST-PORT,80),(RULE-SET,mcc_ip,no-resolve),(NOT,((DOMAIN-REGEX,.+)))),${name}`);
    }
    if (ip) addIp(spec, name);
    // Apple 精确域名在 buildAppleRoutes 注册，其余规则直接进入最终优先级。
    if (earlyDomains) continue;
    const bucket = earlyDirectBulk
      ? earlyBulkRules
      : bulkProvider
        ? bulkRules
        : members === 'block'
          ? blockRules
          : serviceRules;
    if (excludeCn) {
      for (const [key, provider] of Object.entries(domains ?? {})) {
        if (provider?.behavior === 'domain') {
          const nonCnKey = `${key}_noncn`;
          providers[nonCnKey] = inlineClassicalProvider([`AND,((RULE-SET,${key}),(NOT,((DOMAIN-SUFFIX,cn))))`]);
          bucket.push(`RULE-SET,${nonCnKey},${name}`);
        } else {
          bucket.push(`RULE-SET,${key},${name}`);
        }
      }
    } else {
      bucket.push(...ruleSetRoutes(domains, name));
    }
  }

  return { providers, blockRules, earlyBulkRules, bulkRules, serviceRules, appleIp, mccIp, serviceIp };
}

/** 首项是初次加载的默认选择。支持按优先级数组回退，全部缺失时保留原顺序。 */
function preferFirst(members, first) {
  const list = Array.isArray(first) ? first : [first];
  const target = list.find((name) => name && members.includes(name));
  return target ? [target, ...members.filter((name) => name !== target)] : members;
}

function matchChainRelayCandidates(candidates, requested) {
  if (!Array.isArray(requested) || !requested.length) return [];
  const normalized = [];
  const reqSeen = new Set();
  for (const item of requested) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed && !reqSeen.has(trimmed)) {
      reqSeen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  if (!normalized.length) return [];
  const stripSuffix = (name) => {
    const idx = name.lastIndexOf(' · ');
    return idx !== -1 ? name.slice(0, idx).trim() : name;
  };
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
    const cleaned = stripInvisible(tag);
    if (!byClean.has(cleaned)) byClean.set(cleaned, tag);
    if (singleSource) {
      const base = stripSuffix(cleaned);
      if (!byBase.has(base)) byBase.set(base, tag);
    }
  }
  const matched = [];
  const seen = new Set();
  for (const req of normalized) {
    const reqClean = stripInvisible(req);
    const found =
      byExact.get(req) || byClean.get(reqClean) || (singleSource ? byBase.get(stripSuffix(reqClean)) : null);
    if (found && !seen.has(found)) {
      seen.add(found);
      matched.push(found);
    }
  }
  return matched;
}

/**
 * 组装服务选择器与 GLOBAL；所有服务组首位默认提供 Proxy-Auto 与 Auto (ex CN,HK)，并展示全部地区组。
 */
function buildPolicyGroups(filteredProxies, regionGroups, customGroup, active, options, defaults = groupDefaults) {
  const includeNodes = options['All Nodes in Service Groups'];
  const chainEnabled = options['Chain Proxy'];
  const hideManual = options['Hide Manual Region Groups'];

  const policyGroups = [];

  const customProxyNames = customGroup?.proxies || [];
  const subscriptionNames = filteredProxies.map((p) => p.name);
  const allNodeNames = [...subscriptionNames, ...customProxyNames];
  const selectGroupNames = regionGroups.filter((g) => g.type === 'select').map((g) => g.name);
  const baseGroupNames = active.filter((spec) => spec.members === 'nodes').map(({ name }) => name);
  const customGroupNames = customGroup ? [customGroup.name] : [];

  const hasAutoGroup = baseGroupNames.includes(autoGroup);
  const autoOptions = [proxyAutoGroup, ...(hasAutoGroup ? [autoGroup] : [])];
  const chainActive = chainEnabled && customGroup;
  const customExitMembers =
    chainActive && customProxyNames.length > 1 ? [customGroup.name, ...customProxyNames] : customGroupNames;
  const proxyAutoEntry = {
    ...urlTestBaseOption,
    name: proxyAutoGroup,
    proxies: subscriptionNames,
  };

  const hasCustomRelay = chainActive && Array.isArray(chainRelayNodes) && chainRelayNodes.length > 0;
  const relayCandidates = hasCustomRelay ? matchChainRelayCandidates(subscriptionNames, chainRelayNodes) : [];
  const chainRelayAutoName = `${dialerProxyName}-Auto`;
  const chainRelayAutoGroup =
    hasCustomRelay && relayCandidates.length > 1
      ? {
          ...urlTestBaseOption,
          name: chainRelayAutoName,
          proxies: relayCandidates,
        }
      : null;
  const chainGroup = chainActive
    ? {
        ...selectBaseOption,
        name: dialerProxyName,
        proxies: hasCustomRelay
          ? relayCandidates.length > 1
            ? [chainRelayAutoName, ...relayCandidates]
            : relayCandidates.length === 1
              ? [relayCandidates[0]]
              : ['REJECT']
          : [...autoOptions, ...selectGroupNames],
        icon: `${iconBaseUrl}common/Bypass.svg`,
      }
    : null;

  policyGroups.push({
    ...selectBaseOption,
    name: 'Proxy',
    proxies: preferFirst(
      [
        ...autoOptions,
        ...(chainActive ? customExitMembers : []),
        ...selectGroupNames,
        ...(!chainActive ? customGroupNames : []),
        ...baseGroupNames.filter((name) => name !== autoGroup),
      ],
      hasAutoGroup ? autoGroup : proxyAutoGroup,
    ),
    icon: `${iconBaseUrl}common/Proxy.svg`,
  });

  const serviceMembers = [
    ...autoOptions,
    ...(chainActive ? customExitMembers : []),
    ...selectGroupNames,
    ...(!chainActive ? customGroupNames : []),
    ...baseGroupNames.filter((name) => name !== autoGroup),
    ...(includeNodes ? allNodeNames : []),
  ];

  let autoAndChainPlaced = false;
  const placeAutoAndChainGroups = () => {
    if (autoAndChainPlaced) return;
    autoAndChainPlaced = true;
    if (chainGroup) {
      policyGroups.push(chainGroup, customGroup, ...(chainRelayAutoGroup ? [chainRelayAutoGroup] : []), proxyAutoEntry);
    } else policyGroups.push(proxyAutoEntry);
  };

  const activeSet = new Set(active);
  for (const {
    name,
    members,
    base = selectBaseOption,
    allowDirect,
    allowReject,
    exclude,
    first,
    fallbackFirsts,
    chainDefault,
    icon,
  } of displayOrder.filter((spec) => activeSet.has(spec))) {
    if (members !== 'nodes') placeAutoAndChainGroups();
    let candidates;
    if (members === 'nodes') {
      const pool = chainEnabled && name === autoGroup ? subscriptionNames : allNodeNames;
      candidates = pool.filter((node) => !exclude?.test(stripInvisible(node)));
    } else if (members === 'block') {
      candidates = ['REJECT', 'REJECT-DROP', 'PASS'];
    } else {
      candidates = [...serviceMembers, ...(allowDirect ? ['Direct'] : []), ...(allowReject ? ['REJECT'] : [])];
    }

    const defaultTarget = Object.hasOwn(defaults, name)
      ? defaults[name]
      : [
          ...(chainActive && chainDefault === 'exit' ? [customGroup.name] : []),
          ...(first ? [first] : []),
          ...(fallbackFirsts || []),
        ];
    policyGroups.push({
      ...base,
      name,
      icon,
      proxies: preferFirst(candidates, defaultTarget),
      ...(exclude && { 'exclude-filter': `(?i)(${exclude.source})` }),
    });
  }
  placeAutoAndChainGroups();

  policyGroups.push({
    ...selectBaseOption,
    name: 'Final',
    proxies: [
      'Proxy',
      'Direct',
      ...autoOptions,
      ...(chainActive ? customExitMembers : []),
      ...selectGroupNames,
      ...(!chainActive ? customGroupNames : []),
    ],
    icon: `${iconBaseUrl}common/Stack.svg`,
  });

  const directGroup = {
    ...selectBaseOption,
    name: 'Direct',
    proxies: [...directProxyNames],
    icon: `${iconBaseUrl}flag/China.svg`,
    hidden: hideManual,
  };

  const globalGroup = {
    ...selectBaseOption,
    name: 'GLOBAL',
    proxies: preferFirst(
      [
        ...policyGroups.map((g) => g.name),
        ...(!chainGroup ? customGroupNames : []),
        directGroup.name,
        ...regionGroups.map((g) => g.name),
      ],
      usGroup,
    ),
    icon: `${iconBaseUrl}common/Global.svg`,
  };

  return {
    globalGroup,
    policyGroups,
    chainGroup,
    directGroup,
  };
}

// --- 加密解析器和订阅 hosts 映射 ---

// 国内外 DNS 定义
// 国内 DNS 白名单与代理节点引导使用阿里和腾讯 DoH。普通默认查询使用 Cloudflare 和 Quad9 的 HTTPS/TCP DoH（默认不发送 ECS）。
// 节点域名必须在代理可用前解析，因此使用可直连的国内 DoH；不可达时失败，不降级为明文。
const domesticDns = ['https://dns.alidns.com/dns-query#DIRECT', 'https://doh.pub/dns-query#DIRECT'];
const foreignDns = ['https://cloudflare-dns.com/dns-query#Proxy', 'https://dns.quad9.net/dns-query#Proxy'];
// Mihomo 的 default-nameserver 要求 IP 字面量；以阿里和腾讯 IP DoH 端点启动解析并校验证书域名。
const bootstrapDns = [
  'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com',
  'https://1.12.12.12/dns-query#DIRECT&name-cert-verify=doh.pub',
];
function dnsForGroup(groupName) {
  if (/[&=#]/.test(groupName)) {
    throw new Error(`DNS 出口组名不能包含 &、= 或 #：${groupName}`);
  }
  return foreignDns.map((dns) => dns.replace('#Proxy', `#${groupName}`));
}

/**
 * hosts 匹配优先级：精确 > +. > . > *（同级按出现顺序）
 */
function hostRank(pattern) {
  if (pattern.startsWith('+.')) return 2;
  if (pattern.startsWith('.')) return 1;
  if (pattern.includes('*')) return 0;
  return 3;
}

/**
 * 预编译 hosts 条目，返回「域名 → 命中条目」的查找函数。
 * 精确 / `+.` / `.` 三类按模式建索引，通配模式按标签段数分桶比对；
 * 同类型命中时取 hosts 中靠前者，与「按优先级排序后线性查找」的结果保持一致。
 * 三类索引分别比较声明顺序，同一键只保留首个条目。
 */
function normalizeHostKey(value) {
  const lower = value.toLowerCase();
  if (lower.includes(':') || isValidIpv4(lower)) return lower;
  const trimmed = lower.replace(/\.+$/, '');
  return trimmed || lower;
}

function indexHosts(hostEntries) {
  const exact = new Map();
  const plus = new Map();
  const dot = new Map();
  const wildcardsByLength = new Map();

  hostEntries.forEach((entry, index) => {
    const pattern = normalizeHostKey(entry[0]);
    const level = hostRank(pattern);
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
 * 检测到回环映射（a: b、b: a）时显式抛错，避免输出无法解析的节点地址。
 */
function rewriteNodeHosts(proxies, hosts) {
  if (!hosts || typeof hosts !== 'object') return proxies;

  const hostEntries = Object.entries(hosts).filter(
    ([, value]) => (typeof value === 'string' && value.length > 0) || (Array.isArray(value) && value.length > 0),
  );

  if (hostEntries.length === 0) return proxies;

  const targetOf = (value) => {
    if (Array.isArray(value)) value = value.find((v) => typeof v === 'string' && v.length > 0);
    return typeof value === 'string' && value.length > 0 ? value : null;
  };

  const findHost = indexHosts(hostEntries);
  const resolveCache = new Map();
  const resolve = (server) => {
    const lowerServer = normalizeHostKey(server);
    if (resolveCache.has(lowerServer)) {
      const cached = resolveCache.get(lowerServer);
      return cached === null ? server : cached;
    }

    const seen = new Set();
    let current = lowerServer;
    let resolved = null;
    while (true) {
      if (seen.has(current)) {
        throw new Error(`订阅 hosts 存在循环映射：${server} -> ${current}`);
      }
      seen.add(current);
      const entry = findHost(current);
      const target = entry && targetOf(entry[1]);
      if (!target) break;
      resolved = target;
      current = normalizeHostKey(target);
    }
    resolveCache.set(lowerServer, resolved);
    return resolved === null ? server : resolved;
  };

  const tlsAlwaysTypes = new Set(['trojan', 'hysteria2', 'hysteria', 'tuic', 'anytls']);
  const servernameTypes = new Set(['vmess', 'vless']);
  return proxies.map((proxy) => {
    if (typeof proxy?.server !== 'string') return proxy;
    const originalServer = proxy.server;
    const server = resolve(originalServer);
    if (server === originalServer) return proxy;
    const updated = { ...proxy, server };
    const existingSni = typeof proxy.sni === 'string' ? proxy.sni.trim() : proxy.sni;
    const existingServername = typeof proxy.servername === 'string' ? proxy.servername.trim() : proxy.servername;
    if (
      !isValidIpv4(originalServer) &&
      !isValidIpv6(originalServer) &&
      (isValidIpv4(server) || isValidIpv6(server)) &&
      !existingSni &&
      !existingServername
    ) {
      const sniValue = originalServer.replace(/\.+$/, '') || originalServer;
      const type = String(proxy.type || '').toLowerCase();
      const usesTls =
        tlsAlwaysTypes.has(type) ||
        ((servernameTypes.has(type) || type === 'http' || type === 'socks5') &&
          (proxy.tls === true || Boolean(proxy['reality-opts']?.['public-key']) || Boolean(proxy['ech-opts']?.enable)));
      if (usesTls) {
        if (servernameTypes.has(type)) updated.servername = sniValue;
        else updated.sni = sniValue;
      }
    }
    return updated;
  });
}

function parseDnsEndpoint(rawValue) {
  if (typeof rawValue !== 'string') return null;
  let text = rawValue.trim();
  if (!text) return null;
  const fragmentIndex = text.indexOf('#');
  if (fragmentIndex !== -1) text = text.slice(0, fragmentIndex);
  let scheme = 'udp';
  const schemeMatch = /^([a-z0-9+.-]+):\/\//i.exec(text);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    text = text.slice(schemeMatch[0].length);
  }
  const slashIndex = text.indexOf('/');
  if (slashIndex !== -1) text = text.slice(0, slashIndex);
  let host = '';
  let port = '';
  if (text.startsWith('[')) {
    const close = text.indexOf(']');
    if (close === -1) return null;
    host = text.slice(1, close).toLowerCase();
    const rest = text.slice(close + 1);
    if (rest.startsWith(':')) port = rest.slice(1);
    else if (rest) return null;
  } else {
    const lastColon = text.lastIndexOf(':');
    if (lastColon !== -1 && text.indexOf(':') === lastColon) {
      host = text.slice(0, lastColon).toLowerCase();
      port = text.slice(lastColon + 1);
    } else {
      host = text.toLowerCase();
    }
  }
  if (!host) return null;
  if (!port) {
    port = scheme === 'https' ? '443' : scheme === 'tls' || scheme === 'quic' ? '853' : '53';
  }
  if (!/^\d+$/.test(port)) return null;
  return { host, port };
}

/**
 * 只在订阅使用自身监听地址引导节点 DNS 时，读取 hosts 映射改写节点 server。
 * hosts改写条件（精确匹配端口与主机）：
 * 1. proxy-server-nameserver 有且仅有一个 DNS，与 listen 主机及端口精确一致
 * 2. listen 为通配地址（0.0.0.0 / ::），且 proxy-server-nameserver 为对应回环地址（127.0.0.1 / ::1）且端口精确一致
 */
function rewriteSubscriptionServers(config, proxies) {
  const originalDnsConfig = config.dns || {};

  const proxyServerNameservers = originalDnsConfig['proxy-server-nameserver'] || [];
  const listenEndpoint = parseDnsEndpoint(originalDnsConfig['listen']);
  const dnsEndpoint =
    Array.isArray(proxyServerNameservers) && proxyServerNameservers.length === 1
      ? parseDnsEndpoint(String(proxyServerNameservers[0]))
      : null;

  const shouldRewriteByHosts = Boolean(
    listenEndpoint &&
    dnsEndpoint &&
    listenEndpoint.port === dnsEndpoint.port &&
    (listenEndpoint.host === dnsEndpoint.host ||
      (listenEndpoint.host === '0.0.0.0' && dnsEndpoint.host === '127.0.0.1') ||
      (listenEndpoint.host === '::' && dnsEndpoint.host === '::1')),
  );

  return shouldRewriteByHosts ? rewriteNodeHosts(proxies, config.hosts) : proxies;
}

/** 生成项目管理的 DNS 与 hosts，订阅中的同名配置只在节点地址改写时读取。 */
function buildDnsAndHosts(defaultNameserverGroup) {
  const dns = {
    enable: true,
    ipv6: true,
    'use-hosts': true,
    'cache-algorithm': 'lru',
    'cache-max-size': 1024,
    'use-system-hosts': true,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/15',
    'fake-ip-range6': '2001:2::1/48',
    'fake-ip-filter': [
      'rule-set:private',
      'rule-set:fakeip_filter',
      'rule-set:apple_siri_domains',
      'rule-set:wificalling_us',
    ],
    'default-nameserver': [...bootstrapDns],
    'proxy-server-nameserver': [...domesticDns],
    'proxy-server-nameserver-policy': {},
    nameserver: dnsForGroup(defaultNameserverGroup),
    'nameserver-policy': {
      'rule-set:private': 'system',
    },
  };

  const hosts = {
    'dns.alidns.com': ['223.5.5.5', '223.6.6.6'],
    'doh.pub': ['1.12.12.12', '120.53.53.53'],
    'cloudflare-dns.com': ['1.1.1.1', '1.0.0.1'],
    'dns.quad9.net': ['9.9.9.9', '149.112.112.112'],

    // 解决谷歌商店无法下载的问题
    'services.googleapis.cn': 'services.googleapis.com',

    // 屏蔽哔哩哔哩PCDN，解决访问视频/直播卡顿问题
    '+.mcdn.bilivideo.com': ['0.0.0.0'],
    '+.mcdn.bilivideo.cn': ['0.0.0.0'],
    '+.edge.mountaintoys.cn': ['0.0.0.0'],
    '+.h2.smtcdns.net': ['0.0.0.0'],
  };

  return { dns, hosts };
}

// --- 主入口 ---

/**
 * 主入口：覆写机场订阅配置，生成完整 concord 配置
 */
function main(subscription) {
  const options = ruleOptionsEnable;
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') throw new Error(`配置项 ${key} 必须为 true 或 false（不是 ture 或字符串）`);
  }
  const classificationCache = new Map();
  const filteredProxies = prepareNodes(subscription, classificationCache);

  const { customProxies, customGroup } = buildCustomGroup(filteredProxies, customNodes, classificationCache);

  const regionGroups = buildRegionGroups(
    filteredProxies,
    options['Chain Proxy'] ? [] : customProxies, // 链式落地节点不进入地区组，避免 Chain Relay 回环
    classificationCache,
  );

  validateGroupDefaults(
    groupDefaults,
    options,
    customGroup?.name || null,
    options['Chain Proxy'] && customProxies.length > 1 ? customProxies.map(({ name }) => name) : [],
  );
  const hasAutoNodes =
    options[autoGroup] &&
    (options['Chain Proxy'] ? filteredProxies : [...filteredProxies, ...customProxies]).some(
      (proxy) => !isAutoExcludedName(proxy.name),
    );
  const active = groupSpecs.filter((spec) => options[optionKey(spec)] && (spec.name !== autoGroup || hasAutoNodes));
  const { globalGroup, policyGroups, chainGroup, directGroup } = buildPolicyGroups(
    filteredProxies,
    regionGroups,
    customGroup,
    active,
    options,
    groupDefaults,
  );

  const { dns, hosts } = buildDnsAndHosts(hasAutoNodes ? autoGroup : 'Proxy');
  const mappedProxies = rewriteSubscriptionServers(subscription, filteredProxies);

  const routes = collectServiceRules(active);
  const newConfig = {
    dns,
    hosts,
    'allow-lan': true,
    ipv6: true,
    mode: 'rule',
    'log-level': 'warning',
    'bind-address': '*',
    'unified-delay': true,
    'tcp-concurrent': true,
    'disable-keep-alive': true,
    'find-process-mode': 'strict',
    profile: {
      'store-selected': true,
      'store-fake-ip': false,
    },
    ntp: {
      enable: true,
      'write-to-system': false,
      server: 'ntp.aliyun.com',
      port: 123,
      interval: 60,
    },
    tun: {
      enable: true,
      mtu: 1500,
      'auto-route': true,
      'strict-route': true,
      'auto-detect-interface': true,
      'udp-timeout': 120,
      'dns-hijack': ['any:53', 'tcp://any:53'],
    },
    proxies: [...mappedProxies, ...customProxies, ...directProxies],
    'proxy-groups': [
      globalGroup,
      ...policyGroups,
      ...(!chainGroup && customGroup ? [customGroup] : []),
      directGroup,
      ...regionGroups,
    ],
    'rule-providers': routes.providers,
  };

  // DNS policy 从最终生效的路由和策略组读取出口。
  newConfig.rules = buildRoutes(newConfig, options, routes, active);
  applyOptions(newConfig, options);
  applyDnsPolicies(newConfig);
  // 链式落地节点经 Chain Relay 到达，其服务器域名同样跟随所选中转地区解析。
  if (chainGroup) {
    const relayDns = dnsForGroup(dialerProxyName);
    for (const { server } of customProxies) {
      if (typeof server !== 'string' || !server) continue;
      if (/^[0-9.]+$/.test(server) || server.includes(':')) continue;
      newConfig.dns['proxy-server-nameserver-policy'][server.toLowerCase()] = [...relayDns];
    }
  }
  validateDns(newConfig, options);
  pruneProviders(newConfig);
  staggerRuleProviderIntervals(newConfig['rule-providers']);
  return newConfig;
}

/** 将开关同步到监听、IPv6、TUN、嗅探和 PCDN hosts。 */
function applyOptions(config, options) {
  config['allow-lan'] = options['Allow LAN'];
  config.ipv6 = options.IPv6;
  config.dns.ipv6 = options.IPv6;
  config.tun.enable = options.TUN;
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
  if (!options['Block PCDN']) {
    for (const [name, address] of Object.entries(config.hosts)) {
      if (Array.isArray(address) && address[0] === '0.0.0.0') delete config.hosts[name];
    }
  }
}

function sameDnsResolvers(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// --- 路由优先级与协议保护 ---

/** Apple 精确域名排在广告之前，通用 Apple 集合排在服务组之后、国内兜底之前。 */
function buildAppleRoutes(config, active) {
  const providers = config['rule-providers'];
  const early = [];
  for (const { name, earlyDomains, domains, fakeIpExclusions } of active) {
    if (!earlyDomains) continue;
    Object.assign(providers, earlyDomains);
    early.push(...ruleSetRoutes(earlyDomains, name), ...ruleSetRoutes(domains, name));
    if (fakeIpExclusions) config.dns['fake-ip-filter'].push(...fakeIpExclusions);
  }

  Object.assign(providers, appleGeneralProviders);
  const target = active.some(({ name }) => name === appleProxyGroup) ? appleProxyGroup : 'Proxy';
  return { early, beforeDomestic: ruleSetRoutes(appleGeneralProviders, target) };
}

/** 以首条命中为准，每类规则只在其最终位置写入一次。 */
function buildRoutes(config, options, plan, active) {
  const { blockRules, earlyBulkRules, bulkRules, serviceRules, appleIp, mccIp, serviceIp } = plan;
  const providers = config['rule-providers'];
  const domestic = options['Direct Domestic Services'];
  const domesticDirectRoutes = domestic ? buildDomesticDirectRoutes(providers) : [];
  const apple = buildAppleRoutes(config, active);
  providers.dns_domestic_cdn = {
    type: 'http',
    behavior: 'classical',
    format: 'text',
    interval: 86400,
    url: 'https://ruleset.skk.moe/Clash/non_ip/domestic_cdn.txt',
    path: './ruleset/dns_domestic_cdn.list',
  };

  const usedNames = new Set([...config.proxies, ...config['proxy-groups']].map(({ name }) => name));
  let dnsOutbound = 'Built-in DNS';
  while (usedNames.has(dnsOutbound)) dnsOutbound = `my-${dnsOutbound}`;
  config.proxies.push({ name: dnsOutbound, type: 'dns' });
  const safety = [`DST-PORT,53,${dnsOutbound}`, 'DST-PORT,853,REJECT'];

  const hasUsGroup = config['proxy-groups'].some((group) => group.name === usGroup);
  const hasHkGroup = config['proxy-groups'].some((group) => group.name === hkGroup);
  const wifiCallingRoutes = [
    `RULE-SET,wificalling_us,${hasUsGroup ? usGroup : 'Proxy'}`,
    `RULE-SET,wificalling_hk,${hasHkGroup ? hkGroup : 'Proxy'}`,
  ];

  const routes = addUdp443Fallbacks(config, [
    ...safety,
    ...earlyBulkRules,
    ...apple.early,
    ...blockRules,
    'RULE-SET,private,Direct',
    ...bulkRules,
    ...(domestic ? domesticPrefixRules : []),
    ...wifiCallingRoutes,
    ...serviceRules,
    ...apple.beforeDomestic,
    'RULE-SET,dns_domestic_cdn,Direct',
    ...(domestic ? [cnDomainRule, ...domesticDirectRoutes] : []),
    `RULE-SET,category-stun,${active.some(({ name }) => name === authStunGroup) ? authStunGroup : 'Proxy'}`,
    'RULE-SET,geolocation-!cn,Proxy',
    ...appleIp,
    'RULE-SET,private_ip,Direct,no-resolve',
    ...mccIp,
    ...serviceIp,
    'RULE-SET,cn_ip,Direct,no-resolve',
    'MATCH,Final',
  ]);

  if (options['Block Proxy QUIC']) {
    routes.splice(safety.length, 0, `${buildQuicBlockCondition(config['proxy-groups'], routes, active)},REJECT`);
  }
  return routes;
}

function addUdp443Fallbacks(config, routes) {
  // Mihomo 在出口不支持 UDP 时会继续匹配。紧跟同条件的 UDP/443 拒绝规则，防止流量落入后续直连。
  const blockGroups = new Set(serviceSpecs.filter((spec) => spec.members === 'block').map(({ name }) => name));
  const proxyTargets = new Set([
    ...config['proxy-groups'].filter(({ name }) => !blockGroups.has(name)).map(({ name }) => name),
    ...config.proxies.filter(({ type }) => type !== 'dns' && type !== 'direct').map(({ name }) => name),
  ]);
  const udp443RejectFallback = (rule, target, noResolve) => {
    const suffix = `,${target}${noResolve ? ',no-resolve' : ''}`;
    const matcher = rule.slice(0, rule.lastIndexOf(suffix)) + (noResolve ? ',no-resolve' : '');
    const udpPrefix = '(NETWORK,UDP),(DST-PORT,443),';
    const condition =
      matcher.startsWith('AND,((') && matcher.endsWith('))')
        ? `AND,(${udpPrefix}${matcher.slice('AND,('.length, -1)}),REJECT`
        : matcher.startsWith('AND,(') && matcher.endsWith(')')
          ? `AND,(${udpPrefix}${matcher.slice('AND,('.length)},REJECT`
          : `AND,(${udpPrefix}(${matcher})),REJECT`;
    return condition;
  };
  const withUdp443Fallback = [];
  for (const rule of routes) {
    const parts = rule.split(',');
    const noResolve = parts.at(-1) === 'no-resolve';
    const target = noResolve ? parts.at(-2) : parts.at(-1);
    if (rule.startsWith('MATCH,')) {
      // MATCH 需要单独生成 UDP/443 分支，保留支持 UDP 的最终出口。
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
  return withUdp443Fallback;
}

/** 生成提前拒绝代理 UDP/443 的条件表达式，同时豁免国内集合、显式直连和首项为 Direct 的大流量组。 */
function buildQuicBlockCondition(groups, routes, active) {
  const directTarget = /,Direct(?=,no-resolve$|$)/;
  const directGroups = new Set(groups.filter(({ proxies }) => proxies?.[0] === 'Direct').map(({ name }) => name));
  const enabled = new Set(active);
  const bulkExceptions = bulkSpecs
    .filter((spec) => enabled.has(spec) && directGroups.has(spec.name))
    .map(({ bulkProvider }) => `RULE-SET,${bulkProvider}`);
  const rawExceptions = [
    ...(routes.includes('RULE-SET,domestic_cn,Direct')
      ? ['AND,((RULE-SET,cn),(NOT,((RULE-SET,category-cn-expat))),(NOT,((RULE-SET,geolocation-!cn))))']
      : []),
    ...bulkExceptions,
    ...routes
      .filter((rule) => directTarget.test(rule) && rule !== 'RULE-SET,domestic_cn,Direct')
      .map((rule) => rule.replace(directTarget, '')),
  ];
  const exceptions = [...new Set(rawExceptions)];
  const directMatches = exceptions.map((rule) => `(${rule})`).join(',');
  return `AND,((NETWORK,UDP),(DST-PORT,443),(NOT,((OR,(${directMatches})))))`;
}

// --- DNS policy 与依赖检查 ---

const rejectTargets = new Set(['REJECT', 'REJECT-DROP', 'PASS']);

/** 从规则顺序提取每个域名匹配器的首个可用出口，跳过 IP 规则和拒绝回退。 */
function collectDomainRoutes(rules, providers) {
  const providerTargets = new Map();
  for (const rule of rules) {
    const ruleSetMatch = /^RULE-SET,([^,]+),([^,]+)(?:,|$)/.exec(rule);
    if (!ruleSetMatch) continue;
    const [, providerName, target] = ruleSetMatch;
    const provider = providers[providerName];
    if (!provider || (provider.behavior !== 'domain' && provider.behavior !== 'classical')) continue;
    if (rejectTargets.has(target)) continue;
    if (!providerTargets.has(providerName)) providerTargets.set(providerName, target);
  }

  return providerTargets;
}

const bulkDirectProviders = new Set(bulkSpecs.map(({ bulkProvider }) => bulkProvider));
const localDnsGroups = new Set(serviceSpecs.filter(({ localDns }) => localDns).map(({ name }) => name));
const appleDnsProviders = new Set([
  ...Object.keys(appleGeneralProviders),
  ...appleSpecs
    .filter(({ bulkProvider }) => !bulkProvider)
    .flatMap(({ earlyDomains, domains }) => [...Object.keys(earlyDomains), ...Object.keys(domains ?? {})]),
]);

function applyDnsPolicies(config) {
  const groups = config['proxy-groups'];
  const providers = config['rule-providers'];
  const providerTargets = collectDomainRoutes(config.rules, providers);

  // 所有 Apple 非传输集合共享 Siri DNS 出口。关闭 Siri 路由时，仍须提供 DNS 专用选择组。
  if (
    [...providerTargets.keys()].some((name) => appleDnsProviders.has(name)) &&
    !groups.some((group) => group.name === siriGroup)
  ) {
    const autoOptions = [proxyAutoGroup, ...(groups.some((group) => group.name === autoGroup) ? [autoGroup] : [])];
    const knownRegionNames = new Set([...allRegionDefinitions.map((r) => r.name), 'Other']);
    const selectRegions = groups
      .filter((group) => group.type === 'select' && knownRegionNames.has(group.name))
      .map((group) => group.name);
    const chainExitGroup = groups.find((group) => group.name === 'Chain Exit');
    const chainExitOptions = chainExitGroup
      ? chainExitGroup.proxies?.length > 1
        ? ['Chain Exit', ...chainExitGroup.proxies]
        : ['Chain Exit']
      : [];
    const customOnlyOptions = groups.some((group) => group.name === 'Custom Nodes') ? ['Custom Nodes'] : [];
    const manualOptions = groups.some((group) => group.name === 'Manual') ? ['Manual'] : [];
    const siriPreferred = groupDefaults[siriGroup];
    groups.splice(1, 0, {
      ...selectBaseOption,
      name: siriGroup,
      icon: appleIcon,
      proxies: preferFirst(
        [...autoOptions, ...chainExitOptions, ...selectRegions, ...customOnlyOptions, ...manualOptions],
        [
          ...(siriPreferred ? [siriPreferred] : []),
          ...(chainExitOptions.length ? ['Chain Exit'] : []),
          usGroup,
          autoGroup,
          proxyAutoGroup,
        ],
      ),
    });
    groups[0].proxies.push(siriGroup);
  }
  const groupByName = new Map(groups.map((group) => [group.name, group]));
  const dnsForRoute = (dnsEgressGroupName) => {
    if (
      dnsEgressGroupName === 'Direct' ||
      (dnsEgressGroupName !== siriGroup && groupByName.get(dnsEgressGroupName)?.proxies?.[0] === 'Direct')
    ) {
      return [...domesticDns];
    }
    const proxies = groupByName.get(dnsEgressGroupName)?.proxies;
    if (proxies?.length && proxies.every((proxy) => rejectTargets.has(proxy))) {
      return 'rcode://name_error';
    }
    return dnsForGroup(dnsEgressGroupName);
  };

  const policy = new Map();
  // 浏览器 DoH 探测域返回 NXDOMAIN，私网保持默认拦截策略。
  policy.set('use-application-dns.net', 'rcode://name_error');
  policy.set('rule-set:private', config.dns['nameserver-policy']['rule-set:private']);

  const resolveProviderDns = (providerName, target) => {
    if (bulkDirectProviders.has(providerName)) {
      if (target === 'Direct' || groupByName.get(target)?.proxies?.[0] === 'Direct') {
        return [...domesticDns];
      }
      return dnsForRoute(target);
    }
    // Microsoft 与 FCM 的指定集合使用国内 DoH，代理出口仍可通过 Fake-IP 交由远端解析。
    if (providerName === 'geolocation-cn' || localDnsGroups.has(target)) {
      return [...domesticDns];
    }
    if (groupByName.get(target)?.proxies?.[0] === 'REJECT') {
      return 'rcode://name_error';
    }
    return dnsForRoute(appleDnsProviders.has(providerName) ? siriGroup : target);
  };
  const fallbackProviders = new Set([
    'dns_domestic_cdn',
    'geolocation-cn',
    'domestic_cn',
    'category-stun',
    'geolocation-!cn',
  ]);
  for (const [providerName, target] of providerTargets) {
    if (policy.has(`rule-set:${providerName}`) || fallbackProviders.has(providerName)) {
      continue;
    }
    policy.set(`rule-set:${providerName}`, resolveProviderDns(providerName, target));
  }
  if (providers.dns_domestic_cdn) {
    policy.set('rule-set:dns_domestic_cdn', [...domesticDns]);
  }
  // 国内服务开关移除 geolocation-cn 路由时，此 DNS 兜底仍保留在专用集合之后。
  if (providers['geolocation-cn']) {
    policy.set('rule-set:geolocation-cn', [...domesticDns]);
  }
  // 大陆通用域名 AND NOT 集合，跟随国内服务开关。
  if (providers.domestic_cn) {
    policy.set('rule-set:domestic_cn', [...domesticDns]);
  }
  if (providerTargets.has('category-stun')) {
    policy.set('rule-set:category-stun', resolveProviderDns('category-stun', providerTargets.get('category-stun')));
  }
  if (providerTargets.has('geolocation-!cn')) {
    policy.set(
      'rule-set:geolocation-!cn',
      resolveProviderDns('geolocation-!cn', providerTargets.get('geolocation-!cn')),
    );
  }

  config.dns['nameserver-policy'] = compactDnsPolicies(policy);
}

/** 只合并连续、解析器相同的规则集 policy，避免提升后续集合的匹配优先级。 */
function compactDnsPolicies(entries) {
  const compact = [];
  for (const [key, resolvers] of entries) {
    const previous = compact.at(-1);
    if (
      key.startsWith('rule-set:') &&
      previous?.[0].startsWith('rule-set:') &&
      sameDnsResolvers(previous[1], resolvers)
    ) {
      previous[0] += `,${key.slice('rule-set:'.length)}`;
    } else {
      compact.push([key, resolvers]);
    }
  }
  return Object.fromEntries(compact);
}

function validateDns(config, options) {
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
          if (/[&=#]/.test(outbound))
            throw new Error(`严格DNS校验：脚本生成的 ${field} 的 DNS 出口组名不能包含 &、= 或 #`);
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
    for (const proxy of config.proxies || []) {
      if (proxy?.type === 'wireguard' && proxy.dns !== undefined) {
        encrypted(proxy.dns, `proxies[${proxy.name}].dns`);
      }
    }
    if (Array.isArray(config.dns.fallback) && config.dns.fallback.length) {
      throw new Error('严格DNS校验：严格模式不允许配置 dns.fallback');
    }
    // 严格模式下无 fallback / system / 明文启动 DNS；直连解析遵守 Apple/AI 的专属 policy。
  }
}

function pruneProviders(config) {
  // 规则依赖按实际引用保留；DNS 使用的规则集也必须保留（不能只扫描 rules）。
  const references = providerReferences([config.rules, config.dns]);
  const pending = [...references];
  while (pending.length) {
    const provider = config['rule-providers'][pending.pop()];
    if (provider?.type !== 'inline') continue;
    for (const dependency of providerReferences(provider.payload)) {
      if (references.has(dependency)) continue;
      references.add(dependency);
      pending.push(dependency);
    }
  }
  for (const key of Object.keys(config['rule-providers'])) {
    if (!references.has(key)) delete config['rule-providers'][key];
  }
}

const ruleSetRouteReference = /\bRULE-SET\s*,\s*([A-Za-z0-9_!@.-]+)/gi;
const ruleSetDnsReference = /\brule-set:([A-Za-z0-9_!@.-]+(?:,[A-Za-z0-9_!@.-]+)*)/gi;

/** 遍历路由、DNS 键和值以及内联 payload，保留直接引用和传递依赖。 */
function providerReferences(value, references = new Set()) {
  if (typeof value === 'string') {
    for (const match of value.matchAll(ruleSetRouteReference)) references.add(match[1]);
    for (const match of value.matchAll(ruleSetDnsReference))
      for (const name of match[1].split(',')) references.add(name);
    return references;
  }
  if (Array.isArray(value)) {
    for (const entry of value) providerReferences(entry, references);
    return references;
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      providerReferences(key, references);
      providerReferences(entry, references);
    }
  }
  return references;
}
