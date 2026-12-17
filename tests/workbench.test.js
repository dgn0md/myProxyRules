'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const YAML = require('yaml');
const { buildSingbox } = require('../tools/build-singbox');
const {
  FetchError,
  createWorkbenchHandler,
  discoverLocalWarpProfiles,
  fetchSubscription,
  isFakeIpAddress,
  isPublicAddress,
  parseMacProxy,
  parseSubscription,
  parseWindowsProxy,
  resolveProxyForUrl,
  schema,
} = require('../tools/workbench');

test('Windows workbench launcher is UTF-8 with BOM for Windows PowerShell 5.1', () => {
  const launcher = fs.readFileSync(path.join(__dirname, '../tools/start-workbench-windows.ps1'));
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
    assert.ok(result.config.outbounds.find((group) => group.tag === 'Auto (ex CN,HK)').outbounds.includes(relay.tag));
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

async function requestWorkbench(
  body,
  { route = '/api/generate', origin = 'http://127.0.0.1:18847', host = '127.0.0.1:18847', fetcher } = {},
) {
  const request = Readable.from([Buffer.from(JSON.stringify(body))]);
  request.method = 'POST';
  request.url = route;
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

test('expanded mixed inbound keeps the requested LAN binding in both input modes', () => {
  const input = source('a', 'A', '192.0.2.10');
  for (const options of [{ sources: [input] }, { subscription: input.subscription }]) {
    for (const allowLan of [true, false]) {
      const { config } = buildSingbox({
        ...options,
        settings: { options: { 'Allow LAN': allowLan } },
        mixedPort: 7890,
      });
      assert.equal(config.inbounds.find((inbound) => inbound.type === 'mixed').listen, allowLan ? '::' : '127.0.0.1');
    }
  }
});

test('overlapping DNS sets follow first route even with a proxied bulk default or an unavailable region', () => {
  const settings = { groupDefaults: { 'Apple Bulk': 'Proxy', 'Microsoft Bulk': 'Proxy' } };
  const input = source('a', 'A', '192.0.2.10');
  input.subscription.proxies = [{ ...input.subscription.proxies[0], name: 'HK Relay' }];
  const { config } = buildSingbox({ sources: [input], settings });
  const resolve = (sets, query_type) => {
    const matches = (r) => {
      const match = r.rules
        ? r.rules.every(matches)
        : r.rule_set
          ? r.rule_set.some((s) => sets.includes(s))
          : r.query_type?.includes(query_type);
      return r.invert ? !match : match;
    };
    const rule = config.dns.rules.find(matches);
    return rule?.rcode || rule?.server;
  };
  for (const type of ['A', 'AAAA', 'HTTPS', 'SVCB', 'TXT']) {
    const expectedBulk = (server) =>
      type === 'A' || type === 'AAAA' ? 'dns_fakeip' : type === 'HTTPS' || type === 'SVCB' ? 'NOERROR' : server;
    assert.equal(resolve(['apple_bulk_direct', 'apple_icloud_content'], type), expectedBulk('dns_apple_bulk'));
    assert.equal(resolve(['microsoft_bulk_direct', 'microsoft_cn'], type), expectedBulk('dns_microsoft_bulk'));
    assert.equal(resolve(['apple_bulk_direct', 'fakeip_filter'], type), 'dns_apple_bulk');
    assert.equal(resolve(['ai_custom', 'microsoft'], type), 'NXDOMAIN');
    assert.equal(resolve(['apple_proxy_custom', 'httpdns', 'microsoft'], type), 'NXDOMAIN');
  }

  // Default (Direct) domestic & bulk sets also use unified Fake-IP for A/AAAA, short-circuit HTTPS/SVCB, and keep dns_cn for fakeip_filter/TXT.
  const defaultInput = source('a', 'A', '192.0.2.10');
  defaultInput.subscription.proxies = [{ ...defaultInput.subscription.proxies[0], name: 'US Relay' }];
  const { config: defaultConfig } = buildSingbox({ sources: [defaultInput] });
  const resolveDefault = (sets, query_type) => {
    const matches = (r) => {
      const match = r.rules
        ? r.rules.every(matches)
        : r.rule_set
          ? r.rule_set.some((s) => sets.includes(s))
          : r.query_type?.includes(query_type);
      return r.invert ? !match : match;
    };
    const rule = defaultConfig.dns.rules.find(matches);
    return rule?.rcode || rule?.server;
  };
  for (const type of ['A', 'AAAA', 'HTTPS', 'SVCB', 'TXT']) {
    const expectedDirect =
      type === 'A' || type === 'AAAA' ? 'dns_fakeip' : type === 'HTTPS' || type === 'SVCB' ? 'NOERROR' : 'dns_cn';
    assert.equal(resolveDefault(['apple_bulk_direct'], type), expectedDirect);
    assert.equal(resolveDefault(['microsoft_bulk_direct'], type), expectedDirect);
    assert.equal(resolveDefault(['microsoft_cn'], type), expectedDirect);
    assert.equal(resolveDefault(['geolocation-cn'], type), expectedDirect);
    assert.equal(resolveDefault(['cn'], type), expectedDirect);
    assert.equal(resolveDefault(['geolocation-cn', 'fakeip_filter'], type), 'dns_cn');
    assert.equal(resolveDefault(['apple_siri_domains'], type), 'dns_siri');
    assert.equal(resolveDefault(['category-ads-all', 'geolocation-cn'], type), 'NXDOMAIN');
    assert.equal(resolveDefault(['httpdns', 'cn'], type), 'NXDOMAIN');
  }
});

test('hosts rewrite changes the dial address while keeping the implicit TLS certificate name', () => {
  const input = source('a', 'A', '192.0.2.10');
  input.subscription.proxies[0] = {
    name: 'US Relay',
    type: 'trojan',
    server: 'relay.example.test',
    port: 443,
    password: 'test',
  };
  for (const options of [{ sources: [input] }, { subscription: input.subscription }]) {
    const { config } = buildSingbox(options);
    const relay = config.outbounds.find((o) => o.type === 'trojan');
    assert.equal(relay.server, '192.0.2.10');
    assert.equal(relay.tls.server_name, 'relay.example.test');
  }
});

test('sing-box keeps distinct reserved tag aliases and rejects a final detour cycle', () => {
  const outbound = (tag, detour) => ({
    type: 'shadowsocks',
    tag,
    detour,
    server: '192.0.2.1',
    server_port: 443,
    password: 'test',
    method: 'aes-128-gcm',
  });
  const { config } = buildSingbox({
    subscription: [outbound('Proxy'), outbound('Proxy Node'), outbound('US Exit', 'Proxy Node')],
  });
  const nodes = config.outbounds.filter((o) => o.type === 'shadowsocks');
  assert.equal(nodes.length, 3);
  assert.equal(nodes[2].detour, nodes[1].tag);
  assert.throws(() => buildSingbox({ subscription: [outbound('A', 'B'), outbound('B', 'A')] }), /循环/);
  assert.throws(() => buildSingbox({ settings: { options: { 'Chain Proxy': true } } }), /自定义节点/);
});

test('invalid YAML identifies the source and leaves its contents out of the message', async () => {
  const response = await requestWorkbench({
    sources: [{ id: 'a', label: 'fixture A', kind: 'file', content: 'proxies: [broken-fixture' }],
  });
  assert.equal(response.status, 400);
  assert.match(response.body.error, /fixture A/);
  assert.match(response.body.error, /第 1 行/);
  assert.doesNotMatch(response.body.error, /broken-fixture/);
});

test('workbench defaults to dual-DoH racing for domestic and overseas DNS and supports multi/single selections', async () => {
  const input = source('a', 'A', '192.0.2.10');
  const dual = await requestWorkbench({
    sources: [{ id: input.id, label: input.label, kind: 'file', content: JSON.stringify(input.subscription) }],
  });
  assert.equal(dual.status, 200);
  const tags = new Set(dual.body.config.dns.servers.map((s) => s.tag));
  assert.ok(tags.has('dns_cn') && tags.has('dns_cn_tencent'));
  assert.ok(tags.has('dns_default') && tags.has('dns_default_google'));

  const single = await requestWorkbench({
    sources: [{ id: input.id, label: input.label, kind: 'file', content: JSON.stringify(input.subscription) }],
    dnsCn: ['tencent'],
    dnsForeign: ['google'],
  });
  assert.equal(single.status, 200);
  assert.equal(single.body.config.dns.servers.find((s) => s.tag === 'dns_cn').server, '1.12.12.12');
  assert.ok(!single.body.config.dns.servers.some((s) => s.tag === 'dns_cn_tencent' || s.tag === 'dns_cn_ali'));
  assert.equal(single.body.config.dns.servers.find((s) => s.tag === 'dns_default').server, '8.8.8.8');
  assert.ok(!single.body.config.dns.servers.some((s) => s.tag === 'dns_default_google'));
});

test('Fake-IP detection, system proxy parsing, safe fetch errors, and BOM/duplicate-key YAML parsing', async () => {
  assert.equal(isFakeIpAddress('198.18.0.1'), true);
  assert.equal(isFakeIpAddress('198.19.255.254'), true);
  assert.equal(isFakeIpAddress('2001:2::1'), true);
  assert.equal(isFakeIpAddress('127.0.0.1'), false);
  assert.equal(isFakeIpAddress('8.8.8.8'), false);
  assert.equal(isPublicAddress('198.18.0.1'), false);
  await assert.rejects(fetchSubscription('https://198.18.0.1/sub', 0, { disableProxy: true }));

  const winDirect = parseWindowsProxy(
    '    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    127.0.0.1:7890\n    ProxyOverride    REG_SZ    localhost;127.*;<local>\n',
  );
  assert.equal(winDirect.url, 'http://127.0.0.1:7890/');
  const winScoped = parseWindowsProxy(
    '    ProxyEnable    REG_DWORD    0x1\n    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7891\n',
  );
  assert.equal(winScoped.url, 'http://127.0.0.1:7891/');
  assert.equal(
    parseWindowsProxy('    ProxyEnable    REG_DWORD    0x0\n    ProxyServer    REG_SZ    127.0.0.1:7890\n'),
    null,
  );

  const macProxy = parseMacProxy(
    '<dictionary> {\n  HTTPEnable : 1\n  HTTPProxy : 127.0.0.1\n  HTTPPort : 7890\n  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 7891\n  ExceptionsList : <array> {\n    0 : *.local\n    1 : 127.0.0.1\n  }\n}\n',
  );
  assert.equal(macProxy.url, 'http://127.0.0.1:7891/');
  assert.equal(
    resolveProxyForUrl(new URL('https://sub.example.test/api'), {
      env: { HTTPS_PROXY: 'http://127.0.0.1:8888', NO_PROXY: '*.example.test' },
      systemProxyResolver: () => null,
    }),
    null,
  );
  assert.deepEqual(
    resolveProxyForUrl(new URL('https://sub.example.test/api'), {
      env: {},
      systemProxyResolver: () => 'http://127.0.0.1:7890',
    }),
    { url: 'http://127.0.0.1:7890/', source: 'system' },
  );

  const safeFetchErr = await requestWorkbench(
    { sources: [{ id: 'a', label: 'A', kind: 'url', url: 'http://example.invalid/token' }] },
    {
      fetcher: async () => {
        throw new FetchError('订阅地址必须使用 HTTPS');
      },
    },
  );
  assert.equal(safeFetchErr.status, 400);
  assert.match(safeFetchErr.body.error, /必须使用 HTTPS/);

  const parsed = parseSubscription(
    '\uFEFFdns:\n  enable: true\n  enable: false\nproxies:\n  - name: US 01\n    type: ss\n    server: 192.0.2.1\n    port: 443\n    cipher: aes-128-gcm\n    password: pw\n',
  );
  assert.equal(parsed.proxies.length, 1);
});

test('real-world Clash node fields, disabled group defaults, and invalid customProxies handling', () => {
  const realWorldSub = {
    proxies: [
      {
        name: 'US VMess TCP',
        type: 'vmess',
        server: '192.0.2.10',
        port: 443,
        uuid: '11111111-1111-1111-1111-111111111111',
        alterId: 0,
        cipher: 'auto',
        tls: false,
        'skip-cert-verify': false,
        servername: '',
        'ws-opts': {},
      },
      {
        name: 'JP Hy2 UDP',
        type: 'hysteria2',
        server: '192.0.2.11',
        port: 443,
        password: 123456,
        udp: false,
      },
      {
        name: 'SG AnyTLS UDP',
        type: 'anytls',
        server: '192.0.2.12',
        port: 443,
        password: 'pw',
        udp: true,
        fingerprint: 'chrome',
        'ech-opts': { enable: true, config: 'AEX+DQBB', 'query-server-name': 'cloudflare-ech.com' },
      },
      {
        name: 'TW Hy2 Mport',
        type: 'hysteria2',
        server: '192.0.2.13',
        port: 443,
        mport: '20000-20010',
        password: 'pw',
        fingerprint: '',
        'ech-opts': { enable: false },
      },
      {
        name: 'US VLESS Enc',
        type: 'vless',
        server: '192.0.2.14',
        port: 443,
        uuid: '22222222-2222-2222-2222-222222222222',
        tls: true,
        encryption: 'none',
        xudp: true,
        'disable-sni': true,
        'ip-version': 'ipv4-prefer',
      },
    ],
  };
  const { config, warnings } = buildSingbox({
    sources: [{ id: 'a', label: 'A', subscription: realWorldSub }],
    settings: {
      options: { YouTube: false },
      groupDefaults: { YouTube: 'Proxy' },
    },
  });
  assert.equal(warnings.length, 0);
  const hy2 = config.outbounds.find((o) => o.tag.includes('JP Hy2 UDP'));
  assert.equal(hy2.network, 'tcp');
  assert.equal(hy2.password, '123456');
  const hy2Mport = config.outbounds.find((o) => o.tag.includes('TW Hy2 Mport'));
  assert.deepEqual(hy2Mport.server_ports, ['20000:20010']);
  assert.equal(hy2Mport.tls.ech, undefined);
  const anytls = config.outbounds.find((o) => o.type === 'anytls');
  assert.equal(anytls.network, undefined);
  assert.equal(anytls.tls.utls.fingerprint, 'chrome');
  assert.equal(anytls.tls.ech.enabled, true);
  const vless = config.outbounds.find((o) => o.type === 'vless');
  assert.equal(vless.packet_encoding, 'xudp');
  assert.equal(vless.tls.disable_sni, true);
  assert.equal(vless.domain_resolver.strategy, 'prefer_ipv4');
  assert.equal(vless.fallback_delay, '150ms');

  assert.throws(
    () =>
      buildSingbox({
        sources: [
          {
            id: 'a',
            label: 'A',
            subscription: {
              proxies: [
                {
                  name: 'US Cert Pin',
                  type: 'trojan',
                  server: '192.0.2.15',
                  port: 443,
                  password: 'pw',
                  fingerprint: 'a'.repeat(64),
                },
              ],
            },
          },
        ],
      }),
    (error) => error.issues?.some((issue) => issue.reason.includes('fingerprint')),
  );

  assert.throws(
    () =>
      buildSingbox({
        sources: [{ id: 'a', label: 'A', subscription: realWorldSub }],
        settings: { customProxies: [{ foo: 'bar' }] },
      }),
    (error) => error.issues?.some((issue) => issue.source === '自定义节点'),
  );
});

test('skipUnsupportedNodes skips SHA-256 fingerprint, unsupported protocols, and dependent detour chains cleanly', async () => {
  const mixedSub = {
    proxies: [
      {
        name: 'US Valid',
        type: 'ss',
        server: '192.0.2.10',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'pw',
      },
      {
        name: 'JP Cert Pin Relay',
        type: 'trojan',
        server: '192.0.2.11',
        port: 443,
        password: 'pw',
        fingerprint: 'a'.repeat(64),
      },
      {
        name: 'SG Chain Hop 1',
        type: 'ss',
        server: '192.0.2.12',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'pw',
        'dialer-proxy': 'JP Cert Pin Relay',
      },
      {
        name: 'TW Chain Hop 2',
        type: 'ss',
        server: '192.0.2.13',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'pw',
        'dialer-proxy': 'SG Chain Hop 1',
      },
      {
        name: 'HK Old SSR',
        type: 'ssr',
        server: '192.0.2.14',
        port: 443,
        password: 'pw',
      },
    ],
  };

  const response = await requestWorkbench({
    sources: [{ id: 'a', label: 'A', kind: 'file', content: JSON.stringify(mixedSub) }],
    skipUnsupportedNodes: true,
  });
  assert.equal(response.status, 200);
  const tags = response.body.config.outbounds.map((o) => o.tag);
  assert.ok(tags.some((t) => t.includes('US Valid')));
  assert.ok(!tags.some((t) => /JP Cert Pin Relay|SG Chain Hop|TW Chain Hop|HK Old SSR/.test(t)));
  assert.equal(response.body.skipped.length, 4);
  assert.ok(response.body.skipped.some((item) => item.reason.includes('fingerprint')));
  assert.ok(response.body.skipped.some((item) => item.reason.includes('链式中转')));
  const pinIssue = response.body.skipped.find((item) => item.reason.includes('fingerprint'));
  assert.deepEqual(pinIssue.node, { name: 'JP Cert Pin Relay', type: 'trojan' });
  const skippedJson = JSON.stringify(response.body.skipped);
  assert.ok(!skippedJson.includes('"password"') && !skippedJson.includes('"server"'));
  assert.ok(!skippedJson.includes('192.0.2.'));

  const allBad = await requestWorkbench({
    sources: [{ id: 'a', label: 'A', kind: 'file', content: JSON.stringify({ proxies: [mixedSub.proxies[1]] }) }],
    skipUnsupportedNodes: true,
  });
  assert.equal(allBad.status, 400);
  const badPinIssue = allBad.body.issues.find((item) => item.reason.includes('fingerprint'));
  assert.ok(badPinIssue);
  assert.deepEqual(badPinIssue.node, { name: 'JP Cert Pin Relay', type: 'trojan' });
  const issuesJson = JSON.stringify(allBad.body.issues);
  assert.ok(!issuesJson.includes('"password"') && !issuesJson.includes('"server"'));
  assert.ok(!issuesJson.includes('192.0.2.'));
});

test('parseSubscription handles YAML anchors/aliases, multi-doc YAML, malformed unused rules, and safe format diagnostics', async () => {
  // 1. YAML 1.1 merge keys + >100 aliases
  const aliasItems = Array.from({ length: 120 }, (_, i) => `  - <<: *base\n    name: US ${i + 1}`).join('\n');
  const mergedYaml = `x-base: &base\n  type: ss\n  server: 192.0.2.1\n  port: 443\n  cipher: aes-128-gcm\n  password: pw\nproxies:\n${aliasItems}\n`;
  const merged = parseSubscription(mergedYaml);
  assert.equal(merged.proxies.length, 120);
  assert.equal(merged.proxies[119].server, '192.0.2.1');

  // 2. Multi-document YAML with trailing document separator
  const multiDoc = parseSubscription(
    'proxies:\n  - name: JP 01\n    type: ss\n    server: 192.0.2.2\n    port: 443\n    cipher: aes-128-gcm\n    password: pw\n---\n',
  );
  assert.equal(multiDoc.proxies.length, 1);

  // 3. Valid proxies alongside malformed unused rules section
  const noisyRules = parseSubscription(
    'proxies:\n  - name: US 01\n    type: ss\n    server: 192.0.2.3\n    port: 443\n    cipher: aes-128-gcm\n    password: pw\nrules:\n  - DOMAIN,broken,DIRECT,[\n',
  );
  assert.equal(noisyRules.proxies.length, 1);

  // 4. HTML response safe error without leaking HTML contents
  const htmlErr = await requestWorkbench({
    sources: [
      {
        id: 'a',
        label: '订阅 1',
        kind: 'file',
        content: '<!DOCTYPE html><html><title>SecretLoginToken</title></html>',
      },
    ],
  });
  assert.equal(htmlErr.status, 400);
  assert.match(htmlErr.body.error, /订阅 1.*网页/);
  assert.doesNotMatch(htmlErr.body.error, /SecretLoginToken/);

  // 5. Base64 proxy URI list safe error without leaking URI secrets
  const b64 = Buffer.from('ss://YWVzLTEyOC1nY206c2VjcmV0@192.0.2.9:443#SecretNode\nvmess://abcd').toString('base64');
  const b64Err = await requestWorkbench({
    sources: [{ id: 'a', label: '订阅 1', kind: 'file', content: b64 }],
  });
  assert.equal(b64Err.status, 400);
  assert.match(b64Err.body.error, /Base64.*Clash YAML/);
  assert.doesNotMatch(b64Err.body.error, /SecretNode|192\.0\.2\.9/);

  // 6. Oversized (> 10 MB) safe error
  assert.throws(() => parseSubscription('a'.repeat(10 * 1024 * 1024 + 1)), /10 MB/);
});

test('unified workbench schema, wgcf-profile.conf parsing, and all 6 export targets with multi-region WARP pool', async () => {
  const s = schema();
  assert.equal(s.targets.length, 6);
  assert.ok(s.regions.some((r) => r.name === '🇺🇸 United States' && r.strictEligible));
  assert.ok(s.regions.some((r) => r.name === '🇭🇰 Hong Kong' && !r.strictEligible));
  assert.deepEqual(s.warpDefaults.strictGroups, ['AI', 'Google', 'Meta']);
  assert.equal(s.groups.find((g) => g.name === 'AI').strictWarp, true);
  assert.equal(s.groups.find((g) => g.name === 'TikTok').strictWarp, false);
  assert.equal(s.groups.find((g) => g.name === 'Siri AI').siriOnly, true);

  const keyUs = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
  const keyHk = 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM=';
  const wgcfConf = [
    '[Interface]',
    `PrivateKey = ${keyUs}`,
    'Address = 172.16.0.2/32, 2606:4700:110::2/128',
    'MTU = 1280',
    'Reserved = 1, 2, 3',
    '[Peer]',
    'PublicKey = bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
    'Endpoint = engage.cloudflareclient.com:2408',
  ].join('\n');
  const parsedWgcf = await requestWorkbench({ text: wgcfConf }, { route: '/api/parse-wgcf' });
  assert.equal(parsedWgcf.status, 200);
  assert.equal(parsedWgcf.body.profile.ip, '172.16.0.2');
  assert.equal(parsedWgcf.body.profile.ipv6, '2606:4700:110::2');
  assert.equal(parsedWgcf.body.profile.server, '162.159.192.1');
  assert.deepEqual(parsedWgcf.body.profile.reserved, [1, 2, 3]);

  const badWgcf = await requestWorkbench({ text: '[Interface]\nPrivateKey = bad\n' }, { route: '/api/parse-wgcf' });
  assert.equal(badWgcf.status, 400);
  const badMtu = await requestWorkbench(
    {
      text: [
        '[Interface]',
        `PrivateKey = ${keyUs}`,
        'Address = 172.16.0.2/32',
        'MTU = sensitive-echo',
        '[Peer]',
        'PublicKey = bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
      ].join('\n'),
    },
    { route: '/api/parse-wgcf' },
  );
  assert.equal(badMtu.status, 400);
  assert.ok(!JSON.stringify(badMtu.body).includes('sensitive-echo'));
  assert.ok(!JSON.stringify(badMtu.body).includes(keyUs));
  const badPort = await requestWorkbench(
    {
      text: [
        '[Interface]',
        `PrivateKey = ${keyUs}`,
        'Address = 172.16.0.2/32',
        '[Peer]',
        'PublicKey = bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=',
        'Endpoint = engage.cloudflareclient.com:sensitive-port',
      ].join('\n'),
    },
    { route: '/api/parse-wgcf' },
  );
  assert.equal(badPort.status, 400);
  assert.ok(!JSON.stringify(badPort.body).includes('sensitive-port'));

  const warpProfiles = [
    {
      relay: '🇺🇸 United States',
      ip: parsedWgcf.body.profile.ip,
      ipv6: parsedWgcf.body.profile.ipv6,
      'private-key': parsedWgcf.body.profile.privateKey,
      reserved: parsedWgcf.body.profile.reserved,
    },
    { relay: '🇭🇰 Hong Kong', ip: '172.16.0.4', 'private-key': keyHk },
  ];
  const basePayload = {
    options: { 'Cloudflare WARP': true, 'Hide Manual Region Groups': true },
    warpProfiles,
    groupDefaults: { AI: '🇺🇸 United States WARP', TikTok: 'Cloudflare WARP', YouTube: '🇭🇰 Hong Kong WARP' },
    dnsCn: ['tencent'],
    dnsForeign: ['google'],
    mixedPort: 7895,
    cdn: true,
  };

  // 1. mihomo-script & concord-script (no sources required)
  const scriptRes = await requestWorkbench({ target: 'mihomo-script', ...basePayload });
  assert.equal(scriptRes.status, 200);
  assert.equal(scriptRes.body.filename, 'mihomoScript.custom.js');
  assert.match(scriptRes.body.text, /cdn\.jsdelivr\.net\/gh\/dgn0md\/myProxyRules@main\/Rules\//);
  assert.match(scriptRes.body.text, /cdn\.jsdelivr\.net\/gh\/blackmatrix7\/ios_rule_script@master\//);
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(`${scriptRes.body.text}; globalThis.__main = main;`, sandbox);
  const executed = sandbox.__main({
    proxies: [
      { name: 'US 01', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      { name: 'HK 01', type: 'ss', server: '192.0.2.11', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
    ],
  });
  assert.equal(executed['mixed-port'], 7895);
  assert.equal(executed['proxy-groups'].find((g) => g.name === 'AI').proxies[0], '🇺🇸 United States WARP');

  const concordRes = await requestWorkbench({
    target: 'concord-script',
    ...basePayload,
    options: { ...basePayload.options, 'Block Proxy QUIC': true },
    customProxies: [
      {
        name: 'JP Custom',
        type: 'ss',
        server: '192.0.2.90',
        port: 443,
        cipher: 'aes-128-gcm',
        password: "p$&w$'123",
      },
    ],
  });
  assert.equal(concordRes.status, 200);
  assert.equal(concordRes.body.filename, 'concordScript.custom.js');
  const concordSandbox = {};
  vm.createContext(concordSandbox);
  vm.runInContext(`${concordRes.body.text}; globalThis.__main = main;`, concordSandbox);
  const concordExecuted = concordSandbox.__main({
    proxies: [
      { name: 'US 01', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
      { name: 'HK 01', type: 'ss', server: '192.0.2.11', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
    ],
  });
  assert.equal(concordExecuted['proxy-groups'].find((g) => g.name === 'Auto (ex CN,HK)').type, 'smart');
  assert.equal(concordExecuted.proxies.find((p) => p.name === '🇯🇵 JP Custom').password, "p$&w$'123");
  assert.ok(
    concordExecuted.rules.some((r) => r.startsWith('AND,((NETWORK,UDP),(DST-PORT,443),') && r.endsWith(',REJECT')),
  );

  // 2. mihomo-yaml (multi-source with scoped hosts + source-name isolation)
  const yamlRes = await requestWorkbench({
    target: 'mihomo-yaml',
    ...basePayload,
    sources: [
      {
        id: 'a',
        label: '香港 A',
        kind: 'file',
        content: JSON.stringify(source('a', '香港 A', '192.0.2.10').subscription),
      },
      {
        id: 'b',
        label: '机场 B',
        kind: 'file',
        content: JSON.stringify(source('b', '机场 B', '192.0.2.20').subscription),
      },
    ],
  });
  assert.equal(yamlRes.status, 200);
  assert.equal(yamlRes.body.filename, 'mihomo-config.yaml');
  const parsedYaml = YAML.parse(yamlRes.body.text);
  const usRelayA = parsedYaml.proxies.find((p) => p.name.includes('US Relay · 香港 A'));
  assert.equal(usRelayA.server, '192.0.2.10');
  assert.ok(!parsedYaml['proxy-groups'].find((g) => g.name === '🇭🇰 Hong Kong')?.proxies.includes(usRelayA.name));
  assert.equal(parsedYaml['proxy-groups'].find((g) => g.name === 'AI').proxies[0], '🇺🇸 United States WARP');

  // 3. mihomo-provider (with optional URL sources)
  const providerRes = await requestWorkbench({
    target: 'mihomo-provider',
    ...basePayload,
    sources: [{ id: 'p1', label: '机场主', kind: 'url', url: 'https://sub.example.test/clash.yaml' }],
  });
  assert.equal(providerRes.status, 200);
  assert.equal(providerRes.body.filename, 'mihomo-provider.yaml');
  const parsedProvider = YAML.parse(providerRes.body.text);
  assert.equal(parsedProvider['proxy-providers'].Subscription.url, 'https://sub.example.test/clash.yaml');
  assert.equal(parsedProvider.proxies.filter((p) => p.type === 'wireguard').length, 2);

  // 4. stash-stoverride (no sources required)
  const stashRes = await requestWorkbench({ target: 'stash-stoverride', ...basePayload });
  assert.equal(stashRes.status, 200);
  assert.equal(stashRes.body.filename, 'myProxyRules.custom.stoverride');
  assert.match(stashRes.body.text, /^proxies: #!append$/m);
  const parsedStash = YAML.parse(stashRes.body.text);
  assert.equal(parsedStash.proxies.length, 2);
  assert.equal(parsedStash['proxy-groups'].find((g) => g.name === 'AI').proxies[0], '🇺🇸 United States WARP');
  assert.equal(parsedStash['proxy-groups'].find((g) => g.name === 'TikTok').proxies[0], 'Cloudflare WARP');
});

test('discoverLocalWarpProfiles and POST /api/local-warp auto-scan device directories safely', async () => {
  const os = require('node:os');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-local-warp-'));
  try {
    const keyUs = Buffer.alloc(32, 11).toString('base64');
    const keyJp = Buffer.alloc(32, 12).toString('base64');
    fs.mkdirSync(path.join(tmpRoot, 'mac', 'us'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'mac', 'jp'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'mac', 'us', 'wgcf-profile.conf'),
      `[Interface]\nPrivateKey = ${keyUs}\nAddress = 172.16.0.2/32\nMTU = 1280\n[Peer]\nPublicKey = bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=\nEndpoint = engage.cloudflareclient.com:2408\n`,
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'mac', 'jp', 'wgcf-profile.conf'),
      `[Interface]\nPrivateKey = ${keyJp}\nAddress = 172.16.0.3/32\nAddress = 2606:4700:d0::a/128\nMTU = 1280\n[Peer]\nPublicKey = bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=\nEndpoint = engage.cloudflareclient.com:2408\n`,
    );

    const discovered = discoverLocalWarpProfiles(tmpRoot);
    assert.equal(discovered.devices.length, 1);
    assert.equal(discovered.devices[0].id, 'mac');
    assert.deepEqual(
      discovered.devices[0].profiles.map((p) => p.relay),
      ['🇯🇵 Japan', '🇺🇸 United States'],
    );
    assert.equal(discovered.devices[0].profiles[0].server, '162.159.192.1');
    assert.ok(discovered.devices[0].profiles.every((p) => !Object.hasOwn(p, 'sourcePath')));

    const handler = createWorkbenchHandler({ warpRootDir: tmpRoot });
    const req = Readable.from(['{}']);
    req.method = 'POST';
    req.url = '/api/local-warp';
    req.socket = { localPort: 18847 };
    req.headers = {
      host: '127.0.0.1:18847',
      origin: 'http://127.0.0.1:18847',
      'x-myproxy-request': '1',
      'content-type': 'application/json',
    };
    const res = {
      status: 0,
      chunks: [],
      writeHead(code) {
        this.status = code;
      },
      end(chunk) {
        this.chunks.push(chunk);
      },
    };
    await handler(req, res);
    assert.equal(res.status, 200);
    const parsed = JSON.parse(Buffer.concat(res.chunks.map((c) => Buffer.from(c))).toString('utf8'));
    assert.equal(parsed.devices[0].profiles.length, 2);
    assert.ok(!JSON.stringify(parsed).includes('sourcePath'));
    assert.ok(!JSON.stringify(parsed).includes(tmpRoot));

    // Filesystem errors must not echo a local absolute path.
    const bogusRoot = path.join(tmpRoot, 'not-a-directory.txt');
    fs.writeFileSync(bogusRoot, 'x');
    const errorHandler = createWorkbenchHandler({ warpRootDir: bogusRoot });
    const errorReq = Readable.from(['{}']);
    errorReq.method = 'POST';
    errorReq.url = '/api/local-warp';
    errorReq.socket = { localPort: 18847 };
    errorReq.headers = req.headers;
    const errorRes = {
      status: 0,
      chunks: [],
      writeHead(code) {
        this.status = code;
      },
      end(chunk) {
        this.chunks.push(chunk);
      },
    };
    await errorHandler(errorReq, errorRes);
    assert.equal(errorRes.status, 500);
    const errorBody = Buffer.concat(errorRes.chunks.map((c) => Buffer.from(c))).toString('utf8');
    assert.equal(JSON.parse(errorBody).error, '本地 WARP 目录扫描失败');
    assert.ok(!errorBody.includes(tmpRoot));

    // Cross-origin request to /api/local-warp is rejected with 403
    const crossReq = Readable.from(['{}']);
    crossReq.method = 'POST';
    crossReq.url = '/api/local-warp';
    crossReq.socket = { localPort: 18847 };
    crossReq.headers = {
      host: '127.0.0.1:18847',
      origin: 'https://evil.example',
      'x-myproxy-request': '1',
      'content-type': 'application/json',
    };
    const crossRes = {
      status: 0,
      chunks: [],
      writeHead(code) {
        this.status = code;
      },
      end(chunk) {
        this.chunks.push(chunk);
      },
    };
    await handler(crossReq, crossRes);
    assert.equal(crossRes.status, 403);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('workbench schema and /api/generate support Automation Isolation port, strict group exclusion, and Stash warning', async () => {
  const meta = schema();
  assert.equal(meta.automationDefaults.port, 7891);
  assert.equal(meta.automationDefaults.groupName, 'Automation');
  const autoMeta = meta.groups.find((g) => g.name === 'Automation');
  assert.ok(autoMeta && autoMeta.automationOnly);
  assert.ok(!autoMeta.choices.includes('Chain Exit'));
  assert.ok(!autoMeta.choices.includes('Custom Nodes'));

  const handler = createWorkbenchHandler();
  const invoke = async (payload) => {
    const req = Readable.from([Buffer.from(JSON.stringify(payload))]);
    req.method = 'POST';
    req.url = '/api/generate';
    req.socket = { localPort: 18847 };
    req.headers = {
      host: '127.0.0.1:18847',
      origin: 'http://127.0.0.1:18847',
      'x-myproxy-request': '1',
      'content-type': 'application/json',
    };
    const res = {
      status: 0,
      chunks: [],
      writeHead(code) {
        this.status = code;
      },
      end(chunk) {
        this.chunks.push(chunk);
      },
    };
    await handler(req, res);
    return {
      status: res.status,
      body: JSON.parse(Buffer.concat(res.chunks.map((c) => Buffer.from(c))).toString('utf8')),
    };
  };

  const mihomoScriptRes = await invoke({
    target: 'mihomo-script',
    options: { 'Automation Isolation': true },
    automationPort: 17891,
  });
  assert.equal(mihomoScriptRes.status, 200);
  assert.match(mihomoScriptRes.body.text, /const automationConfig = \{ port: 17891 \};/);

  const sbRes = await invoke({
    target: 'singbox-json',
    options: { 'Automation Isolation': true },
    automationPort: 17891,
    sources: [
      { id: 'a', label: 'A', kind: 'file', content: JSON.stringify(source('a', 'A', '192.0.2.10').subscription) },
    ],
  });
  assert.equal(sbRes.status, 200);
  assert.equal(sbRes.body.config.inbounds.find((ib) => ib.tag === 'automation-in')?.listen_port, 17891);

  const stashRes = await invoke({
    target: 'stash-stoverride',
    options: { 'Automation Isolation': true },
    automationPort: 17891,
  });
  assert.equal(stashRes.status, 200);
  assert.equal(stashRes.body.warnings.length, 1);
  assert.equal(stashRes.body.warnings[0].group, 'Automation');
  assert.ok(stashRes.body.text.includes('RULE-SET,ai_api_automation,Automation'));
  assert.ok(!stashRes.body.text.includes('IN-NAME,'));
  assert.ok(!stashRes.body.text.includes('PROCESS-PATH-REGEX,'));

  const badDefaultRes = await invoke({
    target: 'mihomo-script',
    options: { 'Automation Isolation': true, 'Chain Proxy': true },
    customProxies: [
      { name: 'US Landing', type: 'ss', server: '192.0.2.80', port: 443, cipher: 'aes-128-gcm', password: 'pw' },
    ],
    groupDefaults: { Automation: 'Chain Exit' },
  });
  assert.equal(badDefaultRes.status, 400);
  assert.match(badDefaultRes.body.error, /不允许默认出口/);
});
