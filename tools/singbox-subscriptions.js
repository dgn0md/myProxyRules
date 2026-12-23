'use strict';

const { createHash } = require('node:crypto');
const { SS_METHODS, convertClashSubscription } = require('./clash-to-singbox');
const { classifyNode, REGION_DEFINITIONS, RATE_DEFINITIONS, stripInvisible } = require('./singbox-nodes');

// Refuse fields we cannot faithfully map; otherwise a node can look valid while losing transport semantics.
const COMMON_FIELDS = ['name', 'type', 'server', 'port', 'dialer-proxy', 'tfo', 'mptcp', 'ip-version', 'smux'];
const TLS_FIELDS = [
  'tls',
  'sni',
  'servername',
  'skip-cert-verify',
  'alpn',
  'client-fingerprint',
  'fingerprint',
  'reality-opts',
  'ech-opts',
  'disable-sni',
];
const UTLS_FINGERPRINTS = new Set([
  'chrome',
  'firefox',
  'edge',
  'safari',
  '360',
  'qq',
  'ios',
  'android',
  'random',
  'randomized',
  'none',
]);
const TRANSPORT_FIELDS = ['network', 'ws-opts', 'grpc-opts', 'h2-opts', 'http-opts', 'httpupgrade-opts'];
const PROTOCOL_FIELDS = {
  ss: ['cipher', 'password', 'plugin', 'plugin-opts', 'udp-over-tcp', 'udp'],
  vmess: [
    'uuid',
    'cipher',
    'alterId',
    'alter-id',
    'packet-encoding',
    'xudp',
    'global-padding',
    'authenticated-length',
    'udp',
    ...TLS_FIELDS,
    ...TRANSPORT_FIELDS,
  ],
  vless: ['uuid', 'flow', 'encryption', 'packet-encoding', 'xudp', 'udp', ...TLS_FIELDS, ...TRANSPORT_FIELDS],
  trojan: ['password', 'udp', ...TLS_FIELDS, ...TRANSPORT_FIELDS],
  hysteria2: [
    'ports',
    'mport',
    'password',
    'up',
    'down',
    'obfs',
    'obfs-password',
    'hop-interval',
    'udp',
    ...TLS_FIELDS,
  ],
  tuic: [
    'uuid',
    'password',
    'congestion-controller',
    'udp-relay-mode',
    'reduce-rtt',
    'heartbeat-interval',
    'udp',
    ...TLS_FIELDS,
  ],
  anytls: ['password', 'idle-session-check-interval', 'idle-session-timeout', 'min-idle-session', 'udp', ...TLS_FIELDS],
  hysteria: ['ports', 'mport', 'up', 'down', 'obfs', 'auth-str', 'auth_str', 'udp', ...TLS_FIELDS],
  socks5: ['username', 'password', 'udp'],
  http: ['username', 'password', 'udp', ...TLS_FIELDS],
  wireguard: [
    'ip',
    'ipv6',
    'private-key',
    'privateKey',
    'private_key',
    'public-key',
    'publicKey',
    'public_key',
    'mtu',
    'reserved',
    'udp',
    'remote-dns-resolve',
    'dns',
  ],
};
const NESTED_FIELDS = {
  'reality-opts': ['public-key', 'short-id'],
  'ech-opts': ['enable', 'config', 'query-server-name'],
  'ws-opts': ['path', 'headers', 'max-early-data', 'early-data-header-name'],
  'httpupgrade-opts': ['path', 'headers'],
  'grpc-opts': ['grpc-service-name'],
  'h2-opts': ['host', 'path'],
  'http-opts': ['headers', 'path', 'method'],
  smux: ['enabled', 'protocol', 'max-connections', 'min-streams', 'max-streams', 'padding'],
};

function hasNonEmptyValue(value) {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return true;
}

function hasMeaningfulTlsOption(field, value) {
  if (!hasNonEmptyValue(value)) return false;
  if (field === 'skip-cert-verify' || field === 'disable-sni') return value === true;
  if (field === 'client-fingerprint' || field === 'fingerprint') return String(value).trim().toLowerCase() !== 'none';
  if (field === 'ech-opts') return Boolean(value && typeof value === 'object' && value.enable === true);
  return true;
}

function unsupportedField(proxy, { allowWireGuard = false } = {}) {
  const type = String(proxy.type || '').toLowerCase();
  if (type === 'wireguard' && !allowWireGuard) return 'wireguard（请使用自定义节点配置）';
  const fields = PROTOCOL_FIELDS[type];
  if (!fields) return null;
  const allowed = new Set([...COMMON_FIELDS, ...fields]);
  for (const key of Object.keys(proxy)) {
    if (!allowed.has(key)) return key;
    if (NESTED_FIELDS[key] && proxy[key] && typeof proxy[key] === 'object') {
      const extra = Object.keys(proxy[key]).find((field) => !NESTED_FIELDS[key].includes(field));
      if (extra) return `${key}.${extra}`;
    }
  }
  if (
    ['ss', 'trojan', 'hysteria2', 'tuic', 'anytls'].includes(type) &&
    (proxy.password === undefined ||
      proxy.password === null ||
      (typeof proxy.password !== 'string' && typeof proxy.password !== 'number'))
  ) {
    return 'password（缺失或类型无效）';
  }
  if (type === 'ss') {
    if (typeof proxy.cipher !== 'string' || !proxy.cipher) return 'cipher（缺失或类型无效）';
    if (!SS_METHODS.has(proxy.cipher.toLowerCase())) {
      return `cipher（sing-box 1.14 不支持 Shadowsocks 加密方式 ${proxy.cipher}）`;
    }
  }
  if (type === 'anytls' && proxy.udp === false) return 'udp（anytls 不支持禁用 UDP）';
  if (type === 'http' && proxy.udp === true) return 'udp（http 不支持 UDP）';
  if (
    proxy.fingerprint !== undefined &&
    proxy.fingerprint !== null &&
    String(proxy.fingerprint).trim() !== '' &&
    !UTLS_FINGERPRINTS.has(String(proxy.fingerprint).trim().toLowerCase())
  ) {
    return 'fingerprint（sing-box 1.14 仅支持 uTLS 指纹名称，不支持证书 SHA-256 固定）';
  }
  if (
    type === 'vless' &&
    proxy.encryption != null &&
    String(proxy.encryption).trim() !== '' &&
    String(proxy.encryption).trim().toLowerCase() !== 'none'
  ) {
    return 'encryption（仅支持 none）';
  }
  if (proxy['ip-version'] && !['ipv4-prefer', 'ipv6-prefer', 'ipv4', 'ipv6'].includes(proxy['ip-version'])) {
    return 'ip-version（不支持的值）';
  }
  const network = String(proxy.network || 'tcp').toLowerCase();
  const transportOptions = {
    'ws-opts': ['ws', 'httpupgrade'],
    'httpupgrade-opts': ['httpupgrade'],
    'grpc-opts': ['grpc'],
    'h2-opts': ['h2'],
    'http-opts': ['http'],
  };
  for (const [key, networks] of Object.entries(transportOptions)) {
    if (hasNonEmptyValue(proxy[key]) && !networks.includes(network)) return `${key}（与 network 不匹配）`;
  }
  if (proxy['http-opts']?.path && Array.isArray(proxy['http-opts'].path) && proxy['http-opts'].path.length > 1) {
    return 'http-opts.path（多个路径无法保留）';
  }
  if (proxy['h2-opts']?.host && !Array.isArray(proxy['h2-opts'].host)) return 'h2-opts.host（需要数组）';
  if (['vmess', 'vless', 'http'].includes(type) && !proxy.tls && !proxy['reality-opts']?.['public-key']) {
    const tlsField = TLS_FIELDS.filter((field) => field !== 'tls').find((field) =>
      hasMeaningfulTlsOption(field, proxy[field]),
    );
    if (tlsField) return `${tlsField}（未启用 TLS）`;
  }
  return null;
}

function isFiltered(proxy, api, options) {
  const name = typeof proxy?.name === 'string' ? stripInvisible(proxy.name) : '';
  if (!name) return false;
  if (options['Filter Low Rate'] && RATE_DEFINITIONS[0].regex.test(name)) return true;
  if (options['Filter High Rate'] && RATE_DEFINITIONS[1].regex.test(name)) return true;
  if (!options['Filter Info Nodes']) return false;
  if (api.announcementFilter.test(name)) return true;
  const isCountry = classifyNode(name).some((region) => REGION_DEFINITIONS.includes(region));
  return !isCountry && api.excludeFilter.test(name);
}

function mergeSubscriptions(sources, api, options, { qualifyNames = true, skipUnsupportedNodes = false } = {}) {
  if (!Array.isArray(sources) || !sources.length || sources.length > 64) {
    throw new Error('请选择 1 至 64 个订阅来源');
  }
  const ids = new Set();
  const prepared = sources.map((source, index) => {
    const id = String(source?.id || '');
    if (!id || id.length > 128 || ids.has(id)) throw new Error('订阅来源标识缺失或重复');
    ids.add(id);
    const label = stripInvisible(String(source.label || `来源 ${index + 1}`))
      .replace(/[\x00-\x1f\x7f]/g, '')
      .trim();
    if (!label || label.length > 80) throw new Error('订阅来源名称不能为空或超过 80 个字符');
    if (!source.subscription || !Array.isArray(source.subscription.proxies)) {
      throw new Error(`订阅 ${label} 缺少 proxies 节点列表`);
    }
    return { id, label, subscription: source.subscription };
  });
  const labels = new Map();
  for (const source of prepared) labels.set(source.label, (labels.get(source.label) || 0) + 1);

  const merged = [];
  const issues = [];
  for (const source of prepared) {
    const proxies = source.subscription.proxies.filter((proxy) => !isFiltered(proxy, api, options));
    const candidateProxies = [];
    let sourceIssues = 0;
    for (const proxy of proxies) {
      if (!proxy || typeof proxy !== 'object' || !proxy.type) {
        issues.push({ source: source.label, reason: '节点缺少类型或格式无效', node: proxy });
        sourceIssues++;
      } else {
        const field = unsupportedField(proxy);
        if (field) {
          issues.push({ source: source.label, reason: `无法保留节点字段：${field}`, node: proxy });
          sourceIssues++;
        } else {
          candidateProxies.push(proxy);
        }
      }
    }
    const filtered = { ...source.subscription, proxies: skipUnsupportedNodes ? candidateProxies : proxies };
    const converted = convertClashSubscription(filtered, {
      rewriteServers: api.rewriteSubscriptionServers,
      allowEmpty: true,
    });
    for (const failure of converted.failures) {
      issues.push({ source: source.label, reason: failure.reason, node: failure.node });
      sourceIssues++;
    }
    let validOutbounds = converted.outbounds;
    const proxyByName = new Map();
    for (const proxy of skipUnsupportedNodes ? candidateProxies : proxies) {
      if (proxy?.name && !proxyByName.has(proxy.name)) proxyByName.set(proxy.name, proxy);
    }
    if (skipUnsupportedNodes) {
      let pruned = true;
      while (pruned) {
        pruned = false;
        const counts = new Map();
        for (const outbound of validOutbounds) counts.set(outbound.tag, (counts.get(outbound.tag) || 0) + 1);
        const byTag = new Map(validOutbounds.map((outbound) => [outbound.tag, outbound]));
        const checked = new Set();
        const next = [];
        for (const outbound of validOutbounds) {
          if (outbound.detour && counts.get(outbound.detour) !== 1) {
            issues.push({
              source: source.label,
              reason: '链式中转节点已跳过、不存在或名称不唯一',
              node: proxyByName.get(outbound.tag) || outbound,
            });
            sourceIssues++;
            pruned = true;
            continue;
          }
          const visited = new Set();
          let current = outbound;
          let cyclic = false;
          while (current?.detour && counts.get(current.tag) === 1 && !checked.has(current.tag)) {
            if (visited.has(current.tag)) {
              cyclic = true;
              break;
            }
            visited.add(current.tag);
            current = byTag.get(current.detour);
          }
          if (cyclic) {
            issues.push({
              source: source.label,
              reason: '链式中转存在循环',
              node: proxyByName.get(outbound.tag) || outbound,
            });
            sourceIssues++;
            pruned = true;
            continue;
          }
          for (const tag of visited) checked.add(tag);
          checked.add(outbound.tag);
          next.push(outbound);
        }
        validOutbounds = next;
      }
      if (!validOutbounds.length && !sourceIssues) {
        issues.push({ source: source.label, reason: '该来源没有剩余可转换的节点', node: null });
      }
    } else {
      const counts = new Map();
      for (const outbound of validOutbounds) counts.set(outbound.tag, (counts.get(outbound.tag) || 0) + 1);
      for (const outbound of validOutbounds) {
        if (outbound.detour && counts.get(outbound.detour) !== 1) {
          issues.push({
            source: source.label,
            reason: '链式中转节点不存在或名称不唯一',
            node: proxyByName.get(outbound.tag),
          });
        }
      }
      const byTag = new Map(validOutbounds.map((outbound) => [outbound.tag, outbound]));
      const checked = new Set();
      for (const outbound of validOutbounds) {
        const visited = new Set();
        let current = outbound;
        let cyclic = false;
        while (current?.detour && counts.get(current.tag) === 1 && !checked.has(current.tag)) {
          if (visited.has(current.tag)) {
            cyclic = true;
            break;
          }
          visited.add(current.tag);
          current = byTag.get(current.detour);
        }
        if (cyclic) {
          issues.push({
            source: source.label,
            reason: '链式中转存在循环',
            node: proxyByName.get(outbound.tag),
          });
        } else {
          for (const tag of visited) checked.add(tag);
          checked.add(outbound.tag);
        }
      }
      if (!validOutbounds.length && !converted.failures.length) {
        issues.push({ source: source.label, reason: '没有通过过滤且可转换的节点', node: null });
      }
    }
    if (!qualifyNames) {
      for (const outbound of validOutbounds) merged.push(outbound);
      continue;
    }
    const suffix = ` · ${source.label}${labels.get(source.label) > 1 ? ` ${createHash('sha256').update(source.id).digest('hex').slice(0, 8)}` : ''}`;
    for (const outbound of validOutbounds) {
      merged.push({
        ...outbound,
        __classificationName: outbound.tag,
        tag: outbound.tag + suffix,
        ...(outbound.detour ? { detour: outbound.detour + suffix } : {}),
      });
    }
  }
  if (!skipUnsupportedNodes && issues.length) {
    const error = new Error('订阅包含无法转换的节点，已停止生成');
    error.issues = issues;
    throw error;
  }
  if (skipUnsupportedNodes && !merged.length) {
    const error = new Error('所有订阅均没有可转换的可用节点，已停止生成');
    error.issues = issues;
    throw error;
  }
  return { outbounds: merged, skipped: skipUnsupportedNodes ? issues : [] };
}

module.exports = { mergeSubscriptions, unsupportedField };
