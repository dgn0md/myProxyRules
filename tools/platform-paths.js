'use strict';

const path = require('node:path');
const root = path.resolve(__dirname, '..');
const platform = `${process.platform}-${process.arch}`;

module.exports = {
  platform,
  temp: path.join(root, '.local', 'tmp', platform),
  rules: path.join(root, '.local', 'rules', platform),
  downloads: path.join(root, '.local', 'native', 'downloads', platform),
};
