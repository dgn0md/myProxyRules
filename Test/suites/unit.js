'use strict';

const { withOptions } = require('../lib/options');

/** 对 Raw 和 CDN 使用同一组节点、hosts 与 provider 依赖用例。 */
function runUnitTests(h, api) {
  h.section('单元测试 · rule-set 引用收集');
  h.test('递归收集嵌套规则、Fake-IP 过滤器与两类 DNS policy', () => {
    const references = api.providerReferences({
      rules: [['RULE-SET,nested_route,Proxy,no-resolve']],
      dns: {
        'fake-ip-filter': ['rule-set:fake_ip_filter'],
        'nameserver-policy': { 'rule-set:dns_policy,dns_policy_2': ['rcode://success'] },
        'proxy-server-nameserver-policy': { 'rule-set:proxy_dns_policy': ['rcode://success'] },
      },
    });
    for (const name of ['nested_route', 'fake_ip_filter', 'dns_policy', 'dns_policy_2', 'proxy_dns_policy'])
      h.assert(references.has(name), `${name} 应被保留`);
    h.assert(!references.has('unreferenced'));
  });

  h.section('单元测试 · classifyNode（地区匹配）');
  const matched = (name) => api.classifyNode(name).map((r) => r.name);
  h.test('🇭🇰 香港 01 → 🇭🇰 Hong Kong', () => h.assert(matched('🇭🇰 香港 01').includes('🇭🇰 Hong Kong')));
  h.test('hongkong-03 → 🇭🇰 Hong Kong', () => h.assert(matched('hongkong-03').includes('🇭🇰 Hong Kong')));
  h.test('JAPAN-02 → 🇯🇵 Japan', () => h.assert(matched('JAPAN-02').includes('🇯🇵 Japan')));
  h.test('US-LosAngeles-02 → 🇺🇸 United States', () =>
    h.assert(matched('US-LosAngeles-02').includes('🇺🇸 United States')),
  );
  h.test('SG 01 | 新加坡 → 🇸🇬 Singapore', () => h.assert(matched('SG 01 | 新加坡').includes('🇸🇬 Singapore')));
  h.test('🇹🇼 台湾 01 → 🇹🇼 Taiwan', () => h.assert(matched('🇹🇼 台湾 01').includes('🇹🇼 Taiwan')));
  h.test('日本 0.3x 流量 → Low Rate + 🇯🇵 Japan', () => {
    const n = matched('日本 0.3x 流量');
    h.assert(n.includes('Low Rate'));
    h.assert(n.includes('🇯🇵 Japan'));
  });
  h.test('香港 2x 速率 → High Rate + 🇭🇰 Hong Kong', () => {
    const n = matched('香港 2x 速率');
    h.assert(n.includes('High Rate'));
    h.assert(n.includes('🇭🇰 Hong Kong'));
  });
  h.test('无地区关键词 → 空结果', () => h.assertEqual(matched('随便测试名称').length, 0));
  h.test('夹零宽字符不影响倍率匹配', () => {
    const n = matched('\u200B日本\u200B 0.3\u200Bx 流量');
    h.assert(n.includes('Low Rate'), '应识别为低倍率节点');
    h.assert(n.includes('🇯🇵 Japan'));
  });
  h.test('家宽/住宅/原生IP/家庭宽带/ISP/RES → Residential', () => {
    for (const name of ['家宽 01', '住宅 IP', '原生IP 香港', '家庭宽带', '美国 ISP', 'HK-RES']) {
      h.assert(matched(name).includes('Residential'), `${name} 应识别为家宽节点`);
    }
  });
  h.test('家宽 + 地区 → 同时命中地区与 Residential', () => {
    h.assert(matched('🇭🇰 香港 家宽').includes('🇭🇰 Hong Kong'));
    h.assert(matched('🇭🇰 香港 家宽').includes('Residential'));
  });
  h.test('非家宽名称不误判', () => {
    h.assert(!matched('美国 01').includes('Residential'));
    h.assert(!matched('🇸🇬 新加坡 06').includes('Residential'));
  });
  h.test('短国家码区分大小写，不误伤英文单词 in / id / no', () => {
    h.assertDeep(matched('US No.1'), ['🇺🇸 United States']);
    h.assertDeep(matched('Server in US'), ['🇺🇸 United States']);
    h.assertDeep(matched('JP id 02'), ['🇯🇵 Japan']);
    h.assertDeep(matched('NO 01'), ['🇳🇴 Norway']);
    h.assertDeep(matched('IN 01'), ['🇮🇳 India']);
    h.assertDeep(matched('ID 01'), ['🇮🇩 Indonesia']);
  });

  h.section('单元测试 · stripInvisible（仅供匹配的不可见字符剥离）');
  h.test('剥离零宽/不可见字符', () => h.assertEqual(api.stripInvisible('H\u200BK\u200B \u200B0\u200B1'), 'HK 01'));
  h.test('剥离双向控制符 / 隐形运算符 / 隔离符', () =>
    h.assertEqual(api.stripInvisible('H\u202AK\u2060\u2063\u2066J\u2069P\u00AD \u180E01'), 'HKJP 01'),
  );
  h.test('剥离谚文填充符与 BOM', () =>
    h.assertEqual(api.stripInvisible('\uFEFF\u3164HK\uFFA0 \u115F0\u11601'), 'HK 01'),
  );
  h.test('保留 ZWJ / ZWNJ（emoji 组合与连字语义）', () =>
    h.assertEqual(api.stripInvisible('H\u200CK\u200DJ'), 'H\u200CK\u200DJ'),
  );
  h.test('保留变体选择符（emoji 呈现语义）', () => h.assertEqual(api.stripInvisible('❤\uFE0F HK'), '❤\uFE0F HK'));
  h.test('正常名称与中文国旗保持不变', () => {
    h.assertEqual(api.stripInvisible('🇭🇰 香港 01'), '🇭🇰 香港 01');
    h.assertEqual(api.stripInvisible('HK 01'), 'HK 01');
  });

  h.section('单元测试 · normalizeNode（节点名标准化）');
  h.test('无国旗自动补地区国旗', () => h.assertEqual(api.normalizeNode({ name: 'HK 01' }).name, '🇭🇰 HK 01'));
  h.test('已有国旗保持不变', () => h.assertEqual(api.normalizeNode({ name: '🇭🇰 香港 01' }).name, '🇭🇰 香港 01'));
  h.test('多余空格被折叠', () => h.assertEqual(api.normalizeNode({ name: '日本  大阪' }).name, '🇯🇵 日本 大阪'));
  h.test('无法识别地区保持原名', () => h.assertEqual(api.normalizeNode({ name: '随机' }).name, '随机'));

  h.section('单元测试 · buildCustomGroup（自定义节点组）');
  const mkCustomProxy = (name) => ({
    name,
    type: 'ss',
    server: 'x.example.com',
    port: 443,
    cipher: 'aes-256-gcm',
    password: 'x',
  });
  const custom = (...names) => names.map(mkCustomProxy);
  h.test('未配置自定义节点 → 不生成自建节点组', () => {
    const r = api.buildCustomGroup([mkCustomProxy('🇭🇰 香港 01')], []);
    h.assert(!r.customGroup, '不应生成自建节点组');
    h.assertEqual(r.customProxies.length, 0);
  });
  h.test('未与订阅节点重名 → 保持原名', () => {
    const r = api.buildCustomGroup([mkCustomProxy('🇭🇰 香港 01')], custom('自建独享'));
    h.assertDeep(r.customGroup.proxies, ['自建独享']);
  });
  h.test('前缀后仍重名 → 继续加前缀直至唯一（国旗在前且无多余空格）', () => {
    const r = api.buildCustomGroup(
      [mkCustomProxy('🇭🇰 香港 01'), mkCustomProxy('🇭🇰 Custom-香港 01')],
      custom('香港 01'),
    );
    h.assertDeep(r.customGroup.proxies, ['🇭🇰 Custom-Custom-香港 01']);
  });
  h.test('未启用链式代理：不添加 dialer-proxy', () => {
    const r = api.buildCustomGroup([], custom('自建独享'));
    h.assert(!('dialer-proxy' in r.customProxies[0]), '未启用链式代理时不应添加 dialer-proxy');
  });
  h.test('链式代理启用但未配置自定义节点 → 抛错', () =>
    withOptions(api, { 'Chain Proxy': true }, () =>
      h.assertThrows(() => api.buildCustomGroup([], []), /启用失败，请在脚本中添加自定义节点后尝试/),
    ),
  );

  h.section('单元测试 · repairDialer（dialer-proxy 引用修复）');
  const renameMap = new Map([['旧名', '新名']]);
  const liveNames = new Set(['新名', '存活名']);
  const fixArgs = [renameMap, liveNames];
  h.test('目标从未存在 → 移除引用', () =>
    h.assert(!('dialer-proxy' in api.repairDialer({ 'dialer-proxy': '从未存在' }, ...fixArgs))),
  );
  h.test('无引用字段 → 原样返回', () => h.assertEqual(api.repairDialer({ name: 'x' }, ...fixArgs).name, 'x'));

  h.section('单元测试 · rewriteNodeHosts（hosts 映射改写节点 server）');
  const apply = (proxies, hosts) => api.rewriteNodeHosts(proxies, hosts);
  const mkProxy = (server) => ({ name: 'x', server });
  h.test('精确映射改写：字符串直接替换、数组取首个值', () => {
    h.assertEqual(apply([mkProxy('node.example.com')], { 'node.example.com': '192.0.2.4' })[0].server, '192.0.2.4');
    h.assertEqual(
      apply([mkProxy('node.example.com')], { 'node.example.com': ['192.0.2.4', '192.0.2.5'] })[0].server,
      '192.0.2.4',
    );
  });
  h.test('精确映射优先于通配映射', () => {
    const out = apply([mkProxy('hk1.example.com')], {
      '+.example.com': '198.51.100.9',
      'hk1.example.com': '192.0.2.8',
    });
    h.assertEqual(out[0].server, '192.0.2.8');
  });
  const hostCases = [
    ['精确匹配忽略大小写', 'Node.Example.com', { 'NODE.EXAMPLE.COM': '192.0.2.1' }, '192.0.2.1'],
    ['+. 匹配根域', 'example.com', { '+.example.com': '192.0.2.1' }, '192.0.2.1'],
    [
      '+. 匹配子域并优先于 .',
      'a.example.com',
      { '.example.com': '192.0.2.2', '+.example.com': '192.0.2.1' },
      '192.0.2.1',
    ],
    [
      '同类后缀按 hosts 声明顺序匹配',
      'a.b.example.com',
      { '+.example.com': '192.0.2.1', '+.b.example.com': '192.0.2.2' },
      '192.0.2.1',
    ],
    ['. 匹配子域', 'a.example.com', { '.example.com': '192.0.2.1' }, '192.0.2.1'],
    ['. 不匹配根域', 'example.com', { '.example.com': '192.0.2.1' }, 'example.com'],
    ['通配符位于中间标签', 'a.example.com', { 'a.*.com': '192.0.2.1' }, '192.0.2.1'],
    ['通配符只匹配一层标签', 'a.b.example.com', { '*.example.com': '192.0.2.1' }, 'a.b.example.com'],
  ];
  for (const [label, server, hosts, expected] of hostCases) {
    h.test(label, () => h.assertEqual(apply([mkProxy(server)], hosts)[0].server, expected));
  }
  h.test('链式映射逐级改写至最终目标', () => {
    const out = apply([mkProxy('a.example.com')], { 'a.example.com': 'b.example.com', 'b.example.com': '192.0.2.4' });
    h.assertEqual(out[0].server, '192.0.2.4');
  });
  h.test('链式映射中途无后继时仅单层改写', () => {
    const out = apply([mkProxy('a.example.com')], { 'a.example.com': 'b.example.com' });
    h.assertEqual(out[0].server, 'b.example.com');
  });
  h.test('回环映射显式抛错', () => {
    let failed = false;
    try {
      apply([mkProxy('a.example.com')], {
        'a.example.com': 'b.example.com',
        'b.example.com': 'a.example.com',
      });
    } catch (error) {
      failed = /循环映射/.test(String(error?.message || error));
    }
    h.assert(failed, '回环映射必须显式抛错');
  });
  h.test('FQDN 尾点域名正常命中 hosts 改写并保留无尾点 SNI', () => {
    const out = apply([{ name: 't1', type: 'trojan', server: 'node1.example.com.' }], {
      'node1.example.com': '192.0.2.99',
    });
    h.assertEqual(out[0].server, '192.0.2.99');
    h.assertEqual(out[0].sni, 'node1.example.com');
  });
  h.test('与节点无关的 hosts 条目不参与改写', () => {
    const out = apply([mkProxy('node.example.com')], {
      'cdn.unrelated.example.com': '198.51.100.8',
      '+.other.example.com': '198.51.100.2',
    });
    h.assertEqual(out[0].server, 'node.example.com');
  });
}

module.exports = { runUnitTests };
