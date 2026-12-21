'use strict';

const fs = require('node:fs');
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
  { settings = {}, cdn = false, mixedPort = null, dnsCn = null, dnsForeign = null } = {},
) {
  const api = load();
  applySettings(api, settings);
  const options = api.ruleOptionsEnable;
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') {
      throw new Error(`配置项 ${key} 必须为 true 或 false`);
    }
  }
  const customGroupName = api.customNodes.length ? (options['Chain Proxy'] ? 'Chain Exit' : 'Custom Nodes') : null;
  api.validateGroupDefaults(api.groupDefaults, options, customGroupName);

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
    /^const groupDefaults = \{\};$/m,
    () => `const groupDefaults = ${JSON.stringify(api.groupDefaults, null, 2)};`,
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
      k === 'cloudflare' ? 'https://cloudflare-dns.com/dns-query#Proxy' : 'https://dns.quad9.net/dns-query#Proxy',
    );
    source = source.replace(
      /^const foreignDns = \[[^\]]+\];$/m,
      () => `const foreignDns = ${JSON.stringify(foreignUrls)};`,
    );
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
  buildCustomConcordScript,
  buildCustomMihomoScript,
};
