'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFile, spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { promisify } = require('node:util');
const assert = require('node:assert/strict');
const YAML = require('yaml');
const { build, load } = require('./build');
const { ruleInventory } = require('./rule-inventory');
const {
  createLoopbackFixtures,
  verifyRouting,
  verifyAppleDnsPolicy,
  CASES,
  freePort,
  offlineRuleProvider,
} = require('./native-routing');
const { verifySniffing } = require('./native-sniffing');
const { verifyHealth } = require('./native-health');
const { compareCacheAlgorithms } = require('./native-cache-bench');
const { verifyDnsWhitelist } = require('./native-dns-whitelist');
const { createSnapshotReader } = require('./native-snapshot');
const execFileAsync = promisify(execFile);

async function terminateChild(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  let timer;
  try {
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(true), 2000);
      }),
    ]);
    if (timedOut && child.exitCode === null) {
      child.kill('SIGKILL');
      await exited;
    }
  } finally {
    clearTimeout(timer);
  }
}
function parseArgs([binary, rulesDir, ...args]) {
  if (!binary) throw new Error('用法：node tools/native-check.js /path/to/mihomo [/path/to/downloaded-rules]');
  let probe = null;
  const selections = [];
  for (let i = 0; i < args.length; i++) {
    if (['--probe-domain', '--probe-ip'].includes(args[i]) && args[i + 1]) {
      if (probe) throw new Error('每次只能诊断一个目标');
      probe = { type: args[i].slice(8), value: args[++i] };
    } else if (args[i] === '--select' && args[i + 1]) {
      const value = args[++i];
      const split = value.indexOf('=');
      if (split < 1 || split === value.length - 1) throw new Error('--select 使用 组名=成员名');
      selections.push([value.slice(0, split), value.slice(split + 1)]);
    } else throw new Error(`未知或缺少值的参数：${args[i]}`);
  }
  if (probe?.type === 'domain' && (!/^(?=.{1,253}$)[a-z0-9.-]+$/i.test(probe.value) || !probe.value.includes('.')))
    throw new Error('诊断域名格式无效');
  if (probe?.type === 'ip' && !net.isIP(probe.value)) throw new Error('诊断 IP 格式无效');
  if (selections.length && !probe) throw new Error('--select 需要同时指定诊断目标');
  return { binary, rulesDir, probe, selections };
}

/** Parse each generated configuration in its own worker directory before opening sockets. */
async function verifySyntax(binary, temp) {
  const cases = [{ name: 'default', settings: {} }];
  const node = {
    name: '日本 自建 住宅',
    type: 'ss',
    server: '192.0.2.1',
    port: 443,
    cipher: 'aes-128-gcm',
    password: 'test',
  };
  const warpProfiles = [
    {
      relay: '🇺🇸 United States',
      ip: '172.16.0.2',
      ipv6: '2606:4700:110::2',
      'private-key': 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
      reserved: [1, 2, 3],
    },
    {
      relay: '🇯🇵 Japan',
      ip: '172.16.0.3',
      'private-key': 'AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=',
    },
    {
      relay: '🇭🇰 Hong Kong',
      ip: '172.16.0.4',
      'private-key': 'AwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwM=',
    },
  ];
  for (const [key, value] of Object.entries(load().ruleOptionsEnable))
    cases.push({
      name: key,
      settings: {
        options: { [key]: !value },
        ...(key === 'Chain Proxy' ? { customProxies: [node] } : {}),
        ...(key === 'Cloudflare WARP' ? { warpProfiles } : {}),
      },
    });
  cases.push({
    name: 'both-rate-filters',
    settings: { options: { 'Filter High Rate': true, 'Filter Low Rate': true } },
  });
  cases.push({ name: 'expanded-subscription', settings: {}, subscription: { proxies: [node] } });
  cases.push({
    name: 'expanded-reserved-node',
    settings: {},
    subscription: {
      proxies: [
        { ...node, name: 'Proxy' },
        { ...node, name: 'HK Relay', 'dialer-proxy': 'Proxy' },
      ],
    },
  });
  cases.push({ name: 'expanded-hk-only', settings: {}, subscription: { proxies: [{ ...node, name: 'HK Relay' }] } });
  cases.push({
    name: 'expanded-chain',
    settings: { options: { 'Chain Proxy': true }, customProxies: [{ ...node, name: '美国 自建' }] },
    subscription: { proxies: [node] },
  });
  cases.push({
    name: 'expanded-warp-pool',
    settings: {
      options: { 'Cloudflare WARP': true },
      warpProfiles,
      groupDefaults: {
        AI: '🇺🇸 United States WARP',
        Google: '🇯🇵 Japan WARP',
        TikTok: 'Cloudflare WARP',
        YouTube: '🇭🇰 Hong Kong WARP',
      },
    },
    subscription: { proxies: [{ ...node, name: 'US 01' }, node, { ...node, name: 'HK 01' }] },
  });
  cases.push({
    name: 'expanded-warp-ipv4-only',
    settings: { options: { 'Cloudflare WARP': true, IPv6: false }, warpProfiles },
    subscription: { proxies: [{ ...node, name: 'US 01' }, node, { ...node, name: 'HK 01' }] },
  });
  const concurrency = Math.min(os.availableParallelism(), 6);
  let nextCase = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, cases.length) }, async (_, workerIndex) => {
      const workerDir = path.join(temp, `syntax-${workerIndex}`);
      fs.mkdirSync(workerDir, { recursive: true });
      const file = path.join(workerDir, 'config.yaml');
      while (nextCase < cases.length) {
        const entry = cases[nextCase++];
        const { config } = build({ settings: entry.settings, subscription: entry.subscription });
        fs.writeFileSync(file, YAML.stringify(config));
        try {
          await execFileAsync(binary, ['-t', '-d', workerDir, '-f', file], { encoding: 'utf8', timeout: 20000 });
        } catch (error) {
          assert.fail(`${entry.name}: ${error.stdout || ''}\n${error.stderr || error.message}`);
        }
      }
    }),
  );
  console.log(`Mihomo syntax checks: ${cases.length} cases passed`);
}

async function verifyAutomationIsolation({ binary, copiedRulesDir, temp, domesticWitness }) {
  const isoDir = path.join(temp, 'automation-isolation');
  fs.mkdirSync(isoDir, { recursive: true });
  const local = await createLoopbackFixtures();
  const relaySockets = new Set();
  const relayServer = net.createServer((socket) => {
    relaySockets.add(socket);
    socket.on('close', () => relaySockets.delete(socket));
    socket.on('error', () => {});
    let buffer = Buffer.alloc(0);
    let stage = 0;
    socket.on('data', function parse(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === 0) {
        if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
        buffer = buffer.subarray(2 + buffer[1]);
        socket.write(Buffer.from([5, 0]));
        stage = 1;
      }
      if (stage === 1) {
        if (buffer.length < 5) return;
        const end = buffer[3] === 1 ? 10 : buffer[3] === 4 ? 22 : 7 + buffer[4];
        if (buffer.length < end) return;
        const rest = buffer.subarray(end);
        buffer = Buffer.alloc(0);
        stage = 2;
        socket.removeListener('data', parse);
        const target = net.connect(local.socksPort, '127.0.0.1', () => {
          socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          if (rest.length) target.write(rest);
          socket.pipe(target);
          target.pipe(socket);
        });
        relaySockets.add(target);
        target.on('close', () => {
          relaySockets.delete(target);
          socket.destroy();
        });
        target.on('error', () => {});
        socket.once('close', () => target.destroy());
      }
    });
  });
  await new Promise((resolve) => relayServer.listen(0, '127.0.0.1', resolve));
  const relayPort = relayServer.address().port;
  const ctrlPort = await freePort();
  const mainPort = await freePort();
  const isoPort = await freePort();

  const cfg = build({
    mixedPort: mainPort,
    automationPort: isoPort,
    settings: {
      options: { 'Automation Isolation': true, 'Chain Proxy': true },
      customProxies: [
        { name: '🇺🇸 ISP-Landing', type: 'socks5', server: '127.0.0.1', port: local.socksPort, udp: true },
      ],
      groupDefaults: { AI: 'Chain Exit' },
    },
  }).config;
  cfg.tun.enable = false;
  cfg.dns.enable = true;
  cfg.dns.listen = '';
  cfg.dns['use-hosts'] = false;
  for (const key of ['nameserver', 'direct-nameserver', 'proxy-server-nameserver']) cfg.dns[key] = ['rcode://success'];
  for (const key of Object.keys(cfg.dns['nameserver-policy'] || {}))
    cfg.dns['nameserver-policy'][key] = ['rcode://success'];
  cfg.ntp.enable = false;
  cfg['external-controller'] = `127.0.0.1:${ctrlPort}`;
  delete cfg['external-ui'];
  delete cfg['external-ui-url'];
  cfg.profile = { 'store-selected': false, 'store-fake-ip': false };

  const subPath = path.join(isoDir, 'subscription.yaml');
  fs.writeFileSync(
    subPath,
    YAML.stringify({
      proxies: [
        { name: '🇺🇸 美国 1x', type: 'socks5', server: '127.0.0.1', port: relayPort },
        { name: '🇯🇵 日本 1x', type: 'socks5', server: '127.0.0.1', port: relayPort },
      ],
    }),
  );
  cfg['proxy-providers'] = {
    Subscription: { type: 'file', path: subPath, 'health-check': { enable: false } },
  };
  for (const [name, spec] of ruleInventory()) {
    if (spec.type === 'inline') continue;
    const localFile = path.join(copiedRulesDir, `${name}${path.extname(spec.path)}`);
    if (Object.hasOwn(cfg['rule-providers'], name)) cfg['rule-providers'][name] = offlineRuleProvider(spec, localFile);
  }
  cfg.hosts.localhost = '127.0.0.1';
  cfg.hosts[domesticWitness] = '127.0.0.1';

  const cfgPath = path.join(isoDir, 'runtime.yaml');
  fs.writeFileSync(cfgPath, YAML.stringify(cfg));
  const child = spawn(binary, ['-d', temp, '-f', cfgPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', (x) => {
    logs += x;
  });
  child.stderr.on('data', (x) => {
    logs += x;
  });
  const api = async (route) =>
    (await fetch(`http://127.0.0.1:${ctrlPort}${route}`, { signal: AbortSignal.timeout(2000) })).json();
  const expectedProviders = Object.keys(cfg['rule-providers']).length;

  try {
    let providers;
    for (let i = 0; i < 50; i++) {
      if (child.exitCode !== null) throw new Error(`Automation isolation Mihomo exited: ${logs}`);
      try {
        providers = (await api('/providers/rules')).providers;
        const entries = Object.values(providers || {});
        if (entries.length >= expectedProviders && entries.every((p) => p.ruleCount > 0)) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(providers, logs);
    for (const [group, member] of [
      ['🇺🇸 United States', '🇺🇸 美国 1x'],
      ['Chain Relay', '🇺🇸 United States'],
      ['Automation', '🇺🇸 United States'],
    ]) {
      const res = await fetch(`http://127.0.0.1:${ctrlPort}/proxies/${encodeURIComponent(group)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: member }),
      });
      assert.equal(res.status, 204, `cannot select ${member} on ${group}`);
    }
    const mainRoutes = await verifyRouting({
      port: mainPort,
      sinkPort: local.sinkPort,
      track: local.track,
      api,
      cases: [
        ['openai-api.arkoselabs.com', 'Chain Exit', 'ai_custom', 'Automation'],
        ['api.anthropic.com', 'Chain Exit', 'ai', 'Automation'],
        ['api.openai.com', 'Automation', 'ai_api_automation', 'Chain Exit'],
        ['generativelanguage.googleapis.com', 'Automation', 'ai_api_automation', 'Chain Exit'],
      ],
    });
    const isoRoutes = await verifyRouting({
      port: isoPort,
      sinkPort: local.sinkPort,
      track: local.track,
      api,
      cases: [
        ['openai-api.arkoselabs.com', 'Automation', undefined, 'Chain Exit'],
        ['api.anthropic.com', 'Automation', undefined, 'Chain Exit'],
        ['localhost', 'Direct', undefined, 'Automation'],
        [domesticWitness, 'Direct', undefined, 'Automation'],
      ],
    });
    return [...mainRoutes, ...isoRoutes];
  } finally {
    fs.writeFileSync(path.join(isoDir, 'runtime.log'), logs);
    await terminateChild(child);
    for (const s of relaySockets) s.destroy();
    await new Promise((resolve) => relayServer.close(resolve));
    await local.close();
  }
}

async function run() {
  const { binary, rulesDir, probe, selections } = parseArgs(process.argv.slice(2));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'myproxy-native-'));
  const keepEvidence = process.env.MYPROXY_KEEP_EVIDENCE === '1';
  let succeeded = false;
  if (keepEvidence) console.log(`Evidence directory: ${temp}`);
  try {
    await verifySyntax(binary, temp);
    if (!rulesDir) {
      succeeded = true;
      return;
    }
    const config = build().config;
    const productionDnsPolicy = structuredClone(config.dns['nameserver-policy']);
    for (const [name, spec] of Object.entries(config['rule-providers'])) {
      if (spec.type === 'inline') continue;
      const file = path.resolve(rulesDir, `${name}${path.extname(spec.path)}`);
      assert.ok(fs.existsSync(file) && fs.statSync(file).size > 16, `missing rule ${name}`);
    }
    // Decode the actual snapshots here; no separate sampling API or business-domain list.
    const providers = config['rule-providers'];
    const snapshotReader = createSnapshotReader({ binary, rulesDir, temp, providers });
    const cnSnapshot = snapshotReader.read('cn');
    const expatSnapshot = snapshotReader.read('category-cn-expat');
    const foreignSnapshot = snapshotReader.read('geolocation-!cn');
    const geoCnSnapshot = snapshotReader.read('geolocation-cn');
    const domesticCdnSnapshot = snapshotReader.read('dns_domestic_cdn');
    const adsSnapshot = snapshotReader.read('category-ads-all');
    const includedCandidates = cnSnapshot.hosts
      .filter(
        (host) =>
          !expatSnapshot.matches(host) &&
          !foreignSnapshot.matches(host) &&
          !geoCnSnapshot.matches(host) &&
          !domesticCdnSnapshot.matches(host) &&
          !adsSnapshot.matches(host),
      )
      .slice(0, 64);
    const expatExcludedCandidates = expatSnapshot.hosts.filter((host) => cnSnapshot.matches(host)).slice(0, 64);
    const foreignExcludedCandidates = foreignSnapshot.hosts
      .filter((host) => cnSnapshot.matches(host) && !geoCnSnapshot.matches(host) && !domesticCdnSnapshot.matches(host))
      .slice(0, 64);
    assert.ok(includedCandidates.length, 'domestic_cn: no usable included snapshot samples');
    assert.ok(expatExcludedCandidates.length, 'domestic_cn: no usable expat excluded snapshot samples');
    assert.ok(foreignExcludedCandidates.length, 'domestic_cn: no usable non-cn excluded snapshot samples');
    const appleTv = snapshotReader.read('apple_tv');
    assert.ok(appleTv.hosts.length, 'Apple TV+ provider has no usable snapshot sample');
    const appleTvSample = appleTv.hosts[0];
    const appleProxy = snapshotReader.read('apple_proxy');
    assert.ok(appleProxy.hosts.length, 'AppleProxy provider has no usable snapshot sample');
    const tracker = snapshotReader.read('tracker');
    const publicTrackerCandidates = snapshotReader
      .read('public_tracker')
      .candidates.filter((host) => !tracker.matches(host))
      .slice(0, 12);
    assert.ok(publicTrackerCandidates.length, 'public_tracker has no sample beyond tracker');
    const outside = `routing-probe-${randomBytes(8).toString('hex')}.invalid`;
    const domesticSamples = {
      includedCandidates,
      excludedGroups: [
        ['category-cn-expat', expatExcludedCandidates],
        ['geolocation-!cn', foreignExcludedCandidates],
      ],
      outside,
    };
    const local = await createLoopbackFixtures();
    // Offline, isolated smoke test: no TUN, no system routing changes, no external requests.
    const port = await freePort();
    const proxyPort = await freePort();
    config.tun.enable = false;
    // Keep the production policy keys/matchers, but replace upstreams with in-process responses.
    // NXDOMAIN identifies Apple-domain policies that use the Siri DNS selector.
    config.dns.enable = true;
    config.dns.listen = '';
    config.dns['use-hosts'] = false;
    for (const key of ['nameserver', 'direct-nameserver', 'proxy-server-nameserver'])
      config.dns[key] = ['rcode://success'];
    const isolatedDnsPolicy = {};
    const markedDnsProviders = new Set(['apple_siri_domains', 'apple_icloud_content', 'apple_siri_regex']);
    for (const key of Object.keys(config.dns['nameserver-policy'])) {
      const providers = key.startsWith('rule-set:') ? key.slice(9).split(',') : [];
      if (providers.some((name) => markedDnsProviders.has(name))) {
        for (const name of providers) {
          isolatedDnsPolicy[`rule-set:${name}`] = [
            markedDnsProviders.has(name) ? 'rcode://name_error' : 'rcode://success',
          ];
        }
      } else {
        isolatedDnsPolicy[key] = [key === '+.icloud-content.com' ? 'rcode://name_error' : 'rcode://success'];
      }
    }
    config.dns['nameserver-policy'] = isolatedDnsPolicy;
    config.ntp.enable = false;
    config['mixed-port'] = proxyPort;
    config['external-controller'] = `127.0.0.1:${port}`;
    const appleTrialCases = [
      ['swcdn.apple.com', '🇺🇸 United States', 'apple_bulk_direct'],
      ['updates.cdn-apple.com', '🇺🇸 United States', 'apple_bulk_direct'],
    ];
    const serviceBulkTrialCases = [
      ['officecdn.microsoft.com', '🇺🇸 United States', 'microsoft_bulk_direct'],
      ['download.windowsupdate.com', '🇺🇸 United States', 'microsoft_bulk_direct'],
      ['assets1.xboxlive.cn', '🇺🇸 United States', 'overseas_games_bulk_direct'],
      ['xvcf1.xboxlive.com', '🇺🇸 United States', 'overseas_games_bulk_direct'],
      ['cloudflare.epicgamescdn.com', '🇺🇸 United States', 'overseas_games_bulk_direct'],
      ['gog-cdn-fastly-cp77.gog.com', '🇺🇸 United States', 'overseas_games_bulk_direct'],
      ['download.cdp.bethesda.net', '🇺🇸 United States', 'overseas_games_bulk_direct'],
      ['dl-a10b-probe.mypikpak.com', '🇺🇸 United States', 'pikpak_bulk_direct'],
    ];
    for (const [host] of [...CASES, ...appleTrialCases, ...serviceBulkTrialCases]) config.hosts[host] = '127.0.0.1';
    config.hosts[appleTvSample] = '127.0.0.1';
    for (const host of appleProxy.hosts) config.hosts[host] = '127.0.0.1';
    for (const host of publicTrackerCandidates) config.hosts[host] = '127.0.0.1';
    for (const host of [
      ...domesticSamples.includedCandidates,
      ...domesticSamples.excludedGroups.flatMap(([, candidates]) => candidates),
    ])
      config.hosts[host] = '127.0.0.1';
    config.hosts[domesticSamples.outside] = '127.0.0.1';
    if (probe?.type === 'domain') config.hosts[probe.value] = '127.0.0.1';
    delete config['external-ui'];
    delete config['external-ui-url'];
    config.profile = { 'store-selected': false, 'store-fake-ip': false };
    const nodes = [
      '香港 1x',
      '日本 1x',
      '美国 1x',
      '新加坡 1x',
      '台湾 1x',
      '🇨🇳 台湾 矛盾 1x',
      '日本 0.5x 家宽',
      '美国 3x',
      '德国 家宽',
    ].map((name) => ({ name, type: 'socks5', server: '127.0.0.1', port: local.socksPort }));
    if (probe)
      config.proxies = config.proxies.map((entry) =>
        entry.type === 'direct'
          ? { name: entry.name, type: 'socks5', server: '127.0.0.1', port: local.socksPort }
          : entry,
      );
    const provider = path.join(temp, 'subscription.yaml');
    fs.writeFileSync(provider, YAML.stringify({ proxies: nodes }));
    const providerOverride = config['proxy-providers'].Subscription.override;
    config['proxy-providers'] = {
      Subscription: { type: 'file', path: provider, override: providerOverride, 'health-check': { enable: false } },
    };
    const copiedRulesDir = path.join(temp, 'rules-copy');
    fs.mkdirSync(copiedRulesDir, { recursive: true });
    for (const [name, spec] of ruleInventory()) {
      if (spec.type === 'inline') continue;
      const filename = `${name}${path.extname(spec.path)}`;
      const file = path.resolve(rulesDir, filename);
      assert.ok(fs.existsSync(file) && fs.statSync(file).size > 16, `missing rule ${name}`);
      const localFile = path.join(copiedRulesDir, filename);
      fs.copyFileSync(file, localFile);
      // Exercise MCC routing even when the public list is intentionally empty.
      // All resulting probe sockets terminate at the in-process loopback sink.
      if (name === 'mcc_ip') fs.appendFileSync(localFile, '\n8.8.8.8/32\n');
      if (Object.hasOwn(config['rule-providers'], name))
        config['rule-providers'][name] = offlineRuleProvider(spec, localFile);
    }
    fs.writeFileSync(path.join(temp, 'runtime.yaml'), YAML.stringify(config));
    const child = spawn(binary, ['-d', temp, '-f', path.join(temp, 'runtime.yaml')], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    child.stdout.on('data', (x) => {
      logs += x;
    });
    child.stderr.on('data', (x) => {
      logs += x;
    });
    const api = async (route) =>
      (await fetch(`http://127.0.0.1:${port}${route}`, { signal: AbortSignal.timeout(2000) })).json();
    const expectedProviders = Object.keys(config['rule-providers']).length;
    async function reloadRules(rules, label) {
      const response = await fetch(`http://127.0.0.1:${port}/configs?force=true`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payload: YAML.stringify({ ...config, rules }) }),
      });
      assert.equal(response.status, 204, `cannot reload ${label}: ${await response.text()}`);
      let lastSummary = 'no provider response';
      for (let attempt = 0; attempt < 50; attempt++) {
        const loaded = (await api('/providers/rules')).providers;
        const entries = Object.values(loaded || {});
        if (entries.length >= expectedProviders && entries.every((entry) => entry.ruleCount > 0)) return;
        const empty = entries.filter((entry) => !(entry.ruleCount > 0)).map((entry) => entry.name);
        lastSummary = `loaded=${entries.length}/${expectedProviders}, empty=${empty.join(',') || 'none'}`;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail(`${label} providers did not load (${lastSummary})\n${logs.slice(-4000)}`);
    }
    try {
      let providers;
      for (let i = 0; i < 50; i++) {
        if (child.exitCode !== null) throw new Error(`Mihomo exited: ${logs}`);
        try {
          providers = (await api('/providers/rules')).providers;
          const entries = Object.values(providers || {});
          if (entries.length >= expectedProviders && entries.every((p) => p.ruleCount > 0)) break;
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.ok(providers, logs);
      for (const [name, p] of Object.entries(providers)) assert.ok(p.ruleCount > 0, `${name} failed to load: ${logs}`);
      if (process.env.MYPROXY_RSS_BENCH === '1') {
        const rss = spawnSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' });
        assert.equal(rss.status, 0, `cannot read Mihomo RSS: ${rss.stderr}`);
        console.log(`RSS_BENCH_KB ${Number(rss.stdout.trim())}`);
        succeeded = true;
        return;
      }
      const proxies = (await api('/proxies')).proxies;
      const mccSelection = await fetch(`http://127.0.0.1:${port}/proxies/${encodeURIComponent('Microsoft Bulk')}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '🇺🇸 United States' }),
      });
      assert.equal(mccSelection.status, 204, 'cannot select loopback-backed MCC policy');
      const [mccRoute, otherPortRoute] = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: [
          ['8.8.8.8', 'Microsoft Bulk', undefined, undefined, 80],
          ['8.8.8.8', 'Google', undefined, undefined, 81],
        ],
      });
      assert.equal(mccRoute.rule.toUpperCase(), 'AND', 'MCC IP must match the TCP-scoped rule');
      assert.ok(!otherPortRoute.chains.includes('Microsoft Bulk'), 'other TCP ports must not match MCC');
      const resetMccSelection = await fetch(
        `http://127.0.0.1:${port}/proxies/${encodeURIComponent('Microsoft Bulk')}`,
        {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Direct' }),
        },
      );
      assert.equal(resetMccSelection.status, 204, 'cannot restore Microsoft Bulk policy');
      console.log('MCC routing: hostless TCP/80 IP rule, other-port exclusion, and overlap precedence verified');
      for (const name of [
        '🇭🇰 Hong Kong',
        '🇯🇵 Japan',
        '🇺🇸 United States',
        '🇸🇬 Singapore',
        '🇹🇼 Taiwan',
        'Low Rate',
        'High Rate',
        'Residential',
      ])
        assert.ok(proxies[name].all.length > 0, `${name} empty`);
      assert.ok(proxies['🇯🇵 Japan'].all.includes('日本 1x'));
      assert.ok(!proxies['🇯🇵 Japan'].all.includes('美国 1x'));
      const taiwanConflictName = proxies['🇹🇼 Taiwan'].all.find((name) => name.includes('台湾 矛盾 1x'));
      assert.ok(taiwanConflictName, 'Taiwan name with contradictory mainland flag was not classified');
      assert.ok(
        proxies['Auto (ex CN,HK)'].all.includes(taiwanConflictName),
        'Taiwan node was excluded by its contradictory flag',
      );
      assert.equal(proxies['Apple Services'].now, '🇺🇸 United States');
      assert.equal(proxies['Siri AI'].now, '🇺🇸 United States');
      assert.equal(proxies['Apple Bulk'].now, 'Direct');
      assert.equal(proxies['Microsoft Bulk'].now, 'Direct');
      assert.equal(proxies['Games Bulk'].now, 'Direct');
      assert.equal(proxies['PikPak Bulk'].now, 'Direct');
      assert.equal(proxies.Microsoft.now, 'Proxy');
      assert.equal(proxies['Google FCM'].now, 'Proxy');
      assert.equal(proxies.Google.now, '🇺🇸 United States');
      assert.equal(proxies.AI.now, '🇺🇸 United States');
      assert.equal(proxies.TikTok.now, '🇺🇸 United States');
      assert.equal(proxies.Meta.now, '🇺🇸 United States');
      const routes = await verifyRouting({ port: proxyPort, sinkPort: local.sinkPort, track: local.track, api });
      const publicTrackerRoutes = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: publicTrackerCandidates.map((host) => [host]),
        skipMissingConnection: true,
      });
      assert.ok(
        publicTrackerRoutes.some((route) => route.payload === 'public_tracker' && route.chains.includes('BT/PT')),
        'no supplemental public tracker snapshot member reached BT/PT',
      );
      const appleTvRoute = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: [[appleTvSample, 'Apple Services', 'apple_tv']],
      });
      let appleProxyRoute;
      for (const host of appleProxy.hosts) {
        const [route] = await verifyRouting({
          port: proxyPort,
          sinkPort: local.sinkPort,
          track: local.track,
          api,
          cases: [[host, null]],
        });
        if (route.payload === 'apple_proxy' && route.chains.includes('Apple Services')) {
          appleProxyRoute = [route];
          break;
        }
      }
      assert.ok(appleProxyRoute, 'no AppleProxy snapshot member reached its dynamic provider');
      const downloadsProxied = build({ settings: { options: { 'Apple Bulk': false } } }).config;
      await reloadRules(downloadsProxied.rules, 'Apple download proxy routing');
      const downloadFallbackRoutes = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: [
          ['assets.cdn-apple.com', 'Apple Services', 'apple_proxy'],
          ['swcdn.apple.com', 'Apple Services', 'apple'],
        ],
      });
      assert.equal(downloadFallbackRoutes.length, 2);
      const serviceBulkOff = build({
        settings: {
          options: { 'Microsoft Bulk': false, 'Games Bulk': false, 'PikPak Bulk': false },
        },
      }).config;
      await reloadRules(serviceBulkOff.rules, 'service bulk direct disabled fallback');
      const serviceBulkFallbackRoutes = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: [
          ['officecdn-microsoft-com.akamaized.net', 'Microsoft', 'microsoft'],
          ['epicgames-download1.akamaized.net', 'Game Services', 'overseas_games_cdn_regex'],
          ['cache1-sha1.steamcontent.com', 'Game Services', 'overseas_games'],
          ['cloudflare.epicgamescdn.com', 'Game Services', 'overseas_games'],
          ['gog-cdn-fastly-cp77.gog.com', 'Game Services', 'overseas_games'],
          ['download.cdp.bethesda.net', 'Microsoft', 'microsoft'],
          ['dl-a10b-probe.mypikpak.com', 'PikPak', 'pikpak'],
        ],
      });
      assert.equal(serviceBulkFallbackRoutes.length, 7);
      await reloadRules(config.rules, 'default Apple download routing');
      for (const [group, member] of selections) {
        if (!proxies[group]?.all?.includes(member)) throw new Error(`${group} 不包含 ${member}`);
        const response = await fetch(`http://127.0.0.1:${port}/proxies/${encodeURIComponent(group)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: member }),
        });
        assert.equal(response.status, 204, `无法切换 ${group} 到 ${member}`);
      }
      if (probe) {
        const [result] = await verifyRouting({
          port: proxyPort,
          sinkPort: local.sinkPort,
          track: local.track,
          api,
          cases: [[probe.value, null]],
        });
        const dnsCandidates = [];
        if (probe.type === 'domain') {
          const host = probe.value.toLowerCase();
          for (const [key, resolvers] of Object.entries(productionDnsPolicy)) {
            if (
              key === host ||
              (key.startsWith('+.') && (host === key.slice(2) || host.endsWith(key.slice(1)))) ||
              (key.startsWith('rule-set:') && key.slice(9).split(',').includes(result.payload))
            )
              dnsCandidates.push({ key, resolvers });
          }
        }
        console.log(
          'Routing diagnosis: ' +
            JSON.stringify({
              target: probe,
              rule: result.rule,
              payload: result.payload,
              chains: result.chains,
              dnsPolicyCandidates: dnsCandidates,
              selections,
            }),
        );
      }
      const selected = await fetch(`http://127.0.0.1:${port}/proxies/${encodeURIComponent('Apple Bulk')}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '🇺🇸 United States' }),
      });
      assert.equal(selected.status, 204, 'cannot select Apple download proxy for trial');
      const appleTrial = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: appleTrialCases,
      });
      for (const bulkGroup of ['Microsoft Bulk', 'Games Bulk', 'PikPak Bulk']) {
        const res = await fetch(`http://127.0.0.1:${port}/proxies/${encodeURIComponent(bulkGroup)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: '🇺🇸 United States' }),
        });
        assert.equal(res.status, 204, `cannot select ${bulkGroup} proxy for trial`);
      }
      const serviceBulkTrial = await verifyRouting({
        port: proxyPort,
        sinkPort: local.sinkPort,
        track: local.track,
        api,
        cases: serviceBulkTrialCases,
      });
      const dnsPolicies = await verifyAppleDnsPolicy(api);
      fs.writeFileSync(path.join(temp, 'routes.json'), JSON.stringify(routes, null, 2));
      fs.writeFileSync(path.join(temp, 'public-tracker.json'), JSON.stringify(publicTrackerRoutes, null, 2));
      fs.writeFileSync(path.join(temp, 'apple-tv.json'), JSON.stringify(appleTvRoute, null, 2));
      fs.writeFileSync(path.join(temp, 'apple-proxy.json'), JSON.stringify(appleProxyRoute, null, 2));
      fs.writeFileSync(path.join(temp, 'apple-trial.json'), JSON.stringify(appleTrial, null, 2));
      fs.writeFileSync(path.join(temp, 'service-bulk-trial.json'), JSON.stringify(serviceBulkTrial, null, 2));
      fs.writeFileSync(path.join(temp, 'dns-policies.json'), JSON.stringify(dnsPolicies, null, 2));
      fs.writeFileSync(path.join(temp, 'providers.json'), JSON.stringify(providers, null, 2));
      console.log(
        `Offline runtime: ${Object.keys(providers).length} rule providers loaded; region/rate/home filters and Apple defaults verified`,
      );
      console.log(`Loopback routing: ${routes.length} actual CONNECT decisions verified`);
      console.log('Public tracker routing: supplemental snapshot verified');
      console.log(`Apple TV+ routing: ${appleTvRoute.length} provider-derived CONNECT decision verified`);
      console.log(`AppleProxy routing: ${appleProxyRoute.length} provider-derived CONNECT decision verified`);
      console.log(`Apple download toggle: AppleProxy fallback verified when direct mode is disabled`);
      console.log(`Apple proxy trial: ${appleTrial.length} actual CONNECT decisions verified`);
      console.log(`Offline DNS: ${dnsPolicies.length} actual A/AAAA policy decisions verified`);
      const domesticEvidence = [];
      const domesticCnCases = [[domesticSamples.outside, false]];
      // Earlier service rules may intercept a sample; pick reachable witnesses from the snapshots.
      let witness;
      for (const host of domesticSamples.includedCandidates) {
        const [result] = await verifyRouting({
          port: proxyPort,
          sinkPort: local.sinkPort,
          track: local.track,
          api,
          cases: [[host, null]],
          skipMissingConnection: true,
        });
        if (result.skipped) continue;
        if (result.rule.toUpperCase() === 'RULESET' && result.payload === 'domestic_cn') {
          witness = host;
          break;
        }
      }
      assert.ok(witness, 'domestic_cn: no snapshot sample reached domestic_cn');
      domesticCnCases.push([witness, true]);
      for (const [label, excludedCandidates] of domesticSamples.excludedGroups) {
        let excludedWitness;
        for (const host of excludedCandidates) {
          const [result] = await verifyRouting({
            port: proxyPort,
            sinkPort: local.sinkPort,
            track: local.track,
            api,
            cases: [[host, null]],
            skipMissingConnection: true,
          });
          if (!result.skipped && !(result.rule.toUpperCase() === 'RULESET' && result.payload === 'domestic_cn')) {
            excludedWitness = host;
            break;
          }
        }
        assert.ok(excludedWitness, `${label}: no reachable excluded snapshot sample`);
        domesticCnCases.push([excludedWitness, false]);
      }
      const domesticModes = [{}, { 'Direct Domestic Services': false }];
      for (const options of domesticModes) {
        // Keep the same local sinks, hosts and file snapshots; reload production routing for each mode.
        const rules = build({ settings: { options } }).config.rules;
        await reloadRules(rules, 'domestic routing');
        const decisions = await verifyRouting({
          port: proxyPort,
          sinkPort: local.sinkPort,
          track: local.track,
          api,
          cases: domesticCnCases.map(([host]) => [host, null]),
        });
        for (const result of decisions) {
          const shouldMatch = domesticCnCases.find(([host]) => host === result.host)[1];
          const enabled = shouldMatch && options['Direct Domestic Services'] !== false;
          const matchedModule = result.rule.toUpperCase() === 'RULESET' && result.payload === 'domestic_cn';
          assert.equal(!!matchedModule, !!enabled, `${result.host}: ${JSON.stringify({ options, result })}`);
          if (enabled) {
            assert.equal(result.payload, 'domestic_cn', JSON.stringify(result));
            assert.ok(result.chains.includes('Direct'), JSON.stringify(result));
          }
          domesticEvidence.push({ options, ...result });
        }
      }
      fs.writeFileSync(path.join(temp, 'domestic-cn.json'), JSON.stringify(domesticEvidence, null, 2));
      console.log(`Domestic cn routing: ${domesticEvidence.length} actual CONNECT decisions verified`);
    } finally {
      fs.writeFileSync(path.join(temp, 'runtime.log'), logs);
      await terminateChild(child);
      await local.close();
    }
    const automationEvidence = await verifyAutomationIsolation({
      binary,
      copiedRulesDir,
      temp,
      domesticWitness: domesticSamples.includedCandidates[0],
    });
    fs.writeFileSync(path.join(temp, 'automation-isolation.json'), JSON.stringify(automationEvidence, null, 2));
    console.log(`Automation isolation: ${automationEvidence.length} dual-port loopback CONNECT decisions verified`);
    const sniffing = await verifySniffing({ binary, rulesDir: copiedRulesDir, temp });
    fs.writeFileSync(path.join(temp, 'sniffing.json'), JSON.stringify(sniffing, null, 2));
    console.log(`Offline sniffing: ${sniffing.length} pure-IP HTTP/TLS/QUIC routing decisions verified`);
    const health = await verifyHealth({ binary, temp });
    fs.writeFileSync(path.join(temp, 'health.json'), JSON.stringify(health, null, 2));
    console.log(`Offline health check: ${health.length} response and timeout cases verified`);
    if (process.env.MYPROXY_CACHE_BENCH === '1') {
      const cache = await compareCacheAlgorithms({ binary, temp });
      fs.writeFileSync(path.join(temp, 'cache-benchmark.json'), JSON.stringify(cache, null, 2));
      console.log(`Synthetic cache comparison: ${JSON.stringify(cache)}`);
    }
    const whitelistDns = await verifyDnsWhitelist({
      binary,
      rulesDir: copiedRulesDir,
      temp,
      snapshotReader,
    });
    fs.writeFileSync(path.join(temp, 'dns-policy.json'), JSON.stringify(whitelistDns, null, 2));
    console.log('Proxy node bootstrap DNS: mainland resolver verified with a synthetic node');
    console.log(`Offline DNS policy: ${whitelistDns.length - 1} A/AAAA and direct dial decisions verified`);
    succeeded = true;
  } finally {
    if (succeeded && !keepEvidence) {
      fs.rmSync(temp, { recursive: true, force: true });
    } else {
      console.log(`Evidence directory retained: ${temp}`);
    }
  }
}
run().catch((error) => {
  console.error(error.stack);
  process.exitCode = 1;
});
