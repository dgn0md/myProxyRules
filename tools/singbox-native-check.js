'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { load: loadMihomoApi } = require('./build');
const { ensureSingBox } = require('./singbox-bin');
const { compileAll, listRuleFiles, listToRuleSetJson } = require('./compile-srs');
const { buildSingbox, buildSingboxTemplate, validateSingboxConfig } = require('./build-singbox');
const { injectSingboxNodes } = require('../Script/substoreSingbox');

const ROOT = path.resolve(__dirname, '..');
const LOCAL_TMP = path.join(ROOT, '.local', 'tmp');

function assertSingBoxCheckPasses(bin, config, tempFile, label) {
  fs.writeFileSync(tempFile, JSON.stringify(config, null, 2));
  const res = spawnSync(bin, ['check', '-c', tempFile], { encoding: 'utf8', timeout: 30000 });
  const output = `${res.stdout || ''}${res.stderr || ''}`;
  assert.equal(res.status, 0, `${label}: sing-box check failed:\n${output}`);
  assert.ok(!/deprecated/i.test(output), `${label}: sing-box check emitted deprecation warning:\n${output}`);
}

async function runNativeSingboxCheck(explicitBin = null) {
  const bin = explicitBin || (await ensureSingBox());
  await compileAll({ check: true, singBoxBin: bin });

  fs.mkdirSync(LOCAL_TMP, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(LOCAL_TMP, 'singbox-native-'));

  try {
    // 1. Verify every compiled .srs rule-set decompiles cleanly with the pinned sing-box binary.
    for (const entry of listRuleFiles()) {
      const decFile = path.join(tempDir, `${entry.name}.decompiled.json`);
      const res = spawnSync(bin, ['rule-set', 'decompile', entry.outPath, '-o', decFile], {
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.equal(res.status, 0, `${entry.name}.srs decompile failed: ${res.stderr || res.stdout}`);
      const parsed = JSON.parse(fs.readFileSync(decFile, 'utf8'));
      const source = listToRuleSetJson(entry.name, fs.readFileSync(entry.srcPath, 'utf8'));
      assert.equal(parsed.rules.length, source.rules.length, `${entry.name}.srs rule count mismatch`);
    }
    console.log(`sing-box .srs check: ${listRuleFiles().length} binary rule-sets verified via decompile`);

    const checkFile = path.join(tempDir, 'config.json');
    let checked = 0;

    // 2. Raw & CDN templates.
    for (const cdn of [false, true]) {
      const tpl = buildSingboxTemplate({ cdn });
      validateSingboxConfig(tpl, { strictDns: true });
      assertSingBoxCheckPasses(bin, tpl, checkFile, cdn ? 'template-cdn' : 'template-raw');
      checked++;
    }

    // 3. Every option toggle in ruleOptionsEnable.
    const api = loadMihomoApi();
    const ss = (tag, server) => ({
      tag,
      type: 'shadowsocks',
      server,
      server_port: 443,
      method: 'aes-128-gcm',
      password: 'test',
    });
    const sampleCustom = ss('日本 自建 住宅', '192.0.2.1');
    for (const [key, value] of Object.entries(api.ruleOptionsEnable)) {
      const settings = {
        options: { [key]: !value },
        ...(key === 'Chain Proxy' ? { customProxies: [sampleCustom] } : {}),
      };
      const tpl = buildSingboxTemplate({ settings });
      validateSingboxConfig(tpl, { strictDns: key !== 'Strict DNS Check' || !value });
      assertSingBoxCheckPasses(bin, tpl, checkFile, `option:${key}=${!value}`);
      checked++;
    }

    // 4. Sub-Store injected cross-platform scenarios.
    const multiRegion = [
      ss('HK 01', '192.0.2.11'),
      ss('US 01 洛杉矶', '192.0.2.12'),
      ss('JP 01 3x', '192.0.2.13'),
      ss('TW 01 0.5x', '192.0.2.14'),
      ss('家宽 测试', '192.0.2.15'),
    ];
    const baseTemplate = buildSingboxTemplate();
    const scenarios = [
      ['substore-multi-region', injectSingboxNodes(baseTemplate, multiRegion)],
      ['substore-hk-only-degraded', injectSingboxNodes(baseTemplate, [ss('HK 01', '192.0.2.21')])],
      [
        'substore-desktop-overrides',
        injectSingboxNodes(baseTemplate, multiRegion, {
          mixedPort: '7890',
          allowLan: 'true',
          ipv6: 'false',
          blockProxyQuic: 'true',
          directDomestic: 'false',
          dnsCn: 'tencent',
          dnsForeign: 'google',
          preferIpv4Nodes: 'true',
        }),
      ],
      [
        'substore-chain-proxy',
        buildSingbox({
          settings: {
            options: { 'Chain Proxy': true },
            customProxies: [sampleCustom],
          },
          subscription: multiRegion,
          mixedPort: 7890,
        }).config,
      ],
    ];

    for (const [label, cfg] of scenarios) {
      validateSingboxConfig(cfg, { strictDns: true });
      assertSingBoxCheckPasses(bin, cfg, checkFile, label);
      checked++;
    }

    console.log(`sing-box check: ${checked} configurations passed with 0 warnings`);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const explicitBin = process.argv[2] ? path.resolve(process.argv[2]) : null;
  runNativeSingboxCheck(explicitBin).catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { runNativeSingboxCheck };
