'use strict';

const { createHash } = require('node:crypto');

const EMPTY_SHA256 = '0'.repeat(64);

/** Replace one complete header field. Missing or duplicate markers signal a broken artifact template. */
function replaceMarker(source, pattern, replace, message) {
  let matches = 0;
  const text = source.replace(pattern, (...args) => {
    matches++;
    return replace(...args);
  });
  if (matches !== 1) throw new Error(message);
  return text;
}

/** Hash the exact UTF-8 text with its own identifier zeroed to avoid a self-referential digest. */
function stampSha256(source, pattern, message) {
  const replace = (value) => replaceMarker(source, pattern, (_line, prefix) => prefix + value, message);
  const sha256 = createHash('sha256').update(replace(EMPTY_SHA256), 'utf8').digest('hex');
  return { text: replace(sha256), sha256 };
}

module.exports = { EMPTY_SHA256, replaceMarker, stampSha256 };
