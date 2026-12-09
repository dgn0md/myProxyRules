'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { stampSha256 } = require('./artifact-sha');

const SCRIPT = path.resolve(__dirname, '../Script/mihomoScript.js');
const RAW_SHA_FIELD = /^([ \t]*\* 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;

function updateScriptSha256(source) {
  return stampSha256(source, RAW_SHA_FIELD, '脚本必须且只能包含一个对应的 SHA-256 标识行');
}

function computeScriptSha256(source) {
  return updateScriptSha256(source).sha256;
}

function updateFile({ check = false } = {}) {
  const source = fs.readFileSync(SCRIPT, 'utf8');
  const result = updateScriptSha256(source);
  if (check && result.text !== source) throw new Error('脚本 SHA-256 标识已过期，请运行 GitHub Actions 更新配置');
  if (!check && result.text !== source) fs.writeFileSync(SCRIPT, result.text);
  return result.sha256;
}

function cli(args) {
  if (args.length !== 1 || !['--update', '--check'].includes(args[0]))
    throw new Error('用法：node tools/script-sha.js --update|--check');
  const sha256 = updateFile({ check: args[0] === '--check' });
  console.log(`Script SHA-256: ${sha256}`);
}

module.exports = { computeScriptSha256, updateScriptSha256 };
if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
