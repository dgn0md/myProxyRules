'use strict';

const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const platform = `${process.platform}-${process.arch}`;
const modules = path.join(root, 'node_modules', '.platform', platform, 'node_modules');
const npmToolchain = path.join(root, '.local', 'toolchain');
const inside = (dir, file) => file === dir || file.startsWith(dir + path.sep);
const lookup = Module._resolveLookupPaths;

Module._resolveLookupPaths = function (request, parent) {
  const paths = lookup.call(this, request, parent);
  if (
    !paths ||
    !parent?.filename ||
    !inside(root, parent.filename) ||
    inside(npmToolchain, parent.filename) ||
    request.startsWith('.') ||
    path.isAbsolute(request)
  ) {
    return paths;
  }
  return [...paths.filter((entry) => inside(modules, entry)), modules];
};
