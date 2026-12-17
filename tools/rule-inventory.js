'use strict';

const { build } = require('./build');

/** Union of providers required by the default and proxy-QUIC validation configurations. */
function ruleInventory() {
  const configs = [
    build().config,
    build({ settings: { options: { 'Block Proxy QUIC': true } } }).config,
    build({ settings: { options: { 'Automation Isolation': true } } }).config,
  ];
  const providers = new Map();
  for (const config of configs)
    for (const [name, spec] of Object.entries(config['rule-providers'])) providers.set(name, spec);
  return providers;
}

module.exports = { ruleInventory };
