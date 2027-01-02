'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const YAML = require('yaml');
const { privateOutputPath, writePrivateOutput } = require('./private-output');
const { normalizeChainRelayNodes, normalizeMixedPort } = require('./shared-utils');
const {
  DNS_CN_SERVERS,
  DNS_FOREIGN_SERVERS,
  DEFAULT_DNS_CN,
  DEFAULT_DNS_FOREIGN,
  normalizeDnsProviders,
} = require('./singbox-dns');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_PROFILE_PATH = path.join(ROOT, '.local', 'profile.yaml');
const DEFAULT_CACHE_DIR = path.join(ROOT, '.local', 'cache', 'subscriptions');
const DEFAULT_OUT_DIR = path.join(ROOT, '.local', 'out');
const VALID_TARGET_IDS = [
  'singbox-json',
  'mihomo-script',
  'concord-script',
  'mihomo-yaml',
  'mihomo-provider',
  'stash-stoverride',
];
const VALID_TARGET_SET = new Set(VALID_TARGET_IDS);
const MAX_PROFILE_BYTES = 2 * 1024 * 1024;
const MAX_ALIAS_COUNT = 2000;

const PROFILE_HEADER = [
  '# myProxyRules 本地私有预设（仅本机使用，.local/ 已被 .gitignore 忽略，禁止提交）',
  '# 用法：./tools/npmw run export:local（首次生成后默认复用缓存，加 --refresh 重新拉取订阅）',
  '# 也支持在本地工作台「生成与导出」页读取或保存到此文件。',
  '',
].join('\n');

function sampleProfileObject() {
  return {
    targets: [...VALID_TARGET_IDS],
    cdn: false,
    mixedPort: null,
    dnsCn: [...DEFAULT_DNS_CN],
    dnsForeign: [...DEFAULT_DNS_FOREIGN],
    skipUnsupportedNodes: true,
    sources: [
      {
        id: randomUUID(),
        label: '机场 A',
        kind: 'url',
        url: 'https://example.invalid/replace-with-your-subscription',
        enabled: true,
      },
    ],
    options: {
      'Chain Proxy': false,
    },
    groupDefaults: {},
    customProxies: [],
    chainRelayNodes: [],
  };
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeTargets(rawTargets, fallbackTarget) {
  const candidates = Array.isArray(rawTargets)
    ? rawTargets
    : typeof rawTargets === 'string' && rawTargets.trim()
      ? [rawTargets.trim()]
      : typeof fallbackTarget === 'string' && fallbackTarget.trim()
        ? [fallbackTarget.trim()]
        : [...VALID_TARGET_IDS];
  const result = [];
  for (const item of candidates) {
    const id = String(item || '').trim();
    if (!VALID_TARGET_SET.has(id)) throw new Error(`不支持的导出目标：${id}`);
    if (!result.includes(id)) result.push(id);
  }
  if (!result.length) throw new Error('至少需要选择一个导出目标');
  return result;
}

function normalizeSources(rawSources) {
  if (rawSources === undefined || rawSources === null) return [];
  if (!Array.isArray(rawSources) || rawSources.length > 64) {
    throw new Error('sources 必须是最多 64 项的数组');
  }
  return rawSources.map((entry, index) => {
    if (!isPlainObject(entry)) throw new Error(`订阅项 ${index + 1} 格式无效`);
    const kind = entry.kind === undefined ? 'url' : entry.kind;
    if (kind !== 'file' && kind !== 'url') {
      throw new Error(`订阅项 ${index + 1} 的 kind 必须为 url 或 file`);
    }
    const label = String(entry.label || `订阅 ${index + 1}`)
      .trim()
      .slice(0, 80);
    if (!label) throw new Error(`订阅项 ${index + 1} 缺少来源名称`);
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 80) : `source-${index + 1}`;
    const enabled = entry.enabled !== false;
    if (kind === 'file') {
      const file = typeof entry.file === 'string' && entry.file.trim() ? entry.file.trim() : '';
      return { id, label, kind, ...(file ? { file } : {}), enabled };
    }
    const url = typeof entry.url === 'string' ? entry.url.trim() : '';
    return { id, label, kind, url, enabled };
  });
}

function normalizeOptions(rawOptions) {
  if (rawOptions === undefined || rawOptions === null) return {};
  if (!isPlainObject(rawOptions)) throw new Error('options 必须是对象');
  const out = {};
  for (const [key, value] of Object.entries(rawOptions)) {
    if (typeof value !== 'boolean') throw new Error(`配置开关 ${key} 必须为布尔值`);
    out[key] = value;
  }
  return out;
}

function normalizeGroupDefaults(rawDefaults) {
  if (rawDefaults === undefined || rawDefaults === null) return {};
  if (!isPlainObject(rawDefaults)) throw new Error('groupDefaults 必须是对象');
  const out = {};
  for (const [key, value] of Object.entries(rawDefaults)) {
    if (typeof value !== 'string') throw new Error(`策略组默认值 ${key} 必须为字符串`);
    if (value.trim()) out[key] = value.trim();
  }
  return out;
}

function normalizeCustomProxies(raw) {
  if (raw.customProxies !== undefined && raw.customProxies !== null) {
    if (!Array.isArray(raw.customProxies)) throw new Error('customProxies 必须是节点数组');
    return raw.customProxies;
  }
  if (typeof raw.customNodes === 'string') {
    const trimmed = raw.customNodes.trim();
    if (!trimmed) return [];
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('自定义节点必须是有效的 JSON 数组');
    }
    if (!Array.isArray(parsed)) throw new Error('自定义节点必须是 JSON 数组');
    return parsed;
  }
  return [];
}

function normalizeProfile(input) {
  if (!isPlainObject(input)) throw new Error('预设内容必须是对象');
  const raw = isPlainObject(input['x-myProxyRules']) ? input['x-myProxyRules'] : input;
  const targets = normalizeTargets(raw.targets, raw.target);
  const cdn = raw.cdn === true || raw.cdn === 'cdn';
  const rawPort = raw.mixedPort === '' || raw.mixedPort === undefined ? null : raw.mixedPort;
  const mixedPort = rawPort === null ? null : normalizeMixedPort(rawPort);
  const dnsCn = normalizeDnsProviders(raw.dnsCn ?? DEFAULT_DNS_CN, DNS_CN_SERVERS, DEFAULT_DNS_CN, '国内 DoH');
  const dnsForeign = normalizeDnsProviders(
    raw.dnsForeign ?? DEFAULT_DNS_FOREIGN,
    DNS_FOREIGN_SERVERS,
    DEFAULT_DNS_FOREIGN,
    '海外 DoH',
  );
  if (raw.skipUnsupportedNodes !== undefined && typeof raw.skipUnsupportedNodes !== 'boolean') {
    throw new Error('skipUnsupportedNodes 必须为布尔值');
  }
  const skipUnsupportedNodes = raw.skipUnsupportedNodes !== undefined ? raw.skipUnsupportedNodes : true;
  const sources = normalizeSources(raw.sources);
  const options = normalizeOptions(raw.options);
  const groupDefaults = normalizeGroupDefaults(raw.groupDefaults);
  const customProxies = normalizeCustomProxies(raw);
  const chainRelayNodes = normalizeChainRelayNodes(raw.chainRelayNodes);
  return {
    targets,
    cdn,
    mixedPort,
    dnsCn,
    dnsForeign,
    skipUnsupportedNodes,
    sources,
    options,
    groupDefaults,
    customProxies,
    chainRelayNodes,
  };
}

function profileToWorkbenchState(profile) {
  return {
    sources: profile.sources.map((source) => ({
      id: source.id,
      label: source.label,
      kind: source.kind,
      ...(source.kind === 'file' ? { file: source.file || '' } : { url: source.url || '' }),
      enabled: source.enabled !== false,
    })),
    options: { ...profile.options },
    groupDefaults: { ...profile.groupDefaults },
    target: profile.targets[0] || 'singbox-json',
    targets: [...profile.targets],
    dnsCn: [...profile.dnsCn],
    dnsForeign: [...profile.dnsForeign],
    mixedPort: profile.mixedPort === null ? '' : String(profile.mixedPort),
    cdn: profile.cdn ? 'cdn' : 'raw',
    customNodes: profile.customProxies.length ? JSON.stringify(profile.customProxies, null, 2) : '',
    chainRelayNodes: Array.isArray(profile.chainRelayNodes) ? [...profile.chainRelayNodes] : [],
    skipUnsupportedNodes: profile.skipUnsupportedNodes !== false,
  };
}

function serializeProfileYaml(profile) {
  return `${PROFILE_HEADER}${YAML.stringify(profile, { indent: 2, lineWidth: 0 })}`;
}

function loadLocalProfile(profilePath = DEFAULT_PROFILE_PATH) {
  const resolved = privateOutputPath(path.resolve(profilePath));
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('本地预设必须是普通文件，拒绝读取链接或目录');
  }
  if (stat.size > MAX_PROFILE_BYTES) {
    throw new Error('本地预设文件过大（上限 2 MB）');
  }
  let rawText;
  try {
    rawText = fs.readFileSync(resolved, 'utf8');
  } catch {
    throw new Error('无法读取本地预设文件');
  }
  if (!rawText.trim()) {
    throw new Error('本地预设内容为空');
  }
  let parsed;
  try {
    parsed = YAML.parse(rawText, { maxAliasCount: MAX_ALIAS_COUNT, uniqueKeys: true });
  } catch {
    throw new Error('本地预设 YAML/JSON 语法无效，请检查格式');
  }
  return normalizeProfile(parsed);
}

function saveLocalProfile(rawProfile, profilePath = DEFAULT_PROFILE_PATH) {
  const profile = normalizeProfile(rawProfile);
  const yamlText = serializeProfileYaml(profile);
  if (Buffer.byteLength(yamlText, 'utf8') > MAX_PROFILE_BYTES) {
    throw new Error('本地预设内容过大（上限 2 MB）');
  }
  const resolved = privateOutputPath(path.resolve(profilePath));
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  writePrivateOutput(resolved, yamlText);
  return profile;
}

function writeLocalProfileTemplate(profilePath = DEFAULT_PROFILE_PATH) {
  const resolved = privateOutputPath(path.resolve(profilePath));
  if (fs.lstatSync(resolved, { throwIfNoEntry: false })) return { created: false, path: resolved };
  const sample = sampleProfileObject();
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  writePrivateOutput(resolved, serializeProfileYaml(sample));
  return { created: true, path: resolved, profile: sample };
}

module.exports = {
  DEFAULT_CACHE_DIR,
  DEFAULT_OUT_DIR,
  DEFAULT_PROFILE_PATH,
  ROOT,
  VALID_TARGET_IDS,
  loadLocalProfile,
  normalizeProfile,
  profileToWorkbenchState,
  sampleProfileObject,
  saveLocalProfile,
  serializeProfileYaml,
  writeLocalProfileTemplate,
};
