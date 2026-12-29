'use strict';
// @ts-check
/**
 * Going from one session to another in the terminal that is attached to the first (src/cli/switch.js): Alt+S, or its button on the bar,
 * has the other sessions; one is picked with the arrows, its number, its name or the mouse, and the same client process is attached to it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { controlRequest } = require('nmux/internal/wire/ctlclient');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');
const { makeCcsEnv, runCcs, waitFor, REPO } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';

/** Three sessions, with a terminal attached to the first. @param {import('node:test').TestContext} t @param {{cols?: number, rows?: number}} [size] */
async function three(t, { cols = 120, rows = 30 } = {}) {
  const ctx = makeCcsEnv(t);
  for (const name of ['one', 'two', 'three']) assert.equal((await runCcs(ctx, ['new', name, '--no-attach'])).code, 0);
  /** @type {Record<string, string>} */
  const ids = Object.fromEntries(JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout).map((/** @type {any} */ r) => [r.name, r.id]));
  const clients = async (/** @type {string} */ name) => {
    // one that was stopped has none
    const r = await controlRequest(ctx.paths.ctlSock(ids[name]), 'STATUS', {}, { timeoutMs: 3000 }).catch((e) => { if (e.code === 'ENOENT') return { data: { clients: [] } }; throw e; });
    return r.data.clients;
  };
  const term = spawnInTerminal({ file: '/bin/sh', args: ['-c', `stty -echoctl; '${process.execPath}' '${path.join(REPO, 'bin/ccs.js')}' a one; echo "left $?"; stty -a`], env: ctx.env, cwd: ctx.work, cols, rows });
  t.after(() => term.kill());
  await term.waitText(/history line 40/, 30000);
  await waitFor(async () => (await clients('one')).length === 1, 10000, 'the terminal to be attached');
  const screen = async () => (await term.screen()).join('\n');
  const says = (/** @type {RegExp} */ re) => waitFor(async () => re.test(await screen()), 15000, `the screen to say ${re}`).catch(async (e) => { throw new Error(`${e.message}\n${await screen()}`); });
  /** The client is attached to this session and to no other. @param {string} name */
  const isIn = async (name) => {
    await waitFor(async () => (await clients(name)).length === 1, 15000, `the terminal to be in ${name}`);
    for (const other of ['one', 'two', 'three']) if (other !== name) assert.equal((await clients(other)).length, 0, other);
    // it can be typed in, and nothing went anywhere else
    term.write(`to ${name}\r`);
    await term.waitText(new RegExp(`RECEIVED: to ${name}$`, 'm'), 10000);
  };
  return { ctx, ids, clients, term, screen, says, isIn };
}

test('Alt+S has the other sessions, and the terminal goes on in the one that is picked, and back, as one process', { timeout: 120000, skip }, async (t) => {
  const { clients, term, screen, says, isIn } = await three(t);
  const [{ label }] = await clients('one');
  term.write('\x1bs');
  await says(/ccs {2}Go on in another session .*from one/);
  await says(/1 {2}\S+ +· (?:idle|running)[^]*2 {2}\S+ +· (?:idle|running)/);
  assert.doesNotMatch(await screen(), /^. *\d {2}one\b/m, 'not the one it is in');
  term.write('thr');                                           // by its name
  await says(/^ ccs {2}thr/m);
  await waitFor(async () => !/\btwo\b/.test(await screen()), 5000, 'the others to be left out');
  term.write('\r');
  await isIn('three');
  assert.match((await term.lines()).join('\n'), /── ccs · one \d\d:\d\d · still running · three from here ──/);
  assert.equal((await clients('three'))[0].label, label);

  term.write('\x1bs');
  await says(/▌1 {2}one\b/);                                     // where it came from is first: the key and Enter go back
  term.write('\r');
  await isIn('one');
  assert.equal((await term.lines()).filter((l) => l === 'history line 7').length, 2, 'once from each session, though it was in one twice');

  term.write('\x1bs');
  await says(/▌1 {2}three\b/);
  term.write('\x1bs');                                         // the key again goes on through the list
  await says(/▌2 {2}two\b/);
  term.write('2');
  await isIn('two');

  term.write('\x1bs');
  await says(/Go on in another session/);
  term.write('\x1b');                                          // or it stays
  await waitFor(async () => !/Go on in another session/.test(await screen()), 10000, 'the list to go');
  await isIn('two');
  term.write('\x1a');
  await term.waitText(/left 0/, 15000);
  await term.waitText(/ icanon /, 5000);                       // the terminal is as it was before any of them
  assert.match((await term.lines()).join('\n'), / echo /);
});

test('the button on the bar opens the list, and a click in it goes there; a session that has just ended is not gone to', { timeout: 120000, skip }, async (t) => {
  const { ctx, term, screen, says, isIn } = await three(t, { cols: 140 });
  const click = async (/** @type {RegExp} */ re) => {
    const lines = await term.screen();
    const y = lines.findIndex((/** @type {string} */ l) => re.test(l));
    assert.ok(y >= 0, `${re} is not on the screen:\n${lines.join('\n')}`);
    const at = `${/** @type {any} */ (re.exec(lines[y])).index + 2};${y + 1}`;
    term.write(`\x1b[<35;${at}M`);
    await new Promise((r) => { setTimeout(r, 200); });
    term.write(`\x1b[<0;${at}M\x1b[<0;${at}m`);
  };
  term.write('\x1bm');
  await says(/Esc ✕/);
  await click(/ Switch /);
  await says(/\btwo\b/);
  await click(/\btwo\b/);
  await isIn('two');

  term.write('\x1bs');
  await says(/\bthree\b/);
  assert.equal((await runCcs(ctx, ['stop', 'three'])).code, 0);
  await waitFor(async () => !/\bthree\b/.test(await screen()), 10000, 'the session that ended to go from the list');
  term.write('nothing like it');
  await says(/No session is called that/);
  term.write('\r');
  term.write('\x1b\x1b');
  await waitFor(async () => !/ccs {2}/.test((await term.screen())[0]), 10000, 'the list to go');
  await isIn('two');
});
