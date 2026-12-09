'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const { SCRIPT_FILES } = require('./scripts');

/** 尝试加载 espree；仅「未安装」时返回 null（调用方应优雅跳过） */
function tryLoadEspree() {
  try {
    return require('espree');
  } catch (e) {
    // 其他错误（包损坏、加载失败等）如实抛出，避免被误判为「未安装」而掩盖真实问题
    if (e && e.code === 'MODULE_NOT_FOUND') return null;
    throw e;
  }
}

/** 用 espree 固定语法版本。内置 API 与实际执行能力由 QuickJS 测试覆盖。 */
function runES2026Checks({ harness }) {
  const espree = tryLoadEspree();
  if (!espree) {
    harness.section('ES2026 兼容性检查（已跳过）');
    console.log('    ⚠ 未安装 espree 依赖，已跳过 ES2026 兼容性检查。');
    console.log('      如需启用：./tools/npmw ci');
    return;
  }

  harness.section('ES2026 兼容性检查');
  for (const file of SCRIPT_FILES) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    harness.test(`${file}：语法不超出 ES2026`, () => {
      try {
        espree.parse(source, { ecmaVersion: 2026, sourceType: 'script' });
      } catch (error) {
        harness.assert(false, `第 ${error.lineNumber} 行: ${error.message}`);
      }
    });
  }
}

module.exports = { runES2026Checks };
