'use strict';
// Downloads only public rule artifacts referenced by the generated config; never reads subscriptions.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { ruleInventory } = require('./rule-inventory');
const { readList } = require('./mcc-ip');
const { assertGoRe2Compatible } = require('./shared-utils');
const YAML = require('yaml');
const RULES_DIR = fs.realpathSync(path.resolve(__dirname, '..', 'Rules'));
const MAX_RULE_BYTES = 64 * 1024 * 1024;
const RETRYABLE_STATUSES = new Set([403, 408, 425, 429, 500, 502, 503, 504]);
const JSDELIVR_RULES_PREFIX = 'https://fastly.jsdelivr.net/gh/appshubcc/bett-rules@meta/geo/';
const UPSTREAM_RULES_PREFIX = 'https://raw.githubusercontent.com/appshubcc/bett-rules/meta/geo/';
const REPO_RULES_PREFIX = 'https://raw.githubusercontent.com/dgn0md/myProxyRules/main/Rules/';

function upstreamUrl(url) {
  return url.startsWith(JSDELIVR_RULES_PREFIX)
    ? `${UPSTREAM_RULES_PREFIX}${url.slice(JSDELIVR_RULES_PREFIX.length)}`
    : undefined;
}

function resolveRepoRulePath(url, name) {
  const rel = url.slice(REPO_RULES_PREFIX.length);
  const candidate = path.resolve(RULES_DIR, rel);
  const stat = fs.lstatSync(candidate, { throwIfNoEntry: false });
  if (!stat) throw new Error(`${name}: missing local repo rule file ${rel}`);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`${name}: local repo rule file must be a regular non-symlink file: ${rel}`);
  }
  const real = fs.realpathSync(candidate);
  const relative = path.relative(RULES_DIR, real);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error(`${name}: local repo rule path escapes Rules/: ${rel}`);
  }
  return real;
}

function validateYamlClassicalRules(name, bytes) {
  const document = YAML.parseDocument(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
    uniqueKeys: true,
    maxAliasCount: 2000,
  });
  if (document.errors.length) throw new Error(`${name}: ${document.errors[0].message}`);
  const rules = document.toJS()?.payload;
  const validRule = /^(?:DOMAIN|DOMAIN-SUFFIX),[a-z0-9.-]+$/i;
  const validProcess = /^PROCESS-NAME,[^,\s]+$/i;
  if (
    !Array.isArray(rules) ||
    !rules.length ||
    rules.some((rule) => typeof rule !== 'string' || (!validRule.test(rule) && !validProcess.test(rule)))
  )
    throw new Error(`${name}: invalid YAML classical domain rules`);
  if (!rules.some((rule) => validRule.test(rule)))
    throw new Error(`${name}: no domain rules in YAML classical provider`);
}

async function fetchRule(name, url, { sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const fallback = upstreamUrl(url);
  const sources = fallback ? [url, fallback] : [url];
  let lastError;
  for (const source of sources) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let response;
      try {
        response = await fetch(source, { signal: AbortSignal.timeout(60000) });
      } catch (error) {
        lastError = new Error(`${name}: ${source}: ${error.message}`);
      }
      if (response?.ok) {
        if (source !== url) console.warn(`${name}: CDN unavailable; fetched from upstream GitHub`);
        return { response, source };
      }
      if (response) {
        if (!RETRYABLE_STATUSES.has(response.status))
          throw new Error(`${name}: HTTP ${response.status} from ${source}`);
        lastError = new Error(`${name}: HTTP ${response.status} from ${source}`);
      }
      if (attempt < 2) await sleep(1000 * 2 ** attempt);
    }
    if (source === url && fallback) console.warn(`${lastError.message}; retrying from upstream GitHub`);
  }
  throw lastError || new Error(`${name}: rule download failed`);
}

function validTextRule(line) {
  if (/^DOMAIN(?:-SUFFIX)?,[a-z0-9.-]+$/i.test(line) || /^DOMAIN-WILDCARD,[a-z0-9.*?-]+$/i.test(line)) return true;
  if (/^DOMAIN-KEYWORD,[^\s,]+$/i.test(line)) return true;
  if (/^DOMAIN-REGEX,\S+$/i.test(line)) {
    const pattern = line.slice('DOMAIN-REGEX,'.length);
    if (pattern.replace(/\{\d+,\d*\}/g, '').includes(',')) return false;
    try {
      assertGoRe2Compatible(pattern, 'DOMAIN-REGEX');
      new RegExp(pattern, 'i');
      return true;
    } catch {
      return false;
    }
  }
  const andMatch = /^AND,\(\(DOMAIN-REGEX,(.+?)\),\(NOT,\(\(DOMAIN-REGEX,(.+?)\)\)\)\)$/.exec(line);
  if (andMatch) {
    if (
      andMatch[1].replace(/\{\d+,\d*\}/g, '').includes(',') ||
      andMatch[2].replace(/\{\d+,\d*\}/g, '').includes(',')
    ) {
      return false;
    }
    try {
      assertGoRe2Compatible(andMatch[1], 'AND DOMAIN-REGEX');
      assertGoRe2Compatible(andMatch[2], 'AND NOT DOMAIN-REGEX');
      new RegExp(andMatch[1], 'i');
      new RegExp(andMatch[2], 'i');
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Verify file shape before writing the snapshot. The pinned core separately validates Mihomo syntax. */
function validateRule(name, spec, bytes) {
  if (spec.format === 'mrs') {
    // MRS is Zstandard-compressed; semantic validation is done by native-check.js with Mihomo.
    if (bytes.length < 16 || bytes.subarray(0, 4).toString('hex') !== '28b52ffd')
      throw new Error(`${name}: invalid compressed MRS header`);
  } else if (name === 'mcc_ip' && spec.format === 'text' && spec.behavior === 'ipcidr') {
    // The initially empty, comment-only list is intentional. Every later entry
    // must remain a unique public IPv4 /32; never weaken other providers.
    readList(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } else if (spec.format === 'text' && spec.behavior === 'classical') {
    const lines = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
    if (!lines.length || lines.some((line) => !validTextRule(line)))
      throw new Error(`${name}: invalid domain-only classical rules`);
  } else if (spec.format === 'yaml' && spec.behavior === 'classical') {
    validateYamlClassicalRules(name, bytes);
  } else throw new Error(`${name}: unsupported rule format ${spec.format}/${spec.behavior}`);
}

async function run() {
  const dir = path.resolve(process.argv[2] || require('./platform-paths').rules);
  fs.mkdirSync(dir, { recursive: true });
  const entries = [...ruleInventory()].filter(([, spec]) => spec.type !== 'inline');
  const manifest = [];
  // Each worker claims a distinct provider before yielding to a download.
  let cursor = 0;
  async function worker() {
    while (cursor < entries.length) {
      const [name, spec] = entries[cursor++];
      let bytes;
      let source = spec.url;
      if (spec.url.startsWith(REPO_RULES_PREFIX)) {
        const localRuleFile = resolveRepoRulePath(spec.url, name);
        bytes = fs.readFileSync(localRuleFile);
      } else {
        const fetched = await fetchRule(name, spec.url);
        source = fetched.source;
        const chunks = [];
        let total = 0;
        for await (const chunk of fetched.response.body) {
          total += chunk.length;
          if (total > MAX_RULE_BYTES) throw new Error(`${name}: rule download exceeds ${MAX_RULE_BYTES} bytes`);
          chunks.push(chunk);
        }
        bytes = Buffer.concat(chunks, total);
      }
      validateRule(name, spec, bytes);
      const digest = createHash('sha256').update(bytes).digest('hex');
      const targetFile = path.join(dir, `${name}${path.extname(spec.path)}`);
      const tempFile = `${targetFile}.${process.pid}.${Date.now()}.part`;
      const fd = fs.openSync(tempFile, 'wx', 0o644);
      try {
        fs.writeFileSync(fd, bytes);
      } finally {
        fs.closeSync(fd);
      }
      try {
        fs.renameSync(tempFile, targetFile);
      } finally {
        fs.rmSync(tempFile, { force: true });
      }
      manifest.push({
        name,
        url: spec.url,
        ...(source !== spec.url ? { downloadedFrom: source } : {}),
        ...(spec.format !== 'mrs' ? { format: spec.format } : {}),
        behavior: spec.behavior,
        bytes: bytes.length,
        sha256: digest,
      });
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  manifest.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({ checkedAt: new Date().toISOString(), providers: manifest }, null, 2) + '\n',
  );
  console.log(`Verified ${manifest.length} public rule downloads in ${dir}`);
}
if (require.main === module) {
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  fetchRule,
  resolveRepoRulePath,
  upstreamUrl,
  validTextRule,
  validateRule,
  validateYamlClassicalRules,
};
