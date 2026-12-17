'use strict';

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const YAML = require('yaml');
const { load, build, optionDescriptions } = require('./build');
const { buildSingbox } = require('./build-singbox');
const { buildStashOverride } = require('./build-stash');
const {
  buildCustomConcordScript,
  buildCustomMihomoScript,
  parseWgcfProfile,
  WgcfParseError,
} = require('./warp-parser');
const { DEFAULT_DNS_CN, DEFAULT_DNS_FOREIGN } = require('./singbox-dns');

const PORT = 18847;
const DEFAULT_WARP_ROOT = path.join(__dirname, '..', '.local', 'warp');
const WARP_REGION_ALIASES = {
  hk: '🇭🇰 Hong Kong',
  jp: '🇯🇵 Japan',
  us: '🇺🇸 United States',
  sg: '🇸🇬 Singapore',
  tw: '🇹🇼 Taiwan',
  kr: '🇰🇷 South Korea',
  au: '🇦🇺 Australia',
  id: '🇮🇩 Indonesia',
  in: '🇮🇳 India',
  ca: '🇨🇦 Canada',
  de: '🇩🇪 Germany',
  fr: '🇫🇷 France',
  nl: '🇳🇱 Netherlands',
  es: '🇪🇸 Spain',
  ru: '🇷🇺 Russia',
  ua: '🇺🇦 Ukraine',
  tr: '🇹🇷 Turkey',
  no: '🇳🇴 Norway',
  ch: '🇨🇭 Switzerland',
  se: '🇸🇪 Sweden',
  ie: '🇮🇪 Ireland',
  ph: '🇵🇭 Philippines',
  vn: '🇻🇳 Vietnam',
  th: '🇹🇭 Thailand',
  my: '🇲🇾 Malaysia',
  gb: '🇬🇧 United Kingdom',
  uk: '🇬🇧 United Kingdom',
};
const MAX_REQUEST = 24 * 1024 * 1024;
const MAX_SUBSCRIPTION = 10 * 1024 * 1024;
const MAX_ALIAS_COUNT = 2000;
const MAX_REDIRECTS = 5;
const PROXY_URI_SCHEME_RE = /^(?:ss|ssr|vmess|vless|trojan|hysteria2?|hy2|tuic|anytls|socks5?):\/\//i;
const RELEVANT_YAML_KEYS = new Set(['proxies', 'outbounds', 'dns', 'hosts']);
const PUBLIC_DIR = path.join(__dirname, '..', 'Workbench');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const EXPORT_TARGETS = [
  {
    id: 'singbox-json',
    client: 'sing-box',
    label: 'sing-box 完整配置 (JSON)',
    filename: 'sing-box-config.json',
    mimeType: 'application/json',
    requiresSources: true,
    allowsUrlSources: true,
    supportsCustomNodes: true,
    supportsMixedPort: true,
  },
  {
    id: 'mihomo-script',
    client: 'Mihomo',
    label: 'Mihomo 覆写脚本 (JS)',
    filename: 'mihomoScript.custom.js',
    mimeType: 'text/javascript',
    requiresSources: false,
    allowsUrlSources: false,
    supportsCustomNodes: true,
    supportsMixedPort: true,
  },
  {
    id: 'concord-script',
    client: 'Concord',
    label: 'Concord 覆写脚本 (JS)',
    filename: 'concordScript.custom.js',
    mimeType: 'text/javascript',
    requiresSources: false,
    allowsUrlSources: false,
    supportsCustomNodes: true,
    supportsMixedPort: true,
  },
  {
    id: 'mihomo-yaml',
    client: 'Mihomo',
    label: 'Mihomo 展开完整配置 (YAML)',
    filename: 'mihomo-config.yaml',
    mimeType: 'application/yaml',
    requiresSources: true,
    allowsUrlSources: true,
    supportsCustomNodes: true,
    supportsMixedPort: true,
  },
  {
    id: 'mihomo-provider',
    client: 'Mihomo',
    label: 'Mihomo 静态 Provider 配置 (YAML)',
    filename: 'mihomo-provider.yaml',
    mimeType: 'application/yaml',
    requiresSources: false,
    allowsUrlSources: true,
    supportsCustomNodes: true,
    supportsMixedPort: true,
  },
  {
    id: 'stash-stoverride',
    client: 'Stash',
    label: 'Stash 覆写配置 (.stoverride)',
    filename: 'myProxyRules.custom.stoverride',
    mimeType: 'application/yaml',
    requiresSources: false,
    allowsUrlSources: false,
    supportsCustomNodes: true,
    supportsMixedPort: false,
  },
];
const TARGET_MAP = new Map(EXPORT_TARGETS.map((entry) => [entry.id, entry]));

const blocked = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blocked.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
])
  blocked.addSubnet(address, bits, 'ipv6');

const fakeIpBlockList = new net.BlockList();
fakeIpBlockList.addSubnet('198.18.0.0', 15, 'ipv4');
fakeIpBlockList.addSubnet('2001:2::', 48, 'ipv6');

class FetchError extends Error {
  constructor(message, code = undefined) {
    super(message);
    this.safe = true;
    if (code) this.code = code;
  }
}

class SubscriptionParseError extends Error {
  constructor(message) {
    super(message);
    this.safe = true;
  }
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 6 && new URL(`http://[${address}]/`).hostname.toLowerCase().startsWith('[::ffff:')) return false;
  return family > 0 && !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function isFakeIpAddress(address) {
  const family = net.isIP(address);
  if (family === 6 && new URL(`http://[${address}]/`).hostname.toLowerCase().startsWith('[::ffff:')) return false;
  return family > 0 && fakeIpBlockList.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function validateSubscriptionUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new FetchError('订阅地址格式无效');
  }
  if (url.protocol !== 'https:') {
    throw new FetchError('订阅地址必须使用 HTTPS');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local')) {
    throw new FetchError('订阅地址必须使用公网 HTTPS');
  }
  if (net.isIP(hostname) && !isPublicAddress(hostname)) {
    throw new FetchError('订阅地址解析到不可访问的网络');
  }
  return url;
}

function normalizeProxyUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function matchesBypassList(hostname, bypassEntries) {
  const host = hostname.toLowerCase();
  for (const raw of bypassEntries) {
    const pattern = String(raw || '')
      .trim()
      .toLowerCase();
    if (!pattern) continue;
    if (pattern === '*') return true;
    if (pattern === '<local>') {
      if (!host.includes('.') || host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
      continue;
    }
    const clean = pattern.replace(/^\*\./, '.');
    if (clean.startsWith('.')) {
      const bare = clean.slice(1);
      if (host === bare || host.endsWith(clean)) return true;
      continue;
    }
    if (pattern.includes('*')) {
      const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      if (new RegExp(`^${escaped}$`).test(host)) return true;
      continue;
    }
    if (host === pattern) return true;
  }
  return false;
}

function parseWindowsProxy(output) {
  if (!output) return null;
  const enableMatch = /^\s*ProxyEnable\s+REG_\w+\s+(\S+)/im.exec(output);
  if (!enableMatch) return null;
  const enabled = Number.parseInt(enableMatch[1], enableMatch[1].startsWith('0x') ? 16 : 10);
  if (enabled !== 1) return null;
  const serverMatch = /^\s*ProxyServer\s+REG_\w+\s+(.+?)\s*$/im.exec(output);
  if (!serverMatch) return null;
  const rawServer = serverMatch[1].trim();
  let selected = null;
  if (rawServer.includes('=')) {
    const entries = {};
    for (const part of rawServer.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) entries[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
    }
    selected = normalizeProxyUrl(entries.https) || normalizeProxyUrl(entries.http);
  } else {
    selected = normalizeProxyUrl(rawServer);
  }
  if (!selected) return null;
  const overrideMatch = /^\s*ProxyOverride\s+REG_\w+\s+(.+?)\s*$/im.exec(output);
  const bypass = overrideMatch ? overrideMatch[1].split(';').map((item) => item.trim()) : [];
  return { url: selected, bypass };
}

function parseMacProxy(output) {
  if (!output) return null;
  const get = (key) => {
    const match = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, 'm').exec(output);
    return match ? match[1].trim() : '';
  };
  let url = null;
  if (get('HTTPSEnable') === '1' && get('HTTPSProxy') && get('HTTPSPort')) {
    url = normalizeProxyUrl(`${get('HTTPSProxy')}:${get('HTTPSPort')}`);
  } else if (get('HTTPEnable') === '1' && get('HTTPProxy') && get('HTTPPort')) {
    url = normalizeProxyUrl(`${get('HTTPProxy')}:${get('HTTPPort')}`);
  }
  if (!url) return null;
  const exceptions = [];
  const blockMatch = /ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/m.exec(output);
  if (blockMatch) {
    for (const line of blockMatch[1].split(/\r?\n/)) {
      const item = /^\s*\d+\s*:\s*(.+?)\s*$/.exec(line);
      if (item) exceptions.push(item[1]);
    }
  }
  return { url, bypass: exceptions };
}

function detectSystemProxy(hostname) {
  try {
    if (process.platform === 'win32') {
      const output = execFileSync(
        'reg',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf8', timeout: 2000, windowsHide: true },
      );
      const parsed = parseWindowsProxy(output);
      if (parsed && !matchesBypassList(hostname, parsed.bypass)) return parsed.url;
    } else if (process.platform === 'darwin') {
      const output = execFileSync('scutil', ['--proxy'], { encoding: 'utf8', timeout: 2000 });
      const parsed = parseMacProxy(output);
      if (parsed && !matchesBypassList(hostname, parsed.bypass)) return parsed.url;
    }
  } catch {
    /* ignore unavailable OS proxy settings */
  }
  return null;
}

function resolveProxyForUrl(url, { env = process.env, systemProxyResolver = detectSystemProxy } = {}) {
  const noProxy = env.NO_PROXY || env.no_proxy || '';
  const bypass = noProxy
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!matchesBypassList(url.hostname, bypass)) {
    for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
      const candidate = normalizeProxyUrl(env[key]);
      if (candidate) return { url: candidate, source: 'env' };
    }
  }
  if (typeof systemProxyResolver === 'function') {
    const sys = normalizeProxyUrl(systemProxyResolver(url.hostname));
    if (sys) return { url: sys, source: 'system' };
  }
  return null;
}

async function resolveTarget(url) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const literal = net.isIP(hostname);
  if (literal) {
    if (!isPublicAddress(hostname)) throw new FetchError('订阅地址解析到不可访问的网络');
    return [{ address: hostname, family: literal }];
  }
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new FetchError('订阅域名解析失败');
  }
  if (
    !addresses.length ||
    addresses.some((entry) => !isPublicAddress(entry.address) && !isFakeIpAddress(entry.address))
  ) {
    throw new FetchError('订阅地址解析到不可访问的网络');
  }
  return addresses;
}

function classifyRequestError(error) {
  if (error instanceof FetchError) return error;
  const code = error?.code || '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new FetchError('订阅域名解析失败', code);
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT') return new FetchError('订阅连接超时', code);
  if (code === 'ECONNREFUSED') return new FetchError('订阅服务器或本地代理拒绝连接', code);
  if (code === 'ECONNRESET' || code === 'EPIPE') return new FetchError('订阅连接被重置', code);
  if (
    [
      'ERR_TLS_CERT_ALTNAME_INVALID',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'CERT_HAS_EXPIRED',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN',
    ].includes(code)
  ) {
    return new FetchError('订阅服务器 HTTPS 证书校验失败', code);
  }
  return new FetchError('订阅请求失败，请检查网络和地址', code);
}

function executeHttpsFetch(url, requestOptions, { redirects = 0, fetchNext } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const succeed = (text) => {
      if (settled) return;
      settled = true;
      resolve(text);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const request = https.request(
      url,
      {
        method: 'GET',
        headers: {
          accept: 'text/yaml, application/yaml, text/plain, */*',
          'accept-encoding': 'gzip, deflate, br',
          'user-agent': 'clash.meta/v1.19 mihomo',
        },
        timeout: 20000,
        ...requestOptions,
      },
      (response) => {
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          let next;
          try {
            next = new URL(response.headers.location, url).href;
          } catch {
            fail(new FetchError('订阅重定向地址无效'));
            return;
          }
          fetchNext(next, redirects + 1).then(succeed, fail);
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          fail(new FetchError(`订阅服务器返回 HTTP ${status}`));
          return;
        }

        const encoding = String(response.headers['content-encoding'] || '')
          .trim()
          .toLowerCase();
        let stream = response;
        if (encoding === 'gzip' || encoding === 'x-gzip') {
          stream = response.pipe(zlib.createGunzip());
        } else if (encoding === 'deflate') {
          stream = response.pipe(zlib.createInflate());
        } else if (encoding === 'br') {
          stream = response.pipe(zlib.createBrotliDecompress());
        } else if (encoding && encoding !== 'identity') {
          response.resume();
          fail(new FetchError('订阅服务器返回了不支持的压缩格式'));
          return;
        }

        let rawSize = 0;
        let decodedSize = 0;
        const chunks = [];
        const abortTooLarge = () => {
          const err = new FetchError('订阅文件过大');
          if (stream !== response) stream.destroy();
          request.destroy(err);
          fail(err);
        };
        if (stream !== response) {
          response.on('data', (chunk) => {
            rawSize += chunk.length;
            if (rawSize > MAX_SUBSCRIPTION) abortTooLarge();
          });
          response.on('error', (err) => fail(classifyRequestError(err)));
        }
        stream.on('data', (chunk) => {
          decodedSize += chunk.length;
          if (decodedSize > MAX_SUBSCRIPTION) {
            abortTooLarge();
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => succeed(Buffer.concat(chunks).toString('utf8')));
        stream.on('error', (err) => {
          if (stream !== response) {
            request.destroy();
            fail(new FetchError('订阅响应解压失败'));
          } else {
            fail(classifyRequestError(err));
          }
        });
      },
    );
    request.on('timeout', () => {
      const err = new FetchError('订阅请求超时');
      request.destroy(err);
      fail(err);
    });
    request.on('error', (err) => fail(classifyRequestError(err)));
    request.end();
  });
}

async function fetchSubscription(rawUrl, redirects = 0, options = {}) {
  if (redirects > MAX_REDIRECTS) throw new FetchError('订阅重定向次数过多');
  const url = validateSubscriptionUrl(rawUrl);
  const proxy = options.disableProxy ? null : resolveProxyForUrl(url, options);
  const fetchNext = (nextUrl, nextRedirects) => fetchSubscription(nextUrl, nextRedirects, options);

  if (proxy) {
    const agent = new https.Agent({ keepAlive: false, proxyEnv: { HTTPS_PROXY: proxy.url } });
    try {
      return await executeHttpsFetch(url, { agent }, { redirects, fetchNext });
    } catch (error) {
      const retryable = ['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT', 'ESOCKETTIMEDOUT'].includes(
        error?.code,
      );
      if (proxy.source !== 'system' || !retryable) throw error;
    } finally {
      agent.destroy();
    }
  }

  const addresses = await resolveTarget(url);
  return executeHttpsFetch(
    url,
    {
      agent: false,
      autoSelectFamily: true,
      lookup: (_name, lookupOptions, callback) => {
        if (lookupOptions && lookupOptions.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
    },
    { redirects, fetchNext },
  );
}

function schema() {
  const api = load();
  const descriptions = optionDescriptions();
  return {
    options: Object.entries(api.ruleOptionsEnable).map(([name, value]) => ({
      name,
      value,
      description: descriptions[name] || '',
      supported: true,
    })),
    regions: api.regionDefinitions.map((region) => ({
      name: region.name,
      strictEligible: api.serviceRegionNames.has(region.name),
    })),
    groups: api.displayOrder
      .filter((spec) => spec.members !== 'nodes' && spec.members !== 'block')
      .map((spec) => ({
        name: spec.name,
        option: spec.option || spec.name,
        first: spec.first || 'Proxy',
        strictWarp: api.warpStrictGroups.has(spec.name) || spec.members === 'automation',
        siriOnly: spec.name === api.siriGroup,
        automationOnly: spec.members === 'automation',
        restricted: spec.members === 'regions',
        allowDirect: Boolean(spec.allowDirect),
        choices:
          spec.members === 'automation'
            ? [...api.serviceRegionNames, 'Proxy']
            : spec.members === 'regions'
              ? [...api.serviceRegionNames]
              : [
                  'Proxy',
                  'Manual',
                  api.autoGroup,
                  ...api.regionDefinitions.map((region) => region.name),
                  ...(spec.allowDirect ? ['Direct'] : []),
                ],
      })),
    targets: EXPORT_TARGETS,
    automationDefaults: {
      port: api.automationConfig.port,
      groupName: api.automationGroup,
      inboundName: api.automationInboundName,
    },
    warpDefaults: {
      server: api.warpDefaultServer,
      port: api.warpDefaultPort,
      publicKey: api.warpDefaultPublicKey,
      mtu: api.warpDefaultMtu,
      groupName: api.warpGroup,
      strictGroups: [...api.warpStrictGroups],
    },
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST) throw new Error('请求内容过大');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('请求格式无效');
  }
}

function looksLikeHtml(trimmed) {
  return /^<(?:!doctype\s+html|html|head|body|title|meta|script|div)\b/i.test(trimmed);
}

function looksLikeProxyUriList(trimmed) {
  const sample = trimmed.slice(0, 4096);
  if (PROXY_URI_SCHEME_RE.test(sample)) return true;
  const compact = sample.replace(/\s+/g, '');
  if (compact.length < 16 || !/^[A-Za-z0-9+/=_-]+$/.test(compact)) return false;
  const normalized = compact.replace(/-/g, '+').replace(/_/g, '/');
  const aligned = normalized.slice(0, normalized.length - (normalized.length % 4));
  if (aligned.length < 16) return false;
  const decoded = Buffer.from(aligned, 'base64').toString('utf8').trimStart();
  return PROXY_URI_SCHEME_RE.test(decoded);
}

function extractRelevantYamlSections(cleaned) {
  const trimmed = cleaned.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return '';
  const blocks = [];
  let current = null;
  for (const line of cleaned.split(/\r?\n/)) {
    if (/^---\s*$/.test(line) || /^\.\.\.\s*$/.test(line)) {
      if (current) blocks.push(current);
      current = null;
      continue;
    }
    const topMatch = /^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:(?:\s|$)/.exec(line);
    if (topMatch) {
      if (current) blocks.push(current);
      const key = topMatch[1].replace(/^['"]|['"]$/g, '');
      current = { key, lines: [line] };
      continue;
    }
    if (current) current.lines.push(line);
  }
  if (current) blocks.push(current);
  const kept = blocks.filter(
    (block) => RELEVANT_YAML_KEYS.has(block.key) || block.lines.some((line) => /(?:^|\s)&\S+/.test(line)),
  );
  return kept.map((block) => block.lines.join('\n')).join('\n');
}

function toJsSafe(document) {
  try {
    return document.toJS({ maxAliasCount: MAX_ALIAS_COUNT });
  } catch (error) {
    if (/alias/i.test(String(error?.message || ''))) {
      throw new SubscriptionParseError('包含过多 YAML 别名引用');
    }
    throw new SubscriptionParseError('的 YAML 内容无法解析');
  }
}

function parseSubscription(text) {
  if (typeof text !== 'string') throw new SubscriptionParseError('内容无效');
  if (Buffer.byteLength(text, 'utf8') > MAX_SUBSCRIPTION) {
    throw new SubscriptionParseError('体积超过 10 MB 上限');
  }
  const cleaned = text.replace(/^\uFEFF/, '');
  const trimmed = cleaned.trim();
  if (!trimmed) throw new SubscriptionParseError('返回内容为空');
  if (looksLikeHtml(trimmed)) {
    throw new SubscriptionParseError('返回的是网页（可能是登录页、错误页或 Cloudflare 验证），不是 Clash YAML');
  }
  if (looksLikeProxyUriList(trimmed)) {
    throw new SubscriptionParseError(
      '返回的是 Base64 / 通用节点链接，不是 Clash YAML 格式（请改用 Clash 订阅地址或导入 Clash YAML 文件）',
    );
  }

  const lineCounter = new YAML.LineCounter();
  const parseOpts = { uniqueKeys: false, merge: true, strict: false, lineCounter };
  const document = YAML.parseDocument(cleaned, parseOpts);
  let parsed;
  if (!document.errors.length) {
    parsed = toJsSafe(document);
  } else if (document.errors.some((error) => error.code === 'MULTIPLE_DOCS')) {
    const docs = YAML.parseAllDocuments(cleaned, { uniqueKeys: false, merge: true, strict: false });
    for (const entry of docs) {
      if (entry.errors.length) continue;
      const value = toJsSafe(entry);
      if (value && typeof value === 'object') {
        parsed = value;
        break;
      }
    }
  }

  if (parsed === undefined && document.errors.length) {
    const extracted = extractRelevantYamlSections(cleaned);
    if (extracted && extracted !== cleaned && /(?:^|\n)(?:proxies|outbounds)\s*:/m.test(extracted)) {
      const subDoc = YAML.parseDocument(extracted, { uniqueKeys: false, merge: true, strict: false });
      if (!subDoc.errors.length) {
        const value = toJsSafe(subDoc);
        if (value && typeof value === 'object' && (Array.isArray(value.proxies) || Array.isArray(value.outbounds))) {
          parsed = value;
        }
      }
    }
  }

  if (parsed === undefined && document.errors.length) {
    const firstError = document.errors[0];
    const line =
      firstError?.linePos?.[0]?.line || (firstError?.pos ? lineCounter.linePos(firstError.pos[0]).line : null);
    const code = /^[A-Z0-9_]+$/.test(String(firstError?.code || '')) ? firstError.code : null;
    const detail = [line ? `第 ${line} 行` : null, code].filter(Boolean).join('：');
    throw new SubscriptionParseError(detail ? `的 YAML 语法无效（${detail}）` : '的 YAML 语法无效');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new SubscriptionParseError('内容不是有效的 Clash YAML 或 sing-box JSON 对象');
  }
  return parsed;
}

function mergeMihomoSources(sources, api) {
  const labels = new Map();
  for (const source of sources) {
    const label = String(source.label || '订阅').trim();
    labels.set(label, (labels.get(label) || 0) + 1);
  }
  const merged = [];
  const qualify = sources.length > 1;
  for (const source of sources) {
    const proxies = source.subscription?.proxies;
    if (!Array.isArray(proxies) || !proxies.length) {
      throw new Error(`订阅「${source.label}」缺少 proxies 节点列表`);
    }
    const rewritten = api.rewriteSubscriptionServers(source.subscription, proxies);
    if (!qualify) {
      merged.push(...rewritten);
      continue;
    }
    const label = String(source.label || '订阅').trim();
    const suffix = ` · ${label}${labels.get(label) > 1 ? ` ${createHash('sha256').update(String(source.id)).digest('hex').slice(0, 8)}` : ''}`;
    for (const proxy of rewritten) {
      if (!proxy || typeof proxy !== 'object') continue;
      merged.push({
        ...proxy,
        ...(typeof proxy.name === 'string' && proxy.name.trim()
          ? { __classificationName: proxy.name, name: proxy.name + suffix }
          : {}),
        ...(typeof proxy['dialer-proxy'] === 'string' && proxy['dialer-proxy']
          ? { 'dialer-proxy': proxy['dialer-proxy'] + suffix }
          : {}),
      });
    }
  }
  return { proxies: merged };
}

async function resolveInputSources(rawSources, fetcher) {
  if (!Array.isArray(rawSources) || !rawSources.length || rawSources.length > 64) {
    throw new Error('请选择 1 至 64 个订阅');
  }
  const sources = [];
  for (const source of rawSources) {
    if (!source || typeof source !== 'object') throw new Error('订阅信息无效');
    let text;
    try {
      text = source.kind === 'file' ? source.content : await fetcher(source.url);
    } catch (error) {
      const label = String(source.label || '未命名').slice(0, 80);
      if (error instanceof FetchError && error.safe) {
        throw new Error(`订阅「${label}」拉取失败：${error.message}`);
      }
      throw new Error(`订阅「${label}」拉取失败，请检查网络和地址`);
    }
    try {
      sources.push({ id: source.id, label: source.label, subscription: parseSubscription(text) });
    } catch (error) {
      const label = String(source.label || '未命名').slice(0, 80);
      if (error instanceof SubscriptionParseError && error.safe) {
        throw new Error(`订阅「${label}」${error.message}`);
      }
      throw new Error(`订阅「${label}」的 YAML 内容无效或过大`);
    }
  }
  return sources;
}

function resolveWarpRegionName(key, knownRegions) {
  const raw = String(key || '').trim();
  if (!raw) return null;
  if (knownRegions.has(raw)) return raw;
  const alias = WARP_REGION_ALIASES[raw.toLowerCase()];
  return alias && knownRegions.has(alias) ? alias : null;
}

function readWarpProfilesFromDir(dirPath, knownRegions, regionOrder) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const profiles = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const relay = resolveWarpRegionName(entry.name, knownRegions);
    if (!relay) continue;
    const regionDir = path.join(dirPath, entry.name);
    const preferredConf = path.join(regionDir, 'wgcf-profile.conf');
    const confPath = fs.existsSync(preferredConf)
      ? preferredConf
      : fs
          .readdirSync(regionDir, { withFileTypes: true })
          .filter((f) => f.isFile() && f.name.endsWith('.conf'))
          .map((f) => path.join(regionDir, f.name))[0];
    if (!confPath) continue;
    try {
      const parsed = parseWgcfProfile(fs.readFileSync(confPath, 'utf8'));
      profiles.push({
        relay,
        privateKey: parsed.privateKey,
        publicKey: parsed.publicKey,
        ip: parsed.ip,
        ipv6: parsed.ipv6 || '',
        server: parsed.server,
        port: parsed.port,
        mtu: parsed.mtu,
        reserved: '',
      });
    } catch {
      // 忽略格式无效的本地 conf 文件
    }
  }
  if (!profiles.length) {
    const settingsPath = path.join(dirPath, 'settings.yaml');
    if (fs.existsSync(settingsPath)) {
      try {
        const parsedYaml = YAML.parse(fs.readFileSync(settingsPath, 'utf8'));
        const list = parsedYaml?.['x-myProxyRules']?.warpProfiles;
        if (Array.isArray(list)) {
          for (const item of list) {
            if (!item || item.enabled === false) continue;
            const relay = resolveWarpRegionName(item.relay, knownRegions);
            const privateKey = String(item['private-key'] || item.privateKey || '').trim();
            if (!relay || !privateKey || !item.ip) continue;
            profiles.push({
              relay,
              privateKey,
              publicKey: String(item['public-key'] || item.publicKey || '').trim(),
              ip: String(item.ip).trim(),
              ipv6: item.ipv6 ? String(item.ipv6).trim() : '',
              server: String(item.server || '162.159.192.1').trim(),
              port: Number(item.port || 2408),
              mtu: Number(item.mtu || 1280),
              reserved: Array.isArray(item.reserved) ? item.reserved.join(',') : String(item.reserved || ''),
            });
          }
        }
      } catch {
        // 忽略无效 settings.yaml
      }
    }
  }
  profiles.sort((a, b) => (regionOrder.get(a.relay) ?? 999) - (regionOrder.get(b.relay) ?? 999));
  return profiles;
}

function summarizeIssueNode(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
  const summary = {};
  for (const key of ['name', 'tag', 'type']) {
    if (typeof node[key] === 'string' && node[key].trim()) summary[key] = node[key];
  }
  return Object.keys(summary).length ? summary : null;
}

function sanitizeIssueList(issues) {
  return (Array.isArray(issues) ? issues : []).map((issue) => ({
    source: issue?.source,
    reason: issue?.reason,
    ...(issue?.node == null ? {} : { node: summarizeIssueNode(issue.node) }),
  }));
}

function discoverLocalWarpProfiles(warpRootDir = DEFAULT_WARP_ROOT) {
  if (!warpRootDir || !fs.existsSync(warpRootDir)) return { devices: [] };
  const regions = schema().regions;
  const knownRegions = new Set(regions.map((r) => r.name));
  const regionOrder = new Map(regions.map((r, i) => [r.name, i]));
  const entries = fs.readdirSync(warpRootDir, { withFileTypes: true });
  const devices = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (resolveWarpRegionName(entry.name, knownRegions)) continue;
    const deviceDir = path.join(warpRootDir, entry.name);
    const profiles = readWarpProfilesFromDir(deviceDir, knownRegions, regionOrder);
    if (profiles.length) {
      devices.push({ id: entry.name, label: entry.name, profiles });
    }
  }

  const directProfiles = readWarpProfilesFromDir(warpRootDir, knownRegions, regionOrder);
  if (directProfiles.length) {
    devices.unshift({ id: 'default', label: '默认目录', profiles: directProfiles });
  }
  return { devices };
}

function createWorkbenchHandler({ fetcher = fetchSubscription, warpRootDir = DEFAULT_WARP_ROOT } = {}) {
  return async (request, response) => {
    const host = request.headers.host || '';
    const port = request.socket.localPort;
    const origin = `http://127.0.0.1:${port}`;
    if (host !== `127.0.0.1:${port}`) {
      sendJson(response, 403, { error: '请求地址不允许' });
      return;
    }
    const route = (request.url || '').split('?')[0];
    if (request.method === 'GET' && Object.hasOwn(FILES, route)) {
      const [file, type] = FILES[route];
      try {
        const data = fs.readFileSync(path.join(PUBLIC_DIR, file));
        response.writeHead(200, {
          'content-type': type,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy':
            "default-src 'self'; connect-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
          'referrer-policy': 'no-referrer',
        });
        response.end(data);
      } catch {
        sendJson(response, 404, { error: '页面资源不可用' });
      }
      return;
    }
    if (request.method === 'GET' && route === '/api/schema') {
      sendJson(response, 200, schema());
      return;
    }
    if (
      request.method !== 'POST' ||
      (route !== '/api/generate' && route !== '/api/parse-wgcf' && route !== '/api/local-warp')
    ) {
      sendJson(response, 404, { error: '请求不存在' });
      return;
    }
    if (
      request.headers.origin !== origin ||
      request.headers['x-myproxy-request'] !== '1' ||
      !String(request.headers['content-type']).startsWith('application/json')
    ) {
      sendJson(response, 403, { error: '请求来源不允许' });
      return;
    }
    if (route === '/api/local-warp') {
      try {
        sendJson(response, 200, discoverLocalWarpProfiles(warpRootDir));
      } catch {
        sendJson(response, 500, { error: '本地 WARP 目录扫描失败' });
      }
      return;
    }
    if (route === '/api/parse-wgcf') {
      try {
        const body = await readBody(request);
        const profile = parseWgcfProfile(body.text);
        sendJson(response, 200, { profile });
      } catch (error) {
        sendJson(response, 400, { error: error instanceof WgcfParseError ? error.message : 'wgcf 配置解析失败' });
      }
      return;
    }
    try {
      const body = await readBody(request);
      const targetId = String(body.target || 'singbox-json');
      const targetSpec = TARGET_MAP.get(targetId);
      if (!targetSpec) {
        throw new Error(`不支持的导出格式：${targetId}`);
      }
      const settings = {
        options: body.options || {},
        groupDefaults: body.groupDefaults || {},
        customProxies: body.customProxies || [],
        warpProfiles: body.warpProfiles || [],
      };
      const cdn = Boolean(body.cdn);
      const mixedPort = body.mixedPort == null || body.mixedPort === '' ? null : Number(body.mixedPort);
      const automationPort =
        body.automationPort == null || body.automationPort === '' ? null : Number(body.automationPort);
      if (automationPort != null) {
        settings.automationPort = automationPort;
      }
      const dnsCn = body.dnsCn ?? DEFAULT_DNS_CN;
      const dnsForeign = body.dnsForeign ?? DEFAULT_DNS_FOREIGN;

      if (targetId === 'singbox-json') {
        const sources = await resolveInputSources(body.sources, fetcher);
        const result = buildSingbox({
          settings,
          sources,
          cdn,
          mixedPort,
          automationPort,
          dnsCn,
          dnsForeign,
          skipUnsupportedNodes: Boolean(body.skipUnsupportedNodes),
        });
        sendJson(response, 200, {
          target: targetSpec.id,
          filename: targetSpec.filename,
          mimeType: targetSpec.mimeType,
          text: result.text,
          config: result.config,
          warnings: result.warnings,
          skipped: sanitizeIssueList(result.skipped || []),
        });
        return;
      }

      if (targetId === 'mihomo-script' || targetId === 'concord-script') {
        const builder = targetId === 'concord-script' ? buildCustomConcordScript : buildCustomMihomoScript;
        const text = builder({
          settings,
          cdn,
          mixedPort,
          automationPort,
          dnsCn,
          dnsForeign,
        });
        sendJson(response, 200, {
          target: targetSpec.id,
          filename: targetSpec.filename,
          mimeType: targetSpec.mimeType,
          text,
          warnings: [],
          skipped: [],
        });
        return;
      }

      if (targetId === 'mihomo-yaml') {
        const sources = await resolveInputSources(body.sources, fetcher);
        const api = load();
        const subscription = mergeMihomoSources(sources, api);
        const result = build({
          settings,
          subscription,
          cdn,
          mixedPort,
          automationPort,
          dnsCn,
          dnsForeign,
        });
        sendJson(response, 200, {
          target: targetSpec.id,
          filename: targetSpec.filename,
          mimeType: targetSpec.mimeType,
          text: result.text,
          warnings: [],
          skipped: [],
        });
        return;
      }

      if (targetId === 'mihomo-provider') {
        const providerUrls = (Array.isArray(body.sources) ? body.sources : [])
          .filter((source) => source && source.kind !== 'file' && typeof source.url === 'string' && source.url.trim())
          .map((source, index) => {
            validateSubscriptionUrl(source.url.trim());
            return {
              name: String(source.label || `Subscription_${index + 1}`).trim(),
              url: source.url.trim(),
            };
          });
        const providerSettings = {
          ...settings,
          ...(providerUrls.length ? { subscriptions: providerUrls } : {}),
        };
        const result = build({
          settings: providerSettings,
          cdn,
          mixedPort,
          automationPort,
          dnsCn,
          dnsForeign,
        });
        sendJson(response, 200, {
          target: targetSpec.id,
          filename: targetSpec.filename,
          mimeType: targetSpec.mimeType,
          text: result.text,
          warnings: [],
          skipped: [],
        });
        return;
      }

      if (targetId === 'stash-stoverride') {
        const result = buildStashOverride({
          cdn,
          settings,
          dnsCn,
          dnsForeign,
        });
        const warnings = settings.options?.['Automation Isolation']
          ? [
              {
                group: 'Automation',
                requested: '127.0.0.1 隔离端口与进程识别',
                selected:
                  'Stash .stoverride 不支持独立回环端口与进程路径正则，仅保留纯 API Key 域名隔离（ai_api_automation）',
              },
            ]
          : [];
        sendJson(response, 200, {
          target: targetSpec.id,
          filename: targetSpec.filename,
          mimeType: targetSpec.mimeType,
          text: result.text,
          warnings,
          skipped: [],
        });
      }
    } catch (error) {
      sendJson(response, 400, {
        error: error.message || '生成失败',
        ...(error.issues ? { issues: sanitizeIssueList(error.issues) } : {}),
      });
    }
  };
}

function createWorkbenchServer(options) {
  return http.createServer(createWorkbenchHandler(options));
}

if (require.main === module) {
  const server = createWorkbenchServer();
  server.on('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用，请关闭已有工作台后重试。` : '本地工作台启动失败',
    );
    process.exitCode = 1;
  });
  server.listen(PORT, '127.0.0.1', () => console.log(`本地工作台已启动：http://127.0.0.1:${PORT}/\n按 Ctrl+C 停止。`));
}

module.exports = {
  EXPORT_TARGETS,
  FetchError,
  SubscriptionParseError,
  createWorkbenchHandler,
  createWorkbenchServer,
  detectSystemProxy,
  discoverLocalWarpProfiles,
  fetchSubscription,
  isFakeIpAddress,
  isPublicAddress,
  mergeMihomoSources,
  parseMacProxy,
  parseSubscription,
  parseWindowsProxy,
  resolveProxyForUrl,
  schema,
  PORT,
};
