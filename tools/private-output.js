'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ROOT = fs.realpathSync(path.resolve(__dirname, '..'));

function inside(root, file) {
  const relative = path.relative(root, file);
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

function privateOutputPath(output) {
  const resolved = path.join(realDirectory(path.dirname(output)), path.basename(output));
  const local = path.join(ROOT, '.local');
  if (
    (inside(ROOT, output) && (!inside(local, output) || !inside(local, resolved))) ||
    (inside(ROOT, resolved) && !inside(local, resolved)) ||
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
