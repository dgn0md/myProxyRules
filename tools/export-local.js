'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { privateOutputPath, writePrivateOutput } = require('./private-output');
const {
  DEFAULT_CACHE_DIR,
  DEFAULT_OUT_DIR,
  DEFAULT_PROFILE_PATH,
  ROOT,
  VALID_TARGET_IDS,
  loadLocalProfile,
  writeLocalProfileTemplate,
} = require('./local-profile');
const {
  EXPORT_TARGETS,
  FetchError,
  SubscriptionParseError,
  fetchSubscription,
  generateExportTarget,
  parseSubscription,
} = require('./workbench');

const TARGET_MAP = new Map(EXPORT_TARGETS.map((entry) => [entry.id, entry]));

function parseArgs(args) {
  const flags = {
    init: false,
    refresh: false,
    profile: DEFAULT_PROFILE_PATH,
    outputDir: DEFAULT_OUT_DIR,
    cacheDir: DEFAULT_CACHE_DIR,
    targets: [],
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--init') flags.init = true;
    else if (arg === '--refresh') flags.refresh = true;
    else if (arg === '--profile' && args[i + 1] && !args[i + 1].startsWith('--'))
      flags.profile = path.resolve(args[++i]);
    else if (arg === '--output-dir' && args[i + 1] && !args[i + 1].startsWith('--'))
      flags.outputDir = path.resolve(args[++i]);
    else if (arg === '--cache-dir' && args[i + 1] && !args[i + 1].startsWith('--'))
      flags.cacheDir = path.resolve(args[++i]);
    else if (arg === '--target' && args[i + 1] && !args[i + 1].startsWith('--')) {
      for (const id of args[++i].split(',')) {
        const trimmed = id.trim();
        if (trimmed) flags.targets.push(trimmed);
      }
    } else {
      throw new Error(`未知或缺少值的参数：${arg}`);
    }
  }
  return flags;
}

function cacheFileForUrl(cacheDir, url) {
  const digest = createHash('sha256').update(url).digest('hex');
  return privateOutputPath(path.join(cacheDir, `${digest}.yaml`));
}

async function resolveProfileSources(rawSources, { cacheDir, refresh, fetcher }) {
  const enabled = (rawSources || []).filter((source) => source && source.enabled !== false);
  if (!enabled.length) throw new Error('当前导出目标至少需要启用 1 个订阅来源');
  const resolved = [];
  const statuses = [];
  const MAX_LOCAL_SUB_BYTES = 10 * 1024 * 1024;
  for (const source of enabled) {
    const label = String(source.label || '未命名').slice(0, 80);
    let text;
    let parsed;
    if (source.kind === 'file') {
      if (!source.file) throw new Error(`订阅「${label}」缺少本地文件路径（file 字段）`);
      const filePath = path.isAbsolute(source.file) ? source.file : path.resolve(ROOT, source.file);
      let stat;
      try {
        stat = fs.lstatSync(filePath);
      } catch {
        throw new Error(`订阅「${label}」本地文件不存在或无法访问`);
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`订阅「${label}」本地路径必须是普通文件`);
      }
      if (stat.size > MAX_LOCAL_SUB_BYTES) {
        throw new Error(`订阅「${label}」本地文件超过 10 MB 上限`);
      }
      text = fs.readFileSync(filePath, 'utf8');
      statuses.push({ label, mode: 'file' });
    } else {
      const url = typeof source.url === 'string' ? source.url.trim() : '';
      if (!url) throw new Error(`订阅「${label}」缺少订阅地址（url 字段）`);
      const cacheFile = cacheFileForUrl(cacheDir, url);
      const cacheStat = !refresh ? fs.lstatSync(cacheFile, { throwIfNoEntry: false }) : null;
      if (!refresh && cacheStat) {
        if (cacheStat.isSymbolicLink() || !cacheStat.isFile()) {
          throw new Error(`订阅「${label}」缓存路径异常`);
        }
        if (cacheStat.size > MAX_LOCAL_SUB_BYTES) {
          throw new Error(`订阅「${label}」缓存文件超过 10 MB 上限`);
        }
        text = fs.readFileSync(cacheFile, 'utf8');
        statuses.push({ label, mode: 'cache' });
      } else {
        try {
          text = await fetcher(url);
        } catch (error) {
          if (error instanceof FetchError && error.safe) {
            throw new Error(`订阅「${label}」拉取失败：${error.message}`);
          }
          throw new Error(`订阅「${label}」拉取失败，请检查网络和地址`);
        }
        // Validate before replacing the cached snapshot so a bad response never poisons cache.
        try {
          parsed = parseSubscription(text);
        } catch (error) {
          if (error instanceof SubscriptionParseError && error.safe) {
            throw new Error(`订阅「${label}」${error.message}`);
          }
          throw new Error(`订阅「${label}」的 YAML 内容无效或过大`);
        }
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        writePrivateOutput(cacheFile, text);
        statuses.push({ label, mode: 'fetched' });
      }
    }
    if (!parsed) {
      try {
        parsed = parseSubscription(text);
      } catch (error) {
        if (error instanceof SubscriptionParseError && error.safe) {
          throw new Error(`订阅「${label}」${error.message}`);
        }
        throw new Error(`订阅「${label}」的 YAML 内容无效或过大`);
      }
    }
    resolved.push({ id: source.id, label, subscription: parsed });
  }
  return { resolved, statuses };
}

async function exportFromProfile({
  profilePath = DEFAULT_PROFILE_PATH,
  outputDir = DEFAULT_OUT_DIR,
  cacheDir = DEFAULT_CACHE_DIR,
  refresh = false,
  targets = null,
  fetcher = fetchSubscription,
} = {}) {
  const profile = loadLocalProfile(profilePath);
  if (!profile) {
    throw new Error('未找到本地预设，请先运行：./tools/npmw run export:local -- --init');
  }
  const selectedTargets = Array.isArray(targets) && targets.length ? targets : profile.targets;
  for (const id of selectedTargets) {
    if (!TARGET_MAP.has(id)) {
      throw new Error(`不支持的导出目标：${id}（可选：${VALID_TARGET_IDS.join(', ')}）`);
    }
  }

  const safeOutDir = privateOutputPath(path.resolve(outputDir));
  const safeCacheDir = privateOutputPath(path.resolve(cacheDir));
  const needsResolvedSources = selectedTargets.some((id) => TARGET_MAP.get(id)?.requiresSources);
  let resolvedSources = null;
  let sourceStatuses = [];
  if (needsResolvedSources) {
    const resolved = await resolveProfileSources(profile.sources, {
      cacheDir: safeCacheDir,
      refresh,
      fetcher,
    });
    resolvedSources = resolved.resolved;
    sourceStatuses = resolved.statuses;
  }

  fs.mkdirSync(safeOutDir, { recursive: true });
  const outputs = [];
  for (const targetId of selectedTargets) {
    const result = await generateExportTarget(
      {
        target: targetId,
        sources: profile.sources.filter((source) => source.enabled !== false),
        options: profile.options,
        groupDefaults: profile.groupDefaults,
        customProxies: profile.customProxies,
        chainRelayNodes: profile.chainRelayNodes,
        cdn: profile.cdn,
        mixedPort: profile.mixedPort,
        dnsCn: profile.dnsCn,
        dnsForeign: profile.dnsForeign,
        skipUnsupportedNodes: profile.skipUnsupportedNodes,
      },
      { fetcher, ...(resolvedSources ? { resolvedSources } : {}) },
    );
    const outFile = privateOutputPath(path.join(safeOutDir, result.filename));
    writePrivateOutput(outFile, result.text);
    outputs.push({
      target: result.target,
      filename: result.filename,
      skipped: result.skipped || [],
      warnings: result.warnings || [],
    });
  }
  return { outputs, sourceStatuses };
}

async function main(args = process.argv.slice(2)) {
  const flags = parseArgs(args);
  if (flags.init) {
    const result = writeLocalProfileTemplate(flags.profile);
    if (result.created) {
      console.log(`已创建本地预设模板：${path.relative(ROOT, flags.profile) || flags.profile}（仅本机使用，禁止提交）`);
    } else {
      console.log('本地预设已存在，未覆盖。');
    }
    return;
  }
  const { outputs, sourceStatuses } = await exportFromProfile({
    profilePath: flags.profile,
    outputDir: flags.outputDir,
    cacheDir: flags.cacheDir,
    refresh: flags.refresh,
    targets: flags.targets.length ? flags.targets : null,
  });
  for (const status of sourceStatuses) {
    const label = status.mode === 'cache' ? '复用缓存' : status.mode === 'fetched' ? '已刷新缓存' : '读取本地文件';
    console.log(`订阅「${status.label}」：${label}`);
  }
  for (const item of outputs) {
    const notes = [];
    if (item.skipped.length) notes.push(`跳过 ${item.skipped.length} 个不兼容节点`);
    if (item.warnings.length) notes.push(`回退 ${item.warnings.length} 项默认出口`);
    console.log(`已生成 ${item.filename}${notes.length ? `（${notes.join('，')}）` : ''}`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message || '本地批量导出失败');
    process.exitCode = 1;
  });
}

module.exports = {
  cacheFileForUrl,
  exportFromProfile,
  parseArgs,
  resolveProfileSources,
};
