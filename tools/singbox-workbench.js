'use strict';

const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const { load, optionDescriptions } = require('./build');
const { buildSingbox } = require('./build-singbox');

const PORT = 18847;
const MAX_REQUEST = 12 * 1024 * 1024;
const MAX_SUBSCRIPTION = 4 * 1024 * 1024;
const PUBLIC_DIR = path.join(__dirname, '..', 'Workbench');
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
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

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 6 && new URL(`http://[${address}]/`).hostname.toLowerCase().startsWith('[::ffff:')) return false;
  return family > 0 && !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

async function resolveTarget(url) {
  if (url.protocol !== 'https:' || !url.hostname || url.hostname.endsWith('.local') || url.hostname === 'localhost') {
    throw new Error('订阅地址必须使用公网 HTTPS');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const literal = net.isIP(hostname);
  const addresses = literal
    ? [{ address: hostname, family: literal }]
    : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw new Error('订阅地址解析到不可访问的网络');
  }
  return addresses[0];
}

async function fetchSubscription(rawUrl, redirects = 0) {
  if (redirects > 3) throw new Error('订阅重定向次数过多');
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('订阅地址格式无效');
  }
  const resolved = await resolveTarget(url);
  return new Promise((resolve, reject) => {
    const request = https.request(
      url,
      {
        method: 'GET',
        agent: false,
        family: resolved.family,
        lookup: (_name, _options, callback) => callback(null, resolved.address, resolved.family),
        headers: { accept: 'text/yaml, application/yaml, text/plain, */*', 'user-agent': 'mihomo' },
        timeout: 20000,
      },
      (response) => {
        const status = response.statusCode || 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          let next;
          try {
            next = new URL(response.headers.location, url).href;
          } catch {
            reject(new Error('订阅重定向地址无效'));
            return;
          }
          fetchSubscription(next, redirects + 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          reject(new Error(`订阅服务器返回 HTTP ${status}`));
          return;
        }
        let size = 0;
        const chunks = [];
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_SUBSCRIPTION) {
            request.destroy(new Error('订阅文件过大'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        response.on('error', reject);
      },
    );
    request.on('timeout', () => request.destroy(new Error('订阅请求超时')));
    request.on('error', () => reject(new Error('订阅请求失败，请检查网络和地址')));
    request.end();
  });
}

function schema() {
  const api = load();
  const descriptions = optionDescriptions();
  return {
    options: Object.entries(api.ruleOptionsEnable).map(([name, value]) => ({
      name,
      value,
      description: descriptions[name] || '',
      supported: name !== 'Hide Manual Region Groups',
    })),
    groups: api.displayOrder
      .filter((spec) => spec.members !== 'nodes' && spec.members !== 'block')
      .map((spec) => ({
        name: spec.name,
        option: spec.option || spec.name,
        first: spec.first || 'Proxy',
        choices:
          spec.members === 'regions'
            ? [...api.serviceRegionNames]
            : [
                'Proxy',
                'Manual',
                api.autoGroup,
                ...api.regionDefinitions.map((region) => region.name),
                ...(spec.allowDirect ? ['Direct'] : []),
              ],
      })),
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

function parseSubscription(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_SUBSCRIPTION)
    throw new Error('订阅内容无效或过大');
  const document = YAML.parseDocument(text, { uniqueKeys: true });
  if (document.errors.length) throw new Error('订阅 YAML 无法解析，请检查文件格式');
  return document.toJS({ maxAliasCount: 100 });
}

function createWorkbenchHandler({ fetcher = fetchSubscription } = {}) {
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
    if (request.method !== 'POST' || route !== '/api/generate') {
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
    try {
      const body = await readBody(request);
      if (!Array.isArray(body.sources) || !body.sources.length || body.sources.length > 64)
        throw new Error('请选择 1 至 64 个订阅');
      const sources = [];
      for (const source of body.sources) {
        if (!source || typeof source !== 'object') throw new Error('订阅信息无效');
        let text;
        try {
          text = source.kind === 'file' ? source.content : await fetcher(source.url);
        } catch {
          throw new Error(`订阅「${String(source.label || '未命名').slice(0, 80)}」拉取失败，请检查网络和地址`);
        }
        try {
          sources.push({ id: source.id, label: source.label, subscription: parseSubscription(text) });
        } catch {
          throw new Error(`订阅「${String(source.label || '未命名').slice(0, 80)}」的 YAML 内容无效或过大`);
        }
      }
      const settings = {
        options: body.options || {},
        groupDefaults: body.groupDefaults || {},
        customProxies: body.customProxies || [],
      };
      const result = buildSingbox({
        settings,
        sources,
        cdn: Boolean(body.cdn),
        mixedPort: body.mixedPort == null || body.mixedPort === '' ? null : Number(body.mixedPort),
        dnsCn: body.dnsCn || 'ali',
        dnsForeign: body.dnsForeign || 'cloudflare',
      });
      sendJson(response, 200, { config: result.config, warnings: result.warnings });
    } catch (error) {
      sendJson(response, 400, {
        error: error.message || '生成失败',
        ...(error.issues ? { issues: error.issues } : {}),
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
  createWorkbenchHandler,
  createWorkbenchServer,
  fetchSubscription,
  isPublicAddress,
  parseSubscription,
  schema,
  PORT,
};
