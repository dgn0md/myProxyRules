'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isPublicIpv4, normalizeHost, readList, mergeList, removeList } = require('../tools/mcc-ip');

// Public address examples are parsed only. No collector observation or network request is performed.
test('MCC list accepts only unique public IPv4 host prefixes', () => {
  assert.doesNotThrow(() => readList(fs.readFileSync(path.join(__dirname, '../Rules/mcc_ip.list'), 'utf8')));
  for (const address of ['1.0.0.1', '8.8.8.8', '172.15.1.1', '192.0.1.1'])
    assert.equal(isPublicIpv4(address), true, address);
  for (const address of [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.1.1',
    '172.16.0.1',
    '192.0.0.1',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '01.2.3.4',
    '2001:db8::1',
    'example.com',
  ])
    assert.equal(isPublicIpv4(address), false, address);
  assert.equal(normalizeHost('1.0.0.1'), '1.0.0.1/32');
  assert.throws(() => normalizeHost('1.0.0.0/24'));
  assert.throws(() => readList('1.0.0.1/32\n1.0.0.1/32\n'));
  assert.throws(() => readList('1.0.0.1\n'));
});

test('MCC removal only removes confirmed exact hosts and preserves comments', () => {
  const content = '# caches\n1.0.0.1/32\n8.8.8.8/32\n';
  assert.deepEqual(removeList(content, ['1.0.0.1', '1.0.0.1/32']), {
    content: '# caches\n8.8.8.8/32\n',
    removed: ['1.0.0.1/32'],
  });
  assert.equal(removeList(content, ['9.9.9.9']).content, content);
  assert.throws(() => removeList(content, ['1.0.0.1', '10.0.0.1']));
});

test('MCC batch merge keeps existing content and adds each new host once', () => {
  const existing = '# ISP caches\n1.0.0.1/32\n';
  const result = mergeList(existing, ['1.0.0.1', '8.8.8.8', '8.8.8.8/32']);
  assert.deepEqual(result.added, ['8.8.8.8/32']);
  assert.equal(result.content, `${existing}8.8.8.8/32\n`);
  assert.equal(mergeList(result.content, ['8.8.8.8']).content, result.content);
  assert.throws(() => mergeList(existing, ['8.8.8.8', '192.168.1.1']));
  assert.throws(() => mergeList(existing, Array(51).fill('1.0.0.1')));
});
