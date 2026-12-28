'use strict';
// @ts-check
/**
 * The icons of the bar's buttons: a terminal has them once its user has said that they show, and one that looks otherwise, which is
 * the same terminal without the font, has the plain ones, with nothing to set. The terminal is VS Code's (xterm.js), and
 * says here what VS Code's does of itself: its name, and its size, which is its font's.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');
const { makeCcsEnv, runCcs, waitFor, REPO } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';
const [COLS, ROWS] = [100, 30];
/** A cell in pixels: of the font with the icons, and of the one that is there without it. */
const [NERD, PLAIN] = [[9, 20], [9.03, 18]];
const ROUND = /\ue0b6ccs\ue0b4/;

/** @param {import('node:test').TestContext} t @param {any} ctx @param {string[]} args @param {number[]|null} cell */
function ccsIn(t, ctx, args, cell) {
  const term = spawnInTerminal({ file: process.execPath, args: [path.join(REPO, 'bin/ccs.js'), ...args], env: ctx.env, cwd: ctx.work, cols: COLS, rows: ROWS });
  if (cell) {
    term.term.options.windowOptions = { getWinSizePixels: true };                                     // as VS Code has it
    term.term.parser.registerCsiHandler({ prefix: '>', final: 'q' }, () => { term.write('\x1bP>|xterm.js(6.1.0)\x1b\\'); return true; });
    term.term.parser.registerCsiHandler({ final: 't' }, (/** @type {any} */ p) => {
      if (p[0] !== 14) return false;
      term.write(`\x1b[4;${Math.round(cell[1] * ROWS)};${Math.round(cell[0] * COLS)}t`);
      return true;
    });
  }
  t.after(() => term.kill());
  return term;
}

/** The bar an attached terminal gets. @param {import('node:test').TestContext} t @param {any} ctx @param {number[]|null} cell */
async function barIn(t, ctx, cell) {
  const term = ccsIn(t, ctx, ['a', 'one'], cell);
  const bar = async () => (await term.screen()).at(-1) || '';
  await waitFor(async () => /Detach/.test(await bar()), 30000, 'the bar');
  const said = await bar();
  term.write('\x1a');
  assert.equal((await term.exited).exitCode, 0);
  assert.doesNotMatch((await term.lines()).join('\n'), /xterm\.js|\dt\b/, 'nothing it said of itself was typed at the session');
  return said;
}

test('the icons are where their user has seen them, and nowhere else', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t, { echo: { frame: true }, config: { overlay: { nerdFont: true } } });
  assert.equal((await runCcs(ctx, ['new', 'one', '--no-attach'])).code, 0);
  assert.match(await barIn(t, ctx, PLAIN), ROUND, 'true is for every terminal');

  const asked = ccsIn(t, ctx, ['font'], NERD);
  await asked.waitText(/\ue0b6\u{f03eb} ccs\ue0b4[^]*\[y\/N\]/u, 20000);
  asked.write('y\r');
  await asked.waitText(/took overlay\.nerdFont out of [^]*the bar has the icons in this terminal/, 10000);
  assert.equal((await asked.exited).exitCode, 0);
  assert.equal(JSON.parse(fs.readFileSync(ctx.configFile, 'utf8')).overlay, undefined);

  assert.match(await barIn(t, ctx, NERD), ROUND);
  assert.doesNotMatch(await barIn(t, ctx, PLAIN), /[\ue000-\uf8ff]|[\u{f0000}-\u{ffffd}]/u, 'the same terminal without the font');
  assert.match(await barIn(t, ctx, null), /^ ccs {2}one .*⇤ Detach/, 'one that does not say');

  const no = ccsIn(t, ctx, ['font', 'no'], NERD);
  await no.waitText(/keeps the plain look here/, 20000);
  assert.doesNotMatch(await barIn(t, ctx, NERD), ROUND);
});

test('font without a terminal, or in one that does not say what it is, says what to do', { timeout: 60000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  const r = await runCcs(ctx, ['font', 'yes']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /run this in the terminal it is about/);
  const term = ccsIn(t, ctx, ['font', 'yes'], null);
  await term.waitText(/does not say what it is[^]*"nerdFont": true/, 20000);
  assert.equal(fs.existsSync(ctx.paths.fontsFile), false);
});
