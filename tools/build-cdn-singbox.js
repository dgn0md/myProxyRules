'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildSingboxTemplate } = require('./build-singbox');

const ROOT = path.resolve(__dirname, '..');
const CDN_TEMPLATE = path.join(ROOT, 'Config/singboxTemplate.cdn.json');
const RAW_SCRIPT = path.join(ROOT, 'Script/substoreSingbox.js');
const CDN_SCRIPT = path.join(ROOT, 'Script/substoreSingbox.cdn.js');

function buildCdnSubstoreScript(source) {
  const banner = '// CDN 镜像副本：与 Script/substoreSingbox.js 功能完全一致。\n';
  return source.startsWith(banner) ? source : banner + source;
}

function cli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new Error('用法：node tools/build-cdn-singbox.js [--check]');
  }
  const check = args[0] === '--check';
  const templateText = JSON.stringify(buildSingboxTemplate({ cdn: true }), null, 2) + '\n';
  const scriptText = buildCdnSubstoreScript(fs.readFileSync(RAW_SCRIPT, 'utf8'));

  if (check) {
    if (!fs.existsSync(CDN_TEMPLATE) || fs.readFileSync(CDN_TEMPLATE, 'utf8') !== templateText) {
      throw new Error('CDN sing-box 模板已过期，请运行 ./tools/npmw run build');
    }
    if (!fs.existsSync(CDN_SCRIPT) || fs.readFileSync(CDN_SCRIPT, 'utf8') !== scriptText) {
      throw new Error('CDN Sub-Store 脚本已过期，请运行 ./tools/npmw run build');
    }
    console.log(`Verified ${path.basename(CDN_TEMPLATE)} and ${path.basename(CDN_SCRIPT)}`);
  } else {
    fs.writeFileSync(CDN_TEMPLATE, templateText, { mode: 0o600 });
    fs.writeFileSync(CDN_SCRIPT, scriptText);
    console.log(`Generated ${CDN_TEMPLATE} and ${CDN_SCRIPT}`);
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

module.exports = { buildCdnSubstoreScript };
