'use strict';
const { stampSha256 } = require('./artifact-sha');

const RAW_HASH_FIELD = /^([ \t]*# 最新 Raw SHA-256：)[0-9a-f]{64}$/gm;

function updateConfigSha256(source) {
  return stampSha256(source, RAW_HASH_FIELD, 'YAML 必须且只能包含一个 Raw SHA-256 标识');
}

function computeConfigSha256(source) {
  return updateConfigSha256(source).sha256;
}

module.exports = { computeConfigSha256, updateConfigSha256 };
