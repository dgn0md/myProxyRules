'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const platformPaths = require('./platform-paths');

const ROOT = path.resolve(__dirname, '..');
const LOCK_PATH = path.join(__dirname, 'sing-box.lock.json');
const LOCAL = path.join(ROOT, '.local');
const ARCHIVE_DIR = platformPaths.downloads;

function loadLock() {
  return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function singBoxPaths(lock = loadLock()) {
  const platform = `${process.platform}-${process.arch}`;
  const spec = lock.platforms[platform];
  const nativeDir = path.join(LOCAL, 'native', 'sing-box', `v${lock.version}`, platform);
  return {
    lock,
    platform,
    spec,
    nativeDir,
    binPath: path.join(nativeDir, process.platform === 'win32' ? 'sing-box.exe' : 'sing-box'),
  };
}

function hasPinnedVersion(binPath, version) {
  if (!fs.existsSync(binPath)) return false;
  const result = spawnSync(binPath, ['version'], { encoding: 'utf8', timeout: 10000 });
  if (result.status !== 0) return false;
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^0-9.])${escaped}(?:$|[^0-9.])`).test((result.stdout || '') + (result.stderr || ''));
}

function extractBinaryFromArchive(archivePath, archiveName) {
  const tmpBase = platformPaths.temp;
  fs.mkdirSync(tmpBase, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(tmpBase, 'sb-extract-'));
  try {
    const innerDir = archiveName.replace(/\.(tar\.gz|zip)$/, '');
    const member = `${innerDir}/${archiveName.endsWith('.zip') ? 'sing-box.exe' : 'sing-box'}`;
    const tar =
      process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    const result = spawnSync(tar, ['-xf', archivePath, '-C', tempDir, member], {
      encoding: 'utf8',
      timeout: 30000,
    });
    if (result.status !== 0) {
      throw new Error(`解压 sing-box 归档失败：${result.stderr || result.stdout || result.status}`);
    }
    return fs.readFileSync(path.join(tempDir, member));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function ensureSingBox() {
  const { lock, platform, spec, nativeDir, binPath } = singBoxPaths();
  if (!spec) throw new Error(`项目本地 sing-box 校验暂不支持 ${platform}。`);
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  const archivePath = path.join(ARCHIVE_DIR, spec.archive);

  let verifiedArchive = false;
  if (fs.existsSync(archivePath)) {
    const existingArchive = fs.readFileSync(archivePath);
    if (sha256(existingArchive) === spec.sha256) {
      verifiedArchive = true;
    } else throw new Error('本地 sing-box 归档 SHA-256 不匹配。');
  }

  if (!verifiedArchive) {
    const url = `${lock.release}/${spec.archive}`;
    console.log(`下载并校验项目固定的 sing-box v${lock.version}...`);
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`sing-box 下载失败：HTTP ${response.status}`);
    const maxBytes = 128 * 1024 * 1024;
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > maxBytes) throw new Error('sing-box 归档超出体积上限（128 MB）');
      chunks.push(chunk);
    }
    const archiveBytes = Buffer.concat(chunks, total);
    if (sha256(archiveBytes) !== spec.sha256) throw new Error('sing-box 归档 SHA-256 不匹配。');
    const tmpArchive = `${archivePath}.${process.pid}.${Date.now()}.part`;
    const fd = fs.openSync(tmpArchive, 'wx', 0o644);
    try {
      fs.writeFileSync(fd, archiveBytes);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmpArchive, archivePath);
    } finally {
      fs.rmSync(tmpArchive, { force: true });
    }
  }

  const expectedBinary = extractBinaryFromArchive(archivePath, spec.archive);
  const expectedBinSha = sha256(expectedBinary);

  if (
    fs.existsSync(binPath) &&
    sha256(fs.readFileSync(binPath)) === expectedBinSha &&
    hasPinnedVersion(binPath, lock.version)
  ) {
    return binPath;
  }

  fs.mkdirSync(nativeDir, { recursive: true });
  const tempBin = `${binPath}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tempBin, 'wx', 0o755);
  try {
    fs.writeFileSync(fd, expectedBinary);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.chmodSync(tempBin, 0o755);
    fs.renameSync(tempBin, binPath);
  } finally {
    fs.rmSync(tempBin, { force: true });
  }
  if (!hasPinnedVersion(binPath, lock.version)) {
    throw new Error(`sing-box v${lock.version} 二进制校验失败。`);
  }
  return binPath;
}

module.exports = { ensureSingBox, loadLock, sha256, singBoxPaths };
