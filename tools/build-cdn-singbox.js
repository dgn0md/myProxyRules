'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildSingboxTemplate } = require('./build-singbox');

const ROOT = path.resolve(__dirname, '..');
const CDN_TEMPLATE = path.join(ROOT, 'Config/singboxTemplate.cdn.json');
function cli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new Error('用法：node tools/build-cdn-singbox.js [--check]');
  }
  const check = args[0] === '--check';
  const templateText = JSON.stringify(buildSingboxTemplate({ cdn: true }), null, 2) + '\n';

  if (check) {
    if (!fs.existsSync(CDN_TEMPLATE) || fs.readFileSync(CDN_TEMPLATE, 'utf8') !== templateText) {
      throw new Error('CDN sing-box 模板已过期，请运行 ./tools/npmw run build');
    }
    console.log(`Verified ${path.basename(CDN_TEMPLATE)}`);
  } else {
    fs.writeFileSync(CDN_TEMPLATE, templateText, { mode: 0o600 });
    console.log(`Generated ${CDN_TEMPLATE}`);
  }
}

if (require.main === module) {
  try {
    cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
