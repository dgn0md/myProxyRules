'use strict';

const { build } = require('./build');

function nativeRuleProviders() {
  const configs = [
    build().config,
    build({ settings: { options: { 拦截代理QUIC: true, Apple媒体代理: true } } }).config,
  ];
  const providers = new Map();
  for (const config of configs)
    for (const [name, spec] of Object.entries(config['rule-providers'])) providers.set(name, spec);
  return providers;
}

module.exports = { nativeRuleProviders };
