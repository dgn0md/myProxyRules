'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EMPTY_SHA256, replaceMarker, stampSha256 } = require('./artifact-sha');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_SCRIPT = path.join(ROOT, 'Script/mihomoScript.js');
const RAW_CONCORD_SCRIPT = path.join(ROOT, 'Script/concordScript.js');
const CDN_CONCORD_SCRIPT = path.join(ROOT, 'Script/concordScript.cdn.js');

const RAW_HASH_FIELD = /^([ \t]*\* 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;
const CDN_LINK =
  /^([ \t]*\* CDN 脚本：https:\/\/cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Script\/concordScript\.cdn\.js)$/gm;
const CDN_HASH_FIELD = /^([ \t]*\* 缓存 CDN SHA-256：)[0-9a-f]{64}$/gm;

function replaceOnce(source, target, replacement, label) {
  const first = source.indexOf(target);
  if (first === -1) {
    throw new Error(`Concord 转换失败：未找到目标片段（${label}）`);
  }
  if (source.indexOf(target, first + target.length) !== -1) {
    throw new Error(`Concord 转换失败：目标片段不唯一（${label}）`);
  }
  return source.slice(0, first) + replacement + source.slice(first + target.length);
}

function buildConcordScript(source) {
  let out = source;

  out = replaceOnce(
    out,
    ' * myProxyRules Mihomo 配置全量覆写脚本',
    ' * myProxyRules Concord 配置全量覆写脚本',
    '脚本标题',
  );
  out = replaceOnce(
    out,
    ' * Raw 脚本：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/mihomoScript.js',
    ' * Raw 脚本：https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Script/concordScript.js',
    'Raw 脚本链接',
  );
  out = replaceOnce(
    out,
    ' * CDN 脚本：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/mihomoScript.cdn.js',
    ' * CDN 脚本：https://cdn.jsdelivr.net/gh/dgn0md/myProxyRules@main/Script/concordScript.cdn.js',
    'CDN 脚本链接',
  );

  // Concord 不读取 BundleMRS.7z，移除 path-in-bundle
  out = replaceOnce(
    out,
    "    path: `./ruleset/${localName}.mrs`,\n    'path-in-bundle': `geo/geosite/${source}.mrs`,",
    '    path: `./ruleset/${localName}.mrs`,',
    'geositeProvider path-in-bundle',
  );
  out = replaceOnce(
    out,
    "    path: `./ruleset/${localName}.mrs`,\n    'path-in-bundle': `geo/geoip/${source}.mrs`,",
    '    path: `./ruleset/${localName}.mrs`,',
    'geoipProvider path-in-bundle',
  );

  // Concord 自动选优组采用原生 smart（不发送 LightGBM 模型字段），并按中性 smartPolicyPriority 输出权重（delay / factor）
  out = replaceOnce(
    out,
    "// url-test策略组通用配置\nconst urlTestBaseOption = {\n  ...groupBaseOption,\n  type: 'url-test',",
    [
      'function formatConcordPolicyPriority(entries) {',
      "  if (!Array.isArray(entries)) throw new Error('smartPolicyPriority 必须是数组');",
      "  if (!entries.length) return '';",
      '  return entries',
      '    .map((entry, index) => {',
      "      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {",
      '        throw new Error(`smartPolicyPriority[${index}] 必须是包含 pattern 与 priority 的对象`);',
      '      }',
      '      const { pattern, priority } = entry;',
      "      if (typeof pattern !== 'string' || !pattern || /[:;\\r\\n]/.test(pattern)) {",
      '        throw new Error(`smartPolicyPriority[${index}].pattern 必须是非空字符串且不含 ":"、";" 或换行`);',
      '      }',
      '      if (/\\(\\?(?:=|!|<=|<!)/.test(pattern)) {',
      '        throw new Error(`smartPolicyPriority[${index}].pattern 不允许使用环视语法`);',
      '      }',
      '      new RegExp(pattern);',
      "      if (typeof priority !== 'number' || !Number.isFinite(priority) || priority <= 0) {",
      '        throw new Error(`smartPolicyPriority[${index}].priority 必须是正有限数值`);',
      '      }',
      '      const factor = Number(priority.toFixed(4));',
      '      if (factor <= 0) throw new Error(`smartPolicyPriority[${index}].priority 换算后不可为 0`);',
      '      return `${pattern}:${factor}`;',
      '    })',
      "    .join(';');",
      '}',
      '',
      'const concordPolicyPriority = formatConcordPolicyPriority(smartPolicyPriority);',
      '',
      '// smart策略组通用配置（Concord 原生支持，无需 LightGBM 参数）',
      'const urlTestBaseOption = {',
      '  ...groupBaseOption,',
      "  type: 'smart',",
      "  ...(concordPolicyPriority ? { 'policy-priority': concordPolicyPriority } : {}),",
    ].join('\n'),
    'smart 策略组通用配置',
  );

  // 更新主入口注释
  out = replaceOnce(
    out,
    ' * 主入口：覆写机场订阅配置，生成完整 mihomo 配置',
    ' * 主入口：覆写机场订阅配置，生成完整 concord 配置',
    '主入口注释',
  );

  // Concord 内置独立 Rust/sing-tun 栈，移除 inert/t2 的 stack 与 auto-redirect
  out = replaceOnce(
    out,
    "    tun: {\n      enable: true,\n      stack: 'mips',\n      mtu: 1500,\n      'auto-route': true,\n      'strict-route': true,\n      'auto-redirect': true,",
    "    tun: {\n      enable: true,\n      mtu: 1500,\n      'auto-route': true,\n      'strict-route': true,",
    'tun 配置适配',
  );

  // Concord 禁止 classical 规则集内嵌套引用 classical 规则集；将 Block Proxy QUIC 展开为顶层原生 AND 规则
  out = replaceOnce(
    out,
    "  if (options['Block Proxy QUIC']) {\n    providers.block_foreign_quic = buildQuicBlock(config['proxy-groups'], routes, active);\n    routes.splice(safety.length, 0, 'RULE-SET,block_foreign_quic,REJECT');\n  }",
    "  if (options['Block Proxy QUIC']) {\n    routes.splice(safety.length, 0, `${buildQuicBlockCondition(config['proxy-groups'], routes, active)},REJECT`);\n  }",
    'Block Proxy QUIC 顶层逻辑规则',
  );

  // 移除不再使用的 buildQuicBlock 包装函数
  out = replaceOnce(
    out,
    '\n\n/** 提前拒绝代理 UDP/443，同时豁免国内集合、显式直连和首项为 Direct 的大流量组。 */\nfunction buildQuicBlock(groups, routes, active) {\n  return inlineClassicalProvider([buildQuicBlockCondition(groups, routes, active)]);\n}',
    '',
    '移除冗余 buildQuicBlock',
  );

  const { text, sha256 } = stampSha256(out, RAW_HASH_FIELD, 'Concord 脚本必须且只能包含一个 Raw SHA-256 标识');
  return { text, sha256 };
}

function buildConcordCdnScript(concordSource) {
  const rawSha256 = stampSha256(
    concordSource,
    RAW_HASH_FIELD,
    'Concord 脚本必须且只能包含一个 Raw SHA-256 标识',
  ).sha256;
  const template = replaceMarker(
    concordSource,
    CDN_LINK,
    (line) => `${line}\n *\n * 缓存 CDN SHA-256：${EMPTY_SHA256}`,
    'Concord 源脚本必须且只能包含一个 CDN 脚本链接',
  );
  const { text, sha256: cdnSha256 } = stampSha256(
    template,
    CDN_HASH_FIELD,
    'Concord CDN 脚本必须且只能包含一个 CDN SHA-256 标识',
  );
  return { text, rawSha256, cdnSha256 };
}

function writeConcordScripts({ check = false } = {}) {
  const mihomoSource = fs.readFileSync(SOURCE_SCRIPT, 'utf8');
  const rawResult = buildConcordScript(mihomoSource);
  const cdnResult = buildConcordCdnScript(rawResult.text);

  if (check) {
    if (!fs.existsSync(RAW_CONCORD_SCRIPT) || fs.readFileSync(RAW_CONCORD_SCRIPT, 'utf8') !== rawResult.text) {
      throw new Error('Concord Raw 脚本已过期，请运行 node tools/build-concord-script.js 重新生成');
    }
    if (!fs.existsSync(CDN_CONCORD_SCRIPT) || fs.readFileSync(CDN_CONCORD_SCRIPT, 'utf8') !== cdnResult.text) {
      throw new Error('Concord CDN 脚本已过期，请运行 node tools/build-concord-script.js 重新生成');
    }
    return { rawSha256: rawResult.sha256, cdnSha256: cdnResult.cdnSha256 };
  }

  fs.writeFileSync(RAW_CONCORD_SCRIPT, rawResult.text);
  fs.writeFileSync(CDN_CONCORD_SCRIPT, cdnResult.text);
  return { rawSha256: rawResult.sha256, cdnSha256: cdnResult.cdnSha256 };
}

function cli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new Error('用法：node tools/build-concord-script.js [--check]');
  }
  const check = args[0] === '--check';
  const { rawSha256, cdnSha256 } = writeConcordScripts({ check });
  console.log(`${check ? 'Verified' : 'Generated'} Concord scripts (Raw ${rawSha256}; CDN ${cdnSha256})`);
}

if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildConcordCdnScript, buildConcordScript, writeConcordScripts };
