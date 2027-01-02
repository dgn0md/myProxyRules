'use strict';

const { createHash } = require('node:crypto');

const EMPTY_SHA256 = '0'.repeat(64);
const RAW_SHA_FIELD = /^([ \t]*\* 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;
const CDN_HASH_FIELD = /^([ \t]*\* 缓存 CDN SHA-256：)[0-9a-f]{64}$/gm;

/** Replace one complete header field. Missing or duplicate markers signal a broken artifact template. */
function replaceMarker(source, pattern, replace, message) {
  if (!(pattern instanceof RegExp) || !pattern.global) {
    throw new Error('replaceMarker 要求传入带 global 标志的 RegExp');
  }
  pattern.lastIndex = 0;
  let matches = 0;
  const text = source.replace(pattern, (...args) => {
    matches++;
    return replace(...args);
  });
  if (matches !== 1) throw new Error(message);
  return text;
}

/** Hash the exact UTF-8 text with its own identifier zeroed to avoid a self-referential digest. */
function stampSha256(source, pattern, message) {
  const replace = (value) => replaceMarker(source, pattern, (_line, prefix) => prefix + value, message);
  const sha256 = createHash('sha256').update(replace(EMPTY_SHA256), 'utf8').digest('hex');
  return { text: replace(sha256), sha256 };
}

function assertRawHeaderSha256(source, label = '源脚本') {
  RAW_SHA_FIELD.lastIndex = 0;
  const match = RAW_SHA_FIELD.exec(source);
  if (!match) throw new Error(`${label}缺少最新 Raw SHA-256 标识`);
  const embedded = match[0].slice(match[1].length);
  const expected = stampSha256(source, RAW_SHA_FIELD, `${label}必须且只能包含一个 Raw SHA-256 标识`).sha256;
  if (embedded !== expected) {
    throw new Error(`${label}头部 Raw SHA-256 已过期（期望 ${expected}），请先运行 node tools/script-sha.js --update`);
  }
  return expected;
}

module.exports = { CDN_HASH_FIELD, EMPTY_SHA256, RAW_SHA_FIELD, assertRawHeaderSha256, replaceMarker, stampSha256 };
