'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { ruleInventory } = require('./rule-inventory');
const { ensureSingBox } = require('./singbox-bin');
const { cleanStaleLocal, reportCleanup } = require('./clean-stale-local');
const platformPaths = require('./platform-paths');

const ROOT = path.resolve(__dirname, '..');
const NODE_VERSION = fs.readFileSync(path.join(ROOT, '.node-version'), 'utf8').trim();
const NPM_VERSION = fs.readFileSync(path.join(ROOT, '.npm-version'), 'utf8').trim();
const MIHOMO_LOCK = JSON.parse(fs.readFileSync(path.join(__dirname, 'mihomo.lock.json'), 'utf8'));
const LOCAL = path.join(ROOT, '.local');
const TOOLCHAIN = path.join(LOCAL, 'toolchain');
const RULES_DIR = platformPaths.rules;
const REPO_RULES_PREFIX = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';
const PLATFORM = `${process.platform}-${process.arch}`;
const NODE_DIR = path.join(
  TOOLCHAIN,
  'node-v' + NODE_VERSION + '-' + (process.platform === 'win32' ? `win-${process.arch}` : PLATFORM),
);
const EXPECTED_NODE =
  process.platform === 'win32' ? path.join(NODE_DIR, 'node.exe') : path.join(NODE_DIR, 'bin', 'node');
const NATIVE_DIR = path.join(LOCAL, 'native', 'mihomo', 'v' + MIHOMO_LOCK.version, PLATFORM);
const MIHOMO_BIN = path.join(NATIVE_DIR, process.platform === 'win32' ? 'mihomo.exe' : 'mihomo');
const ARCHIVE_DIR = platformPaths.downloads;
const SPEC = MIHOMO_LOCK.platforms[PLATFORM];

function fail(message) {
  throw new Error(message);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function pathsEqual(a, b) {
  const realA = fs.existsSync(a) ? fs.realpathSync(a) : path.resolve(a);
  const realB = fs.existsSync(b) ? fs.realpathSync(b) : path.resolve(b);
  return process.platform === 'win32' || process.platform === 'darwin'
    ? realA.toLowerCase() === realB.toLowerCase()
    : realA === realB;
}

function assertLocalToolchain() {
  if (process.env.MYPROXY_LOCAL_RUNTIME !== '1') {
    fail('请通过 ./tools/npmw 运行项目命令，避免调用系统 Node/npm。');
  }
  if (process.version !== 'v' + NODE_VERSION) {
    fail('Node 版本不匹配：项目固定 v' + NODE_VERSION + '，当前为 ' + process.version + '。');
  }
  if (!pathsEqual(process.execPath, EXPECTED_NODE)) {
    fail('当前 Node 不在项目隔离区：' + process.execPath);
  }
  const userAgent = process.env.npm_config_user_agent || '';
  const npmMatch = /^npm\/([^ ]+)/.exec(userAgent);
  if (npmMatch && npmMatch[1] !== NPM_VERSION) {
    fail('npm 版本不匹配：项目固定 ' + NPM_VERSION + '，当前为 ' + npmMatch[1] + '。');
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (pkg.engines?.node !== NODE_VERSION || pkg.engines?.npm !== NPM_VERSION) {
    fail('package.json 与本地工具链版本文件不一致。');
  }
}

function hasPinnedVersion() {
  if (!fs.existsSync(MIHOMO_BIN)) return false;
  const result = spawnSync(MIHOMO_BIN, ['-v'], { encoding: 'utf8', timeout: 10000 });
  return result.status === 0 && ((result.stdout || '') + (result.stderr || '')).includes('v' + MIHOMO_LOCK.version);
}

function archiveBinary(compressed, archivePath) {
  if (sha256(compressed) !== SPEC.sha256) fail('Mihomo 归档 SHA-256 不匹配。');
  if (!SPEC.archive.endsWith('.zip')) return gunzipSync(compressed);
  const tmp = platformPaths.temp;
  fs.mkdirSync(tmp, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmp, 'mihomo-extract-'));
  try {
    const member = 'mihomo-windows-amd64-compatible.exe';
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const result = spawnSync(tar, ['-xf', archivePath, '-C', dir, member], { encoding: 'utf8', timeout: 30000 });
    if (result.status !== 0) fail('解压 Mihomo 归档失败：' + (result.stderr || result.error || result.status));
    return fs.readFileSync(path.join(dir, member));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeBinary(binary) {
  fs.mkdirSync(NATIVE_DIR, { recursive: true });
  const temp = `${MIHOMO_BIN}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(temp, 'wx', 0o755);
  try {
    fs.writeFileSync(fd, binary);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(temp, 0o755);
    fs.renameSync(temp, MIHOMO_BIN);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  if (!hasPinnedVersion()) fail('Mihomo v' + MIHOMO_LOCK.version + ' 二进制校验失败。');
}

async function ensureMihomo() {
  if (!SPEC) fail('项目本地原生校验暂不支持 ' + PLATFORM + '。');
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  const archivePath = path.join(ARCHIVE_DIR, SPEC.archive);
  let compressed;
  let extracted;
  if (fs.existsSync(archivePath)) {
    compressed = fs.readFileSync(archivePath);
    if (sha256(compressed) !== SPEC.sha256) fail('本地 Mihomo 归档 SHA-256 不匹配。');
    extracted = archiveBinary(compressed, archivePath);
  }
  // A version string alone does not establish that the executable came from the locked archive.
  if (
    extracted &&
    fs.existsSync(MIHOMO_BIN) &&
    sha256(fs.readFileSync(MIHOMO_BIN)) === sha256(extracted) &&
    hasPinnedVersion()
  ) {
    console.log('复用摘要已校验的本地 Mihomo v' + MIHOMO_LOCK.version);
    return;
  }
  if (!compressed) {
    const url = MIHOMO_LOCK.release + '/' + SPEC.archive;
    console.log('下载并校验项目固定的 Mihomo v' + MIHOMO_LOCK.version + '...');
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) fail('Mihomo 下载失败：HTTP ' + response.status);
    const maxBytes = 128 * 1024 * 1024;
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > maxBytes) fail('Mihomo 归档超出体积上限（128 MB）');
      chunks.push(chunk);
    }
    compressed = Buffer.concat(chunks, total);
    if (sha256(compressed) !== SPEC.sha256) fail('Mihomo 归档 SHA-256 不匹配。');
    const tmpArchive = `${archivePath}.${process.pid}.${Date.now()}.part`;
    const fd = fs.openSync(tmpArchive, 'wx', 0o644);
    try {
      fs.writeFileSync(fd, compressed);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmpArchive, archivePath);
    } finally {
      fs.rmSync(tmpArchive, { force: true });
    }
    extracted = archiveBinary(compressed, archivePath);
  }
  writeBinary(extracted);
}

function expectedRuleFiles() {
  return [...ruleInventory()]
    .filter((entry) => entry[1].type !== 'inline')
    .map(([name, spec]) => ({
      name,
      url: spec.url,
      file: path.join(RULES_DIR, name + path.extname(spec.path)),
    }));
}

function rulesAreComplete() {
  const manifestPath = path.join(RULES_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return false;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return false;
  }
  const recorded = new Map((manifest.providers || []).map((entry) => [entry.name, entry]));
  const files = expectedRuleFiles();
  const { resolveRepoRulePath, validateRule } = require('./download-rules');
  return (
    files.length > 0 &&
    files.every((entry) => {
      if (!fs.existsSync(entry.file)) return false;
      const data = fs.readFileSync(entry.file);
      const dataSha = sha256(data);
      const item = recorded.get(entry.name);
      if (entry.url.startsWith(REPO_RULES_PREFIX)) {
        let repoRule;
        try {
          repoRule = resolveRepoRulePath(entry.url, entry.name);
        } catch {
          return false;
        }
        if (dataSha !== sha256(fs.readFileSync(repoRule))) return false;
      }
      return data.length > 16 && item?.url === entry.url && item?.bytes === data.length && item?.sha256 === dataSha;
    })
  );
}

function runNodeScript(script, args) {
  const result = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    fail(script + ' 失败，退出码 ' + (result.status ?? result.error?.message ?? 'unknown'));
  }
}

function syncRepoRuleSnapshots() {
  const manifestPath = path.join(RULES_DIR, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return false;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return false;
  }
  const recorded = new Map((manifest.providers || []).map((entry) => [entry.name, entry]));
  const files = expectedRuleFiles();
  const repoFiles = [];
  for (const entry of files) {
    if (entry.url.startsWith(REPO_RULES_PREFIX)) {
      repoFiles.push(entry);
      continue;
    }
    if (!fs.existsSync(entry.file)) return false;
    const data = fs.readFileSync(entry.file);
    const item = recorded.get(entry.name);
    if (data.length <= 16 || item?.url !== entry.url || item?.bytes !== data.length || item?.sha256 !== sha256(data)) {
      return false;
    }
  }
  const { resolveRepoRulePath, validateRule } = require('./download-rules');
  const inv = ruleInventory();
  const activeNames = new Set(files.map((entry) => entry.name));
  for (const existingName of [...recorded.keys()]) {
    if (!activeNames.has(existingName)) recorded.delete(existingName);
  }
  for (const entry of repoFiles) {
    let repoRule;
    try {
      repoRule = resolveRepoRulePath(entry.url, entry.name);
    } catch {
      return false;
    }
    const bytes = fs.readFileSync(repoRule);
    const spec = inv.get(entry.name);
    if (!spec) return false;
    validateRule(entry.name, spec, bytes);
    const digest = sha256(bytes);
    fs.writeFileSync(entry.file, bytes);
    recorded.set(entry.name, {
      name: entry.name,
      url: entry.url,
      ...(spec.format && spec.format !== 'mrs' ? { format: spec.format } : {}),
      behavior: spec.behavior || 'classical',
      bytes: bytes.length,
      sha256: digest,
    });
  }
  const nextProviders = [...recorded.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ checkedAt: new Date().toISOString(), providers: nextProviders }, null, 2) + '\n',
  );
  return true;
}

async function ensureRules(refresh) {
  if (!refresh && rulesAreComplete()) {
    console.log('复用已校验的本地规则快照：' + RULES_DIR);
    return;
  }
  if (!refresh && syncRepoRuleSnapshots() && rulesAreComplete()) {
    console.log('已同步仓库自维护规则并复用其余本地规则快照：' + RULES_DIR);
    return;
  }
  runNodeScript('tools/download-rules.js', [RULES_DIR]);
  if (!rulesAreComplete()) fail('本地规则快照校验失败。');
}

async function main() {
  const args = process.argv.slice(2);
  const diagnose = args[0] === '--diagnose';
  if (diagnose && !args.slice(1).some((value) => value === '--probe-domain' || value === '--probe-ip'))
    fail('诊断需要 --probe-domain 域名 或 --probe-ip 地址');
  const flags = new Set(diagnose ? [] : args);
  for (const flag of flags) {
    if (flag !== '--check' && flag !== '--refresh-rules') fail('未知参数：' + flag);
  }
  assertLocalToolchain();
  fs.mkdirSync(LOCAL, { recursive: true });
  await ensureMihomo();
  const singBoxBin = await ensureSingBox();
  await ensureRules(flags.has('--refresh-rules'));
  if (diagnose || flags.has('--check')) {
    const probeArgs = diagnose ? args.slice(1) : [];
    runNodeScript('tools/native-check.js', [MIHOMO_BIN, RULES_DIR, ...probeArgs]);
    if (flags.has('--check')) {
      runNodeScript('tools/singbox-native-check.js', [singBoxBin]);
      reportCleanup(cleanStaleLocal());
    }
  } else {
    reportCleanup(cleanStaleLocal());
    console.log('项目本地 Mihomo、sing-box 与规则快照已就绪。');
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
