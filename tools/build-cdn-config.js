'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { EMPTY_SHA256, replaceMarker, stampSha256 } = require('./artifact-sha');
const { computeConfigSha256 } = require('./config-sha');

const ROOT = path.resolve(__dirname, '..');
const RAW_CONFIG = path.join(ROOT, 'Config/mihomoConfig.yaml');
const CDN_CONFIG = path.join(ROOT, 'Config/mihomoConfig.cdn.yaml');
const CDN_LINK =
  /^([ \t]*# CDN 配置：https:\/\/cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Config\/mihomoConfig\.cdn\.yaml)$/gm;
const CDN_HASH_FIELD = /^([ \t]*# 缓存 CDN SHA-256：)[0-9a-f]{64}$/gm;
const RAW_HASH_FIELD = /^# 最新 Raw SHA-256：([0-9a-f]{64})$/gm;

function stampCdnConfig(source) {
  return stampSha256(source, CDN_HASH_FIELD, 'CDN YAML必须且只能包含一个 CDN SHA-256 标识');
}

function buildCdnConfig(source) {
  const rawSha256 = computeConfigSha256(source);
  const rawHashes = [...source.matchAll(RAW_HASH_FIELD)];
  if (rawHashes.length !== 1 || rawHashes[0][1] !== rawSha256) throw new Error('源 YAML 的 Raw SHA-256 标识已过期');

  const template = replaceMarker(
    source,
    CDN_LINK,
    (line) => `${line}\n# 缓存 CDN SHA-256：${EMPTY_SHA256}`,
    '源 YAML必须且只能包含一个 CDN YAML链接',
  );
  const { text, sha256: cdnSha256 } = stampCdnConfig(template);
  return { text, rawSha256, cdnSha256 };
}

function writeCdnConfig({ check = false } = {}) {
  const source = fs.readFileSync(RAW_CONFIG, 'utf8');
  const result = buildCdnConfig(source);
  if (check) {
    if (!fs.existsSync(CDN_CONFIG) || fs.readFileSync(CDN_CONFIG, 'utf8') !== result.text)
      throw new Error('CDN YAML 已过期，请等待 GitHub Actions 重新生成');
    return result;
  }
  fs.writeFileSync(CDN_CONFIG, result.text, { mode: 0o600 });
  return result;
}

function cli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check'))
    throw new Error('用法：node tools/build-cdn-config.js [--check]');
  const check = args[0] === '--check';
  const { rawSha256, cdnSha256 } = writeCdnConfig({ check });
  console.log(`${check ? 'Verified' : 'Generated'} CDN YAML (Raw ${rawSha256}; CDN ${cdnSha256})`);
}

if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
