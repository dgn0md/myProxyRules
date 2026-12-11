'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { buildSingbox } = require('../tools/build-singbox');
const { createWorkbenchHandler, fetchSubscription, isPublicAddress } = require('../tools/singbox-workbench');

test('Windows workbench launcher is UTF-8 with BOM for Windows PowerShell 5.1', () => {
  const launcher = fs.readFileSync(path.join(__dirname, '../tools/start-singbox-windows.ps1'));
  assert.deepEqual(launcher.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
});

function source(id, label, ip) {
  return {
    id,
    label,
    subscription: {
      dns: { listen: '127.0.0.1:53', 'proxy-server-nameserver': ['127.0.0.1:53'] },
      hosts: { 'relay.example.test': ip },
      rules: ['MATCH,DIRECT'],
      proxies: [
        {
          name: 'US Relay',
          type: 'ss',
          server: 'relay.example.test',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'test',
        },
        {
          name: 'JP Exit',
          type: 'ss',
          server: 'exit.example.test',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'test',
          'dialer-proxy': 'US Relay',
        },
      ],
    },
  };
}

test('multiple subscriptions retain names, scoped hosts and detours without source-name classification', () => {
  const result = buildSingbox({ sources: [source('a', '香港 A', '192.0.2.10'), source('b', '机场 B', '192.0.2.20')] });
  const nodes = result.config.outbounds.filter((outbound) => outbound.type === 'shadowsocks');
  assert.equal(nodes.length, 4);
  for (const [label, ip] of [
    ['香港 A', '192.0.2.10'],
    ['机场 B', '192.0.2.20'],
  ]) {
    const relay = nodes.find((node) => node.tag.includes('US Relay') && node.tag.endsWith(label));
    const exit = nodes.find((node) => node.tag.includes('JP Exit') && node.tag.endsWith(label));
    assert.equal(relay.server, ip);
    assert.equal(exit.detour, relay.tag);
    assert.ok(result.config.outbounds.find((group) => group.tag === 'Auto (ex CN&HK)').outbounds.includes(relay.tag));
    assert.equal(relay.__classificationName, undefined);
  }
  assert.ok(!JSON.stringify(result.config).includes('MATCH,DIRECT'));
});

test('unsupported node in any source aborts with its source and private node details', () => {
  const bad = source('b', 'B', '192.0.2.20');
  bad.subscription.proxies.push({ name: 'US old', type: 'ssr', server: '192.0.2.30', port: 443, password: 'fixture' });
  assert.throws(
    () => buildSingbox({ sources: [source('a', 'A', '192.0.2.10'), bad] }),
    (error) => {
      assert.equal(error.issues[0].source, 'B');
      assert.equal(error.issues[0].node.name, 'US old');
      return true;
    },
  );
});

test('unsupported node fields and circular detours stop the entire update', () => {
  const unknown = source('a', 'A', '192.0.2.10');
  unknown.subscription.proxies[0]['interface-name'] = 'en0';
  assert.throws(
    () => buildSingbox({ sources: [unknown] }),
    (error) => error.issues.some((issue) => issue.reason.includes('interface-name')),
  );
  const cyclic = source('a', 'A', '192.0.2.10');
  cyclic.subscription.proxies[0]['dialer-proxy'] = 'JP Exit';
  assert.throws(
    () => buildSingbox({ sources: [cyclic] }),
    (error) => error.issues.some((issue) => issue.reason.includes('循环')),
  );
  const missingCipher = source('a', 'A', '192.0.2.10');
  delete missingCipher.subscription.proxies[0].cipher;
  assert.throws(
    () => buildSingbox({ sources: [missingCipher] }),
    (error) => error.issues.some((issue) => issue.reason.includes('cipher')),
  );
  assert.throws(
    () =>
      buildSingbox({
        sources: [source('a', 'A', '192.0.2.10')],
        settings: { customProxies: [unknown.subscription.proxies[0]] },
      }),
    (error) => error.issues.some((issue) => issue.source === '自定义节点' && issue.reason.includes('interface-name')),
  );
});

test('bulk default fallback rebuilds DNS and reports actual choice', () => {
  const hk = source('a', 'A', '192.0.2.10');
  hk.subscription.proxies = [
    { name: 'HK Relay', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'test' },
  ];
  const { config, warnings } = buildSingbox({
    sources: [hk],
    settings: { groupDefaults: { 'Apple Bulk': '🇺🇸 United States' } },
  });
  const bulk = config.outbounds.find((outbound) => outbound.tag === 'Apple Bulk');
  assert.equal(bulk.default, 'Proxy');
  assert.ok(warnings.some((warning) => warning.group === 'Apple Bulk' && warning.selected === 'Proxy'));
  assert.ok(
    config.dns.rules.some((rule) => rule.rule_set?.includes('apple_bulk_direct') && rule.server === 'dns_apple_bulk'),
  );
});

test('TUN switch removes tun inbound and restricted groups reject Direct defaults', () => {
  const options = { TUN: false };
  const { config } = buildSingbox({ sources: [source('a', 'A', '192.0.2.10')], settings: { options } });
  assert.ok(!config.inbounds.some((inbound) => inbound.type === 'tun'));
  assert.throws(() => buildSingbox({ settings: { groupDefaults: { 'Siri AI': 'Direct' } } }), /不允许默认出口/);
});

async function requestWorkbench(body, { origin = 'http://127.0.0.1:18847', host = '127.0.0.1:18847', fetcher } = {}) {
  const request = Readable.from([Buffer.from(JSON.stringify(body))]);
  request.method = 'POST';
  request.url = '/api/generate';
  request.socket = { localPort: 18847 };
  request.headers = { host, origin, 'x-myproxy-request': '1', 'content-type': 'application/json' };
  const response = {
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(text) {
      this.body = JSON.parse(text);
    },
  };
  await createWorkbenchHandler({ fetcher })(request, response);
  return response;
}

test('local workbench generates from in-memory files and rejects cross-origin requests', async () => {
  const input = source('a', 'A', '192.0.2.10');
  const body = {
    sources: [{ id: input.id, label: input.label, kind: 'file', content: JSON.stringify(input.subscription) }],
  };
  const valid = await requestWorkbench(body);
  assert.equal(valid.status, 200);
  assert.ok(valid.body.config.outbounds.some((outbound) => outbound.tag.includes('US Relay')));
  assert.equal(valid.headers['cache-control'], 'no-store');
  const hostile = await requestWorkbench(body, { origin: 'https://attacker.invalid' });
  assert.equal(hostile.status, 403);
  const rebinding = await requestWorkbench(body, { host: 'attacker.invalid:18847' });
  assert.equal(rebinding.status, 403);
});

test('failed subscription fetch stops generation without returning its secret URL', async () => {
  const secret = 'https://example.invalid/private-token';
  const result = await requestWorkbench(
    { sources: [{ id: 'a', label: 'A', kind: 'url', url: secret }] },
    {
      fetcher: async () => {
        throw new Error(secret);
      },
    },
  );
  assert.equal(result.status, 400);
  assert.equal(result.body.config, undefined);
  assert.ok(!JSON.stringify(result.body).includes(secret));
});

test('subscription fetch rejects private and loopback IPs, including mapped IPv6', async () => {
  for (const address of ['127.0.0.1', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1'])
    assert.equal(isPublicAddress(address), false);
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  await assert.rejects(fetchSubscription('https://127.0.0.1/private'));
});
