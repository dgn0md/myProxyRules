'use strict';

const net = require('node:net');

const SKIPPED_NON_NODE_TYPES = new Set(['direct', 'reject', 'rematch']);
const IP_STRATEGY_MAP = {
  'ipv4-prefer': 'prefer_ipv4',
  'ipv6-prefer': 'prefer_ipv6',
  ipv4: 'ipv4_only',
  ipv6: 'ipv6_only',
};

function parseBandwidthMbps(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : undefined;
  const text = String(value).trim().toLowerCase();
  const match = /^([0-9]+(?:\.[0-9]+)?)\s*(mbps|kbps|gbps|m|k|g)?$/i.exec(text);
  if (!match) return undefined;
  const num = Number(match[1]);
  const unit = match[2] || 'mbps';
  if (!Number.isFinite(num) || num <= 0) return undefined;
  if (unit.startsWith('g')) return Math.round(num * 1000);
  if (unit.startsWith('k')) return Math.max(1, Math.round(num / 1000));
  return Math.round(num);
}

function parseHysteria2Ports(ports) {
  if (!ports) return undefined;
  const result = [];
  for (const part of String(ports)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const range = /^(\d+)(?:[-/](\d+))?$/.exec(part);
    if (!range) return undefined;
    const start = Number(range[1]);
    const end = Number(range[2] ?? range[1]);
    if (start < 1 || end < start || end > 65535) return undefined;
    result.push(`${start}:${end}`);
  }
  return result.length ? result : undefined;
}

function formatDuration(value, defaultUnit) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  return /^\d+(?:\.\d+)?$/.test(text) ? text + defaultUnit : text;
}

function buildTls(proxy, { forceEnabled = false } = {}) {
  const realityOpts = proxy['reality-opts'];
  const hasReality = Boolean(realityOpts && realityOpts['public-key']);
  const enabled = forceEnabled || Boolean(proxy.tls) || hasReality;
  if (!enabled) return undefined;

  const wsHost = proxy['ws-opts']?.headers?.Host || proxy['ws-opts']?.headers?.host;
  const rawServerName = proxy.sni || proxy.servername || wsHost;
  const serverName =
    rawServerName || (typeof proxy.server === 'string' && !net.isIP(proxy.server) ? proxy.server : undefined);

  const tls = { enabled: true };
  if (serverName) tls.server_name = String(serverName);
  if (proxy['skip-cert-verify'] === true) tls.insecure = true;
  if (Array.isArray(proxy.alpn) && proxy.alpn.length) {
    tls.alpn = proxy.alpn.map(String);
  } else if (typeof proxy.alpn === 'string' && proxy.alpn.trim()) {
    tls.alpn = [proxy.alpn.trim()];
  }

  const fingerprint = proxy['client-fingerprint'] || (hasReality ? 'chrome' : undefined);
  if (fingerprint) {
    tls.utls = { enabled: true, fingerprint: String(fingerprint) };
  }
  if (hasReality) {
    tls.reality = {
      enabled: true,
      public_key: String(realityOpts['public-key']),
      ...(realityOpts['short-id'] !== undefined ? { short_id: String(realityOpts['short-id']) } : {}),
    };
  }
  return tls;
}

function buildTransport(proxy) {
  const network = String(proxy.network || 'tcp').toLowerCase();
  if (network === 'tcp' || !network) return undefined;

  if (network === 'ws') {
    const wsOpts = proxy['ws-opts'] || {};
    let rawPath = wsOpts.path || '/';
    let maxEarlyData = wsOpts['max-early-data'];
    let earlyDataHeader = wsOpts['early-data-header-name'];

    const edMatch = /^([^?]*)(?:\?(.*))?$/.exec(rawPath);
    if (edMatch && edMatch[2]) {
      const params = new URLSearchParams(edMatch[2]);
      if (params.has('ed')) {
        if (maxEarlyData === undefined) maxEarlyData = Number(params.get('ed'));
        params.delete('ed');
        const rest = params.toString();
        rawPath = rest ? `${edMatch[1]}?${rest}` : edMatch[1] || '/';
      }
    }

    const transport = { type: 'ws', path: rawPath };
    if (wsOpts.headers && Object.keys(wsOpts.headers).length) {
      transport.headers = { ...wsOpts.headers };
    }
    if (Number.isFinite(Number(maxEarlyData)) && Number(maxEarlyData) > 0) {
      transport.max_early_data = Number(maxEarlyData);
      transport.early_data_header_name = earlyDataHeader || 'Sec-WebSocket-Protocol';
    }
    return transport;
  }

  if (network === 'grpc') {
    const grpcOpts = proxy['grpc-opts'] || {};
    return {
      type: 'grpc',
      service_name: String(grpcOpts['grpc-service-name'] || ''),
    };
  }

  if (network === 'h2') {
    const h2Opts = proxy['h2-opts'] || {};
    return {
      type: 'http',
      ...(Array.isArray(h2Opts.host) && h2Opts.host.length ? { host: h2Opts.host.map(String) } : {}),
      path: h2Opts.path || '/',
    };
  }

  if (network === 'http') {
    const httpOpts = proxy['http-opts'] || {};
    const headers = httpOpts.headers ? { ...httpOpts.headers } : undefined;
    const hostHeader = headers?.Host || headers?.host;
    if (headers) {
      delete headers.Host;
      delete headers.host;
    }
    const host = Array.isArray(hostHeader) ? hostHeader : hostHeader ? [String(hostHeader)] : undefined;
    const rawPath = Array.isArray(httpOpts.path) ? httpOpts.path[0] : httpOpts.path;
    return {
      type: 'http',
      ...(host?.length ? { host } : {}),
      ...(rawPath ? { path: rawPath } : {}),
      ...(httpOpts.method ? { method: httpOpts.method } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
    };
  }

  if (network === 'httpupgrade') {
    const opts = proxy['ws-opts'] || proxy['httpupgrade-opts'] || {};
    const host = opts.headers?.Host || opts.headers?.host;
    return {
      type: 'httpupgrade',
      ...(host ? { host: String(host) } : {}),
      path: opts.path || '/',
      ...(opts.headers && Object.keys(opts.headers).length ? { headers: { ...opts.headers } } : {}),
    };
  }

  return undefined;
}

function buildMultiplex(proxy) {
  const smux = proxy.smux;
  if (!smux || !smux.enabled) return undefined;
  return {
    enabled: true,
    protocol: smux.protocol || 'h2mux',
    ...(smux['max-connections'] ? { max_connections: Number(smux['max-connections']) } : {}),
    ...(smux['min-streams'] ? { min_streams: Number(smux['min-streams']) } : {}),
    ...(smux['max-streams'] ? { max_streams: Number(smux['max-streams']) } : {}),
    ...(smux.padding !== undefined ? { padding: Boolean(smux.padding) } : {}),
  };
}

function buildPluginOptsString(opts, plugin) {
  if (!opts || typeof opts !== 'object') return typeof opts === 'string' ? opts : undefined;
  const parts = [];
  if (opts.mode) parts.push(`${plugin === 'obfs' ? 'obfs' : 'mode'}=${opts.mode}`);
  if (opts.host) parts.push(`${plugin === 'obfs' ? 'obfs-host' : 'host'}=${opts.host}`);
  for (const [k, v] of Object.entries(opts)) {
    if (k === 'mode' || k === 'host' || v === undefined || v === null || v === false) continue;
    parts.push(v === true ? k : `${k}=${v}`);
  }
  return parts.length ? parts.join(';') : undefined;
}

function applyCommonDialFields(outbound, proxy) {
  if (proxy['dialer-proxy']) outbound.detour = String(proxy['dialer-proxy']);
  if (proxy.tfo === true) outbound.tcp_fast_open = true;
  if (proxy.mptcp === true) outbound.tcp_multi_path = true;
  const strategy = IP_STRATEGY_MAP[proxy['ip-version']];
  if (strategy) outbound.domain_resolver = { server: 'dns_cn', strategy };
  const multiplex = buildMultiplex(proxy);
  if (multiplex) outbound.multiplex = multiplex;
  return outbound;
}

function convertClashProxy(proxy) {
  if (!proxy || typeof proxy !== 'object') return { skipped: 'invalid entry' };
  const type = String(proxy.type || '').toLowerCase();
  const tag = proxy.tag ?? proxy.name;
  if (!type || SKIPPED_NON_NODE_TYPES.has(type)) return { skipped: null };
  if (typeof tag !== 'string' || !tag.trim()) return { skipped: 'missing proxy name' };
  if (!proxy.server || !proxy.port) return { skipped: `${tag}: missing server or port` };
  if (
    typeof proxy.server !== 'string' ||
    !proxy.server.trim() ||
    !Number.isInteger(Number(proxy.port)) ||
    Number(proxy.port) < 1 ||
    Number(proxy.port) > 65535
  ) {
    return { skipped: `${tag}: invalid server or port` };
  }
  if (
    ['vmess', 'vless', 'tuic'].includes(type) &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(proxy.uuid || ''))
  ) {
    return { skipped: `${tag}: invalid UUID` };
  }
  if (
    ['vmess', 'vless', 'trojan'].includes(type) &&
    proxy.network &&
    !['tcp', 'ws', 'grpc', 'h2', 'http', 'httpupgrade'].includes(String(proxy.network).toLowerCase())
  ) {
    return { skipped: `${tag}: unsupported transport` };
  }
  if (type === 'ss' && proxy.plugin && !['obfs', 'v2ray-plugin'].includes(String(proxy.plugin))) {
    return { skipped: `${tag}: unsupported Shadowsocks plugin` };
  }
  if (proxy.smux?.enabled && !['ss', 'vmess', 'vless', 'trojan'].includes(type)) {
    return { skipped: `${tag}: ${type} does not support smux` };
  }

  const base = {
    tag,
    server: String(proxy.server),
    server_port: Number(proxy.port),
  };

  if (type === 'ss') {
    const out = {
      ...base,
      type: 'shadowsocks',
      method: String(proxy.cipher || 'aes-128-gcm'),
      password: String(proxy.password ?? ''),
    };
    if (proxy.plugin) {
      out.plugin = proxy.plugin === 'obfs' ? 'obfs-local' : String(proxy.plugin);
      const pluginOpts = buildPluginOptsString(proxy['plugin-opts'], proxy.plugin);
      if (pluginOpts) out.plugin_opts = pluginOpts;
    }
    if (proxy['udp-over-tcp'] === true) out.udp_over_tcp = true;
    if (proxy.udp === false) out.network = 'tcp';
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'vmess') {
    const out = {
      ...base,
      type: 'vmess',
      uuid: String(proxy.uuid),
      security: String(proxy.cipher || 'auto'),
      alter_id: Number(proxy.alterId ?? proxy['alter-id'] ?? 0),
    };
    if (proxy['packet-encoding']) out.packet_encoding = String(proxy['packet-encoding']);
    if (proxy.udp === false) out.network = 'tcp';
    const tls = buildTls(proxy);
    if (tls) out.tls = tls;
    const transport = buildTransport(proxy);
    if (transport) out.transport = transport;
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'vless') {
    const out = {
      ...base,
      type: 'vless',
      uuid: String(proxy.uuid),
    };
    if (proxy.flow) out.flow = String(proxy.flow);
    if (proxy['packet-encoding']) out.packet_encoding = String(proxy['packet-encoding']);
    if (proxy.udp === false) out.network = 'tcp';
    const tls = buildTls(proxy);
    if (tls) out.tls = tls;
    const transport = buildTransport(proxy);
    if (transport) out.transport = transport;
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'trojan') {
    const out = {
      ...base,
      type: 'trojan',
      password: String(proxy.password ?? ''),
      tls: buildTls(proxy, { forceEnabled: true }),
    };
    if (proxy.udp === false) out.network = 'tcp';
    const transport = buildTransport(proxy);
    if (transport) out.transport = transport;
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'hysteria2') {
    const serverPorts = parseHysteria2Ports(proxy.ports);
    if (proxy.ports != null && !serverPorts) return { skipped: `${tag}: invalid Hysteria2 port range` };
    const out = {
      tag,
      type: 'hysteria2',
      server: String(proxy.server),
      ...(serverPorts ? { server_ports: serverPorts } : { server_port: Number(proxy.port) }),
      password: String(proxy.password ?? ''),
      tls: buildTls(proxy, { forceEnabled: true }),
    };
    const up = parseBandwidthMbps(proxy.up);
    const down = parseBandwidthMbps(proxy.down);
    if (up) out.up_mbps = up;
    if (down) out.down_mbps = down;
    if (proxy.obfs) {
      out.obfs = {
        type: String(proxy.obfs),
        ...(proxy['obfs-password'] ? { password: String(proxy['obfs-password']) } : {}),
      };
    }
    if (proxy['hop-interval'] != null) out.hop_interval = formatDuration(proxy['hop-interval'], 's');
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'tuic') {
    const out = {
      ...base,
      type: 'tuic',
      uuid: String(proxy.uuid),
      password: String(proxy.password ?? ''),
      tls: buildTls(proxy, { forceEnabled: true }),
    };
    if (proxy['congestion-controller']) out.congestion_control = String(proxy['congestion-controller']);
    if (proxy['udp-relay-mode']) out.udp_relay_mode = String(proxy['udp-relay-mode']);
    if (proxy['reduce-rtt'] === true) out.zero_rtt_handshake = true;
    const heartbeat = formatDuration(proxy['heartbeat-interval'], 'ms');
    if (heartbeat) out.heartbeat = heartbeat;
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'anytls') {
    const out = {
      ...base,
      type: 'anytls',
      password: String(proxy.password ?? ''),
      tls: buildTls(proxy, { forceEnabled: true }),
    };
    if (proxy['idle-session-check-interval']) {
      out.idle_session_check_interval = formatDuration(proxy['idle-session-check-interval'], 's');
    }
    if (proxy['idle-session-timeout']) {
      out.idle_session_timeout = formatDuration(proxy['idle-session-timeout'], 's');
    }
    if (proxy['min-idle-session']) out.min_idle_session = Number(proxy['min-idle-session']);
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'hysteria') {
    const out = {
      ...base,
      type: 'hysteria',
      tls: buildTls(proxy, { forceEnabled: true }),
    };
    const up = parseBandwidthMbps(proxy.up);
    const down = parseBandwidthMbps(proxy.down);
    if (up) out.up_mbps = up;
    if (down) out.down_mbps = down;
    if (proxy.obfs) out.obfs = String(proxy.obfs);
    if (proxy['auth-str'] || proxy.auth_str) out.auth_str = String(proxy['auth-str'] || proxy.auth_str);
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'socks5') {
    const out = {
      ...base,
      type: 'socks',
      version: '5',
      ...(proxy.username ? { username: String(proxy.username) } : {}),
      ...(proxy.password ? { password: String(proxy.password) } : {}),
    };
    if (proxy.udp === false) out.network = 'tcp';
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  if (type === 'http') {
    const out = {
      ...base,
      type: 'http',
      ...(proxy.username ? { username: String(proxy.username) } : {}),
      ...(proxy.password ? { password: String(proxy.password) } : {}),
    };
    const tls = buildTls(proxy);
    if (tls) out.tls = tls;
    return { outbound: applyCommonDialFields(out, proxy) };
  }

  return { skipped: `${tag}: unsupported Clash proxy type "${type}"` };
}

function isClashProxy(entry) {
  return Boolean(
    entry &&
    typeof entry === 'object' &&
    !('tag' in entry) &&
    typeof entry.name === 'string' &&
    typeof entry.type === 'string',
  );
}

function convertClashSubscription(subscription, { rewriteServers, allowEmpty = false } = {}) {
  const rawProxies = Array.isArray(subscription?.proxies) ? subscription.proxies : [];
  const rewritten = typeof rewriteServers === 'function' ? rewriteServers(subscription, rawProxies) : rawProxies;

  const outbounds = [];
  const skipped = [];
  const failures = [];
  for (const [index, proxy] of rawProxies.entries()) {
    const result = convertClashProxy(proxy);
    if (result.outbound) {
      // TLS defaults (in particular the certificate name) belong to the original endpoint.
      result.outbound.server = rewritten[index].server;
      outbounds.push(result.outbound);
    } else if (result.skipped) {
      skipped.push(result.skipped);
      failures.push({ index, reason: result.skipped, node: rawProxies[index] });
    }
  }

  if (!outbounds.length && !allowEmpty) {
    throw new Error('Clash 订阅中未找到可转换为 sing-box 的代理节点');
  }

  return { outbounds, skipped, failures };
}

module.exports = {
  convertClashProxy,
  convertClashSubscription,
  isClashProxy,
  parseBandwidthMbps,
  parseHysteria2Ports,
};
