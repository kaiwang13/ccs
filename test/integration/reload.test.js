'use strict';
// @ts-check
/**
 * `ccs reload`: another server under a session whose agent goes on. The agent is the same process before and after, everything it
 * printed is still there, an attached terminal comes back by itself, and ccsd is this version's. A next server that does not
 * start, or does and gives up, leaves the session under the one it had.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { controlRequest } = require('nmux/internal/wire/ctlclient');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');
const { lockFile } = require('../../src/ccsd/main.js');
const { serverOf } = require('../../src/sessiond/takeover.js');
const { makeCcsEnv, runCcs, waitFor, REPO } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';

/** @param {any} ctx @returns {Promise<any[]>} */
const ls = async (ctx) => JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout);
/** @param {any} ctx @param {string} name */
const idOf = async (ctx, name) => (await ls(ctx)).find((/** @type {any} */ r) => r.name === name).id;
/** @param {any} ctx @param {string} id */
const status = async (ctx, id) => (await controlRequest(ctx.paths.ctlSock(id), 'STATUS', {}, { timeoutMs: 3000 })).data;
/** @param {any} ctx */
const ccsdPid = (ctx) => Number(fs.readFileSync(lockFile(ctx.paths), 'utf8').trim()) || null;
/** The session under way, with its agent known. @param {any} ctx @param {string} id */
const running = (ctx, id) => waitFor(async () => { const s = await status(ctx, id).catch(() => null); return s && s.lifecycle === 'RUNNING' && s.claude.pid && s; }, 20000, 'the session to run');

test('a reloaded session has another server and the same agent, and the terminal attached to it goes on', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  for (const name of ['one', 'two']) assert.equal((await runCcs(ctx, ['new', name, '--no-attach'])).code, 0);
  const [one, two] = [await idOf(ctx, 'one'), await idOf(ctx, 'two')];
  const [before, other] = [await running(ctx, one), await running(ctx, two)];
  const [server, ccsd] = [serverOf(ctx.paths, one), ccsdPid(ctx)];
  const term = spawnInTerminal({ file: process.execPath, args: [path.join(REPO, 'bin/ccs.js'), 'a', 'one'], env: ctx.env, cwd: ctx.work });
  t.after(() => term.kill());
  await term.waitText(/history line 40/, 30000);
  term.write('first\r');
  await term.waitText(/RECEIVED: first/, 30000);

  const age = (await ls(ctx)).find((/** @type {any} */ r) => r.name === 'one').ageMs;
  const r = await runCcs(ctx, ['reload', '--all']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /'one' runs on this version now; its agent never stopped/);
  assert.doesNotMatch(r.stdout, /detach and attach again/, 'its client is of a release that sees to that itself');
  const after = await running(ctx, one);
  assert.equal(after.claude.pid, before.claude.pid, 'the agent is the same process');
  assert.equal((await running(ctx, two)).claude.pid, other.claude.pid);
  assert.notEqual(serverOf(ctx.paths, one), server, 'and its server another');
  assert.equal((await ls(ctx)).find((/** @type {any} */ r) => r.name === 'one').lifecycle, 'RUNNING');
  assert.ok((await ls(ctx)).find((/** @type {any} */ r) => r.name === 'one').ageMs >= age, 'as old as it was');
  await waitFor(() => ccsdPid(ctx) && ccsdPid(ctx) !== ccsd, 10000, 'another ccsd');

  term.write('second\r');
  await term.waitText(/RECEIVED: second/, 20000);
  const lines = (await term.lines()).join('\n');
  assert.equal(lines.match(/RECEIVED: first/g)?.length, 1, 'what was there is there once');
  await waitFor(async () => (await status(ctx, one)).claude.status, 15000, 'the new ccsd to have taken the session on');
});

/** A stand-in for Codex: what it needs it sets once, its page it draws once, and then only what changes in it, more of that than is kept. */
const CODEX = `#!/usr/bin/env node
const out = (s) => process.stdout.write(s);
out('\\x1b[?2004h');
const page = () => { let s = '\\x1b[2J'; for (let y = 1; y <= 20; y++) s += '\\x1b[' + y + ';1H\\x1b[39;49mpage row ' + y + ' of ' + process.stdout.columns; out(s); };
page();
process.stdout.on('resize', page);
let n = 0;
process.stdin.setRawMode(true);
process.stdin.on('data', () => {});
setInterval(() => { n++; let s = ''; for (let k = 0; k < 200; k++) s += '\\x1b[22;' + (1 + (k % 9)) + 'H\\x1b[38;2;95;95;95m\\x1b[49m' + 'recording'[k % 9] + '\\x1b[39;49m'; out(s + '\\x1b[23;1Htick ' + n + ' '); }, 5);
for (const sig of ['SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
`;

test('a session that has printed more than is kept has its whole screen under the next server, and the modes its agent set', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t, { config: { holder: { ringBytes: 65536 } } });
  ctx.env.CCS_CODEX_BIN = path.join(ctx.home, 'codex');
  fs.writeFileSync(ctx.env.CCS_CODEX_BIN, CODEX, { mode: 0o755 });
  assert.equal((await runCcs(ctx, ['new', 'cx', '--agent', 'codex', '--no-attach'])).code, 0);
  const id = await idOf(ctx, 'cx');
  const open = () => { const x = spawnInTerminal({ file: process.execPath, args: [path.join(REPO, 'bin/ccs.js'), 'a', 'cx'], env: ctx.env, cwd: ctx.work, cols: 100, rows: 30 }); t.after(() => x.kill()); return x; };
  const term = open();
  await term.waitText(/tick \d{2,}/, 30000);
  const page = async (/** @type {any} */ x) => (await x.screen()).filter((/** @type {string} */ l) => /^page row/.test(l));
  const before = await page(term);
  assert.equal(before.length, 20);
  for (let k = 0; k < 2; k++) {                       // and under the one after that, which has it from this one
    const { parsedBytes } = await status(ctx, id);
    await waitFor(async () => (await status(ctx, id)).parsedBytes > parsedBytes + 80000, 20000, 'more output than is kept');
    const r = await runCcs(ctx, ['reload', 'cx']);
    assert.equal(r.code, 0, r.stderr);
    assert.ok((await status(ctx, id)).historyTruncatedBefore > 0, 'it could not be read back from the start');
    const anew = open();
    await anew.waitText(/tick \d{2,}/, 20000);
    await waitFor(async () => (await page(anew)).length === 20, 10000, 'the page').catch(async () => { throw new Error((await anew.screen()).join('\n')); });
    assert.deepEqual(await page(anew), before);
    assert.doesNotMatch((await anew.lines()).join('\n'), /\d*;49m|^9m/m, 'no rest of a sequence');
    assert.equal(anew.term.modes.bracketedPasteMode, true, 'what is pasted there is a paste');
    await waitFor(async () => JSON.stringify(await page(term)) === JSON.stringify(before), 10000, 'the page in the terminal that was there');
    anew.kill();
    await anew.exited;
  }
});

test('a session with a long history whose agent is idle is taken over too, and is running at once', { timeout: 120000, skip }, async (t) => {
  // reading megabytes back takes the next server a while, in which ccsd hears of the agent's status and nothing changes it after
  const ctx = makeCcsEnv(t, { echo: { historyLines: 400000 } });
  assert.equal((await runCcs(ctx, ['new', 'one', '--no-attach'])).code, 0);
  const id = await idOf(ctx, 'one');
  const before = await running(ctx, id);
  await waitFor(async () => (await status(ctx, id)).parsedBytes > 6e6, 60000, 'the history to be there');
  for (let i = 0; i < 4; i++) {
    const server = serverOf(ctx.paths, id);
    const r = await runCcs(ctx, ['reload', 'one']);
    assert.equal(r.code, 0, `${i}: ${r.stderr}`);
    assert.notEqual(serverOf(ctx.paths, id), server);
    await waitFor(async () => (await status(ctx, id)).lifecycle === 'RUNNING', 5000, 'the session to be running, with nobody typing at it');
  }
  assert.equal((await status(ctx, id)).child.pid, before.child.pid);
});

test('a next server that does not start, or gives up, leaves the session under the one it had', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  assert.equal((await runCcs(ctx, ['new', 'one', '--no-attach'])).code, 0);
  const id = await idOf(ctx, 'one');
  const before = await running(ctx, id);
  const spec = path.join(ctx.paths.sessionDir(id), 'session.json');
  const had = fs.readFileSync(spec, 'utf8');

  const never = path.join(ctx.root, 'never');
  fs.writeFileSync(never, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const server = serverOf(ctx.paths, id);
  const a = await runCcs({ ...ctx, env: { ...ctx.env, CCS_NMUX_BIN: never } }, ['reload', 'one']);
  assert.equal(a.code, 1);
  assert.match(a.stderr, /'one' goes on under the version it had: its new server did not start/);
  assert.equal(serverOf(ctx.paths, id), server, 'the old one was never told to go');

  // it waits as a server does, and has gone by the time the session is its own
  const givesUp = path.join(ctx.root, 'gives-up');
  fs.writeFileSync(givesUp, '#!/bin/sh\nsleep 1\nexit 1\n', { mode: 0o755 });
  const b = await runCcs({ ...ctx, env: { ...ctx.env, CCS_NMUX_BIN: givesUp } }, ['reload', 'one']);
  assert.equal(b.code, 1);
  assert.match(b.stderr, /its new server did not get on with it/);
  const after = await running(ctx, id);
  assert.equal(after.claude.pid, before.claude.pid, 'the agent never stopped');
  assert.deepEqual(JSON.parse(fs.readFileSync(spec, 'utf8')), JSON.parse(had), 'and a server started from now on is the old one');
});

test('a session that is not running has nothing to reload', { timeout: 60000 }, async (t) => {
  const ctx = makeCcsEnv(t);
  assert.match((await runCcs(ctx, ['reload', '--all'])).stdout, /no running sessions/);
  assert.equal((await runCcs(ctx, ['new', 'one', '--no-attach'])).code, 0);
  assert.equal((await runCcs(ctx, ['stop', 'one'])).code, 0);
  const r = await runCcs(ctx, ['reload', 'one']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /'one' is not running, and starts on this version: ccs a one/);
  assert.equal((await runCcs(ctx, ['reload'])).code, 2);
});
