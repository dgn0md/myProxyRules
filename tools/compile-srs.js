'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { readList } = require('./mcc-ip');
const { assertGoRe2Compatible } = require('./shared-utils');
const { ensureSingBox, sha256 } = require('./singbox-bin');
const platformPaths = require('./platform-paths');

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(__dirname, '..');
const RULES_DIR = path.join(ROOT, 'Rules');
const SRS_DIR = path.join(RULES_DIR, 'sing-box');
const LOCAL_TMP = platformPaths.temp;

/**
 * Convert a single repository `Rules/<name>.list` file into a sing-box Headless Rule-Set (v3) JSON object.
 */
function listToRuleSetJson(name, content) {
  if (name === 'mcc_ip') {
    const cidrs = [...readList(content)];
    return {
      version: 3,
      rules: cidrs.length ? [{ ip_cidr: cidrs }] : [],
    };
  }

  const domain = [];
  const domainSuffix = [];
  const domainKeyword = [];
  const domainRegex = [];
  const ipCidr = [];
  const logicalRules = [];

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('DOMAIN,')) {
      const value = line.slice('DOMAIN,'.length).trim();
      if (!/^[a-z0-9.-]+$/i.test(value)) throw new Error(`${name}: invalid DOMAIN entry: ${line}`);
      domain.push(value);
    } else if (line.startsWith('DOMAIN-SUFFIX,')) {
      const value = line.slice('DOMAIN-SUFFIX,'.length).trim();
      if (!/^[a-z0-9.-]+$/i.test(value)) throw new Error(`${name}: invalid DOMAIN-SUFFIX entry: ${line}`);
      domainSuffix.push(value);
    } else if (line.startsWith('DOMAIN-KEYWORD,')) {
      const value = line.slice('DOMAIN-KEYWORD,'.length).trim();
      if (!value || /[\s,]/.test(value)) throw new Error(`${name}: invalid DOMAIN-KEYWORD entry: ${line}`);
      domainKeyword.push(value);
    } else if (line.startsWith('DOMAIN-REGEX,')) {
      const value = line.slice('DOMAIN-REGEX,'.length).trim();
      if (!value) throw new Error(`${name}: empty DOMAIN-REGEX entry`);
      assertGoRe2Compatible(value, `${name} DOMAIN-REGEX`);
      domainRegex.push(value);
    } else if (line.startsWith('IP-CIDR,')) {
      const value = line.slice('IP-CIDR,'.length).split(',')[0].trim();
      const slash = value.indexOf('/');
      const ip = slash === -1 ? '' : value.slice(0, slash);
      const prefixText = slash === -1 ? '' : value.slice(slash + 1);
      const ipVersion = net.isIP(ip);
      const maxPrefix = ipVersion === 4 ? 32 : ipVersion === 6 ? 128 : -1;
      const prefix = /^\d+$/.test(prefixText) ? Number(prefixText) : -1;
      if (!ipVersion || prefix < 0 || prefix > maxPrefix) {
        throw new Error(`${name}: invalid IP-CIDR entry: ${line}`);
      }
      ipCidr.push(value);
    } else {
      const andMatch = /^AND,\(\(DOMAIN-REGEX,(.+?)\),\(NOT,\(\(DOMAIN-REGEX,(.+?)\)\)\)\)$/.exec(line);
      if (!andMatch) throw new Error(`${name}: unsupported rule directive: ${line}`);
      if (andMatch[1].includes(',') || andMatch[2].includes(',')) {
        throw new Error(`${name}: unsupported comma inside AND DOMAIN-REGEX entry: ${line}`);
      }
      assertGoRe2Compatible(andMatch[1], `${name} AND DOMAIN-REGEX`);
      assertGoRe2Compatible(andMatch[2], `${name} AND NOT DOMAIN-REGEX`);
      logicalRules.push({
        type: 'logical',
        mode: 'and',
        rules: [{ domain_regex: [andMatch[1]] }, { domain_regex: [andMatch[2]], invert: true }],
      });
    }
  }

  const flat = {};
  if (domain.length) flat.domain = domain;
  if (domainSuffix.length) flat.domain_suffix = domainSuffix;
  if (domainKeyword.length) flat.domain_keyword = domainKeyword;
  if (domainRegex.length) flat.domain_regex = domainRegex;
  if (ipCidr.length) flat.ip_cidr = ipCidr;

  const rules = [];
  if (Object.keys(flat).length) rules.push(flat);
  rules.push(...logicalRules);

  return { version: 3, rules };
}

function listRuleFiles() {
  return fs
    .readdirSync(RULES_DIR)
    .filter((name) => name.endsWith('.list'))
    .sort()
    .map((file) => ({
      name: file.slice(0, -'.list'.length),
      srcPath: path.join(RULES_DIR, file),
      outPath: path.join(SRS_DIR, `${file.slice(0, -'.list'.length)}.srs`),
    }));
}

async function compileJsonToSrsAsync(singBoxBin, jsonObj, outPath) {
  fs.mkdirSync(LOCAL_TMP, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(LOCAL_TMP, 'srs-compile-'));
  try {
    const jsonPath = path.join(tempDir, 'rule.json');
    fs.writeFileSync(jsonPath, JSON.stringify(jsonObj, null, 2) + '\n', 'utf8');
    try {
      await execFileAsync(singBoxBin, ['rule-set', 'compile', jsonPath, '-o', outPath], {
        encoding: 'utf8',
        timeout: 30000,
      });
    } catch (error) {
      throw new Error(
        `sing-box rule-set compile failed for ${path.basename(outPath)}: ${error.stderr || error.stdout || error.message}`,
      );
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function compileAll({ check = false, singBoxBin = null } = {}) {
  const bin = singBoxBin || (await ensureSingBox());
  const entries = listRuleFiles();
  if (!entries.length) throw new Error('No Rules/*.list files found');

  fs.mkdirSync(LOCAL_TMP, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(LOCAL_TMP, 'srs-work-'));
  try {
    const expectedNames = new Set(entries.map((entry) => `${entry.name}.srs`));
    const concurrency = Math.min(os.availableParallelism(), 6, entries.length);
    let cursor = 0;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < entries.length) {
          const entry = entries[cursor++];
          const text = fs.readFileSync(entry.srcPath, 'utf8');
          const ruleSetJson = listToRuleSetJson(entry.name, text);
          const compiledTmp = path.join(workDir, `${entry.name}.srs`);
          await compileJsonToSrsAsync(bin, ruleSetJson, compiledTmp);
          const compiledBytes = fs.readFileSync(compiledTmp);

          if (check) {
            if (!fs.existsSync(entry.outPath)) {
              throw new Error(`Missing compiled rule-set: Rules/sing-box/${entry.name}.srs`);
            }
            const existingBytes = fs.readFileSync(entry.outPath);
            if (sha256(existingBytes) !== sha256(compiledBytes)) {
              throw new Error(`Stale compiled rule-set: Rules/sing-box/${entry.name}.srs; run ./tools/npmw run build`);
            }
          } else {
            fs.mkdirSync(SRS_DIR, { recursive: true });
            const atomicTmp = `${entry.outPath}.${process.pid}.${Date.now()}.tmp`;
            const fd = fs.openSync(atomicTmp, 'wx', 0o644);
            try {
              fs.writeFileSync(fd, compiledBytes);
            } finally {
              fs.closeSync(fd);
            }
            try {
              fs.renameSync(atomicTmp, entry.outPath);
            } finally {
              fs.rmSync(atomicTmp, { force: true });
            }
          }
        }
      }),
    );

    if (fs.existsSync(SRS_DIR)) {
      const extras = fs.readdirSync(SRS_DIR).filter((file) => !expectedNames.has(file));
      if (check && extras.length) {
        throw new Error(`Unexpected extra files in Rules/sing-box/: ${extras.join(', ')}`);
      }
      if (!check) {
        for (const extra of extras) fs.rmSync(path.join(SRS_DIR, extra), { recursive: true, force: true });
      }
    } else if (check) {
      throw new Error('Missing Rules/sing-box/ directory');
    }

    return entries.length;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function cli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    throw new Error('用法：node tools/compile-srs.js [--check]');
  }
  const check = args[0] === '--check';
  const count = await compileAll({ check });
  console.log(`${check ? 'Verified' : 'Compiled'} ${count} sing-box .srs rule-sets.`);
}

if (require.main === module) {
  cli(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { compileAll, compileJsonToSrsAsync, listRuleFiles, listToRuleSetJson };
