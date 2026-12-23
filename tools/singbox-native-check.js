'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { load: loadMihomoApi } = require('./build');
const { ensureSingBox } = require('./singbox-bin');
const { compileAll, listRuleFiles, listToRuleSetJson } = require('./compile-srs');
const { buildSingbox, buildSingboxTemplate, validateSingboxConfig } = require('./build-singbox');
const { injectSingboxNodes } = require('./singbox-nodes');
const platformPaths = require('./platform-paths');

const execFileAsync = promisify(execFile);
const LOCAL_TMP = platformPaths.temp;

async function assertSingBoxCheckPasses(bin, config, tempFile, label) {
  fs.writeFileSync(tempFile, JSON.stringify(config, null, 2));
  let output = '';
  try {
    const res = await execFileAsync(bin, ['check', '-c', tempFile], { encoding: 'utf8', timeout: 30000 });
    output = `${res.stdout || ''}${res.stderr || ''}`;
  } catch (error) {
    output = `${error.stdout || ''}${error.stderr || ''}${error.message || ''}`;
    assert.fail(`${label}: sing-box check failed:\n${output}`);
  }
  assert.ok(!/deprecated/i.test(output), `${label}: sing-box check emitted deprecation warning:\n${output}`);
}

async function runSingboxPool(items, workerFn) {
  const concurrency = Math.min(os.availableParallelism(), 6, items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async (_, workerIndex) => {
      while (cursor < items.length) {
        await workerFn(items[cursor++], workerIndex);
      }
    }),
  );
}

async function runNativeSingboxCheck(explicitBin = null) {
  const bin = explicitBin || (await ensureSingBox());
  await compileAll({ check: true, singBoxBin: bin });

  fs.mkdirSync(LOCAL_TMP, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(LOCAL_TMP, 'singbox-native-'));

  try {
    // 1. Verify every compiled .srs rule-set decompiles cleanly with the pinned sing-box binary.
    const ruleEntries = listRuleFiles();
    await runSingboxPool(ruleEntries, async (entry) => {
      const decFile = path.join(tempDir, `${entry.name}.decompiled.json`);
      try {
        await execFileAsync(bin, ['rule-set', 'decompile', entry.outPath, '-o', decFile], {
          encoding: 'utf8',
          timeout: 30000,
        });
      } catch (error) {
        assert.fail(`${entry.name}.srs decompile failed: ${error.stderr || error.stdout || error.message}`);
      }
      const parsed = JSON.parse(fs.readFileSync(decFile, 'utf8'));
      const source = listToRuleSetJson(entry.name, fs.readFileSync(entry.srcPath, 'utf8'));
      assert.equal(parsed.rules.length, source.rules.length, `${entry.name}.srs rule count mismatch`);
    });
    console.log(`sing-box .srs check: ${ruleEntries.length} binary rule-sets verified via decompile`);

    const checkTasks = [];

    // 2. Raw & CDN templates.
    for (const cdn of [false, true]) {
      const tpl = buildSingboxTemplate({ cdn });
      validateSingboxConfig(tpl, { strictDns: true });
      checkTasks.push([cdn ? 'template-cdn' : 'template-raw', tpl]);
    }

    // 3. Every option toggle in ruleOptionsEnable.
    const api = loadMihomoApi();
    const ss = (tag, server) => ({
      tag,
      type: 'shadowsocks',
      server,
      server_port: 443,
      method: 'aes-128-gcm',
      password: 'test',
    });
    const sampleCustom = ss('日本 自建 住宅', '192.0.2.1');
    for (const [key, value] of Object.entries(api.ruleOptionsEnable)) {
      const settings = {
        options: { [key]: !value },
        ...(key === 'Chain Proxy' ? { customProxies: [sampleCustom] } : {}),
      };
      const tpl = buildSingboxTemplate({ settings });
      validateSingboxConfig(tpl, { strictDns: key !== 'Strict DNS Check' || !value });
      checkTasks.push([`option:${key}=${!value}`, tpl]);
    }

    // 4. Injected and workbench-generated cross-platform scenarios.
    const multiRegion = [
      ss('HK 01', '192.0.2.11'),
      ss('US 01 洛杉矶', '192.0.2.12'),
      ss('JP 01 3x', '192.0.2.13'),
      ss('TW 01 0.5x', '192.0.2.14'),
      ss('家宽 测试', '192.0.2.15'),
    ];
    const baseTemplate = buildSingboxTemplate();
    const scenarios = [
      [
        'workbench-skip-unsupported-nodes',
        buildSingbox({
          sources: [
            {
              id: 'skip-test',
              label: 'SkipTest',
              subscription: {
                proxies: [
                  {
                    name: 'US Valid',
                    type: 'ss',
                    server: '192.0.2.41',
                    port: 443,
                    cipher: 'aes-128-gcm',
                    password: 'test',
                  },
                  {
                    name: 'JP Cert Pin',
                    type: 'trojan',
                    server: '192.0.2.42',
                    port: 443,
                    password: 'test',
                    fingerprint: 'a'.repeat(64),
                  },
                  {
                    name: 'SG Chained',
                    type: 'ss',
                    server: '192.0.2.43',
                    port: 443,
                    cipher: 'aes-128-gcm',
                    password: 'test',
                    'dialer-proxy': 'JP Cert Pin',
                  },
                ],
              },
            },
          ],
          skipUnsupportedNodes: true,
        }).config,
      ],
      [
        'workbench-multiple-sources-and-default',
        buildSingbox({
          sources: ['A', 'B'].map((label, index) => ({
            id: label,
            label,
            subscription: {
              proxies: [
                {
                  name: 'US Sample',
                  type: 'ss',
                  server: `192.0.2.${40 + index}`,
                  port: 443,
                  cipher: 'aes-128-gcm',
                  password: 'test',
                },
              ],
            },
          })),
          settings: { groupDefaults: { 'Direct Bulk': '🇯🇵 Japan' }, options: { TUN: false, 'Block Proxy QUIC': true } },
          mixedPort: 7890,
        }).config,
      ],
      ['inject-multi-region', injectSingboxNodes(baseTemplate, multiRegion)],
      ['inject-hk-only-degraded', injectSingboxNodes(baseTemplate, [ss('HK 01', '192.0.2.21')])],
      [
        'inject-desktop-overrides',
        injectSingboxNodes(baseTemplate, multiRegion, {
          mixedPort: '7890',
          allowLan: 'true',
          ipv6: 'false',
          blockProxyQuic: 'true',
          directDomestic: 'false',
          dnsCn: 'tencent',
          dnsForeign: 'quad9',
          preferIpv4Nodes: 'true',
        }),
      ],
      [
        'inject-chain-proxy',
        buildSingbox({
          settings: {
            options: { 'Chain Proxy': true },
            customProxies: [sampleCustom],
          },
          subscription: multiRegion,
          mixedPort: 7890,
        }).config,
      ],
      [
        'clash-yaml-all-protocols',
        buildSingbox({
          subscription: {
            proxies: [
              {
                name: 'HK SS',
                type: 'ss',
                server: '192.0.2.50',
                port: 443,
                cipher: 'aes-128-gcm',
                password: 'pw',
                plugin: 'obfs',
                'plugin-opts': { mode: 'tls', host: 'cdn.example.test' },
              },
              {
                name: 'US VMess',
                type: 'vmess',
                server: '192.0.2.51',
                port: 443,
                uuid: '11111111-1111-1111-1111-111111111111',
                alterId: 0,
                cipher: 'auto',
                tls: true,
                servername: 'vmess.example.test',
                network: 'ws',
                'ws-opts': { path: '/ws?ed=2048', headers: { Host: 'vmess.example.test' } },
              },
              {
                name: 'JP VLESS Reality',
                type: 'vless',
                server: '192.0.2.52',
                port: 443,
                uuid: '22222222-2222-2222-2222-222222222222',
                flow: 'xtls-rprx-vision',
                tls: true,
                servername: 'apple.com',
                'client-fingerprint': 'chrome',
                'reality-opts': { 'public-key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'short-id': 'abcd' },
              },
              {
                name: 'SG Trojan',
                type: 'trojan',
                server: '192.0.2.53',
                port: 443,
                password: 'tpw',
                sni: 'trojan.example.test',
                network: 'grpc',
                'grpc-opts': { 'grpc-service-name': 'gun' },
              },
              {
                name: 'TW Hy2',
                type: 'hysteria2',
                server: '192.0.2.54',
                mport: '443/10000-10010',
                'hop-interval': '15-30',
                password: 'hpw',
                up: '50 Mbps',
                down: '200 Mbps',
                obfs: 'salamander',
                'obfs-password': 'opw',
                sni: 'hy2.example.test',
                'ech-opts': { enable: true, config: 'AEX+DQBB', 'query-server-name': 'cloudflare-ech.com' },
              },
              {
                name: 'US Hy1',
                type: 'hysteria',
                server: '192.0.2.59',
                port: 443,
                up: '50 Mbps',
                down: '200 Mbps',
                obfs: 'obfs-token',
                'auth-str': 'hy1-auth',
                sni: 'hy1.example.test',
              },
              {
                name: 'JP VLESS HttpUpgrade',
                type: 'vless',
                server: '192.0.2.60',
                port: 443,
                uuid: '44444444-4444-4444-4444-444444444444',
                tls: true,
                encryption: 'none',
                xudp: true,
                'disable-sni': true,
                servername: 'hu.example.test',
                'client-fingerprint': 'none',
                network: 'httpupgrade',
                'httpupgrade-opts': { path: '/hu', headers: { Host: 'hu.example.test', 'X-Test': '1' } },
                smux: { enabled: true, protocol: 'h2mux', 'max-connections': 4, padding: true },
              },
              {
                name: 'US TUIC',
                type: 'tuic',
                server: '192.0.2.55',
                port: 443,
                uuid: '33333333-3333-3333-3333-333333333333',
                password: 'tupw',
                'congestion-controller': 'bbr',
                'udp-relay-mode': 'quic',
                'reduce-rtt': true,
                'heartbeat-interval': 1500,
                sni: 'tuic.example.test',
              },
              {
                name: 'JP AnyTLS',
                type: 'anytls',
                server: '192.0.2.56',
                port: 443,
                password: 'apw',
                fingerprint: 'chrome',
                'idle-session-check-interval': 15,
                'idle-session-timeout': '90s',
                sni: 'any.example.test',
                'dialer-proxy': 'HK SS',
              },
              { name: 'KR Socks', type: 'socks5', server: '192.0.2.57', port: 1080, username: 'u', password: 'p' },
              { name: 'DE HTTP', type: 'http', server: '192.0.2.58', port: 8080, tls: true, sni: 'http.example.test' },
            ],
          },
          mixedPort: 7890,
        }).config,
      ],
      [
        'inject-hostile-airport-isolation',
        buildSingbox({
          subscription: {
            dns: { servers: [{ tag: 'airport-dns', type: 'udp', server: '114.114.114.114' }] },
            route: { rules: [{ domain: ['leak.test'], outbound: 'direct' }] },
            outbounds: [
              { tag: 'airport-direct', type: 'direct' },
              {
                ...ss('Proxy', '192.0.2.71'),
                domain_resolver: 'airport-dns',
                domain_strategy: 'ipv4_only',
                bind_interface: 'eth0',
                routing_mark: 100,
              },
              { ...ss('🇺🇸 United States', '192.0.2.72'), detour: 'Proxy' },
            ],
          },
        }).config,
      ],
    ];

    for (const [label, cfg] of scenarios) {
      validateSingboxConfig(cfg, { strictDns: true });
      checkTasks.push([label, cfg]);
    }

    await runSingboxPool(checkTasks, async ([label, cfg], workerIndex) => {
      const workerFile = path.join(tempDir, `config-${workerIndex}.json`);
      await assertSingBoxCheckPasses(bin, cfg, workerFile, label);
    });

    console.log(`sing-box check: ${checkTasks.length} configurations passed with 0 warnings`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const explicitBin = process.argv[2] ? path.resolve(process.argv[2]) : null;
  runNativeSingboxCheck(explicitBin).catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { runNativeSingboxCheck };
