'use strict';
// Pure-IP requests with real HTTP Host/TLS ClientHello metadata. Every outbound ends on loopback.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const YAML = require('yaml');
const { build } = require('./build');
const { createLoopbackFixtures, freePort, offlineRuleProvider } = require('./native-routing');
const { probeQuic } = require('./native-quic');
const fastlyRelay = 'apple-relay.fastly-edge.com';
// QUIC's direct exemptions include documentation IP ranges, so use the existing overseas IP fixture.
const relayIp = '20.205.243.166';
const directQuicCases = [
  ['assets.cdn-apple.com', 'Apple Bulk', 'apple_bulk_direct'],
  ['swcdn.apple.com', 'Apple Bulk', 'apple_bulk_direct'],
];
async function probe({ port, api, host, protocol, expected, payload, ip = '20.205.243.166' }) {
  const socket = net.connect(port, '127.0.0.1');
  socket.on('error', () => {});
  let secure;
  let timeout;
  try {
    await once(socket, 'connect');
    const sourcePort = String(socket.localPort);
    const destination = `${net.isIPv6(ip) ? `[${ip}]` : ip}:${protocol === 'HTTP' ? 80 : 443}`;
    socket.write(`CONNECT ${destination} HTTP/1.1\r\nHost: ${destination}\r\n\r\n`);
    const [response] = await Promise.race([
      once(socket, 'data'),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('CONNECT timeout')), 4000);
      }),
    ]);
    clearTimeout(timeout);
    assert.match(response.toString(), /200/);
    if (protocol === 'TLS') {
      // Generate a genuine ClientHello; no remote TLS handshake or certificate bypass is needed.
      secure = tls.connect({ socket, servername: host });
      secure.on('error', () => {});
    } else {
      socket.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: keep-alive\r\n\r\n`);
    }
    let connection;
    for (let i = 0; i < 50; i++) {
      connection = (await api('/connections')).connections?.find(
        (entry) => String(entry.metadata.sourcePort) === sourcePort,
      );
      if (connection) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(connection, `${protocol} ${host}: missing connection`);
    if (expected === 'Microsoft' && !connection.metadata.sniffHost) {
      assert.equal(connection.metadata.destinationIP, ip, 'disabled sniffing must preserve the target IP');
    } else {
      assert.equal(
        connection.metadata.host,
        host,
        'override-destination must replace pure-IP destination with sniffed host',
      );
    }
    assert.ok(connection.chains.includes(expected), JSON.stringify(connection));
    if (payload !== undefined) {
      const matchedPayload = Array.isArray(payload)
        ? payload.includes(connection.rulePayload)
        : connection.rulePayload === payload;
      assert.ok(matchedPayload, `unexpected rulePayload: ${connection.rulePayload}`);
    }
    if (expected !== 'Microsoft') assert.equal(connection.metadata.sniffHost, host);
    return { protocol, host, ip, expected, sniffHost: connection.metadata.sniffHost, payload: connection.rulePayload };
  } finally {
    clearTimeout(timeout);
    secure?.destroy();
    socket.destroy();
  }
}
async function verifySniffing({ binary, rulesDir, temp }) {
  const evidence = [];
  for (const [enabled, blockQuic, proxyUdp] of [
    [false, false, true],
    [true, false, true],
    [true, true, true],
    [true, false, false],
  ]) {
    const local = await createLoopbackFixtures();
    const dir = path.join(temp, `sniff-${enabled}-${blockQuic}-${proxyUdp}`);
    fs.mkdirSync(dir);
    const port = await freePort();
    const controller = await freePort();
    // Exercise the actual generated sniffer settings, including the public off switch.
    const config = build({
      settings: { options: { 'Domain Sniffing': enabled, 'Block Proxy QUIC': blockQuic } },
    }).config;
    config['log-level'] = 'debug';
    config.tun.enable = false;
    config.ntp.enable = false;
    config.dns.listen = '';
    config.dns['use-hosts'] = true;
    config.hosts = {
      'github.com': '20.205.243.166',
      'api-siri-prod.apple.com': relayIp,
      'gateway.fe2.apple-dns.net': relayIp,
      'gateway.fe2.apple-dns.net.edgesuite.net': relayIp,
      'setup.icloud.com': relayIp,
      'gateway.icloud.com': relayIp,
      [fastlyRelay]: relayIp,
      ...Object.fromEntries(directQuicCases.map(([host]) => [host, relayIp])),
    };
    for (const key of ['nameserver', 'direct-nameserver', 'proxy-server-nameserver'])
      config.dns[key] = ['rcode://success'];
    for (const key of Object.keys(config.dns['nameserver-policy']))
      config.dns['nameserver-policy'][key] = ['rcode://success'];
    config['mixed-port'] = port;
    config['external-controller'] = `127.0.0.1:${controller}`;
    delete config['external-ui'];
    delete config['external-ui-url'];
    config.profile = { 'store-selected': false, 'store-fake-ip': false };
    // Replace even direct exits: a failed sniff must never dial the real destination.
    config.proxies = config.proxies
      .filter((entry) => entry.type === 'dns')
      .concat([{ name: 'loopback-sink', type: 'socks5', server: '127.0.0.1', port: local.socksPort, udp: proxyUdp }]);
    delete config['proxy-providers'];
    for (const group of config['proxy-groups']) {
      group.proxies = ['loopback-sink'];
      // A black-hole exit cannot pass health probes; this fixture tests sniffing, not selection.
      if (['url-test', 'load-balance'].includes(group.type)) group.type = 'select';
      delete group.url;
      delete group.interval;
      delete group.timeout;
      delete group['expected-status'];
      delete group.use;
      delete group['include-all-providers'];
      delete group['default-selected'];
    }
    for (const [name, spec] of Object.entries(config['rule-providers'])) {
      if (spec.type === 'inline') continue;
      const filename = `${name}${path.extname(spec.path)}`;
      const file = path.join(dir, filename);
      fs.copyFileSync(path.resolve(rulesDir, filename), file);
      config['rule-providers'][name] = offlineRuleProvider(spec, file);
    }
    const file = path.join(dir, 'config.yaml');
    fs.writeFileSync(file, YAML.stringify(config));
    const child = spawn(binary, ['-d', dir, '-f', file], { stdio: ['ignore', 'pipe', 'pipe'] });
    let logs = '';
    child.stdout.on('data', (data) => (logs += data));
    child.stderr.on('data', (data) => (logs += data));
    const api = async (route) =>
      (await fetch(`http://127.0.0.1:${controller}${route}`, { signal: AbortSignal.timeout(2000) })).json();
    try {
      const expectedProviders = Object.keys(config['rule-providers']).length;
      let ready = false;
      for (let i = 0; i < 50; i++) {
        if (child.exitCode !== null) throw new Error(logs);
        try {
          const providers = (await api('/providers/rules')).providers;
          const entries = Object.values(providers || {});
          const rulesLoaded = entries.length >= expectedProviders && entries.every((entry) => entry.ruleCount > 0);
          if (rulesLoaded) {
            const [rulesRes, proxiesRes, dnsRes] = await Promise.all([
              api('/rules'),
              api('/proxies'),
              api('/dns/query?name=localhost&type=A'),
            ]);
            ready =
              (rulesRes.rules?.length || 0) >= config.rules.length &&
              Boolean(proxiesRes.proxies?.Microsoft) &&
              typeof dnsRes.Status === 'number' &&
              logs.includes('Mixed(http+socks) proxy listening') &&
              logs.includes(enabled ? 'Sniffer is loaded and working' : 'Sniffer is closed');
          }
          if (ready) break;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(ready, logs);
      // Allow Mihomo's ApplyConfig post-startup tunnel.OnRunning() transition to settle before the first probe.
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (blockQuic) {
        const quicProbe = { port, api, enabled, version: 1, local, ip: relayIp };
        for (const host of [
          fastlyRelay,
          'cp4.cloudflare.com',
          'quic-probe.icloud-content.com',
          'setup.icloud.com',
          'gateway.icloud.com',
          'github.com',
        ]) {
          evidence.push(
            await probeQuic({
              ...quicProbe,
              host,
              expected: 'REJECT',
              expectedRule: 'block_foreign_quic',
              getLogs: () => logs,
            }),
          );
        }
        for (const [host, expected, expectedRule] of directQuicCases) {
          evidence.push(await probeQuic({ ...quicProbe, host, expected, expectedRule }));
        }
        evidence.push(
          await probeQuic({
            ...quicProbe,
            host: fastlyRelay,
            destinationPort: 8443,
            expected: 'Siri AI',
            expectedRule: 'apple_siri_regex',
          }),
          await probe({
            port,
            api,
            host: fastlyRelay,
            protocol: 'TLS',
            expected: 'Siri AI',
            payload: 'apple_siri_regex',
            ip: relayIp,
          }),
        );
        continue;
      }
      if (enabled && !proxyUdp) {
        const quicProbe = { port, api, enabled, version: 1, local, ip: relayIp };
        for (const [host, ip] of [
          ['api-siri-prod.apple.com', relayIp],
          ['gateway.fe2.apple-dns.net', relayIp],
          ['gateway.fe2.apple-dns.net.edgesuite.net', relayIp],
          ['github.com', relayIp],
          ['unlisted-route-check.example.org', '17.0.0.1'],
        ]) {
          evidence.push(
            await probeQuic({
              ...quicProbe,
              host,
              ip,
              expected: 'REJECT',
              expectedRule: 'AND',
              getLogs: () => logs,
            }),
          );
        }
        continue;
      }
      const cases = enabled
        ? [
            { host: 'github.com', protocol: 'TLS', expected: 'GitHub', payload: 'github' },
            { host: 'github.com', protocol: 'HTTP', expected: 'GitHub', payload: 'github' },
            { host: 'github.com', protocol: 'TLS', ip: '2001:db8::42', expected: 'GitHub', payload: 'github' },
            {
              host: 'api-siri-prod.apple.com',
              protocol: 'TLS',
              expected: 'Siri AI',
              payload: 'apple_siri_domains',
            },
            {
              host: fastlyRelay,
              protocol: 'TLS',
              expected: 'Siri AI',
              payload: 'apple_siri_regex',
              ip: relayIp,
            },
            // Public Apple IP literals exercise no-resolve IP rules; probes terminate at loopback.
            {
              host: 'unlisted-route-check.example.org',
              protocol: 'TLS',
              ip: '17.0.0.1',
              expected: 'Final',
              payload: '',
            },
            {
              host: 'unlisted-route-check.example.org',
              protocol: 'TLS',
              ip: '17.81.2.1',
              expected: 'Final',
              payload: '',
            },
            {
              host: 'www.microsoft.com',
              protocol: 'TLS',
              expected: 'Microsoft',
              payload: ['microsoft'],
            },
          ]
        : [{ host: 'github.com', protocol: 'TLS', expected: 'Microsoft', payload: 'microsoft_ip' }];
      for (const entry of cases) evidence.push({ enabled, ...(await probe({ port, api, ...entry })) });
      for (const version of [1, 2]) evidence.push(await probeQuic({ port, api, enabled, version, local }));
      if (enabled && proxyUdp) {
        for (const [host, expectedRule] of [
          ['api-siri-prod.apple.com', 'apple_siri_domains'],
          ['gateway.fe2.apple-dns.net', 'apple_siri_domains'],
          ['gateway.fe2.apple-dns.net.edgesuite.net', 'apple_siri_regex'],
        ]) {
          evidence.push(
            await probeQuic({
              port,
              api,
              enabled,
              version: 1,
              local,
              ip: relayIp,
              host,
              expected: 'Siri AI',
              expectedRule,
            }),
          );
        }
      }
    } finally {
      fs.writeFileSync(path.join(dir, 'runtime.log'), logs);
      if (child.exitCode === null) {
        const end = once(child, 'exit');
        child.kill('SIGTERM');
        await end;
      }
      await local.close();
    }
  }
  return evidence;
}
module.exports = { verifySniffing };
