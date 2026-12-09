'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'Script/mihomoScript.js'), 'utf8');
const base = 'https://fastly.jsdelivr.net/gh/dgn0md/myProxyRules@main/Icons/svg/';
if (!script.includes(`const iconBaseUrl = '${base}';`)) throw new Error('Icon URL must reference this repository');
const references = new Set(Array.from(script.matchAll(/\$\{iconBaseUrl\}([^`]+\.svg)/g), ([, file]) => file));
if (!references.size) throw new Error('No icon references found');
for (const reference of references) {
  if (!/^(common|flag)\/[A-Za-z0-9_()+.-]+\.svg$/.test(reference)) throw new Error(`Invalid icon path: ${reference}`);
  const file = path.join(root, 'Icons/svg', reference);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`Missing referenced icon: ${reference}`);
}
console.log(`Verified ${references.size} referenced icons in this repository`);
