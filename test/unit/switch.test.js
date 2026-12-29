'use strict';
// The list of the other sessions, as it is drawn (src/cli/switch.js). Going to one is in test/integration/switch.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { switchPage, CameFrom } = require('../../src/cli/switch.js');
const { width } = require('../../src/addon/ui/width.js');

const plain = (/** @type {string} */ s) => s.replace(/\x1b\[[\d;]*m/g, '');
const item = (/** @type {string} */ name, /** @type {object} */ more = {}, line = '') => ({ s: /** @type {any} */ ({ id: name, name, agent: 'claude', state: 'idle', attached: 0, usedAtMs: 1000, ...more }), line });
const page = (/** @type {object} */ more = {}) => switchPage({ cols: 100, rows: 12, items: [], sel: 0, find: '', from: 'one', note: '', reading: false, truecolor: true, now: 121000, ...more });

test('each session has its number, its state, what was last said and when it was used; the one that is picked is marked', () => {
  const p = page({ items: [item('api', { state: 'working' }, 'Running the tests'), item('web', { agent: 'codex', attached: 1 }, 'Shall I go on?')], sel: 1 });
  const rows = p.rows.map(plain);
  assert.match(rows[0], /^ ccs {2}Go on in another session +from one $/);
  assert.match(rows[2], /^ 1 {2}api +● working +Running the tests +2m $/);
  assert.match(rows[3], /^▌2 {2}web +· idle +codex · Shall I go on\? +attached $/);
  assert.deepEqual(p.at.slice(2, 5), [0, 1, null]);
  assert.match(plain(page({ reading: true }).rows[2]), /Reading your sessions…/);
  assert.match(plain(page().rows[2]), /no other session/);
  assert.match(plain(page({ find: 'zz' }).rows[0]), /^ ccs {2}zz/);
});

test('it fits any terminal, the picked one always on it', () => {
  const items = Array.from({ length: 40 }, (_, n) => item(`a-session-with-a-long-name-${n}`, { state: ['needs', 'working', 'trouble', 'starting'][n % 4] }, '最后说的话，很长很长很长很长很长很长很长很长很长很长 and more of it'));
  for (const cols of [40, 59, 60, 80, 120, 200]) {
    for (const rows of [8, 24, 60]) {
      for (const sel of [0, 20, 39]) {
        const p = page({ cols, rows, items, sel, note: 'a note' });
        assert.equal(p.rows.length, rows);
        assert.ok(p.at.includes(sel), `${sel} at ${cols}×${rows}`);
        for (const r of p.rows) assert.ok(width(plain(r)) <= cols, `${cols}: ${plain(r)}`);
      }
    }
  }
});

test('where a terminal came from is kept for as long as its client runs', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccst-switch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mine = new CameFrom(dir, process.pid);
  assert.equal(mine.get(), null);
  fs.mkdirSync(path.join(dir, 'switch'));
  fs.writeFileSync(path.join(dir, 'switch', '999999999'), 'gone');
  mine.set('a');
  assert.equal(mine.get(), 'a');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'switch')), [String(process.pid)]);
});
