'use strict';
// @ts-check
/**
 * The buttons of ccs's bar, end to end: `ccs attach` in a terminal as VS Code's is (xterm.js). The bar says that Alt+M has them
 * take the mouse; then the one under it lights up where it is, the session going on above, and a click does what its key does.
 * After that the mouse is nobody's, so that the terminal selects and scrolls as it did, and the agent sees none of it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { makeCcsEnv, runCcs, waitFor, REPO } = require('../helpers/ccsenv.js');
const { connectVirtualClient } = require('../helpers/vclient.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');
const { startFakeOpenAI } = require('../helpers/fakeopenai.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';
const COLS = 140;
const ROWS = 30;

/** `ccs a NAME` on a terminal of its own. @param {import('node:test').TestContext} t @param {any} ctx @param {string} name */
function attachIn(t, ctx, name) {
  const term = spawnInTerminal({ file: process.execPath, args: [path.join(REPO, 'bin/ccs.js'), 'a', name], env: ctx.env, cwd: ctx.work, cols: COLS, rows: ROWS });
  t.after(() => term.kill());
  return term;
}

/** @param {any} term */
const mouseOf = (term) => term.term.modes.mouseTrackingMode;
/** The terminal's last row. @param {any} term */
const bar = async (term) => (await term.screen()).at(-1) || '';
/** @param {any} term @param {RegExp} re */
const barSays = (term, re) => waitFor(async () => re.test(await bar(term)), 30000, `the bar to say ${re}`);

/** The buttons take the mouse. @param {any} term */
async function interactive(term) {
  term.write('\x1bm');
  await barSays(term, / [ \ue0b6]Esc ✕[ \ue0b4] [ \ue0b6]/);
  await waitFor(() => mouseOf(term) === 'any', 5000, 'the terminal to report the mouse, moves too');
}

/** The button with this word: where the mouse goes for it, and the colour it has now. @param {any} term @param {string} word */
async function button(term, word) {
  const col = (await bar(term)).indexOf(word) + 1;
  assert.ok(col > 0, `no ${word} on the bar: ${await bar(term)}`);
  const line = () => term.term.buffer.active.getLine(term.term.buffer.active.viewportY + ROWS - 1);
  return { at: `${col};${ROWS}`, colour: () => line().getCell(col - 1).getBgColor() };
}

/** @param {any} term @param {string} word */
async function click(term, word) {
  const { at } = await button(term, word);
  term.write(`\x1b[<35;${at}M\x1b[<0;${at}M\x1b[<0;${at}m\x1b[<35;3;3M`);
}

test('the bar is of buttons, which light up and are clicked where they are once Alt+M is pressed, the agent going on above', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t, { env: { CCS_CODEX_BIN: path.join(REPO, 'test/fake/fakecodex') } });
  const created = await runCcs(ctx, ['new', 'cx', '--agent', 'codex', '--no-attach']);
  assert.equal(created.code, 0, created.stderr);
  const id = JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout)[0].id;
  const term = attachIn(t, ctx, 'cx');
  await barSays(term, /^ ccs {2}cx · \w{3} \d+ \w{3} \d\d:\d\d {2,}Click buttons {2}Alt\+M {3}⇆ Switch Alt\+S▕ ⇤ Detach \^Z *$/);
  const other = await connectVirtualClient({ sockPath: ctx.paths.ctlSock(id), cols: COLS, rows: ROWS, label: 'ssh pts/91' });
  t.after(() => other.close());
  await barSays(term, / {2}Click buttons {2}Alt\+M {3}⇆ Switch Alt\+S▕ ⇤ Detach \^Z▕ ✕ Kick others Alt\+K *$/);
  const above = (await term.screen()).slice(0, -1);
  assert.match(above.join('\n'), /Fake Codex/);
  assert.equal(mouseOf(term), 'none');

  await interactive(term);
  assert.deepEqual((await term.screen()).slice(0, -1), above, 'nothing but the bar has changed');
  const kick = await button(term, 'Kick others');
  const detach = await button(term, 'Detach');
  await waitFor(() => kick.colour() === detach.colour(), 5000, 'the light that goes over the buttons to be past these two');
  const rest = kick.colour();
  term.write(`\x1b[<35;${kick.at}M`);
  await waitFor(() => kick.colour() !== rest, 5000, 'the button under the mouse to light up');
  await barSays(term, /^ ccs {2}Alt\+K {2}Detach the others {2,}Esc ✕ /);
  term.write('\x1b[<35;3;3M');
  await waitFor(() => kick.colour() === rest, 5000, 'and no longer once the mouse has moved off');
  await click(term, 'Kick others');
  assert.equal((await other.waitForBye(5000)).reason, 'KICKED');
  await barSays(term, /^ ccs {2}✓ Detached 1 terminal {2}/);
  await barSays(term, /^ ccs {2}cx · \w{3} \d+ \w{3} \d\d:\d\d {2,}Click buttons {2}Alt\+M {3}⇆ Switch Alt\+S▕ ⇤ Detach \^Z *$/);
  assert.equal(mouseOf(term), 'none', 'the terminal\'s own again');

  await interactive(term);
  await click(term, 'Detach');
  assert.equal((await term.exited).exitCode, 0);
  assert.match((await term.lines()).join('\n'), /── ccs · detached from cx \d\d:\d\d · still running · ccs a cx ──/);
  assert.equal(mouseOf(term), 'none');
});

test('on a Claude session too, where typing still reaches Claude, Esc or a click on its button ends it, an add-on\'s button is lent the terminal, and with a Nerd Font they have its icons and round ends', { timeout: 120000, skip }, async (t) => {
  const api = await startFakeOpenAI({ reply: (text) => `EN(${text})` });
  t.after(() => api.close());
  const ctx = makeCcsEnv(t, {
    config: { overlay: { nerdFont: true }, addons: { translate: { enabled: true, buttons: ['draft', 'compose', 'read', 'whole'], provider: { baseUrl: api.baseUrl, model: 'm', apiKeyEnv: 'TRANSLATE_TEST_KEY' } } } },
    env: { TRANSLATE_TEST_KEY: 'k1' },
  });
  assert.equal((await runCcs(ctx, ['new', 'tr', '--no-attach'])).code, 0);
  const term = attachIn(t, ctx, 'tr');
  await term.waitText(/history line 40/, 30000);
  term.write('hello\r');
  await term.waitText(/RECEIVED: hello/, 10000);
  const before = await term.screen();
  const stops = { Esc: async () => term.write('\x1b'), 'a click on its button': () => click(term, 'Esc ✕') };
  for (const [what, stop] of Object.entries(stops)) {
    await interactive(term);
    assert.match(await bar(term), /\ue0b6\u{f04e1} Switch Alt\+S▕ \u{f0343} Detach \^Z\ue0b4 \ue0b6\u{f05ca} English Alt\+G▕ \u{f03eb} Pad Alt\+E▕ \u{f14f7} Read Alt\+R▕ \u{f0369} Full reply Alt\+A\ue0b4/u);
    await stop();
    await waitFor(() => mouseOf(term) === 'none', 5000, `${what} to give the mouse back to the terminal`);
    await waitFor(async () => (await term.screen()).join('\n') === before.join('\n'), 5000, 'the screen to be as it was');
  }

  await interactive(term);
  term.write('typed\r');
  await term.waitText(/RECEIVED: typed/, 10000);
  assert.equal(mouseOf(term), 'any', 'the buttons have the mouse still');
  await click(term, 'Pad');
  await term.waitText(/ccs · tr · 中 → EN/, 10000);
  term.write('你好\x13');
  await term.waitText(/RECEIVED: EN\(你好\)/, 10000);
  term.write('after\r');
  await term.waitText(/RECEIVED: after$/m, 10000);
});
