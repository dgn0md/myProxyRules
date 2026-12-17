'use strict';

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const vm = require('node:vm');
const { load, applySettings } = require('./build');
const {
  DNS_CN_SERVERS,
  DNS_FOREIGN_SERVERS,
  DEFAULT_DNS_CN,
  DEFAULT_DNS_FOREIGN,
  normalizeDnsProviders,
} = require('./singbox-dns');

const ROOT = path.resolve(__dirname, '..');
const MIHOMO_SCRIPT_PATH = path.join(ROOT, 'Script/mihomoScript.js');
const CONCORD_SCRIPT_PATH = path.join(ROOT, 'Script/concordScript.js');
const DEFAULT_WARP_SERVER = '162.159.192.1';
const DEFAULT_WARP_PORT = 2408;
const DEFAULT_WARP_MTU = 1280;
const DEFAULT_WARP_PUBLIC_KEY = 'bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=';

class WgcfParseError extends Error {}

function parseReservedInput(raw) {
  if (raw === undefined || raw === null) return undefined;
  const text = String(raw).trim();
  if (!text) return undefined;
  const bracketed = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text;
  if (bracketed.includes(',')) {
    const nums = bracketed.split(',').map((part) => Number(part.trim()));
    if (nums.length !== 3 || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      throw new WgcfParseError('Reserved 数组必须是 3 个 0 至 255 的整数');
    }
    return nums;
  }
  const bytes = Buffer.from(text, 'base64');
  if (bytes.length === 3 && bytes.toString('base64') === text) {
    return [bytes[0], bytes[1], bytes[2]];
  }
  throw new WgcfParseError('Reserved 格式无效，请填写如 [1, 2, 3] 或 4 位 Base64');
}

function parseEndpoint(raw) {
  const text = String(raw || '').trim();
  if (!text) return { server: DEFAULT_WARP_SERVER, port: DEFAULT_WARP_PORT };
  let host;
  let portText;
  if (text.startsWith('[')) {
    const closeIdx = text.indexOf(']');
    if (closeIdx === -1) throw new WgcfParseError('Endpoint IPv6 格式无效');
    host = text.slice(1, closeIdx).trim();
    const rest = text.slice(closeIdx + 1).trim();
    if (rest.startsWith(':')) portText = rest.slice(1).trim();
  } else {
    const lastColon = text.lastIndexOf(':');
    if (lastColon > 0 && text.indexOf(':') === lastColon) {
      host = text.slice(0, lastColon).trim();
      portText = text.slice(lastColon + 1).trim();
    } else {
      host = text;
    }
  }
  if (!host) throw new WgcfParseError('Endpoint 地址不能为空');
  if (host.toLowerCase() === 'engage.cloudflareclient.com') {
    host = DEFAULT_WARP_SERVER;
  }
  const port = portText ? Number(portText) : DEFAULT_WARP_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new WgcfParseError('Endpoint 端口无效');
  }
  return { server: host, port };
}

function stripAddressCidr(token) {
  const trimmed = String(token || '').trim();
  if (!trimmed) return '';
  const slash = trimmed.indexOf('/');
  return slash === -1 ? trimmed : trimmed.slice(0, slash).trim();
}

function parseWgcfProfile(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new WgcfParseError('请粘贴 wgcf-profile.conf 配置文本');
  }
  const sections = { interface: {}, peer: {} };
  let current = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch) {
      const name = sectionMatch[1].trim().toLowerCase();
      current = name === 'interface' || name === 'peer' ? name : null;
      continue;
    }
    if (!current) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const value = line.slice(eqIdx + 1).trim();
    if (value) {
      sections[current][key] =
        key === 'address' && sections[current][key] ? `${sections[current][key]}, ${value}` : value;
    }
  }

  const privateKey = sections.interface.privatekey || '';
  if (!privateKey) {
    throw new WgcfParseError('未在 [Interface] 中找到 PrivateKey');
  }
  const privBuf = Buffer.from(privateKey, 'base64');
  if (privBuf.length !== 32 || privBuf.toString('base64') !== privateKey) {
    throw new WgcfParseError('PrivateKey 必须是有效的 32 字节 Base64 密钥');
  }

  const rawAddresses = (sections.interface.address || '').split(',').map(stripAddressCidr).filter(Boolean);
  const ip = rawAddresses.find((addr) => net.isIP(addr) === 4) || '';
  const ipv6 = rawAddresses.find((addr) => net.isIP(addr) === 6) || '';
  if (!ip) {
    throw new WgcfParseError('未在 [Interface] Address 中找到有效的 IPv4 地址');
  }

  const publicKey = sections.peer.publickey || DEFAULT_WARP_PUBLIC_KEY;
  const pubBuf = Buffer.from(publicKey, 'base64');
  if (pubBuf.length !== 32 || pubBuf.toString('base64') !== publicKey) {
    throw new WgcfParseError('PublicKey 必须是有效的 32 字节 Base64 密钥');
  }

  const { server, port } = parseEndpoint(sections.peer.endpoint);
  const mtu = sections.interface.mtu ? Number(sections.interface.mtu) : DEFAULT_WARP_MTU;
  if (!Number.isInteger(mtu) || mtu < 576 || mtu > 1500) {
    throw new WgcfParseError('MTU 无效，需为 576 至 1500 的整数');
  }
  const rawReserved = sections.interface.reserved ?? sections.peer.reserved;
  const reserved = parseReservedInput(rawReserved);

  return {
    privateKey,
    publicKey,
    ip,
    ...(ipv6 ? { ipv6 } : {}),
    server,
    port,
    mtu,
    ...(reserved ? { reserved } : {}),
  };
}

function replaceBoolOptionInSource(source, key, value) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quotedPattern = new RegExp(`(^\\s*(?:'${escaped}'|"${escaped}"|${escaped})\\s*:\\s*)(?:true|false)(,)`, 'm');
  if (!quotedPattern.test(source)) {
    throw new Error(`无法在脚本中定位配置开关：${key}`);
  }
  return source.replace(quotedPattern, (_match, prefix, suffix) => `${prefix}${value}${suffix}`);
}

function buildCustomOverrideScript(
  scriptPath,
  filename,
  { settings = {}, cdn = false, mixedPort = null, automationPort = null, dnsCn = null, dnsForeign = null } = {},
) {
  const api = load();
  applySettings(api, settings);
  const options = api.ruleOptionsEnable;
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') {
      throw new Error(`配置项 ${key} 必须为 true 或 false`);
    }
  }
  const normalizedWarp = api.normalizeWarpProfiles(api.warpProfiles, options);
  const customGroupName = api.customNodes.length ? (options['Chain Proxy'] ? 'Chain Exit' : 'Custom Nodes') : null;
  api.validateGroupDefaults(api.groupDefaults, options, normalizedWarp, customGroupName);
  const effectiveMixedPort = mixedPort === 0 ? null : mixedPort != null ? mixedPort : 7890;
  const requestedAutomationPort = automationPort ?? settings.automationPort ?? null;
  if (requestedAutomationPort != null) {
    api.automationConfig.port = api.validateAutomationPort(requestedAutomationPort, effectiveMixedPort);
  } else if (options['Automation Isolation']) {
    api.validateAutomationPort(api.automationConfig.port, effectiveMixedPort);
  }

  const selectedCn =
    dnsCn !== null && dnsCn !== undefined
      ? normalizeDnsProviders(dnsCn, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH')
      : null;
  const selectedForeign =
    dnsForeign !== null && dnsForeign !== undefined
      ? normalizeDnsProviders(dnsForeign, DNS_FOREIGN_SERVERS, DEFAULT_DNS_FOREIGN, '海外 DoH')
      : null;

  let source = fs.readFileSync(scriptPath, 'utf8');
  source = source.replace(/^ \* 最新 Raw SHA-256：.*\n/m, () => ' * 导出模式：myProxyRules 本地工作台自定义脚本\n');

  const startMarker = 'const ruleOptionsEnable = {\n';
  const endMarker = '\n};\n';
  const optStart = source.indexOf(startMarker);
  const optEnd = source.indexOf(endMarker, optStart);
  if (optStart === -1 || optEnd === -1) {
    throw new Error('无法定位脚本 ruleOptionsEnable 区块');
  }
  let optBlock = source.slice(optStart, optEnd + endMarker.length);
  for (const [key, value] of Object.entries(options)) {
    optBlock = replaceBoolOptionInSource(optBlock, key, value);
  }
  source = source.slice(0, optStart) + optBlock + source.slice(optEnd + endMarker.length);

  source = source.replace(
    /^const customNodes = \[\];$/m,
    () => `const customNodes = ${JSON.stringify(api.customNodes, null, 2)};`,
  );
  source = source.replace(
    /^const warpProfiles = \[\];$/m,
    () => `const warpProfiles = ${JSON.stringify(api.warpProfiles, null, 2)};`,
  );
  source = source.replace(
    /^const groupDefaults = \{\};$/m,
    () => `const groupDefaults = ${JSON.stringify(api.groupDefaults, null, 2)};`,
  );
  source = source.replace(
    /^const automationConfig = \{ port: automationDefaultPort \};$/m,
    () => `const automationConfig = { port: ${api.automationConfig.port} };`,
  );

  if (cdn) {
    source = source.replace(
      "const repoRuleSetBaseUrl = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';",
      () => "const repoRuleSetBaseUrl = 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/';",
    );
    source = source.replace(
      "url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/AppleProxy/AppleProxy.yaml',",
      () =>
        "url: 'https://cdn.jsdelivr.net/gh/blackmatrix7/ios_rule_script@master/rule/Clash/AppleProxy/AppleProxy.yaml',",
    );
  }

  if (selectedCn) {
    const cnUrls = selectedCn.map((k) =>
      k === 'ali' ? 'https://dns.alidns.com/dns-query#DIRECT' : 'https://doh.pub/dns-query#DIRECT',
    );
    const bootUrls = selectedCn.map((k) =>
      k === 'ali'
        ? 'https://223.5.5.5/dns-query#DIRECT&name-cert-verify=dns.alidns.com'
        : 'https://1.12.12.12/dns-query#DIRECT&name-cert-verify=doh.pub',
    );
    source = source.replace(
      /^const domesticDns = \[[^\]]+\];$/m,
      () => `const domesticDns = ${JSON.stringify(cnUrls)};`,
    );
    source = source.replace(
      /^const bootstrapDns = \[\n[\s\S]*?\n\];$/m,
      () => `const bootstrapDns = ${JSON.stringify(bootUrls, null, 2)};`,
    );
  }

  if (selectedForeign) {
    const foreignUrls = selectedForeign.map((k) =>
      k === 'cloudflare' ? 'https://cloudflare-dns.com/dns-query#Proxy' : 'https://dns.google/dns-query#Proxy',
    );
    source = source.replace(
      /^const foreignDns = \[[^\]]+\];$/m,
      () => `const foreignDns = ${JSON.stringify(foreignUrls)};`,
    );
    const warpDns = selectedForeign[0] === 'google' ? 'https://8.8.8.8/dns-query' : 'https://1.1.1.1/dns-query';
    source = source.replace("dns: ['https://1.1.1.1/dns-query'],", () => `dns: ['${warpDns}'],`);
  }

  if (mixedPort === 0) {
    source = source.replace(/^\s*'mixed-port': 7890,\n/m, '');
  } else if (mixedPort != null) {
    if (!Number.isInteger(mixedPort) || mixedPort < 1 || mixedPort > 65535) {
      throw new Error(`无效混合端口：${mixedPort}`);
    }
    source = source.replace("'mixed-port': 7890,", () => `'mixed-port': ${mixedPort},`);
  }

  const sandbox = {};
  vm.createContext(sandbox);
  new vm.Script(`${source}\n;globalThis.__verifyMain = main;`, { filename }).runInContext(sandbox, { timeout: 5000 });
  if (typeof sandbox.__verifyMain !== 'function') {
    throw new Error('生成的自定义脚本缺少 main 入口');
  }

  return source;
}

function buildCustomMihomoScript(opts = {}) {
  return buildCustomOverrideScript(MIHOMO_SCRIPT_PATH, 'mihomoScript.custom.js', opts);
}

function buildCustomConcordScript(opts = {}) {
  return buildCustomOverrideScript(CONCORD_SCRIPT_PATH, 'concordScript.custom.js', opts);
}

module.exports = {
  WgcfParseError,
  buildCustomConcordScript,
  buildCustomMihomoScript,
  parseWgcfProfile,
  parseReservedInput,
};
