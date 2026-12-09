/**
 * 用真实 QuickJS 引擎验证 Script/mihomoScript.js 的兼容性。
 *
 * 覆盖两层验证：
 * 1. 语法解析 + 顶层执行（含所有正则字面量编译）
 * 2. 集成验证：在 QuickJS 上下文实际调用 main() 处理 typicalSubscription 配置，
 *    对比 Node.js 与 QuickJS 生成的完整配置及规则顺序。
 *
 * 由 Test/run-tests.js 调用（./tools/nodew Test/run-tests.js --quickjs，需要已安装 quickjs-emscripten）。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SCRIPT_FILES } = require('./scripts');
const { loadScript } = require('./loader');

const ROOT = path.resolve(__dirname, '..', '..');

/** 尝试加载 quickjs-emscripten；仅「未安装」时返回 null（调用方应优雅跳过） */
function tryLoadQuickJS() {
  try {
    return require('quickjs-emscripten');
  } catch (e) {
    // 其他错误（包损坏、加载失败等）如实抛出，避免被误判为「未安装」而掩盖真实问题
    if (e && e.code === 'MODULE_NOT_FOUND') return null;
    throw e;
  }
}

/** QuickJS 的返回值归上下文所有，转成宿主值后立即释放句柄。 */
function evaluate(context, source, file) {
  const result = context.evalCode(source, file);
  if (result.error) {
    try {
      throw new Error(String(context.dump(result.error)));
    } finally {
      result.error.dispose();
      result.value?.dispose();
    }
  }
  try {
    return context.dump(result.value);
  } finally {
    result.value.dispose();
  }
}

/**
 * QuickJS 引擎兼容性验证（异步：需等待 WASM 模块初始化）。
 * 覆盖：语法解析 + 顶层执行、实际调用 main() 并校验输出结构完整。
 * 未安装 quickjs-emscripten 时跳过（不记入通过/失败）。
 *
 * @param {object} opts { harness, fixtures }
 */
async function runQuickJSChecks({ harness, fixtures }) {
  const quickjs = tryLoadQuickJS();
  if (!quickjs) {
    harness.section('QuickJS 引擎兼容性验证（已跳过）');
    console.log('    ⚠ 未安装 quickjs-emscripten 依赖，已跳过 QuickJS 验证。');
    console.log('      如需启用：./tools/npmw ci');
    return;
  }

  const QuickJS = await quickjs.getQuickJS();

  for (const file of SCRIPT_FILES) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const subscription = fixtures.typicalSubscription();
    const input = JSON.stringify(JSON.stringify(subscription));
    const context = QuickJS.newContext();
    try {
      harness.section(`QuickJS · ${file}`);
      let loaded = false;
      harness.test('解析并执行脚本顶层代码', () => {
        evaluate(context, source, file);
        loaded = true;
      });
      if (!loaded) continue;
      harness.test('main() 输出与 Node.js 一致', () => {
        const actual = evaluate(context, `JSON.stringify(main(JSON.parse(${input})))`, file);
        const expected = JSON.stringify(loadScript(file).main(subscription));
        harness.assertDeep(JSON.parse(actual), JSON.parse(expected));
        harness.assert(actual === expected, '配置字段或 DNS policy 顺序不一致');
      });
    } finally {
      context.dispose();
    }
  }
}

module.exports = { runQuickJSChecks };
