'use strict';
// @ts-check
/** Another release of ccs beside this one, for tests of a session that goes on under one: a copy, with something of its own. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { REPO } = require('./ccsenv.js');

/**
 * @param {string} dir where it goes
 * @param {Record<string, (text: string) => string>} [change] by file: what that one has instead
 * @returns {string} its ccs.js
 */
function release(dir, change = {}) {
  for (const d of ['src', 'bin', 'addons']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true, filter: (f) => !f.includes('node_modules') });
  for (const d of ['node_modules', 'libexec', 'vendor']) fs.symlinkSync(path.join(REPO, d), path.join(dir, d));
  fs.copyFileSync(path.join(REPO, 'package.json'), path.join(dir, 'package.json'));
  for (const [name, to] of Object.entries(change)) {
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, 'utf8');
    const changed = to(text);
    assert.notEqual(changed, text, name);
    fs.writeFileSync(file, changed);
  }
  return path.join(dir, 'bin/ccs.js');
}

module.exports = { release };
