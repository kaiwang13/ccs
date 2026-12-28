'use strict';
// @ts-check
/**
 * The bar is on the last row Claude leaves empty, and after it is drawn the cursor goes back to where the host has it: so a
 * terminal has to show the session where the host does, however the two came to their sizes. One that did not had Claude's next
 * prompt drawn above the last one, which stayed on the screen.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { makeCcsEnv, runCcs, waitFor, REPO } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');
const { controlRequest } = require('nmux/internal/wire/ctlclient');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';

/** @param {import('node:test').TestContext} t @param {any} ctx @param {string[]} args @param {number} cols @param {number} rows */
function ccsIn(t, ctx, args, cols, rows) {
  const term = spawnInTerminal({ file: process.execPath, args: [path.join(REPO, 'bin/ccs.js'), ...args], env: ctx.env, cwd: ctx.work, cols, rows });
  t.after(() => term.kill());
  return term;
}

/** The screen above the bar, down to the prompt's last row, and every row there is that starts a prompt. @param {any} term */
async function shown(term) {
  const above = (await term.screen()).slice(0, -1).map((/** @type {string} */ l) => l.trimEnd());
  while (above.length && above.at(-1) === '') above.pop();
  return { above, prompts: (await term.lines()).filter((/** @type {string} */ l) => /─ prompt/.test(l)).length };
}

test('a session that starts shorter than its terminal, and one a smaller terminal leaves, has one prompt, where the next output goes', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t, { echo: { historyLines: 3, frame: true } });
  const term = ccsIn(t, ctx, ['new', 'tall'], 103, 49);
  await term.waitText(/─ prompt/, 30000);
  const sock = () => runCcs(ctx, ['ls', '--json']).then((r) => ctx.paths.ctlSock(JSON.parse(r.stdout)[0].id));
  const ctl = await sock();
  const rows = async () => (await controlRequest(ctl, 'STATUS')).data.pty.rows;
  const says = async (/** @type {string} */ word) => {
    term.write(`${word}\r`);
    await waitFor(async () => (await shown(term)).above.includes(`RECEIVED: ${word}`), 10000, `${word} to come back`);
    // the box is drawn after it, in the same write
    await waitFor(async () => (await shown(term)).above.at(-1) === '  mode', 10000, 'the prompt under it');
    const { above, prompts } = await shown(term);
    assert.equal(prompts, 1, above.join('\n'));
    assert.deepEqual(above.slice(-6), [`RECEIVED: ${word}`, `${'─'.repeat(20)} prompt`, '❯', '─'.repeat(20), '  model', '  mode']);
  };
  await waitFor(async () => await rows() === 49, 20000, 'the session to take the terminal\'s height');
  await says('first');

  const small = ccsIn(t, ctx, ['a', 'tall'], 103, 20);
  await waitFor(async () => await rows() === 20, 20000, 'the session to take the smaller terminal\'s height');
  await says('second');
  small.write('\x1a');
  await small.exited;
  await waitFor(async () => await rows() === 49, 20000, 'the session to have its height back');
  await says('third');
});
