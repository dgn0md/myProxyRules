'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = fs.realpathSync(path.resolve(__dirname, '..'));

const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32';

function normalizeForCompare(target) {
  return CASE_INSENSITIVE_FS ? target.toLowerCase() : target;
}

function inside(root, file) {
  const relative = path.relative(normalizeForCompare(root), normalizeForCompare(file));
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// Resolve the existing parent even when the requested output includes new directories.
function realDirectory(directory) {
  try {
    return fs.realpathSync(directory);
  } catch (error) {
    if (error.code !== 'ENOENT' || path.dirname(directory) === directory) throw error;
    return path.join(realDirectory(path.dirname(directory)), path.basename(directory));
  }
}

function sameStatIdentity(a, b) {
  return Boolean(a && b && a.dev === b.dev && a.ino === b.ino);
}

function insideByInode(root, target) {
  const rootStat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (!rootStat) return false;
  let current = path.resolve(target);
  while (true) {
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (sameStatIdentity(stat, rootStat)) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function privateOutputPath(output) {
  const normalizedOutput = path.resolve(output);
  const resolved = path.join(realDirectory(path.dirname(normalizedOutput)), path.basename(normalizedOutput));
  const local = path.join(ROOT, '.local');
  const inRootOutput = inside(ROOT, normalizedOutput) || insideByInode(ROOT, normalizedOutput);
  const inLocalOutput = inside(local, normalizedOutput) || insideByInode(local, normalizedOutput);
  const inRootResolved = inside(ROOT, resolved) || insideByInode(ROOT, resolved);
  const inLocalResolved = inside(local, resolved) || insideByInode(local, resolved);
  if (
    (inRootOutput && (!inLocalOutput || !inLocalResolved)) ||
    (inRootResolved && !inLocalResolved) ||
    fs.lstatSync(resolved, { throwIfNoEntry: false })?.isSymbolicLink()
  ) {
    throw new Error('订阅、真实节点或私有 URL 只能输出到仓库内 .local/，或显式指定仓库外路径');
  }
  return resolved;
}

function writePrivateOutput(output, text) {
  // Replace the directory entry atomically. Existing permissions and hard links
  // must not expose a fresh configuration or leave a partially written file.
  const temporary = path.join(path.dirname(output), `.myproxy-${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

module.exports = { privateOutputPath, writePrivateOutput };
