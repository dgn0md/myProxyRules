'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { CDN_HASH_FIELD, EMPTY_SHA256, assertRawHeaderSha256, replaceMarker, stampSha256 } = require('./artifact-sha');
const { computeScriptSha256 } = require('./script-sha');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'Script/mihomoScript.js');
const CDN_SCRIPT = path.join(ROOT, 'Script/mihomoScript.cdn.js');
const CDN_LINK =
  /^([ \t]*\* CDN 脚本：https:\/\/cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Script\/mihomoScript\.cdn\.js)$/gm;

function stampCdnScript(source) {
  return stampSha256(source, CDN_HASH_FIELD, 'CDN 脚本必须且只能包含一个 CDN SHA-256 标识');
}

function computeCdnScriptSha256(source) {
  return stampCdnScript(source).sha256;
}

function buildCdnScript(source) {
  const sourceSha256 = computeScriptSha256(source);
  const template = replaceMarker(
    source,
    CDN_LINK,
    (line) => `${line}\n *\n * 缓存 CDN SHA-256：${EMPTY_SHA256}`,
    '源脚本必须且只能包含一个 CDN 脚本链接',
  );
  const { text, sha256: cdnSha256 } = stampCdnScript(template);
  return { text, sourceSha256, cdnSha256 };
}

function writeCdnScript({ check = false } = {}) {
  const source = fs.readFileSync(SCRIPT, 'utf8');
  assertRawHeaderSha256(source, 'Script/mihomoScript.js');
  const result = buildCdnScript(source);
  if (check) {
    if (!fs.existsSync(CDN_SCRIPT) || fs.readFileSync(CDN_SCRIPT, 'utf8') !== result.text)
      throw new Error('CDN 脚本已过期，请运行 node tools/build-cdn-script.js 重新生成');
    return result;
  }
  fs.writeFileSync(CDN_SCRIPT, result.text);
  return result;
}

function cli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check'))
    throw new Error('用法：node tools/build-cdn-script.js [--check]');
  const check = args[0] === '--check';
  const { sourceSha256, cdnSha256 } = writeCdnScript({ check });
  console.log(`${check ? 'Verified' : 'Generated'} CDN script (Raw ${sourceSha256}; CDN ${cdnSha256})`);
}

if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildCdnScript, computeCdnScriptSha256 };
