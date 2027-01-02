'use strict';

const { withOptions } = require('../lib/options');

const groupByName = (groups, name) => groups.find((g) => g.name === name);
const proxyNames = (proxies) => proxies.map((p) => p.name);

/**
 * 集成测试：直接调用 main() 对模拟订阅进行覆写并断言输出。
 */
function runIntegrationTests(h, api, fx, loadScript, scriptFile) {
  // ---------------- 节点过滤与标准化 ----------------
  h.section('集成测试 · 节点过滤与标准化');
  h.test('节点过滤与标准化：剔除无效节点、保留有效节点并补国旗', () => {
    const out = api.main(fx.typicalSubscription());
    const n = proxyNames(out.proxies);
    for (const bad of ['DIRECT', 'REJECT', 'REMATCH', '官方网站', '剩余流量', '节点到期 2026-08-01']) {
      h.assert(!n.includes(bad), `不应包含节点 ${bad}`);
    }
    h.assert(n.includes('🇭🇰 HK 02 - 香港'));
    h.assert(n.includes('🇯🇵 JAPAN-02'));
    h.assert(n.includes('🇸🇬 SG 01 | 新加坡'));
  });
  h.test('节点过滤与标准化：含 GB 流量与到期信息节点不被误判为英国节点', () => {
    const cfg = fx.minimalSubscription();
    cfg.proxies.push(
      {
        name: '剩余流量：441.27 GB',
        type: 'ss',
        server: 'info1.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      {
        name: '套餐到期：2026-12-31',
        type: 'ss',
        server: 'info2.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      {
        name: 'Remaining: 100 GB',
        type: 'ss',
        server: 'info3.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
    );
    const out = api.main(cfg);
    const n = proxyNames(out.proxies);
    h.assert(!n.some((x) => /剩余流量|套餐到期|Remaining/i.test(x)), '不应包含带流量/到期信息节点');
    h.assert(!groupByName(out['proxy-groups'], '🇬🇧 United Kingdom'), '不应因 GB 单位生成英国地区组');
  });
  h.test('流量公告过滤保留真实英国节点并排除带地区名的英文公告', () => {
    const cfg = fx.minimalSubscription();
    for (const name of ['GB London 01', 'GB Remaining：100 GB', 'UK Traffic: 20 GB', 'GB Expire: 2027-01-01']) {
      cfg.proxies.push({
        name,
        type: 'ss',
        server: 'node.example.invalid',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      });
    }
    const out = api.main(cfg);
    const names = proxyNames(out.proxies);
    h.assert(names.includes('🇬🇧 GB London 01'), '真实英国节点应保留');
    h.assert(!names.some((name) => /Remaining|Traffic|Expire/i.test(name)), '英文公告不应进入节点');
    const uk = groupByName(out['proxy-groups'], '🇬🇧 United Kingdom');
    h.assert(uk && uk.proxies.includes('🇬🇧 GB London 01'), '真实英国节点应进入英国组');
    h.assert(!uk.proxies.some((name) => /Remaining|Traffic|Expire/i.test(name)), '英文公告不应进入英国组');
  });
  h.test('dialer-proxy 引用修复：重命名同步 / 存活保留 / 被过滤移除', () => {
    const out = api.main(fx.typicalSubscription());
    // 指向被重命名节点 → 引用同步更新
    const renamed = out.proxies.find((x) => x.name === '🇯🇵 东京');
    h.assert(renamed, '节点 🇯🇵 东京 应存在');
    h.assertEqual(renamed['dialer-proxy'], '🇯🇵 日本大阪');
    // 指向存活未改名节点 → 引用保留
    const alive = out.proxies.find((x) => x.name === '🇭🇰 香港 04');
    h.assertEqual(alive['dialer-proxy'], '🇭🇰 香港 01 | 中转');
    // 指向被过滤节点 → 移除引用
    const filtered = out.proxies.find((x) => x.name === '测试节点A');
    h.assert(filtered, '节点 测试节点A 应存在');
    h.assert(!('dialer-proxy' in filtered), '应移除指向已过滤节点的引用');
  });
  h.test('标准化后重名节点去重，保留首个且地区组不重复', () => {
    const cfg = fx.minimalSubscription();
    // 与既有 '🇭🇰 香港 A' 归一化后同名的节点（'香港 A' → '🇭🇰 香港 A'）
    cfg.proxies.push({
      name: '香港 A',
      type: 'ss',
      server: 'dup.example.com',
      port: 443,
      cipher: 'aes-256-gcm',
      password: 'x',
    });
    const out = api.main(cfg);
    const n = proxyNames(out.proxies);
    h.assertEqual(n.filter((x) => x === '🇭🇰 香港 A').length, 1, '同名节点应只保留一个');
    h.assertEqual(out.proxies.find((p) => p.name === '🇭🇰 香港 A').server, 'a.example.com', '应保留首个出现的节点');
    const hkGroup = groupByName(out['proxy-groups'], '🇭🇰 Hong Kong');
    h.assertEqual(hkGroup.proxies.filter((x) => x === '🇭🇰 香港 A').length, 1, '地区组内不应出现重复节点');
  });

  h.test('节点名含零宽字符：匹配期剥离后地区/过滤正常，且节点名不被改写', () => {
    const zw = fx.withInvisibleChars;
    const out = api.main(fx.invisibleCharsSubscription());
    const n = proxyNames(out.proxies);

    // 1. 节点名必须保持原样（不可见字符仍在），不做任何清洗改写
    h.assert(n.includes(`🇭🇰 ${zw('HK 01')}`), 'HK 01 应补国旗并保留原名中的不可见字符');
    h.assert(n.includes('🇸🇬 \u3164SG\uFFA0 03'), 'SG 03 应补国旗并保留谚文填充符');
    h.assert(!n.some((x) => x === '🇭🇰 HK 01'), '不得输出被清洗过的名字（说明发生了改写）');

    // 2. 匹配不受影响：地区识别、信息节点过滤、倍率判断均正常
    h.assert(!n.some((x) => x.includes('官网')), '信息节点应被过滤');
    h.assert(
      groupByName(out['proxy-groups'], '🇭🇰 Hong Kong').proxies.includes(`🇭🇰 ${zw('HK 01')}`),
      '应归入香港地区组',
    );
    h.assert(
      groupByName(out['proxy-groups'], '🇸🇬 Singapore').proxies.includes('🇸🇬 \u3164SG\uFFA0 03'),
      '应归入新加坡地区组',
    );

    // 3. dialer-proxy 引用照常同步（名字只被补了国旗，未发生清洗）
    const us = out.proxies.find((x) => x.name === `🇺🇸 ${zw('US 04')}`);
    h.assert(us, 'US 04 应存在');
    h.assertEqual(us['dialer-proxy'], `🇭🇰 ${zw('HK 01')}`, 'dialer-proxy 应同步为补国旗后的名字');
  });

  // ---------------- GLOBAL 策略组 ----------------
  h.section('集成测试 · GLOBAL 策略组');
  h.test('GLOBAL 聚合所有策略组', () => {
    const out = api.main(fx.typicalSubscription());
    const global = groupByName(out['proxy-groups'], 'GLOBAL');
    h.assert(global, '缺少 GLOBAL 组');
    for (const g of out['proxy-groups']) {
      if (g.name !== 'GLOBAL') {
        h.assert(global.proxies.includes(g.name), `GLOBAL 缺少策略组 ${g.name}`);
      }
    }
  });

  // ---------------- DNS 与 hosts ----------------
  h.section('集成测试 · DNS 与 hosts');
  h.test('机场 DNS resolver 与 Fake-IP 设置全部由脚本设置覆盖', () => {
    const cfg = fx.typicalSubscription();
    cfg.dns['fake-ip-filter'].push('+.airport-filter.example');
    cfg.dns['fake-ip-filter-mode'] = 'blacklist';
    cfg.dns['nameserver'] = ['192.0.2.53', 'https://private-dns.example.com/dns-query#proxy'];
    cfg.dns['proxy-server-nameserver'] = ['https://private-proxy-dns.example.com/dns-query'];
    const out = api.main(cfg);
    h.assertEqual(out.dns.enable, true);
    h.assertEqual(out.dns['enhanced-mode'], 'fake-ip');
    h.assertDeep(out.dns.nameserver, [
      'https://cloudflare-dns.com/dns-query#Auto (ex CN,HK)',
      'https://dns.quad9.net/dns-query#Auto (ex CN,HK)',
    ]);
    h.assertDeep(out.dns['proxy-server-nameserver'], [
      'https://dns.alidns.com/dns-query#DIRECT',
      'https://doh.pub/dns-query#DIRECT',
    ]);
    h.assertDeep(out.dns['proxy-server-nameserver-policy'], {}, '机场节点 DNS policy 应明确清空');
    h.assert(!out.dns['fake-ip-filter'].includes('+.airport-filter.example'), '不得继承机场 Fake-IP 例外');
    h.assert(!('fake-ip-filter-mode' in out.dns), '不得继承机场 Fake-IP 模式');
  });
  h.test('机场 system/DHCP、明文和不安全 TLS DNS 被覆盖且不阻断脚本', () => {
    for (const resolver of [
      'system',
      'dhcp://eth0',
      'udp://127.0.0.1:53',
      'tcp://192.0.2.53:53',
      'https://private-dns.example.com/dns-query#skip-cert-verify=true',
    ]) {
      const cfg = fx.typicalSubscription();
      cfg.dns.nameserver = [resolver];
      cfg.dns['proxy-server-nameserver'] = [resolver];
      cfg.dns['nameserver-policy'] = { 'hk1.example.com': resolver };
      cfg.dns['proxy-server-nameserver-policy'] = { 'hk1.example.com': resolver };
      const out = api.main(cfg);
      h.assertDeep(out.dns.nameserver, [
        'https://cloudflare-dns.com/dns-query#Auto (ex CN,HK)',
        'https://dns.quad9.net/dns-query#Auto (ex CN,HK)',
      ]);
      h.assertDeep(out.dns['proxy-server-nameserver'], [
        'https://dns.alidns.com/dns-query#DIRECT',
        'https://doh.pub/dns-query#DIRECT',
      ]);
      h.assertDeep(out.dns['proxy-server-nameserver-policy'], {});
      h.assert(!('hk1.example.com' in out.dns['nameserver-policy']), `机场 DNS policy 不应进入输出：${resolver}`);
    }
  });
  h.test('机场 nameserver-policy 与 proxy-server-nameserver-policy 全部被脚本策略替换', () => {
    const cfg = fx.typicalSubscription();
    cfg.dns['nameserver-policy'] = {
      'jp1.example.com': 'https://private-ns-dns.example.com/dns-query#PROXY',
      'unrelated-ns.example.com': 'https://foo-ns.example.com/dns-query',
    };
    const out = api.main(cfg);
    h.assert(!out.dns['nameserver-policy']['jp1.example.com']);
    h.assert(!out.dns['nameserver-policy']['unrelated-ns.example.com']);
    h.assertDeep(out.dns['proxy-server-nameserver-policy'], {});
    h.assert(!out.dns['nameserver-policy']['rule-set:cn']);
    const policyKeys = Object.keys(out.dns['nameserver-policy']);
    h.assert(policyKeys.some((k) => k.startsWith('rule-set:') && k.includes('dns_domestic_cdn')));
    h.assert(policyKeys.some((k) => k.startsWith('rule-set:') && k.includes('direct_bulk')));
    h.assert(policyKeys.some((k) => k.startsWith('rule-set:') && k.includes('proxy_bulk_cdn')));
    h.assert(!policyKeys.some((k) => k.includes('dns_microsoft_cdn') || k.includes('game_platforms_download_cn')));
  });
  h.test('节点 hosts 映射改写为 server，不再复制 hosts', () => {
    const out = api.main(fx.typicalSubscription());
    const p = out.proxies.find((x) => x.name === '🇭🇰 香港 01 | 中转');
    h.assertEqual(p.server, '10.0.0.1', 'hosts 映射的节点 server 应被改写');
    h.assert(!('hk1.example.com' in out.hosts), '映射后的节点 hosts 不应复制到新配置');
    h.assert(!('www.unrelated.example.com' in out.hosts), '无关 hosts 应被过滤');
  });
  h.test('fake-ip-filter 完全由脚本定义，不继承机场条目', () => {
    const out = api.main(fx.typicalSubscription());
    const f = out.dns['fake-ip-filter'];
    h.assert(!f.includes('+.example.com'), '不得继承机场后缀例外');
    h.assert(!f.includes('*.example.com'), '不得继承机场通配例外');
    h.assert(!f.includes('hk1.example.com'), '映射为 IP 的节点域名应被排除');
    h.assert(!f.includes('www.unrelated.example.com'), '无关条目应被过滤');
    h.assert(!f.includes('rule-set:unrelated'), 'rule-set 条目应被过滤');
    h.assertEqual(f[0], 'rule-set:private');
    h.assertEqual(f[1], 'rule-set:fakeip_filter');
    // hosts 只用于改写节点 server，不会把机场的 fake-ip-filter 带入输出
    const f2 = api.main(fx.hostsMappedSubscription()).dns['fake-ip-filter'];
    h.assert(!f2.includes('+.apt.example.com'), '不得继承节点 hosts 目标对应的机场例外');
    h.assert(!f2.includes('+.unrelated-filter.example.com'), '不得继承机场自定义例外');
  });
  h.test('hosts 改写触发条件不满足时跳过改写', () => {
    const find = (cfg) => api.main(cfg).proxies.find((x) => x.name === '🇭🇰 香港 01 | 中转');
    // proxy-server-nameserver 长度不为 1（含多个 DNS，其中一个包含 listen 端口）→ 不触发
    let cfg = fx.typicalSubscription();
    cfg.dns['proxy-server-nameserver'] = ['192.0.2.53', '198.18.0.1:53'];
    h.assertEqual(find(cfg).server, 'hk1.example.com', 'proxy-server-nameserver 长度不为 1 时不应改写');
    // 长度为 1 但不含 listen 端口（:端口）→ 不触发
    cfg = fx.typicalSubscription();
    cfg.dns['proxy-server-nameserver'] = ['192.0.2.53'];
    h.assertEqual(find(cfg).server, 'hk1.example.com', '未命中触发条件时不应改写');
    // 新写法：proxy-server-nameserver 不含 127.0.0.1 → 不触发
    cfg = fx.typicalSubscription();
    cfg.dns.listen = '0.0.0.0:7874';
    cfg.dns['proxy-server-nameserver'] = ['udp://192.0.2.54:7874'];
    h.assertEqual(find(cfg).server, 'hk1.example.com', 'proxy-server-nameserver 不含 127.0.0.1 时不应改写');
    // 新写法：listen 不含 0.0.0.0 → 不触发
    cfg = fx.typicalSubscription();
    cfg.dns['proxy-server-nameserver'] = ['udp://127.0.0.1:7874'];
    h.assertEqual(find(cfg).server, 'hk1.example.com', 'listen 不含 0.0.0.0 时不应改写');
    // listen 缺失或为空字符串 → 不触发节点 hosts 改写；机场 DNS 仍不会进入输出
    for (const listen of [undefined, '']) {
      cfg = fx.typicalSubscription();
      if (listen === undefined) delete cfg.dns.listen;
      else cfg.dns.listen = listen;
      const out = api.main(cfg);
      h.assertEqual(find(cfg).server, 'hk1.example.com', 'listen 缺失/为空时不应改写');
      h.assertDeep(out.dns['proxy-server-nameserver-policy'], {}, '机场节点 DNS policy 应明确清空');
    }
  });
  h.test('新写法 proxy-server-nameserver 含 127.0.0.1 且 listen 含 0.0.0.0 且端口一致时触发 hosts 改写', () => {
    const cfg = fx.typicalSubscription();
    // 新写法：listen 为 0.0.0.0:7874，proxy-server-nameserver 为 udp://127.0.0.1:7874（端口精确一致）→ 应触发 hosts 改写
    cfg.dns.listen = '0.0.0.0:7874';
    cfg.dns['proxy-server-nameserver'] = ['udp://127.0.0.1:7874'];
    const out = api.main(cfg);
    const p = out.proxies.find((x) => x.name === '🇭🇰 香港 01 | 中转');
    h.assertEqual(p.server, '10.0.0.1', '0.0.0.0 与 127.0.0.1 端口一致时应触发 hosts 改写');
    // 端口不同时不触发（避免误判本机其他 DNS 服务）
    cfg.dns['proxy-server-nameserver'] = ['udp://127.0.0.1:5353'];
    const out2 = api.main(cfg);
    const p2 = out2.proxies.find((x) => x.name === '🇭🇰 香港 01 | 中转');
    h.assertEqual(p2.server, 'hk1.example.com', '端口不同时不应触发 hosts 改写');
    // 子串前缀相同但端口不同（如 53 vs 5300）同样不应触发
    cfg.dns.listen = '127.0.0.1:53';
    cfg.dns['proxy-server-nameserver'] = ['udp://127.0.0.1:5300'];
    const outPortMismatch = api.main(cfg);
    h.assertEqual(
      outPortMismatch.proxies.find((x) => x.name === '🇭🇰 香港 01 | 中转').server,
      'hk1.example.com',
      '端口前缀碰撞（53 vs 5300）不应触发 hosts 改写',
    );
    // hosts 映射只改写节点地址；机场 nameserver 设置不会写进生成配置
    cfg.dns.listen = '0.0.0.0:7874';
    cfg.dns['proxy-server-nameserver'] = ['udp://127.0.0.1:7874'];
    delete cfg.dns['proxy-server-nameserver-policy'];
    const out3 = api.main(cfg);
    h.assertDeep(out3.dns['proxy-server-nameserver-policy'], {}, '机场 DNS policy 应明确清空');
    h.assert(!JSON.stringify(out3.dns).includes('private-dns.example.com'), '机场私有 DNS 不应进入输出');
  });
  h.test('无 dns/hosts 输入时生成默认配置', () => {
    const cfg = fx.typicalSubscription();
    delete cfg.dns;
    delete cfg.hosts;
    const out = api.main(cfg);
    h.assertEqual(out.dns.enable, true);
    h.assertDeep(out.dns['proxy-server-nameserver-policy'], {}, '应始终清空机场 proxy-server-nameserver-policy');
    h.assertDeep(out.hosts['doh.pub'], ['1.12.12.12', '120.53.53.53']);
    // Resolver endpoint hosts and other project mappings are generated independently of subscription hosts.
    h.assertDeep(out.hosts['services.googleapis.cn'], 'services.googleapis.com');
  });

  // ---------------- 配置选项切换 ----------------
  h.section('集成测试 · 配置选项切换');
  h.test('多来源前缀含国旗时不污染未分类节点，TLS 节点 hosts 改写为 IP 时保留 SNI', () => {
    const out = api.main({
      dns: { listen: '198.18.0.1:53', 'proxy-server-nameserver': ['198.18.0.1:53'] },
      hosts: { 'tls-node.example.com': '192.0.2.99' },
      proxies: [
        {
          name: 'Unclassified · 🇭🇰 Source',
          __classificationName: 'Unclassified',
          type: 'ss',
          server: '192.0.2.10',
          port: 443,
          cipher: 'aes-128-gcm',
          password: 'x',
        },
        {
          name: '🇺🇸 TLS Node',
          type: 'trojan',
          server: 'tls-node.example.com',
          port: 443,
          password: 'x',
        },
        {
          name: '🇺🇸 VLESS Node',
          type: 'vless',
          server: 'tls-node.example.com',
          port: 443,
          uuid: '11111111-1111-1111-1111-111111111111',
          tls: true,
        },
      ],
    });
    h.assert(
      out.proxies.some((p) => p.name === 'Unclassified · 🇭🇰 Source'),
      '多来源名中的国旗不应污染未分类节点前缀',
    );
    const trojan = out.proxies.find((p) => p.name === '🇺🇸 TLS Node');
    h.assertEqual(trojan.server, '192.0.2.99');
    h.assertEqual(trojan.sni, 'tls-node.example.com');
    const vless = out.proxies.find((p) => p.name === '🇺🇸 VLESS Node');
    h.assertEqual(vless.server, '192.0.2.99');
    h.assertEqual(vless.servername, 'tls-node.example.com');
  });
  h.test('Filter High Rate=true → 移除高倍率节点及组', () =>
    withOptions(api, { 'Filter High Rate': true }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assert(!proxyNames(out.proxies).includes('日本 2x 高倍率'), '高倍率节点应被过滤');
      h.assert(!groupByName(out['proxy-groups'], 'High Rate'), '不应生成高倍率组');
      h.assert(groupByName(out['proxy-groups'], '🇯🇵 Japan'), '日本组仍应存在');
    }),
  );
  h.test('Filter Low Rate=true → 移除低倍率节点及组', () =>
    withOptions(api, { 'Filter Low Rate': true }, () => {
      const out = api.main(fx.typicalSubscription());
      h.assert(
        !proxyNames(out.proxies).some((name) => name.includes('0.3x') || name.includes('0.5倍')),
        '低倍率节点应被过滤',
      );
      h.assert(!groupByName(out['proxy-groups'], 'Low Rate'), '不应生成低倍率组');
      h.assert(groupByName(out['proxy-groups'], '🇯🇵 Japan'), '日本组仍应存在');
    }),
  );
  h.test('Rate Node Groups=false → 不生成倍率节点组，节点按地区归类', () =>
    withOptions(api, { 'Rate Node Groups': false }, () => {
      const out = api.main(fx.typicalSubscription());
      h.assert(!groupByName(out['proxy-groups'], 'Low Rate'), '不应生成低倍率组');
      h.assert(!groupByName(out['proxy-groups'], 'High Rate'), '不应生成高倍率组');
      h.assert(
        proxyNames(out.proxies).some((n) => n.includes('0.3x')),
        '低倍率节点仍应保留',
      );
      h.assert(
        proxyNames(out.proxies).some((n) => n.includes('2x 速率')),
        '高倍率节点仍应保留',
      );
      h.assert(
        groupByName(out['proxy-groups'], '🇭🇰 Hong Kong').proxies.some((n) => n.includes('0.5倍')),
        '倍率节点应按地区归类',
      );
      h.assert(
        groupByName(out['proxy-groups'], '🇯🇵 Japan').proxies.some((n) => n.includes('0.3x')),
        '倍率节点应按地区归类',
      );
    }),
  );
  h.test('Region Auto Groups=false → 无自动选择组', () =>
    withOptions(api, { 'Region Auto Groups': false }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assert(
        !out['proxy-groups'].some((g) => g.name.endsWith('-Auto') && g.name !== 'Proxy-Auto'),
        '不应有地区自动选择组',
      );
      h.assert(groupByName(out['proxy-groups'], '🇭🇰 Hong Kong'), '香港组仍应存在');
    }),
  );
  h.test('Region Auto Groups=true → 多节点地区自动选择组排在地区组之后，单节点地区省略自动选择组', () => {
    const out = api.main(fx.minimalSubscription());
    const names = out['proxy-groups'].map((g) => g.name);
    const jpIdx = names.indexOf('🇯🇵 Japan');
    h.assert(jpIdx >= 0, '应生成日本组');
    h.assertEqual(names[jpIdx + 1], '🇯🇵 Japan-Auto', '多节点地区自动选择组应紧跟其地区组之后');
    h.assert(!names.slice(0, jpIdx).includes('🇯🇵 Japan-Auto'), '自动选择组不应排在地区组之前');
    h.assert(
      groupByName(out['proxy-groups'], '🇯🇵 Japan').proxies.includes('🇯🇵 Japan-Auto'),
      '多节点地区组应包含自动选择组',
    );
    h.assert(groupByName(out['proxy-groups'], '🇭🇰 Hong Kong'), '单节点香港组应存在');
    h.assert(!groupByName(out['proxy-groups'], '🇭🇰 Hong Kong-Auto'), '单节点香港组不应生成冗余自动选择组');
  });
  h.test('Hide Manual Region Groups=true → 地区组 hidden', () =>
    withOptions(api, { 'Hide Manual Region Groups': true }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assertEqual(groupByName(out['proxy-groups'], '🇭🇰 Hong Kong').hidden, true);
    }),
  );
  h.test('All Nodes in Service Groups=true → AI 同样提供双自动组与全部地区组', () =>
    withOptions(api, { 'All Nodes in Service Groups': true }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assertDeep(
        groupByName(out['proxy-groups'], 'AI').proxies.slice(0, 5),
        ['🇺🇸 United States', 'Proxy-Auto', 'Auto (ex CN,HK)', '🇭🇰 Hong Kong', '🇯🇵 Japan'],
        'AI 组默认美国优先，其次为 Proxy-Auto、Auto (ex CN,HK) 及全部地区组',
      );
      h.assert(groupByName(out['proxy-groups'], 'AI').proxies.includes('🇭🇰 香港 A'), '应包含节点');
    }),
  );
  h.test('关闭 AI 分流组 → 移除组/规则/规则集', () =>
    withOptions(api, { AI: false }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assert(!groupByName(out['proxy-groups'], 'AI'), 'AI 组应被移除');
      h.assert(!out.rules.includes('RULE-SET,ai,AI'), 'AI 规则应被移除');
      h.assert(!out['rule-providers'].ai, 'ai 规则集应被移除');
    }),
  );
  h.test('关闭 Manual 基础组 → Proxy 不含 Manual', () =>
    withOptions(api, { Manual: false }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assert(!groupByName(out['proxy-groups'], 'Manual'), 'Manual 组应被移除');
      h.assert(!groupByName(out['proxy-groups'], 'Proxy').proxies.includes('Manual'), 'Proxy 不应含 Manual');
    }),
  );
  h.test('Filter Info Nodes=false → 保留信息节点', () =>
    withOptions(api, { 'Filter Info Nodes': false }, () => {
      const out = api.main(fx.minimalSubscription());
      h.assert(proxyNames(out.proxies).includes('官网公告'), '信息节点应被保留');
    }),
  );

  // ---------------- 家宽节点 ----------------
  h.section('集成测试 · 家宽节点');
  h.test('家宽节点归类：Residential 组，地区家宽节点仍归地区组', () => {
    const out = api.main(fx.homeBroadbandSubscription());
    const g = groupByName(out['proxy-groups'], 'Residential');
    h.assert(g, '应生成 Residential 组');
    h.assertEqual(g.type, 'select', 'Residential 组应为 select 类型');
    h.assert(g.proxies.includes('🇭🇰 香港 家宽 01'), '地区家宽节点应入家宽组');
    h.assert(g.proxies.includes('家宽专线 03'), '无地区关键词的家宽节点应入家宽组');
    h.assert(
      groupByName(out['proxy-groups'], '🇭🇰 Hong Kong').proxies.includes('🇭🇰 香港 家宽 01'),
      '地区家宽节点仍归地区组',
    );
    h.assert(
      groupByName(out['proxy-groups'], '🇸🇬 Singapore').proxies.includes('🇸🇬 新加坡 06'),
      '非家宽节点正常归地区组',
    );
    h.assert(
      groupByName(out['proxy-groups'], 'Other').proxies.includes('家宽专线 03'),
      '无地区关键词的家宽节点仍入 Other 组（与倍率组行为一致）',
    );
    h.assert(groupByName(out['proxy-groups'], 'Proxy').proxies.includes('Residential'), 'Proxy 应含 Residential 组');
  });
  h.test('Residential Node Group=false → 不生成 Residential 组，节点仍按地区/Other 归类', () =>
    withOptions(api, { 'Residential Node Group': false }, () => {
      const out = api.main(fx.homeBroadbandSubscription());
      h.assert(!groupByName(out['proxy-groups'], 'Residential'), '不应生成 Residential 组');
      h.assert(!groupByName(out['proxy-groups'], 'Residential-Auto'), '不应生成家宽自动选择组');
      h.assert(
        groupByName(out['proxy-groups'], '🇭🇰 Hong Kong').proxies.includes('🇭🇰 香港 家宽 01'),
        '地区家宽节点仍归地区组',
      );
      h.assert(
        groupByName(out['proxy-groups'], 'Other').proxies.includes('家宽专线 03'),
        '无地区关键词的家宽节点仍入 Other 组',
      );
      h.assert(
        !groupByName(out['proxy-groups'], 'Proxy').proxies.includes('Residential'),
        'Proxy 不应含 Residential 组',
      );
      h.assert(proxyNames(out.proxies).includes('🇭🇰 香港 家宽 01'), '家宽节点本身仍应保留');
    }),
  );

  // ---------------- 代理 IP 版本优先 ----------------
  h.section('集成测试 · 代理IP版本优先');
  const nonDirectProxies = (out) => out.proxies.filter((p) => p.type !== 'direct' && p.type !== 'dns');
  h.test('Prefer IPv4 Nodes=true → 订阅节点统一为 ipv4-prefer，自定义/直连节点不受影响', () => {
    // 注入带 ip-version 的自定义节点，验证其不参与改写
    const customApi = loadScript(scriptFile, (code) =>
      code.replace(
        'const customNodes = [];',
        `const customNodes = [{
          name: '自建独享', type: 'ss', server: 'custom2.example.com', port: 443,
          cipher: 'aes-256-gcm', password: 'x', 'ip-version': 'ipv6-prefer',
        }];`,
      ),
    );
    withOptions(customApi, { 'Prefer IPv4 Nodes': true, 'Prefer IPv6 Nodes': false }, () => {
      const out = customApi.main(fx.typicalSubscription());
      const subs = nonDirectProxies(out);
      h.assert(subs.length > 1, '前置：应存在订阅节点');
      for (const p of subs) {
        if (p.name === '自建独享') {
          h.assertEqual(p['ip-version'], 'ipv6-prefer', '自定义节点不应被改写');
        } else {
          h.assertEqual(p['ip-version'], 'ipv4-prefer', `订阅节点 ${p.name} 应为 ipv4-prefer`);
        }
      }
      h.assertEqual(
        out.proxies.find((p) => p.name === '🇨🇳 Direct | IPv6 Prefer')['ip-version'],
        'ipv6-prefer',
        '直连节点不应被改写',
      );
    });
  });
  h.test('Prefer IPv6 Nodes=true → 订阅节点统一为 ipv6-prefer', () =>
    withOptions(api, { 'Prefer IPv4 Nodes': false, 'Prefer IPv6 Nodes': true }, () => {
      const out = api.main(fx.typicalSubscription());
      for (const p of nonDirectProxies(out)) {
        h.assertEqual(p['ip-version'], 'ipv6-prefer', `订阅节点 ${p.name} 应为 ipv6-prefer`);
      }
    }),
  );
  h.test('两开关默认(false) → 订阅节点 ip-version 保持原样（不新增、不覆盖）', () => {
    const cfg = fx.minimalSubscription();
    cfg.proxies[1]['ip-version'] = 'ipv6-prefer'; // 日本 B 自带 ip-version
    const out = api.main(cfg);
    for (const p of nonDirectProxies(out)) {
      if (p.name === '🇯🇵 日本 B') {
        h.assertEqual(p['ip-version'], 'ipv6-prefer', '已有 ip-version 应保持原样');
      } else {
        h.assert(!('ip-version' in p), `订阅节点 ${p.name} 不应被新增 ip-version`);
      }
    }
  });
  h.test('两开关同时开启 → 不应用任何偏好', () =>
    withOptions(api, { 'Prefer IPv4 Nodes': true, 'Prefer IPv6 Nodes': true }, () => {
      const out = api.main(fx.typicalSubscription());
      // 不应用任何 IP 版本偏好：订阅节点保持原样（不新增 ip-version）
      for (const p of nonDirectProxies(out)) {
        h.assert(!('ip-version' in p), `订阅节点 ${p.name} 不应被新增 ip-version`);
      }
    }),
  );

  // ---------------- 自定义节点 ----------------
  h.section('集成测试 · 自定义节点');
  h.test('配置自定义节点 → Custom Nodes 组/重名前缀/不参与 hosts 改写', () => {
    // 重新加载脚本并注入自定义节点（与订阅节点“香港 01 | 中转”标准化后重名）
    const customApi = loadScript(scriptFile, (code) =>
      code.replace(
        'const customNodes = [];',
        `const customNodes = [
          { name: '香港 01 | 中转', type: 'ss', server: 'custom1.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
          { name: '自建独享', type: 'vmess', server: 'custom2.example.com', port: 443, uuid: 'x', alterId: 0 },
        ];`,
      ),
    );
    const cfg = fx.typicalSubscription();
    // 为自定义节点域名添加 hosts 映射，验证自定义节点不参与 hosts 改写
    cfg.hosts['custom1.example.com'] = '192.0.2.99';
    const out = customApi.main(cfg);
    const n = proxyNames(out.proxies);

    // 标准化后与订阅节点重名 → 添加“Custom-”前缀（国旗在前且无多余空格）；未重名 → 保持原名
    h.assert(n.includes('🇭🇰 Custom-香港 01 | 中转'), '与订阅节点重名的自定义节点应加 Custom- 前缀');
    h.assert(n.includes('自建独享'), '未重名的自定义节点保持原名');
    h.assertEqual(n.filter((x) => x === '🇭🇰 香港 01 | 中转').length, 1, '订阅节点仍应唯一保留');

    // 自定义节点不参与 hosts 改写（server 保持原域名）
    const cp = out.proxies.find((x) => x.name === '🇭🇰 Custom-香港 01 | 中转');
    h.assertEqual(cp.server, 'custom1.example.com', '自定义节点不应被 hosts 改写');

    // Custom Nodes 策略组
    const g = groupByName(out['proxy-groups'], 'Custom Nodes');
    h.assert(g, '应生成 Custom Nodes 组');
    h.assertEqual(g.type, 'select');
    h.assert(g.proxies.includes('🇭🇰 Custom-香港 01 | 中转'), 'Custom Nodes 组应含重名自定义节点');
    h.assert(g.proxies.includes('自建独享'), 'Custom Nodes 组应含未重名自定义节点');

    // Proxy / GLOBAL 应含 Custom Nodes 组
    h.assert(groupByName(out['proxy-groups'], 'Proxy').proxies.includes('Custom Nodes'), 'Proxy 应含 Custom Nodes 组');
    h.assert(
      groupByName(out['proxy-groups'], 'GLOBAL').proxies.includes('Custom Nodes'),
      'GLOBAL 应含 Custom Nodes 组',
    );

    // Manual（includeAll 基础组）应含自定义节点
    h.assert(
      groupByName(out['proxy-groups'], 'Manual').proxies.includes('🇭🇰 Custom-香港 01 | 中转'),
      'Manual 应含自定义节点',
    );

    // 自定义节点域名不应进入 fake-ip-filter（不参与 DNS 域名处理）
    h.assert(!out.dns['fake-ip-filter'].includes('custom1.example.com'), '自定义节点域名不应进入 fake-ip-filter');
  });

  // ---------------- 链式代理 ----------------
  h.section('集成测试 · 链式代理');
  // 注入自定义节点（首个节点自带 dialer-proxy，用于验证覆盖行为；与订阅节点“香港 01 | 中转”标准化后重名）
  const chainCustomInjection = `const customNodes = [
    { name: '香港 01 | 中转', type: 'ss', server: 'custom1.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x', 'dialer-proxy': '旧中转' },
    { name: '自建独享', type: 'vmess', server: 'custom2.example.com', port: 443, uuid: 'x', alterId: 0 },
    { name: 'Custom-日本-01', type: 'trojan', server: 'custom3.example.com', port: 443, password: 'x' },
  ];`;

  h.test('未启用链式代理：自定义节点保持 Custom- 前缀且 dialer-proxy 不被修改', () => {
    const customApi = loadScript(scriptFile, (code) => code.replace('const customNodes = [];', chainCustomInjection));
    const out = customApi.main(fx.typicalSubscription());
    const n = proxyNames(out.proxies);
    h.assert(n.includes('🇭🇰 Custom-香港 01 | 中转'), '重名自定义节点应加 Custom- 前缀');
    h.assert(n.includes('🇯🇵 Custom-日本-01'), '自定义节点名称保持不变');
    h.assertEqual(
      out.proxies.find((x) => x.name === '🇭🇰 Custom-香港 01 | 中转')['dialer-proxy'],
      '旧中转',
      '未启用链式代理时 dialer-proxy 应保持不变',
    );
    h.assert(!groupByName(out['proxy-groups'], 'Chain Relay'), '不应生成 Chain Relay 组');
  });

  h.test('启用链式代理：生成 Chain Relay 组、Custom- 前缀、强制 dialer-proxy', () => {
    const customApi = loadScript(scriptFile, (code) => code.replace('const customNodes = [];', chainCustomInjection));
    withOptions(customApi, { 'Chain Proxy': true }, () => {
      const out = customApi.main(fx.typicalSubscription());
      const n = proxyNames(out.proxies);

      // 重名自定义节点使用“Custom-”前缀；未重名节点名称保持不变
      h.assert(n.includes('🇭🇰 Custom-香港 01 | 中转'), '重名自定义节点应加 Custom- 前缀');
      h.assert(n.includes('🇯🇵 Custom-日本-01'), '未重名自定义节点名称保持不变');
      h.assert(n.includes('自建独享'), '未重名自定义节点保持原名');
      h.assertEqual(n.filter((x) => x === '🇭🇰 香港 01 | 中转').length, 1, '订阅节点仍应唯一保留');

      // 强制 dialer-proxy（覆盖已有值）
      h.assertEqual(
        out.proxies.find((x) => x.name === '🇭🇰 Custom-香港 01 | 中转')['dialer-proxy'],
        'Chain Relay',
        '已有 dialer-proxy 应被覆盖',
      );
      h.assertEqual(
        out.proxies.find((x) => x.name === '自建独享')['dialer-proxy'],
        'Chain Relay',
        '应为自定义节点添加 dialer-proxy',
      );

      // “Chain Exit”策略组（链式代理启用时的自定义节点组）存在并含自定义节点
      const customGroup = groupByName(out['proxy-groups'], 'Chain Exit');
      h.assert(customGroup, 'Chain Exit 组应存在');
      h.assert(!groupByName(out['proxy-groups'], 'Custom Nodes'), '链式代理启用时不应存在“Custom Nodes”组');
      h.assert(customGroup.proxies.includes('🇭🇰 Custom-香港 01 | 中转'), 'Chain Exit 组应含自定义节点');

      // Proxy-Auto 组存在且为 url-test/smart，仅包含订阅节点（不含自定义节点与直连节点）
      const proxyAuto = groupByName(out['proxy-groups'], 'Proxy-Auto');
      h.assert(proxyAuto, '应生成 Proxy-Auto 组');
      const expectedAutoType = scriptFile.includes('concord') ? 'smart' : 'url-test';
      h.assertEqual(proxyAuto.type, expectedAutoType);
      h.assertEqual(proxyAuto.hidden, true);
      const customNodeNames = new Set(customGroup.proxies);
      const subscriptionNodes = out.proxies
        .filter((p) => p.type !== 'direct' && p.type !== 'dns' && !customNodeNames.has(p.name))
        .map((p) => p.name);
      h.assert(subscriptionNodes.length > 0, '前置：应存在订阅节点');
      h.assertEqual(proxyAuto.proxies.length, subscriptionNodes.length, 'Proxy-Auto 应仅包含订阅节点');
      for (const name of subscriptionNodes) {
        h.assert(proxyAuto.proxies.includes(name), `Proxy-Auto 应包含节点 ${name}`);
      }

      // Auto (ex CN,HK) 在链式代理启用时排除自定义节点，避免回环
      const autoEx = groupByName(out['proxy-groups'], 'Auto (ex CN,HK)');
      h.assert(autoEx, 'Auto (ex CN,HK) 组应存在');
      for (const customName of customNodeNames) {
        h.assert(!autoEx.proxies.includes(customName), `Auto (ex CN,HK) 不应包含自定义节点 ${customName}`);
      }

      // Chain Relay 组存在且为 select，仅包含 Proxy-Auto 与 Auto (ex CN,HK)
      const chain = groupByName(out['proxy-groups'], 'Chain Relay');
      h.assert(chain, '应生成 Chain Relay 组');
      h.assertEqual(chain.type, 'select');
      h.assertEqual(JSON.stringify(chain.proxies.slice(0, 2)), JSON.stringify(['Proxy-Auto', 'Auto (ex CN,HK)']));
      h.assert(chain.proxies.length > 2, 'Chain Relay 应包含地区组');

      // Chain Relay 与 Chain Exit 紧邻排列在基础组（Auto (ex CN,HK)）之后
      const groupOrder = out['proxy-groups'].map((g) => g.name);
      const autoIdx = groupOrder.indexOf('Auto (ex CN,HK)');
      const relayIdx = groupOrder.indexOf('Chain Relay');
      const exitIdx = groupOrder.indexOf('Chain Exit');
      h.assert(autoIdx !== -1 && relayIdx === autoIdx + 1, 'Chain Relay 应紧邻排在 Auto (ex CN,HK) 之后');
      h.assert(exitIdx === relayIdx + 1, 'Chain Exit 应紧邻排在 Chain Relay 之后');

      // Chain Relay 仅嵌套进 GLOBAL，不嵌套进其他任何策略组
      const global = groupByName(out['proxy-groups'], 'GLOBAL');
      for (const g of out['proxy-groups']) {
        if (g.name !== 'Chain Relay') {
          if (g.name === 'GLOBAL') {
            h.assert(g.proxies.includes('Chain Relay'), 'GLOBAL 应包含 Chain Relay');
          } else {
            h.assert(!g.proxies.includes('Chain Relay'), `策略组 ${g.name} 不应包含 Chain Relay`);
          }
        }
      }

      // 自定义节点仍参与其他策略组（Proxy/Manual）；Chain Relay 只放订阅节点，不再形成回环
      h.assert(groupByName(out['proxy-groups'], 'Proxy').proxies.includes('Chain Exit'), 'Proxy 应含 Chain Exit 组');
      h.assert(
        groupByName(out['proxy-groups'], 'Manual').proxies.includes('🇭🇰 Custom-香港 01 | 中转'),
        'Manual 应含自建节点',
      );
      h.assert(global.proxies.includes('Chain Exit'), 'GLOBAL 应含 Chain Exit 组');

      // Chain Exit / Proxy-Auto 作为默认出口候选出现在所有策略组（含 Siri AI）
      const chainGroups = customApi.displayOrder
        .filter((spec) => spec.members !== 'nodes' && spec.members !== 'block')
        .map((spec) => spec.name);
      for (const name of [...chainGroups, 'Proxy', 'Final']) {
        const group = groupByName(out['proxy-groups'], name);
        h.assert(group.proxies.includes('Chain Exit'), `${name} 应含 Chain Exit`);
        h.assert(group.proxies.includes('Proxy-Auto'), `${name} 应含 Proxy-Auto`);
      }
    });
  });

  // ---------------- 异常场景 ----------------
  h.section('集成测试 · 异常场景');
  h.test('无有效节点（空列表 / 全部可过滤）→ 抛错', () => {
    h.assertThrows(() => api.main(fx.emptySubscription()), /未找到任何代理节点/);
    h.assertThrows(() => api.main(fx.allFilteredSubscription()), /未找到任何代理节点/);
  });
}

module.exports = { runIntegrationTests };
