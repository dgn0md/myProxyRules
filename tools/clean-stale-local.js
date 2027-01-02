'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PLATFORM_DIR_RE = /^(darwin|linux|win32)-(x64|arm64)$/;
const LEGACY_NPM_ENTRIES = new Set(['etc', 'node_modules', 'package.json', 'package-lock.json']);
const LEGACY_NPM_CACHE_ENTRIES = new Set(['_cacache', '_logs', '_npx', '_update-notifier-last-checked']);

function isSymlink(target) {
  return fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

function assertSafeDir(baseRoot, dir, label = '.local') {
  if (isSymlink(baseRoot) || isSymlink(dir)) {
    throw new Error(`Refusing to clean linked directory: ${dir}`);
  }
  if (!fs.existsSync(dir)) return false;
  if (!fs.lstatSync(dir).isDirectory()) return false;
  const resolvedBase = fs.realpathSync(baseRoot);
  const resolvedDir = fs.realpathSync(dir);
  if (resolvedDir !== resolvedBase && !resolvedDir.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Refusing to clean path outside ${label}: ${dir}`);
  }
  return true;
}

function hasPlatformSubdir(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .some((entry) => entry.isDirectory() && PLATFORM_DIR_RE.test(entry.name));
}

function entrySizeBytes(target) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  let total = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    total += entrySizeBytes(path.join(target, entry.name));
  }
  return total;
}

function readLocks(root) {
  const nodeVersion = fs.readFileSync(path.join(root, '.node-version'), 'utf8').trim();
  const mihomoLock = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'mihomo.lock.json'), 'utf8'));
  const singBoxLock = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'sing-box.lock.json'), 'utf8'));
  return { nodeVersion, mihomoLock, singBoxLock };
}

function isLegacyNodeEntry(name, nodeVersion, archiveOnly) {
  const pattern = archiveOnly ? /^node-v(\d+\.\d+\.\d+)-.+\.(tar\.xz|zip)$/ : /^node-v(\d+\.\d+\.\d+)-/;
  const match = pattern.exec(name);
  return Boolean(match && match[1] !== nodeVersion);
}

function isStaleNativeVersionDir(name, expectedVersion) {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(name);
  return Boolean(match && match[1] !== expectedVersion);
}

function isStalePlatformDownload(name, platform, mihomoLock, singBoxLock) {
  const mihomoSpec = mihomoLock.platforms?.[platform];
  if (mihomoSpec && /^mihomo-.+\.(gz|zip)$/.test(name)) {
    return name !== mihomoSpec.archive;
  }
  const singBoxSpec = singBoxLock.platforms?.[platform];
  if (singBoxSpec && /^sing-box-.+\.(tar\.gz|zip)$/.test(name)) {
    return name !== singBoxSpec.archive;
  }
  return false;
}

function expectedRuleFilename(entry) {
  if (!entry || typeof entry.name !== 'string' || !entry.name || /[/\\]/.test(entry.name)) {
    return null;
  }
  if (!entry.format || entry.format === 'mrs') return `${entry.name}.mrs`;
  if (entry.format === 'text') return `${entry.name}.list`;
  if (entry.format === 'yaml') return `${entry.name}.yaml`;
  return null;
}

function collectStalePlatformRules(local, platformRulesDir) {
  if (!assertSafeDir(local, platformRulesDir)) return [];
  const manifestPath = path.join(platformRulesDir, 'manifest.json');
  if (isSymlink(manifestPath) || !fs.existsSync(manifestPath)) return [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return [];
  }
  if (!Array.isArray(manifest?.providers) || manifest.providers.length === 0) return [];
  const expectedFiles = new Set(['manifest.json']);
  for (const provider of manifest.providers) {
    const filename = expectedRuleFilename(provider);
    // Abort on unexpected provider entries or formats rather than risking removal of active rules.
    if (!filename) return [];
    expectedFiles.add(filename);
  }
  const stale = [];
  for (const entry of fs.readdirSync(platformRulesDir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.endsWith('.part') || expectedFiles.has(entry.name)) continue;
    stale.push(path.join(platformRulesDir, entry.name));
  }
  return stale;
}

function collectStaleTargets(root, options = {}) {
  const toolchainOnly = options.toolchainOnly === true;
  const local = path.join(root, '.local');
  const nodeModules = path.join(root, 'node_modules');
  if (isSymlink(local)) throw new Error(`Refusing to clean linked directory: ${local}`);
  if (isSymlink(nodeModules)) throw new Error(`Refusing to clean linked directory: ${nodeModules}`);

  const targets = [];

  if (fs.existsSync(local)) {
    const { nodeVersion, mihomoLock, singBoxLock } = readLocks(root);

    const toolchainDir = path.join(local, 'toolchain');
    if (assertSafeDir(local, toolchainDir)) {
      for (const entry of fs.readdirSync(toolchainDir, { withFileTypes: true })) {
        if (entry.isDirectory() && isLegacyNodeEntry(entry.name, nodeVersion, false)) {
          targets.push(path.join(toolchainDir, entry.name));
        }
      }
      const toolchainDownloads = path.join(toolchainDir, 'downloads');
      if (assertSafeDir(local, toolchainDownloads)) {
        for (const entry of fs.readdirSync(toolchainDownloads, { withFileTypes: true })) {
          if (entry.isFile() && isLegacyNodeEntry(entry.name, nodeVersion, true)) {
            targets.push(path.join(toolchainDownloads, entry.name));
          }
        }
      }
      const toolchainNpm = path.join(toolchainDir, 'npm');
      if (assertSafeDir(local, toolchainNpm) && hasPlatformSubdir(toolchainNpm)) {
        for (const entry of fs.readdirSync(toolchainNpm, { withFileTypes: true })) {
          if (!entry.isSymbolicLink() && LEGACY_NPM_ENTRIES.has(entry.name)) {
            targets.push(path.join(toolchainNpm, entry.name));
          }
        }
      }
    }

    const npmCacheDir = path.join(local, 'npm-cache');
    if (assertSafeDir(local, npmCacheDir) && hasPlatformSubdir(npmCacheDir)) {
      for (const entry of fs.readdirSync(npmCacheDir, { withFileTypes: true })) {
        if (!entry.isSymbolicLink() && LEGACY_NPM_CACHE_ENTRIES.has(entry.name)) {
          targets.push(path.join(npmCacheDir, entry.name));
        }
      }
    }

    const tmpDir = path.join(local, 'tmp');
    if (assertSafeDir(local, tmpDir)) {
      const staleCutoff = Date.now() - 60 * 60 * 1000;
      for (const entry of fs.readdirSync(tmpDir, { withFileTypes: true })) {
        const candidate = path.join(tmpDir, entry.name);
        if (entry.isDirectory() && /^win-(x64|arm64)$/.test(entry.name)) {
          if (assertSafeDir(local, candidate) && fs.readdirSync(candidate).length === 0) {
            targets.push(candidate);
          }
        } else if (
          entry.isDirectory() &&
          /^(?:extract-|mihomo-extract-|sb-extract-|windows-extract)/.test(entry.name)
        ) {
          if (assertSafeDir(local, candidate) && fs.lstatSync(candidate).mtimeMs < staleCutoff) {
            targets.push(candidate);
          }
        } else if (entry.isFile() && entry.name.endsWith('.part') && fs.lstatSync(candidate).mtimeMs < staleCutoff) {
          targets.push(candidate);
        }
      }
    }

    if (!toolchainOnly) {
      const nativeDir = path.join(local, 'native');
      if (assertSafeDir(local, nativeDir)) {
        for (const [sub, expectedVersion, legacyFlatBins] of [
          ['mihomo', mihomoLock.version, new Set(['mihomo', 'mihomo.exe'])],
          ['sing-box', singBoxLock.version, new Set(['sing-box', 'sing-box.exe'])],
        ]) {
          const kernelDir = path.join(nativeDir, sub);
          if (!assertSafeDir(local, kernelDir)) continue;
          for (const entry of fs.readdirSync(kernelDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            if (isStaleNativeVersionDir(entry.name, expectedVersion)) {
              targets.push(path.join(kernelDir, entry.name));
            } else if (entry.name === `v${expectedVersion}`) {
              const currentVersionDir = path.join(kernelDir, entry.name);
              if (!assertSafeDir(local, currentVersionDir)) continue;
              for (const child of fs.readdirSync(currentVersionDir, { withFileTypes: true })) {
                if (child.isFile() && legacyFlatBins.has(child.name)) {
                  // Legacy pre-platform-isolation binary directly under v<version>/.
                  targets.push(path.join(currentVersionDir, child.name));
                }
              }
            }
          }
        }

        const nativeDownloads = path.join(nativeDir, 'downloads');
        if (assertSafeDir(local, nativeDownloads)) {
          for (const entry of fs.readdirSync(nativeDownloads, { withFileTypes: true })) {
            const entryPath = path.join(nativeDownloads, entry.name);
            if (entry.isFile()) {
              // Legacy pre-platform-isolation archive at downloads root.
              targets.push(entryPath);
            } else if (entry.isDirectory() && assertSafeDir(local, entryPath)) {
              for (const fileEntry of fs.readdirSync(entryPath, { withFileTypes: true })) {
                if (
                  fileEntry.isFile() &&
                  isStalePlatformDownload(fileEntry.name, entry.name, mihomoLock, singBoxLock)
                ) {
                  targets.push(path.join(entryPath, fileEntry.name));
                }
              }
            }
          }
        }
      }

      const rulesDir = path.join(local, 'rules');
      if (assertSafeDir(local, rulesDir)) {
        for (const entry of fs.readdirSync(rulesDir, { withFileTypes: true })) {
          if (entry.isFile()) {
            // Legacy pre-platform-isolation flat rule snapshot at rules root.
            targets.push(path.join(rulesDir, entry.name));
          } else if (entry.isDirectory() && PLATFORM_DIR_RE.test(entry.name)) {
            targets.push(...collectStalePlatformRules(local, path.join(rulesDir, entry.name)));
          }
        }
      }
    }
  }

  const platformModulesDir = path.join(nodeModules, '.platform');
  if (
    assertSafeDir(nodeModules, nodeModules, 'node_modules') &&
    assertSafeDir(nodeModules, platformModulesDir, 'node_modules') &&
    hasPlatformSubdir(platformModulesDir)
  ) {
    for (const entry of fs.readdirSync(nodeModules, { withFileTypes: true })) {
      if (
        entry.isSymbolicLink() ||
        entry.name === '.platform' ||
        entry.name === '.DS_Store' ||
        entry.name.startsWith('myproxy-isolation-')
      ) {
        continue;
      }
      // Legacy pre-platform-isolation dependency directly under node_modules/.
      targets.push(path.join(nodeModules, entry.name));
    }
  }

  return targets;
}

function cleanStaleLocal(options = {}) {
  const root = options.root || ROOT;
  const local = path.join(root, '.local');
  const nodeModules = path.join(root, 'node_modules');
  const targets = collectStaleTargets(root, options);
  let removed = 0;
  let freedBytes = 0;
  for (const target of targets) {
    if (isSymlink(target)) continue;
    const isNodeModulesTarget = target.startsWith(nodeModules + path.sep);
    assertSafeDir(
      isNodeModulesTarget ? nodeModules : local,
      path.dirname(target),
      isNodeModulesTarget ? 'node_modules' : '.local',
    );
    freedBytes += entrySizeBytes(target);
    fs.rmSync(target, { recursive: true, force: true });
    removed += 1;
  }
  return { removed, freedBytes };
}

function reportCleanup(result) {
  if (result.removed > 0) {
    console.log(`已自动清理 ${result.removed} 项过期版本/残留（${(result.freedBytes / 1048576).toFixed(2)} MB）。`);
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let toolchainOnly = false;
  for (const arg of args) {
    if (arg === '--toolchain-only') {
      toolchainOnly = true;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  reportCleanup(cleanStaleLocal({ toolchainOnly }));
}

module.exports = { cleanStaleLocal, collectStaleTargets, reportCleanup };
