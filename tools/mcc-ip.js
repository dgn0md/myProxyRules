'use strict';

// Shared validation for the repository list and the confirmed Windows collector workflow.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const LIST_PATH = path.resolve(__dirname, '..', 'Rules', 'mcc_ip.list');
const MAX_CANDIDATES = 50;

function isPublicIpv4(value) {
  if (net.isIP(value) !== 4) return false;
  const [a, b, c] = value.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function normalizeHost(value) {
  if (typeof value !== 'string') throw new Error('MCC address must be text');
  const match = /^(\d+\.\d+\.\d+\.\d+)(?:\/32)?$/.exec(value.trim());
  if (!match || !isPublicIpv4(match[1])) throw new Error('MCC address must be a public IPv4 host');
  return `${match[1]}/32`;
}

function readList(content) {
  const addresses = new Set();
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const normalized = normalizeHost(line);
    if (line !== normalized || addresses.has(normalized))
      throw new Error('MCC list has a noncanonical or duplicate entry');
    addresses.add(normalized);
  }
  return addresses;
}

function validateBatch(candidates) {
  if (!Array.isArray(candidates) || candidates.length > MAX_CANDIDATES) throw new Error('Invalid MCC candidate batch');
}

function mergeList(content, candidates) {
  validateBatch(candidates);
  const addresses = readList(content);
  const added = [];
  for (const candidate of candidates) {
    const normalized = normalizeHost(candidate);
    if (addresses.has(normalized)) continue;
    addresses.add(normalized);
    added.push(normalized);
  }
  if (!added.length) return { content, added };
  // Appending preserves the source list’s comments and existing member order.
  const prefix = content && !content.endsWith('\n') ? `${content}\n` : content;
  return { content: `${prefix}${added.join('\n')}\n`, added };
}

function removeList(content, candidates) {
  validateBatch(candidates);
  const existing = readList(content);
  const requested = new Set(candidates.map(normalizeHost));
  const removed = [...requested].filter((item) => existing.has(item));
  if (!removed.length) return { content, removed };
  return {
    content: content
      .split(/\r?\n/)
      .filter((line) => !requested.has(line.trim()))
      .join('\n'),
    removed,
  };
}

function cli() {
  const input = process.env.MCC_CANDIDATES || '';
  const candidates = input ? input.split(',') : [];
  const original = fs.readFileSync(LIST_PATH, 'utf8');
  const operation = process.env.MCC_OPERATION || 'add';
  if (!['add', 'remove'].includes(operation)) throw new Error('Invalid MCC operation');
  const result = operation === 'add' ? mergeList(original, candidates) : removeList(original, candidates);
  const changed = operation === 'add' ? result.added : result.removed;
  if (changed.length) fs.writeFileSync(LIST_PATH, result.content, 'utf8');
  console.log(`MCC list: ${changed.length} exact hosts ${operation === 'add' ? 'added' : 'removed'}`);
}

if (require.main === module) {
  try {
    cli();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { isPublicIpv4, normalizeHost, readList, mergeList, removeList };
