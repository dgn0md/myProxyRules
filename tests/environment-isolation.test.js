'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

test(
  'local runtime resolves dependencies only from its platform tree',
  { skip: process.env.MYPROXY_LOCAL_RUNTIME !== '1' },
  () => {
    const root = path.resolve(__dirname, '..');
    const platform = `${process.platform}-${process.arch}`;
    const modules = path.join(root, 'node_modules', '.platform', platform, 'node_modules');
    assert.ok(require.resolve('yaml').startsWith(modules + path.sep));

    const fixture = `myproxy-isolation-${randomUUID()}`;
    const directory = path.join(root, 'node_modules', fixture);
    const file = path.join(directory, 'index.js');
    fs.mkdirSync(directory);
    try {
      fs.writeFileSync(file, 'module.exports = true;');
      assert.throws(() => require.resolve(fixture), { code: 'MODULE_NOT_FOUND' });
    } finally {
      fs.rmSync(file, { force: true });
      fs.rmdirSync(directory);
    }
  },
);
