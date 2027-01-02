'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { replaceMarker } = require('./artifact-sha');
const { load, applySettings } = require('./build');
const { normalizeMixedPort } = require('./shared-utils');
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
  const customExitNames =
    options['Chain Proxy'] && api.customNodes.length > 1
      ? api.buildCustomGroup([], api.customNodes).customProxies.map((node) => node.name)
      : [];
  api.validateGroupDefaults(api.groupDefaults, options, customGroupName, customExitNames);

  const selectedCn =
    dnsCn !== null && dnsCn !== undefined
      ? normalizeDnsProviders(dnsCn, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH')
      : null;
  const selectedForeign =
    dnsForeign !== null && dnsForeign !== undefined
      ? normalizeDnsProviders(dnsForeign, DNS_FOREIGN_SERVERS, DEFAULT_DNS_FOREIGN, '海外 DoH')
      : null;

  let source = fs.readFileSync(scriptPath, 'utf8');
  source = replaceMarker(
    source,
    /^ \* 最新 Raw SHA-256：.*\n/gm,
    () => ' * 导出模式：myProxyRules 本地工作台自定义脚本\n',
    '无法定位脚本 Raw SHA-256 头部标识',
  );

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

  source = replaceMarker(
    source,
    /^const customNodes = \[\];$/gm,
    () => `const customNodes = ${JSON.stringify(api.customNodes, null, 2)};`,
    '无法定位脚本 customNodes 声明',
  );
  source = replaceMarker(
    source,
    /^const chainRelayNodes = \[\];$/gm,
    () => `const chainRelayNodes = ${JSON.stringify(api.chainRelayNodes, null, 2)};`,
    '无法定位脚本 chainRelayNodes 声明',
  );
  source = replaceMarker(
    source,
    /^const groupDefaults = \{\};$/gm,
    () => `const groupDefaults = ${JSON.stringify(api.groupDefaults, null, 2)};`,
    '无法定位脚本 groupDefaults 声明',
  );

  if (cdn) {
    source = replaceMarker(
      source,
      /^const repoRuleSetBaseUrl = 'https:\/\/raw\.githubusercontent\.com\/dgn0md\/myProxyRules\/main\/Rules\/';$/gm,
      () => "const repoRuleSetBaseUrl = 'https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Rules/';",
      '无法定位脚本 repoRuleSetBaseUrl 声明',
    );
  }

  if (selectedCn) {
    const cnUrls = selectedCn.map((k) => `${DNS_CN_SERVERS[k].dohUrl}#DIRECT`);
    const bootUrls = selectedCn.map((k) => DNS_CN_SERVERS[k].bootstrapUrl);
    source = replaceMarker(
      source,
      /^const domesticDns = \[[^\]]+\];$/gm,
      () => `const domesticDns = ${JSON.stringify(cnUrls)};`,
      '无法定位脚本 domesticDns 声明',
    );
    source = replaceMarker(
      source,
      /^const bootstrapDns = \[\n[\s\S]*?\n\];$/gm,
      () => `const bootstrapDns = ${JSON.stringify(bootUrls, null, 2)};`,
      '无法定位脚本 bootstrapDns 声明',
    );
  }

  if (selectedForeign) {
    const foreignUrls = selectedForeign.map((k) => `${DNS_FOREIGN_SERVERS[k].dohUrl}#Proxy`);
    source = replaceMarker(
      source,
      /^const foreignDns = \[[^\]]+\];$/gm,
      () => `const foreignDns = ${JSON.stringify(foreignUrls)};`,
      '无法定位脚本 foreignDns 声明',
    );
  }

  const normalizedPort = normalizeMixedPort(mixedPort);
  if (normalizedPort != null && normalizedPort !== 0) {
    const anchor = "    'allow-lan': true,\n";
    if (!source.includes(anchor)) {
      throw new Error("无法在脚本中定位 'allow-lan': true, 以写入 mixed-port");
    }
    source = source.replace(anchor, () => `    'mixed-port': ${normalizedPort},\n${anchor}`);
  }

  const sandbox = {};
  vm.createContext(sandbox);
  new vm.Script(`${source}\n;globalThis.__verifyMain = main;`, { filename }).runInContext(sandbox, { timeout: 5000 });
  if (typeof sandbox.__verifyMain !== 'function') {
    throw new Error('生成的自定义脚本缺少 main 入口');
  }
  sandbox.__verifyMain({
    proxies: [
      {
        name: '🇺🇸 Verify Node',
        type: 'ss',
        server: '192.0.2.1',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'verify-password',
        udp: true,
      },
    ],
  });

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
