'use strict';

const net = require('node:net');

const SKIPPED_NON_NODE_TYPES = new Set(['direct', 'reject', 'rematch', 'dns']);
const IP_STRATEGY_MAP = {
  'ipv4-prefer': 'prefer_ipv4',
  'ipv6-prefer': 'prefer_ipv6',
  ipv4: 'ipv4_only',
  ipv6: 'ipv6_only',
};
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
]);
const VMESS_SECURITIES = new Set(['auto', 'none', 'zero', 'aes-128-gcm', 'chacha20-poly1305', 'aes-128-cfb']);
const SS_METHODS = new Set([
  '2022-blake3-aes-128-gcm',
  '2022-blake3-aes-256-gcm',
  '2022-blake3-chacha20-poly1305',
  'none',
  'aes-128-gcm',
  'aes-192-gcm',
  'aes-256-gcm',
  'chacha20-ietf-poly1305',
  'xchacha20-ietf-poly1305',
]);
const VLESS_FLOWS = new Set(['', 'xtls-rprx-vision']);
const PACKET_ENCODINGS = new Set(['', 'packetaddr', 'xudp']);
const TUIC_CONGESTION_CONTROLS = new Set(['cubic', 'new_reno', 'bbr']);
const TUIC_UDP_RELAY_MODES = new Set(['native', 'quic']);
const SMUX_PROTOCOLS = new Set(['smux', 'yamux', 'h2mux']);
const DURATION_PART_RE = /(\d+(?:\.\d+)?)(ns|us|µs|μs|ms|s|m|h)/g;
const DURATION_FULL_RE = /^(?:\d+(?:\.\d+)?(?:ns|us|µs|μs|ms|s|m|h))+$/;
const DURATION_UNIT_NS = {
  ns: 1,
  us: 1e3,
  µs: 1e3,
  μs: 1e3,
  ms: 1e6,
  s: 1e9,
  m: 60 * 1e9,
  h: 3600 * 1e9,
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
    .split(/[,/]/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!range) return undefined;
    const start = Number(range[1]);
    const end = Number(range[2] ?? range[1]);
    if (start < 1 || end < start || end > 65535) return undefined;
    result.push(`${start}:${end}`);
  }
  return result.length ? result : undefined;
}

function durationToNs(text) {
  let total = 0;
  for (const match of text.matchAll(DURATION_PART_RE)) {
    total += Number(match[1]) * DURATION_UNIT_NS[match[2]];
  }
  return total;
}

function parseDuration(value, defaultUnit) {
  if (value === undefined || value === null || value === '') return { value: undefined, ns: 0 };
  const text = String(value).trim();
  const normalized = /^\d+(?:\.\d+)?$/.test(text) ? text + defaultUnit : text;
  if (!DURATION_FULL_RE.test(normalized)) return { error: `invalid duration "${value}"` };
  const ns = durationToNs(normalized);
  if (!(ns > 0)) return { error: `duration must be positive "${value}"` };
  return { value: normalized, ns };
}

function parseHopInterval(value) {
  if (value === undefined || value === null || value === '') return {};
  const text = String(value).trim();
  const range = /^([^-\s]+)\s*-\s*([^-\s]+)$/.exec(text);
  if (range) {
    const min = parseDuration(range[1], 's');
    const max = parseDuration(range[2], 's');
    if (min.error || max.error || max.ns < min.ns) return { error: `invalid hop-interval range "${value}"` };
    return { hop_interval: min.value, ...(max.ns > min.ns ? { hop_interval_max: max.value } : {}) };
  }
  const single = parseDuration(text, 's');
  if (single.error) return { error: single.error };
  return { hop_interval: single.value };
}

function buildEch(proxy) {
  const echOpts = proxy['ech-opts'];
  if (!echOpts || typeof echOpts !== 'object' || echOpts.enable !== true) return { ech: undefined };
  const ech = { enabled: true };
  if (echOpts['query-server-name'] != null && String(echOpts['query-server-name']).trim()) {
    ech.query_server_name = String(echOpts['query-server-name']).trim();
  }
  if (echOpts.config != null && echOpts.config !== '') {
    const rawList = Array.isArray(echOpts.config) ? echOpts.config : [echOpts.config];
    const pemList = [];
    for (const item of rawList) {
      const text = String(item ?? '').trim();
      if (!text) continue;
      if (text.includes('-----BEGIN ECH CONFIGS-----') && text.includes('-----END ECH CONFIGS-----')) {
        pemList.push(text);
      } else {
        const cleaned = text.replace(/\s+/g, '');
        if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
          return { error: 'invalid ech-opts.config' };
        }
        pemList.push(`-----BEGIN ECH CONFIGS-----\n${cleaned}\n-----END ECH CONFIGS-----`);
      }
    }
    if (pemList.length) ech.config = pemList;
  }
  return { ech };
}

function buildTls(proxy, { forceEnabled = false } = {}) {
  const realityOpts = proxy['reality-opts'];
  const hasReality = Boolean(realityOpts && realityOpts['public-key']);
  const hasEch = Boolean(
    proxy['ech-opts'] && typeof proxy['ech-opts'] === 'object' && proxy['ech-opts'].enable === true,
  );
  const enabled = forceEnabled || Boolean(proxy.tls) || hasReality || hasEch;
  if (!enabled) return { tls: undefined };

  const getHeader = (headers, target) => {
    if (!headers || typeof headers !== 'object') return undefined;
    const key = Object.keys(headers).find((k) => k.toLowerCase() === target.toLowerCase());
    return key ? headers[key] : undefined;
  };
  const wsHost = getHeader(proxy['ws-opts']?.headers, 'Host');
  const huHost = getHeader(proxy['httpupgrade-opts']?.headers, 'Host');
  const httpHostRaw = getHeader(proxy['http-opts']?.headers, 'Host');
  const httpHost = Array.isArray(httpHostRaw) ? httpHostRaw[0] : httpHostRaw;
  const h2Host = Array.isArray(proxy['h2-opts']?.host) ? proxy['h2-opts'].host[0] : undefined;
  const rawServerName = proxy.sni || proxy.servername || wsHost || huHost || h2Host || httpHost;
  const serverName =
    rawServerName || (typeof proxy.server === 'string' && !net.isIP(proxy.server) ? proxy.server : undefined);

  const tls = { enabled: true };
  if (proxy['disable-sni'] === true) tls.disable_sni = true;
  if (serverName) tls.server_name = String(serverName);
  if (proxy['skip-cert-verify'] === true) tls.insecure = true;
  if (Array.isArray(proxy.alpn) && proxy.alpn.length) {
    tls.alpn = proxy.alpn.map(String);
  } else if (typeof proxy.alpn === 'string' && proxy.alpn.trim()) {
    tls.alpn = [proxy.alpn.trim()];
  }

  const rawClientFp =
    proxy['client-fingerprint'] !== undefined &&
    proxy['client-fingerprint'] !== null &&
    String(proxy['client-fingerprint']).trim() !== ''
      ? String(proxy['client-fingerprint']).trim().toLowerCase()
      : '';
  const rawLegacyFp =
    proxy.fingerprint !== undefined && proxy.fingerprint !== null && String(proxy.fingerprint).trim() !== ''
      ? String(proxy.fingerprint).trim().toLowerCase()
      : '';
  if (rawLegacyFp && rawLegacyFp !== 'none' && !UTLS_FINGERPRINTS.has(rawLegacyFp)) {
    return { error: 'sing-box 1.14 does not support TLS certificate SHA-256 fingerprint pinning' };
  }
  if (rawClientFp && rawLegacyFp && rawClientFp !== rawLegacyFp) {
    return { error: 'conflicting client-fingerprint and fingerprint' };
  }
  const rawFp = rawClientFp || rawLegacyFp;
  let fingerprint;
  if (rawFp) {
    if (rawFp === 'none') {
      if (hasReality) return { error: 'Reality requires a uTLS fingerprint (cannot use "none")' };
    } else if (!UTLS_FINGERPRINTS.has(rawFp)) {
      return { error: `unsupported uTLS fingerprint "${proxy['client-fingerprint'] ?? proxy.fingerprint}"` };
    } else {
      fingerprint = rawFp;
    }
  } else if (hasReality) {
    fingerprint = 'chrome';
  }
  if (fingerprint) {
    tls.utls = { enabled: true, fingerprint };
  }
  if (hasReality) {
    let shortId;
    if (realityOpts['short-id'] !== undefined && realityOpts['short-id'] !== null) {
      shortId = String(realityOpts['short-id']).trim();
      if (!/^(?:[0-9a-f]{2}){0,8}$/i.test(shortId)) {
        return { error: `invalid Reality short-id "${realityOpts['short-id']}"` };
      }
    }
    tls.reality = {
      enabled: true,
      public_key: String(realityOpts['public-key']),
      ...(shortId !== undefined ? { short_id: shortId } : {}),
    };
  }
  const echRes = buildEch(proxy);
  if (echRes.error) return { error: echRes.error };
  if (echRes.ech) tls.ech = echRes.ech;
  return { tls };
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
        if (maxEarlyData === undefined || maxEarlyData === null || maxEarlyData === '') {
          maxEarlyData = Number(params.get('ed'));
        }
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
    let hostHeader;
    if (headers) {
      for (const k of Object.keys(headers)) {
        if (k.toLowerCase() === 'host') {
          if (hostHeader === undefined) hostHeader = headers[k];
          delete headers[k];
        }
      }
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
    const hasOpts = (obj) => Boolean(obj && typeof obj === 'object' && Object.keys(obj).length > 0);
    const opts = hasOpts(proxy['httpupgrade-opts'])
      ? proxy['httpupgrade-opts']
      : hasOpts(proxy['ws-opts'])
        ? proxy['ws-opts']
        : {};
    const headers = opts.headers ? { ...opts.headers } : undefined;
    let host;
    if (headers) {
      for (const k of Object.keys(headers)) {
        if (k.toLowerCase() === 'host') {
          if (host === undefined) host = headers[k];
          delete headers[k];
        }
      }
    }
    return {
      type: 'httpupgrade',
      ...(host ? { host: String(host) } : {}),
      path: opts.path || '/',
      ...(headers && Object.keys(headers).length ? { headers } : {}),
    };
  }

  return undefined;
}

function parsePositiveIntOption(value, field, { allowZero = false } = {}) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return {};
  if (typeof value === 'boolean') return { error: `invalid ${field} "${value}"` };
  const num = Number(value);
  if (!Number.isInteger(num) || (allowZero ? num < 0 : num <= 0)) {
    return { error: `invalid ${field} "${value}"` };
  }
  return { value: num };
}

function buildMultiplex(proxy) {
  const smux = proxy.smux;
  if (!smux || !smux.enabled) return { multiplex: undefined };
  const protocol = String(smux.protocol || 'h2mux').toLowerCase();
  if (!SMUX_PROTOCOLS.has(protocol)) return { error: `unsupported smux protocol "${smux.protocol}"` };
  const maxConn = parsePositiveIntOption(smux['max-connections'], 'smux.max-connections');
  if (maxConn.error) return { error: maxConn.error };
  const minStreams = parsePositiveIntOption(smux['min-streams'], 'smux.min-streams');
  if (minStreams.error) return { error: minStreams.error };
  const maxStreams = parsePositiveIntOption(smux['max-streams'], 'smux.max-streams');
  if (maxStreams.error) return { error: maxStreams.error };
  return {
    multiplex: {
      enabled: true,
      protocol,
      ...(maxConn.value !== undefined ? { max_connections: maxConn.value } : {}),
      ...(minStreams.value !== undefined ? { min_streams: minStreams.value } : {}),
      ...(maxStreams.value !== undefined ? { max_streams: maxStreams.value } : {}),
      ...(smux.padding !== undefined ? { padding: Boolean(smux.padding) } : {}),
    },
  };
}

function buildPluginOptsString(opts, plugin) {
  if (!opts || typeof opts !== 'object') return { value: typeof opts === 'string' ? opts : undefined };
  const parts = [];
  if (opts.mode) parts.push(`${plugin === 'obfs' ? 'obfs' : 'mode'}=${opts.mode}`);
  if (opts.host) parts.push(`${plugin === 'obfs' ? 'obfs-host' : 'host'}=${opts.host}`);
  for (const [k, v] of Object.entries(opts)) {
    if (k === 'mode' || k === 'host' || v === undefined || v === null || v === false) continue;
    if (typeof v === 'object') return { error: `unsupported nested Shadowsocks plugin-opts "${k}"` };
    parts.push(v === true ? k : `${k}=${v}`);
  }
  return { value: parts.length ? parts.join(';') : undefined };
}

function applyCommonDialFields(outbound, proxy) {
  if (proxy['dialer-proxy']) outbound.detour = String(proxy['dialer-proxy']);
  if (proxy.tfo === true) outbound.tcp_fast_open = true;
  if (proxy.mptcp === true) outbound.tcp_multi_path = true;
  const strategy = IP_STRATEGY_MAP[proxy['ip-version']];
  if (strategy) {
    outbound.domain_resolver = { server: 'dns_cn', strategy };
    if (strategy === 'prefer_ipv4' || strategy === 'prefer_ipv6') {
      outbound.fallback_delay = '150ms';
    }
  }
  const { multiplex, error } = buildMultiplex(proxy);
  if (error) return { error };
  if (multiplex) outbound.multiplex = multiplex;
  return { outbound };
}

function resolveMultiPorts(proxy) {
  const rawPorts = proxy.ports != null && String(proxy.ports).trim() !== '' ? String(proxy.ports).trim() : null;
  const rawMport = proxy.mport != null && String(proxy.mport).trim() !== '' ? String(proxy.mport).trim() : null;
  if (rawPorts && rawMport && rawPorts !== rawMport) {
    return { error: 'conflicting ports and mport' };
  }
  const raw = rawPorts ?? rawMport;
  if (!raw) return { serverPorts: undefined };
  const serverPorts = parseHysteria2Ports(raw);
  if (!serverPorts) return { error: 'invalid port range' };
  return { serverPorts };
}

function convertClashProxy(proxy) {
  if (!proxy || typeof proxy !== 'object') return { skipped: 'invalid entry' };
  const type = String(proxy.type || '').toLowerCase();
  const tag = proxy.tag ?? proxy.name;
  if (!type || SKIPPED_NON_NODE_TYPES.has(type)) return { skipped: null };
  if (typeof tag !== 'string' || !tag.trim()) return { skipped: 'missing proxy name' };
  const hasMultiPorts =
    ['hysteria2', 'hysteria'].includes(type) &&
    ((proxy.ports != null && String(proxy.ports).trim() !== '') ||
      (proxy.mport != null && String(proxy.mport).trim() !== ''));
  const portMissing = proxy.port === undefined || proxy.port === null || proxy.port === '' || Number(proxy.port) === 0;
  const allowPortsWithoutPort = hasMultiPorts && portMissing;
  if (!proxy.server || (!allowPortsWithoutPort && portMissing)) return { skipped: `${tag}: missing server or port` };
  if (
    typeof proxy.server !== 'string' ||
    !proxy.server.trim() ||
    (!allowPortsWithoutPort &&
      (!Number.isInteger(Number(proxy.port)) || Number(proxy.port) < 1 || Number(proxy.port) > 65535))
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

  const finish = (out) => {
    const res = applyCommonDialFields(out, proxy);
    return res.error ? { skipped: `${tag}: ${res.error}` } : { outbound: res.outbound };
  };

  const base = {
    tag,
    server: String(proxy.server),
    server_port: Number(proxy.port),
  };

  if (type === 'ss') {
    const method = String(proxy.cipher || 'aes-128-gcm').toLowerCase();
    if (!SS_METHODS.has(method)) return { skipped: `${tag}: unsupported Shadowsocks cipher "${proxy.cipher}"` };
    const out = {
      ...base,
      type: 'shadowsocks',
      method,
      password: String(proxy.password ?? ''),
    };
    if (proxy.plugin) {
      out.plugin = proxy.plugin === 'obfs' ? 'obfs-local' : String(proxy.plugin);
      const pluginOpts = buildPluginOptsString(proxy['plugin-opts'], proxy.plugin);
      if (pluginOpts.error) return { skipped: `${tag}: ${pluginOpts.error}` };
      if (pluginOpts.value) out.plugin_opts = pluginOpts.value;
    }
    if (proxy['udp-over-tcp'] === true) out.udp_over_tcp = true;
    if (proxy.udp === false) out.network = 'tcp';
    return finish(out);
  }

  if (type === 'vmess') {
    const security = String(proxy.cipher || 'auto').toLowerCase();
    if (!VMESS_SECURITIES.has(security)) return { skipped: `${tag}: unsupported VMess cipher "${proxy.cipher}"` };
    const packetEncoding =
      proxy['packet-encoding'] != null ? String(proxy['packet-encoding']) : proxy.xudp === true ? 'xudp' : '';
    if (!PACKET_ENCODINGS.has(packetEncoding)) {
      return { skipped: `${tag}: unsupported packet-encoding "${proxy['packet-encoding']}"` };
    }
    const alterId = Number(proxy.alterId ?? proxy['alter-id'] ?? 0);
    if (!Number.isInteger(alterId) || alterId < 0 || alterId > 65535) {
      return { skipped: `${tag}: invalid VMess alterId "${proxy.alterId ?? proxy['alter-id']}"` };
    }
    const tlsRes = buildTls(proxy);
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      ...base,
      type: 'vmess',
      uuid: String(proxy.uuid),
      security,
      alter_id: alterId,
    };
    if (packetEncoding) out.packet_encoding = packetEncoding;
    if (proxy['global-padding'] === true) out.global_padding = true;
    if (proxy['authenticated-length'] === true) out.authenticated_length = true;
    if (proxy.udp === false) out.network = 'tcp';
    if (tlsRes.tls) out.tls = tlsRes.tls;
    const transport = buildTransport(proxy);
    if (transport) out.transport = transport;
    return finish(out);
  }

  if (type === 'vless') {
    if (
      proxy.encryption != null &&
      String(proxy.encryption).trim() !== '' &&
      String(proxy.encryption).trim().toLowerCase() !== 'none'
    ) {
      return { skipped: `${tag}: unsupported VLESS encryption "${proxy.encryption}"` };
    }
    const flow = proxy.flow != null ? String(proxy.flow) : '';
    if (!VLESS_FLOWS.has(flow)) return { skipped: `${tag}: unsupported VLESS flow "${proxy.flow}"` };
    const packetEncoding =
      proxy['packet-encoding'] != null ? String(proxy['packet-encoding']) : proxy.xudp === true ? 'xudp' : '';
    if (!PACKET_ENCODINGS.has(packetEncoding)) {
      return { skipped: `${tag}: unsupported packet-encoding "${proxy['packet-encoding']}"` };
    }
    const tlsRes = buildTls(proxy);
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      ...base,
      type: 'vless',
      uuid: String(proxy.uuid),
    };
    if (flow) out.flow = flow;
    if (packetEncoding) out.packet_encoding = packetEncoding;
    if (proxy.udp === false) out.network = 'tcp';
    if (tlsRes.tls) out.tls = tlsRes.tls;
    const transport = buildTransport(proxy);
    if (transport) out.transport = transport;
    return finish(out);
  }

  if (type === 'trojan') {
    const tlsRes = buildTls(proxy, { forceEnabled: true });
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      ...base,
      type: 'trojan',
      password: String(proxy.password ?? ''),
      tls: tlsRes.tls,
    };
    if (proxy.udp === false) out.network = 'tcp';
    const transport = buildTransport(proxy);
    if (transport) out.transport = transport;
    return finish(out);
  }

  if (type === 'hysteria2') {
    const portsRes = resolveMultiPorts(proxy);
    if (portsRes.error) return { skipped: `${tag}: invalid Hysteria2 ${portsRes.error}` };
    const tlsRes = buildTls(proxy, { forceEnabled: true });
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      tag,
      type: 'hysteria2',
      server: String(proxy.server),
      ...(portsRes.serverPorts ? { server_ports: portsRes.serverPorts } : { server_port: Number(proxy.port) }),
      password: String(proxy.password ?? ''),
      tls: tlsRes.tls,
    };
    if (proxy.up !== undefined && proxy.up !== null && proxy.up !== '') {
      const up = parseBandwidthMbps(proxy.up);
      if (!up) return { skipped: `${tag}: invalid Hysteria2 up bandwidth "${proxy.up}"` };
      out.up_mbps = up;
    }
    if (proxy.down !== undefined && proxy.down !== null && proxy.down !== '') {
      const down = parseBandwidthMbps(proxy.down);
      if (!down) return { skipped: `${tag}: invalid Hysteria2 down bandwidth "${proxy.down}"` };
      out.down_mbps = down;
    }
    if (proxy.obfs) {
      const obfsType = String(proxy.obfs).toLowerCase();
      if (obfsType !== 'salamander') return { skipped: `${tag}: unsupported Hysteria2 obfs "${proxy.obfs}"` };
      if (!proxy['obfs-password']) return { skipped: `${tag}: Hysteria2 salamander obfs requires obfs-password` };
      out.obfs = {
        type: obfsType,
        password: String(proxy['obfs-password']),
      };
    }
    if (proxy['hop-interval'] != null && proxy['hop-interval'] !== '') {
      const hop = parseHopInterval(proxy['hop-interval']);
      if (hop.error) return { skipped: `${tag}: ${hop.error}` };
      out.hop_interval = hop.hop_interval;
      if (hop.hop_interval_max) out.hop_interval_max = hop.hop_interval_max;
    }
    if (proxy.udp === false) out.network = 'tcp';
    return finish(out);
  }

  if (type === 'tuic') {
    const tlsRes = buildTls(proxy, { forceEnabled: true });
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      ...base,
      type: 'tuic',
      uuid: String(proxy.uuid),
      password: String(proxy.password ?? ''),
      tls: tlsRes.tls,
    };
    if (proxy['congestion-controller'] != null && proxy['congestion-controller'] !== '') {
      const cc = String(proxy['congestion-controller']).toLowerCase();
      if (!TUIC_CONGESTION_CONTROLS.has(cc)) {
        return { skipped: `${tag}: unsupported TUIC congestion-controller "${proxy['congestion-controller']}"` };
      }
      out.congestion_control = cc;
    }
    if (proxy['udp-relay-mode'] != null && proxy['udp-relay-mode'] !== '') {
      const mode = String(proxy['udp-relay-mode']).toLowerCase();
      if (!TUIC_UDP_RELAY_MODES.has(mode)) {
        return { skipped: `${tag}: unsupported TUIC udp-relay-mode "${proxy['udp-relay-mode']}"` };
      }
      out.udp_relay_mode = mode;
    }
    if (proxy['reduce-rtt'] === true) out.zero_rtt_handshake = true;
    const heartbeat = parseDuration(proxy['heartbeat-interval'], 'ms');
    if (heartbeat.error) return { skipped: `${tag}: ${heartbeat.error}` };
    if (heartbeat.value) out.heartbeat = heartbeat.value;
    if (proxy.udp === false) out.network = 'tcp';
    return finish(out);
  }

  if (type === 'anytls') {
    const tlsRes = buildTls(proxy, { forceEnabled: true });
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      ...base,
      type: 'anytls',
      password: String(proxy.password ?? ''),
      tls: tlsRes.tls,
    };
    const checkInterval = parseDuration(proxy['idle-session-check-interval'], 's');
    if (checkInterval.error) return { skipped: `${tag}: ${checkInterval.error}` };
    if (checkInterval.value) out.idle_session_check_interval = checkInterval.value;
    const timeout = parseDuration(proxy['idle-session-timeout'], 's');
    if (timeout.error) return { skipped: `${tag}: ${timeout.error}` };
    if (timeout.value) out.idle_session_timeout = timeout.value;
    const minIdle = parsePositiveIntOption(proxy['min-idle-session'], 'min-idle-session', { allowZero: true });
    if (minIdle.error) return { skipped: `${tag}: ${minIdle.error}` };
    if (minIdle.value > 0) out.min_idle_session = minIdle.value;
    return finish(out);
  }

  if (type === 'hysteria') {
    const portsRes = resolveMultiPorts(proxy);
    if (portsRes.error) return { skipped: `${tag}: invalid Hysteria ${portsRes.error}` };
    const up = parseBandwidthMbps(proxy.up);
    const down = parseBandwidthMbps(proxy.down);
    if (!up || !down) return { skipped: `${tag}: Hysteria requires valid up and down bandwidth` };
    const tlsRes = buildTls(proxy, { forceEnabled: true });
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      tag,
      type: 'hysteria',
      server: String(proxy.server),
      ...(portsRes.serverPorts ? { server_ports: portsRes.serverPorts } : { server_port: Number(proxy.port) }),
      up_mbps: up,
      down_mbps: down,
      tls: tlsRes.tls,
    };
    if (proxy.obfs) out.obfs = String(proxy.obfs);
    if (proxy['auth-str'] || proxy.auth_str) out.auth_str = String(proxy['auth-str'] || proxy.auth_str);
    if (proxy.udp === false) out.network = 'tcp';
    return finish(out);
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
    return finish(out);
  }

  if (type === 'http') {
    const tlsRes = buildTls(proxy);
    if (tlsRes.error) return { skipped: `${tag}: ${tlsRes.error}` };
    const out = {
      ...base,
      type: 'http',
      ...(proxy.username ? { username: String(proxy.username) } : {}),
      ...(proxy.password ? { password: String(proxy.password) } : {}),
    };
    if (tlsRes.tls) out.tls = tlsRes.tls;
    return finish(out);
  }

  if (type === 'wireguard') {
    const privateKey = String(proxy['private-key'] ?? proxy.privateKey ?? proxy.private_key ?? '').trim();
    const publicKey = String(proxy['public-key'] ?? proxy.publicKey ?? proxy.public_key ?? '').trim();
    const privBuf = Buffer.from(privateKey, 'base64');
    const pubBuf = Buffer.from(publicKey, 'base64');
    if (!privateKey || privBuf.length !== 32 || privBuf.toString('base64') !== privateKey) {
      return { skipped: `${tag}: invalid WireGuard private-key` };
    }
    if (!publicKey || pubBuf.length !== 32 || pubBuf.toString('base64') !== publicKey) {
      return { skipped: `${tag}: invalid WireGuard public-key` };
    }
    const parseCidrAddr = (raw, version, defaultPrefix) => {
      const slash = raw.indexOf('/');
      const bare = slash === -1 ? raw : raw.slice(0, slash);
      if (net.isIP(bare) !== version) return null;
      if (slash !== -1) {
        const prefixText = raw.slice(slash + 1);
        if (!/^\d+$/.test(prefixText)) return null;
        const prefix = Number(prefixText);
        if (prefix < 0 || prefix > defaultPrefix) return null;
      }
      return `${bare}/${defaultPrefix}`;
    };
    const rawIp = String(proxy.ip || '').trim();
    const ipv4Addr = parseCidrAddr(rawIp, 4, 32);
    if (!ipv4Addr) {
      return { skipped: `${tag}: invalid WireGuard ip` };
    }
    const address = [ipv4Addr];
    const rawIpv6 = proxy.ipv6 !== undefined && proxy.ipv6 !== null ? String(proxy.ipv6).trim() : '';
    if (rawIpv6) {
      const ipv6Addr = parseCidrAddr(rawIpv6, 6, 128);
      if (!ipv6Addr) {
        return { skipped: `${tag}: invalid WireGuard ipv6` };
      }
      address.push(ipv6Addr);
    }
    const mtu = proxy.mtu === undefined || proxy.mtu === null || proxy.mtu === '' ? 1280 : Number(proxy.mtu);
    if (!Number.isInteger(mtu) || mtu < 576 || mtu > 1500) {
      return { skipped: `${tag}: invalid WireGuard mtu` };
    }
    let reserved;
    if (proxy.reserved !== undefined && proxy.reserved !== null && proxy.reserved !== '') {
      if (Array.isArray(proxy.reserved)) {
        if (proxy.reserved.length !== 3 || proxy.reserved.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
          return { skipped: `${tag}: invalid WireGuard reserved` };
        }
        reserved = [...proxy.reserved];
      } else if (typeof proxy.reserved === 'string') {
        const resBuf = Buffer.from(proxy.reserved.trim(), 'base64');
        if (resBuf.length !== 3 || resBuf.toString('base64') !== proxy.reserved.trim()) {
          return { skipped: `${tag}: invalid WireGuard reserved` };
        }
        reserved = [resBuf[0], resBuf[1], resBuf[2]];
      } else {
        return { skipped: `${tag}: invalid WireGuard reserved` };
      }
    }
    const endpoint = {
      type: 'wireguard',
      tag,
      mtu,
      address,
      private_key: privateKey,
      peers: [
        {
          address: String(proxy.server),
          port: Number(proxy.port),
          public_key: publicKey,
          allowed_ips: rawIpv6 ? ['0.0.0.0/0', '::/0'] : ['0.0.0.0/0'],
          ...(reserved ? { reserved } : {}),
        },
      ],
      ...(proxy['dialer-proxy'] ? { detour: String(proxy['dialer-proxy']) } : {}),
    };
    const strategy = IP_STRATEGY_MAP[proxy['ip-version']];
    if (strategy) {
      endpoint.domain_resolver = { server: 'dns_cn', strategy };
      if (strategy === 'prefer_ipv4' || strategy === 'prefer_ipv6') {
        endpoint.fallback_delay = '150ms';
      }
    }
    return { endpoint };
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
  const endpoints = [];
  const skipped = [];
  const failures = [];
  for (const [index, proxy] of rawProxies.entries()) {
    const result = convertClashProxy(proxy);
    if (result.outbound) {
      // TLS defaults (in particular the certificate name) belong to the original endpoint.
      result.outbound.server = rewritten[index].server;
      outbounds.push(result.outbound);
    } else if (result.endpoint) {
      result.endpoint.peers[0].address = rewritten[index].server;
      endpoints.push(result.endpoint);
    } else if (result.skipped) {
      skipped.push(result.skipped);
      failures.push({ index, reason: result.skipped, node: rawProxies[index] });
    }
  }

  if (!outbounds.length && !endpoints.length && !allowEmpty) {
    throw new Error('Clash 订阅中未找到可转换为 sing-box 的代理节点');
  }

  return { outbounds, endpoints, skipped, failures };
}

module.exports = {
  SS_METHODS,
  convertClashProxy,
  convertClashSubscription,
  isClashProxy,
  parseBandwidthMbps,
  parseHysteria2Ports,
};
