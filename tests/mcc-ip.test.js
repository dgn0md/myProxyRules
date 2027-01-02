'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require('yaml');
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

// MCC validation deliberately rejects RFC 5737 documentation ranges, so these positive
// fixtures use public IPv4 literals without contacting them.
test('MCC removal only removes confirmed exact hosts and preserves comments', () => {
  const content = '# caches\n1.0.0.1/32\n8.8.8.8/32\n';
  assert.deepEqual(removeList(content, ['1.0.0.1', '1.0.0.1/32']), {
    content: '# caches\n8.8.8.8/32\n',
    removed: ['1.0.0.1/32'],
  });
  assert.equal(removeList(content, ['8.8.4.4']).content, content);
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

test(
  'MCC workflow commits both generated files and rejects unrelated changes',
  { skip: process.platform === 'win32' },
  () => {
    const root = path.join(__dirname, '..');
    const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github/workflows/sync-mcc-ip.yml'), 'utf8'));
    const steps = workflow.jobs['validate-and-push'].steps;
    const commit = steps.find((step) => step.name === 'Create the candidate commit').run;
    const tempRoot = require('../tools/platform-paths').temp;
    fs.mkdirSync(tempRoot, { recursive: true });
    const dir = fs.mkdtempSync(path.join(tempRoot, 'mcc-workflow-test-'));
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
    const run = (command, args) => spawnSync(command, args, { cwd: dir, env, encoding: 'utf8' });
    const git = (...args) => {
      const result = run('git', args);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    try {
      git('init', '-q');
      git('config', 'user.name', 'MCC test');
      git('config', 'user.email', 'mcc-test@example.invalid');
      fs.mkdirSync(path.join(dir, 'Rules/sing-box'), { recursive: true });
      for (const file of ['Rules/mcc_ip.list', 'Rules/sing-box/mcc_ip.srs', 'unrelated'])
        fs.writeFileSync(path.join(dir, file), 'before\n');
      git('add', '.');
      git('commit', '-qm', 'fixture');
      for (const file of ['Rules/mcc_ip.list', 'Rules/sing-box/mcc_ip.srs'])
        fs.writeFileSync(path.join(dir, file), 'after\n');
      fs.writeFileSync(path.join(dir, 'unrelated'), 'unexpected\n');
      assert.notEqual(run('bash', ['-c', commit]).status, 0, 'unrelated file was accepted');
      fs.writeFileSync(path.join(dir, 'unrelated'), 'before\n');
      const result = run('bash', ['-c', commit]);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(git('show', '--pretty=format:', '--name-only', 'HEAD').split('\n').sort(), [
        'Rules/mcc_ip.list',
        'Rules/sing-box/mcc_ip.srs',
      ]);
      assert.equal(git('status', '--porcelain'), '');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

test('Start-MCC.cmd pins the exact SHA-256 of tools/collect-mcc-ip.ps1', () => {
  const { createHash } = require('node:crypto');
  const launcher = fs.readFileSync(path.join(__dirname, '..', 'tools/Start-MCC.cmd'), 'utf8');
  const match = /set "MCC_EXPECTED_SHA256=([0-9a-f]{64})"/.exec(launcher);
  assert.ok(match, 'Start-MCC.cmd must pin MCC_EXPECTED_SHA256');
  const collectorBytes = fs.readFileSync(path.join(__dirname, '..', 'tools/collect-mcc-ip.ps1'));
  const actual = createHash('sha256').update(collectorBytes).digest('hex');
  assert.equal(match[1], actual, 'Start-MCC.cmd SHA-256 pin is out of date with tools/collect-mcc-ip.ps1');
});
