'use strict';

const fs = require('node:fs');
const path = require('node:path');
const platformPaths = require('./platform-paths');

const root = fs.realpathSync(path.resolve(__dirname, '..'));
const local = path.join(root, '.local');
const tmpRoot = path.join(local, 'tmp');
const temp = path.join(tmpRoot, platformPaths.platform);
for (const directory of [local, tmpRoot, temp]) {
  const entry = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink()) throw new Error(`Refusing to clean linked directory: ${directory}`);
}
if (fs.existsSync(temp)) {
  const resolved = fs.realpathSync(temp);
  if (resolved !== temp || path.dirname(resolved) !== tmpRoot) throw new Error('Unsafe temporary directory');
  fs.rmSync(temp, { recursive: true, force: true });
}
