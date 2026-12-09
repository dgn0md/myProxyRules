'use strict';

/**
 * 临时修改 ruleOptionsEnable 的若干选项，执行完成后恢复，避免污染后续用例。
 * 单元测试与集成测试共用，避免同一实现维护两份。
 */
function withOptions(api, patch, run) {
  const options = api.ruleOptionsEnable;
  const saved = Object.fromEntries(Object.keys(patch).map((key) => [key, options[key]]));
  Object.assign(options, patch);
  try {
    return run();
  } finally {
    Object.assign(options, saved);
  }
}

module.exports = { withOptions };
