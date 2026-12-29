'use strict';
// Whether ccs is on a phone (src/cli/phone.js): which terminals are asked at all, and what their answers mean. That ccs then opens
// the phone view is in test/integration/phone.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { onPhone, terminalName } = require('../../src/cli/phone.js');

const ON = { addons: { phone: { enabled: true } } };

/** A terminal that answers `name`, or only the question after it when that is '', or nothing at all when it is null. */
function terminal(/** @type {string|null} */ name, { columns = 59, rows = 31 } = {}) {
  /** @type {any} */ const stdin = new EventEmitter();
  Object.assign(stdin, { isTTY: true, isRaw: false, resume() {}, pause() {}, setRawMode(/** @type {boolean} */ on) { stdin.isRaw = on; } });
  /** @type {string[]} */ const asked = [];
  const out = {
    isTTY: true, columns, rows,
    write(/** @type {string} */ s) {
      asked.push(s);
      if (name === null) return;
      const reply = `${name ? `\x1bP>|${name}\x1b\\` : ''}\x1b[?62;22c`;
      // in two parts, as a slow line may bring it
      setImmediate(() => { stdin.emit('data', Buffer.from(reply.slice(0, 5))); setImmediate(() => stdin.emit('data', Buffer.from(reply.slice(5)))); });
    },
  };
  return { stdin, out, asked };
}

test('a phone is known by its name and its size, upright or sideways, and the terminal is left as it was', async () => {
  for (const [name, size, is] of /** @type {[string, any, boolean]} */ ([
    ['libghostty', {}, true], ['Termius 6.1', {}, true], ['libghostty', { columns: 118, rows: 16 }, true],
    ['ghostty 1.3.0', {}, false], ['xterm.js(6.0.0)', {}, false], ['', {}, false],
  ])) {
    const t = terminal(name, size);
    assert.equal(await onPhone({ ...t, env: {}, config: ON }), is, `${name} ${JSON.stringify(size)}`);
    assert.equal(t.asked.length, 1);
    assert.equal(t.stdin.isRaw, false);
    assert.equal(t.stdin.listenerCount('data'), 0);
  }
});

test('a terminal that cannot be a phone\'s is not asked, and the configuration and the environment have the last word', async () => {
  const no = async (/** @type {any} */ o, /** @type {any} */ size = {}) => {
    const t = terminal('libghostty', size);
    assert.equal(await onPhone({ ...t, env: {}, config: ON, ...o }), false);
    assert.deepEqual(t.asked, []);
  };
  await no({}, { columns: 120, rows: 40 });
  for (const env of [{ TERM_PROGRAM: 'vscode' }, { CCS_ID: 'x' }, { TMUX: '/tmp/x' }, { STY: '1' }, { CCS_PHONE: 'no' }]) await no({ env });
  await no({ config: { addons: { phone: { enabled: true, auto: false } } } });
  await no({ config: { addons: { phone: { enabled: false } } }, env: { CCS_PHONE: 'yes' } });
  await no({ stdin: { isTTY: false } });
  const t = terminal('xterm', { columns: 200, rows: 60 });
  assert.equal(await onPhone({ ...t, env: { CCS_PHONE: 'yes' }, config: ON }), true);
  assert.deepEqual(t.asked, []);
});

test('a terminal that says nothing is waited for only so long', async () => {
  const t = terminal(null);
  assert.equal(await terminalName({ stdin: t.stdin, stdout: t.out }, 30), '');
  assert.equal(t.stdin.isRaw, false);
  assert.equal(t.stdin.listenerCount('data'), 0);
});
