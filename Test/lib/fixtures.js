'use strict';

// 使用工厂函数返回全新的配置对象，避免测试之间互相污染。

/** 典型机场订阅：包含多种地区节点、倍率节点、信息节点、内置类型节点与 dialer-proxy 引用 */
function typicalSubscription() {
  return {
    'mixed-port': 7890,
    'allow-lan': true,
    mode: 'rule',
    dns: {
      enable: true,
      // 设置 dns.listen 且 proxy-server-nameserver 仅含一个 DNS 且包含 listen 端口（:端口），用于触发 hosts 映射改写
      listen: '198.18.0.1:53',
      nameserver: ['192.0.2.53', '198.51.100.53', 'https://private-dns.example.com/dns-query'],
      'proxy-server-nameserver': ['198.18.0.1:53'],
      'proxy-server-nameserver-policy': {
        'hk1.example.com': 'https://private-dns.example.com/dns-query',
        '+.example.com': ['https://other-dns.example.com/dns-query'],
        'unrelated.example.com': 'https://foo-dns.example.com/dns-query',
      },
      'fake-ip-filter': [
        'hk1.example.com',
        '+.example.com',
        '*.example.com',
        'www.unrelated.example.com',
        'rule-set:unrelated',
      ],
    },
    hosts: {
      // 只改写 hk1 的 server；无关 hosts 和订阅 DNS 字段用于验证隔离边界。
      'hk1.example.com': ['10.0.0.1'],
      'www.unrelated.example.com': ['10.0.0.3'],
    },
    proxies: [
      // --- 香港 ---
      {
        name: '🇭🇰 香港 01 | 中转',
        type: 'vmess',
        server: 'hk1.example.com',
        port: 443,
        uuid: 'x',
        alterId: 0,
        cipher: 'auto',
      },
      { name: 'HK 02 - 香港', type: 'trojan', server: '192.0.2.4', port: 443, password: 'x' },
      { name: 'hongkong-03', type: 'ss', server: 'hk3.example.com', port: 8388, cipher: 'aes-256-gcm', password: 'x' },
      // --- 日本 ---
      {
        name: '🇯🇵 日本 01 | 优化线路',
        type: 'ss',
        server: 'jp1.example.com',
        port: 443,
        cipher: 'aes-128-gcm',
        password: 'x',
      },
      { name: 'JAPAN-02', type: 'vmess', server: '192.0.2.5', port: 443, uuid: 'y', alterId: 0, cipher: 'auto' },
      // --- 美国 ---
      {
        name: '🇺🇸 美国 01 | 解锁',
        type: 'ss',
        server: 'us1.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      { name: 'US-LosAngeles-02', type: 'trojan', server: '192.0.2.6', port: 443, password: 'x' },
      // --- 新加坡 ---
      {
        name: 'SG 01 | 新加坡',
        type: 'ss',
        server: 'sg1.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      // --- 台湾 ---
      {
        name: '🇹🇼 台湾 01',
        type: 'vmess',
        server: 'tw1.example.com',
        port: 443,
        uuid: 'z',
        alterId: 0,
        cipher: 'auto',
      },
      // --- 低倍率节点 ---
      { name: '日本 0.3x 流量', type: 'ss', server: '192.0.2.7', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '0.5倍 香港', type: 'ss', server: '192.0.2.8', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      // --- 高倍率节点 ---
      { name: '香港 2x 速率', type: 'ss', server: '192.0.2.9', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: 'US*3 高倍率', type: 'ss', server: '192.0.2.10', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      // --- 非地区 / 信息节点（应被过滤）---
      { name: '官方网站', type: 'ss', server: '198.51.100.1', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '剩余流量', type: 'ss', server: '198.51.100.2', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      {
        name: '节点到期 2026-08-01',
        type: 'ss',
        server: '198.51.100.3',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      // --- 内核内置类型（应被过滤）---
      { name: 'DIRECT', type: 'direct' },
      { name: 'REJECT', type: 'reject' },
      // --- rematch 类型（非内置类型，脚本显式过滤）---
      { name: 'REMATCH', type: 'rematch' },
      // --- dialer-proxy 引用：目标未改名 ---
      {
        name: '🇭🇰 香港 04',
        type: 'ss',
        server: 'hk4.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
        'dialer-proxy': '🇭🇰 香港 01 | 中转',
      },
      {
        name: '🇺🇸 美国 03',
        type: 'ss',
        server: 'us3.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
        'dialer-proxy': '🇺🇸 美国 01 | 解锁',
      },
      // --- dialer-proxy 引用：目标被重命名 ---
      { name: '日本大阪', type: 'ss', server: 'jp2.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      {
        name: '🇯🇵 东京',
        type: 'ss',
        server: 'jp3.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
        'dialer-proxy': '日本大阪',
      },
      // --- dialer-proxy 引用：目标被过滤移除 ---
      {
        name: '测试节点A',
        type: 'ss',
        server: '192.0.2.11',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
        'dialer-proxy': '剩余流量',
      },
    ],
  };
}

/** 精简订阅：用于配置选项开关测试 */
function minimalSubscription() {
  return {
    proxies: [
      { name: '🇭🇰 香港 A', type: 'ss', server: 'a.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '日本 B', type: 'ss', server: 'b.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '美国 C', type: 'vmess', server: 'c.example.com', port: 443, uuid: 'x', alterId: 0, cipher: 'auto' },
      { name: '日本 2x 高倍率', type: 'ss', server: 'd.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '官网公告', type: 'ss', server: 'e.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
    ],
  };
}

/** 空节点列表 */
function emptySubscription() {
  return { proxies: [] };
}

/** 全部为会被过滤的节点（信息节点 + rematch 类型），开启过滤时会全部被剔除 */
function allFilteredSubscription() {
  return {
    proxies: [
      { name: '官方网站', type: 'ss', server: '198.51.100.1', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '剩余流量', type: 'ss', server: '198.51.100.2', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: 'REMATCH', type: 'rematch' },
    ],
  };
}

/** 机场 hosts 映射场景：节点域名在 hosts 中映射到实际域名，fake-ip-filter 按实际域名书写 */
function hostsMappedSubscription() {
  return {
    dns: {
      listen: '198.18.0.1:53',
      'proxy-server-nameserver': ['198.18.0.1:53'],
      'fake-ip-filter': ['+.apt.example.com', '+.unrelated-filter.example.com'],
    },
    hosts: {
      'node-a1b2c3.origin.example.com': 'node-a1b2c3.apt.example.com',
      'www.unrelated.example.com': '10.0.0.9',
    },
    proxies: [
      { name: '🇭🇰 香港 A', type: 'ss', server: 'hk1.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      {
        name: '🇺🇸 美国 B',
        type: 'vmess',
        server: 'node-a1b2c3.origin.example.com',
        port: 443,
        uuid: 'x',
        alterId: 0,
        cipher: 'auto',
      },
    ],
  };
}

/** 逐字符插入零宽空格 U+200B，模拟部分机场对节点名的处理 */
function withInvisibleChars(name) {
  return name.split('').join('\u200B');
}

/**
 * 节点名含零宽/不可见字符的场景。
 * 期望：匹配期剥离不可见字符后地区识别、信息节点过滤都应正常，
 * 但节点名本身**不得被改写**（保留原样，含不可见字符）。
 */
function invisibleCharsSubscription() {
  const zw = withInvisibleChars;
  return {
    proxies: [
      { name: zw('HK 01'), type: 'ss', server: 'hk.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      // 谚文填充符（另一族不可见字符）
      {
        name: '\u3164SG\uFFA0 03',
        type: 'ss',
        server: 'sg.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      // 信息节点：夹了零宽字符也应被排除
      {
        name: zw('官网公告'),
        type: 'ss',
        server: 'notice.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
      },
      {
        name: zw('US 04'),
        type: 'ss',
        server: 'us.example.com',
        port: 443,
        cipher: 'aes-256-gcm',
        password: 'x',
        'dialer-proxy': zw('HK 01'),
      },
    ],
  };
}

/** 家宽（住宅/原生 IP）节点场景：用于验证家宽过滤器与家宽节点策略组 */
function homeBroadbandSubscription() {
  return {
    proxies: [
      { name: '🇭🇰 香港 家宽 01', type: 'ss', server: 'a.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '日本 住宅 IP 02', type: 'ss', server: 'b.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '家宽专线 03', type: 'ss', server: 'c.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '🇺🇸 美国 ISP 04', type: 'ss', server: 'd.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '原生IP 香港 05', type: 'ss', server: 'e.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
      { name: '🇸🇬 新加坡 06', type: 'ss', server: 'f.example.com', port: 443, cipher: 'aes-256-gcm', password: 'x' },
    ],
  };
}

module.exports = {
  typicalSubscription,
  minimalSubscription,
  emptySubscription,
  allFilteredSubscription,
  hostsMappedSubscription,
  invisibleCharsSubscription,
  homeBroadbandSubscription,
  withInvisibleChars,
};
