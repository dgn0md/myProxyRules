'use strict';

const { loadScript } = require('./lib/loader');
const { Harness } = require('./lib/harness');
const fixtures = require('./lib/fixtures');
const { runUnitTests } = require('./suites/unit');
const { runIntegrationTests } = require('./suites/integration');
const { runES2026Checks } = require('./lib/es2026-check');
const { runQuickJSChecks } = require('./lib/quickjs-check');
const { SCRIPT_FILES } = require('./lib/scripts');

// 运行范围筛选：--node / --es2026 / --quickjs；不传参数则全部运行
const ARGS = new Set(process.argv.slice(2));
const runAll = !ARGS.has('--node') && !ARGS.has('--es2026') && !ARGS.has('--quickjs');
const shouldRunNode = runAll || ARGS.has('--node');
const shouldRunES2026 = runAll || ARGS.has('--es2026');
const shouldRunQuickJS = runAll || ARGS.has('--quickjs');

/** 打印一份覆写结果概览，便于快速确认输出规模 */
function printDemo(api, label) {
  try {
    const out = api.main(fixtures.typicalSubscription());
    const groups = out['proxy-groups'];
    const regionNames = new Set(api.regionDefinitions.map((r) => r.name));
    const regionSelect = groups.filter((g) => g.type === 'select' && regionNames.has(g.name)).map((g) => g.name);
    const other = groups.some((g) => g.name === 'Other') ? ['Other'] : [];
    console.log(`\n  ── 覆写结果概览 (${label}) ──`);
    console.log(`     代理节点: ${out.proxies.length}`);
    console.log(`     策略组:   ${groups.length}`);
    console.log(`     规则:     ${out.rules.length}`);
    console.log(`     规则集:   ${Object.keys(out['rule-providers']).length}`);
    console.log(`     生成地区组: ${[...regionSelect, ...other].join(' / ')}`);
  } catch (err) {
    console.log(`\n  ── 覆写结果概览失败 (${label}): ${err.message}`);
  }
}

async function main() {
  console.log('myProxyRules 覆写脚本测试');
  console.log('='.repeat(64));
  let totalPassed = 0;
  let totalFailed = 0;

  // Node 单元 + 集成测试
  if (shouldRunNode) {
    for (const file of SCRIPT_FILES) {
      const label = file.split('/').at(-1);
      console.log(`\n${'='.repeat(64)}`);
      console.log(`  测试对象: ${label}  (${file})`);
      console.log(`${'='.repeat(64)}`);

      const api = loadScript(file);
      // 节点兼容回归验证节点识别与整理行为；严格默认与 Apple 新行为由 tests/ 独立覆盖。
      api.ruleOptionsEnable['Strict DNS Check'] = false;
      api.ruleOptionsEnable['Apple Intelligence'] = false;
      api.ruleOptionsEnable['Apple Services'] = false;
      const h = new Harness(label);

      runUnitTests(h, api);
      runIntegrationTests(h, api, fixtures, loadScript, file);
      printDemo(api, label);

      const s = h.summary();
      totalPassed += s.passed;
      totalFailed += s.failed;
    }
  }

  // espree 检查语法基线，QuickJS 验证内置 API 与实际执行。
  if (shouldRunES2026) {
    const hES2026 = new Harness('ES2026 兼容性检查');
    runES2026Checks({ harness: hES2026 });
    const se = hES2026.summary();
    totalPassed += se.passed;
    totalFailed += se.failed;
  }

  // 对比两个引擎的完整配置，包括 DNS policy 与路由顺序。
  if (shouldRunQuickJS) {
    const hQuickJS = new Harness('QuickJS 引擎验证');
    await runQuickJSChecks({ harness: hQuickJS, fixtures });
    const sq = hQuickJS.summary();
    totalPassed += sq.passed;
    totalFailed += sq.failed;
  }

  console.log(`\n${'='.repeat(64)}`);
  console.log(`  总计: 通过 ${totalPassed} 项，失败 ${totalFailed} 项`);
  console.log(`${'='.repeat(64)}`);

  if (totalFailed > 0) {
    console.log('\n有失败用例，请查看上方 ✗ 标记的详细信息。');
  } else {
    console.log('\n全部测试通过 ✅');
  }

  process.exit(totalFailed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(`\n测试运行异常: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
