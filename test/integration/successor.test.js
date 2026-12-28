'use strict';
// @ts-check
/**
 * A terminal attached to a session that goes on under another release: its client gives way to that release's, in the same process
 * and window, with nothing typed lost and nothing on the screen twice. The other release is a copy of this one with a key and a
 * word of its own. One whose client does not start leaves the terminal with the client it had.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { controlRequest } = require('nmux/internal/wire/ctlclient');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');
const { listProcesses } = require('../../src/common/procinfo.js');
const { lockFile } = require('../../src/ccsd/main.js');
const { makeCcsEnv, runCcs, waitFor, REPO } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';

/** Another release beside this one: `change` is what its messages.js has otherwise. @param {string} dir @param {(s: string) => string} change */
function release(dir, change) {
  for (const d of ['src', 'bin', 'addons']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true, filter: (f) => !f.includes('node_modules') });
  for (const d of ['node_modules', 'libexec', 'vendor']) fs.symlinkSync(path.join(REPO, d), path.join(dir, d));
  fs.copyFileSync(path.join(REPO, 'package.json'), path.join(dir, 'package.json'));
  const file = path.join(dir, 'src/sessiond/messages.js');
  const text = fs.readFileSync(file, 'utf8');
  const changed = change(text);
  assert.notEqual(changed, text);
  fs.writeFileSync(file, changed);
  return path.join(dir, 'bin/ccs.js');
}

/** @param {any} ctx @param {string} id */
const status = async (ctx, id) => (await controlRequest(ctx.paths.ctlSock(id), 'STATUS', {}, { timeoutMs: 3000 })).data;

/** A session, 100 columns wide, with a terminal attached to it. @param {import('node:test').TestContext} t @param {any} ctx @param {number} [cols] */
async function attached(t, ctx, cols = 100) {
  assert.equal((await runCcs(ctx, ['new', 'one', '--no-attach'])).code, 0);
  const id = JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout)[0].id;
  const term = spawnInTerminal({ file: '/bin/sh', args: ['-c', `stty -echoctl; '${process.execPath}' '${path.join(REPO, 'bin/ccs.js')}' a one; echo "left $?"; stty -a`], env: ctx.env, cwd: ctx.work, cols });
  t.after(() => term.kill());
  await term.waitText(/history line 40/, 30000);
  term.write('first\r');
  await term.waitText(/RECEIVED: first/, 15000);
  const [client] = (await status(ctx, id)).clients;
  assert.ok(client.release.startsWith(`${REPO}#`), 'it says which release it is of');
  return { id, term, client };
}

test('the terminal attached to a session that goes on under another release has that one\'s client, with nothing lost or twice', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  const next = release(path.join(ctx.root, 'next'), (s) => s.replace("'M-k': 'kick-others'", "'M-k': 'kick-others', 'M-q': 'detach'").replace("const STILL = 'still running'", "const STILL = 'running on'"));
  const { id, term } = await attached(t, ctx);
  const agent = (await status(ctx, id)).claude.pid;

  const r = await runCcs(ctx, ['reload', 'one'], { ccs: next });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /detach and attach again/, 'there is nothing for its user to do');
  await waitFor(async () => (await status(ctx, id)).clients.length === 1, 10000, 'the terminal to be back');
  const typed = 'typed while one client gives way to another';
  for (const c of typed) { term.write(c); await new Promise((res) => setTimeout(res, 25)); }
  await waitFor(async () => { const c = (await status(ctx, id)).clients; return c.length === 1 && c[0].release.startsWith(path.join(ctx.root, 'next')); }, 15000, 'the client of the next release');
  term.write('\r');
  await term.waitText(new RegExp(`RECEIVED: ${typed}$`, 'm'), 10000);
  assert.equal((await status(ctx, id)).claude.pid, agent);
  const lines = (await term.lines()).join('\n');
  assert.equal(lines.match(/RECEIVED: first/g)?.length, 1, 'what was there is there once');
  assert.equal(lines.match(/history line 40$/gm)?.length, 1);

  term.write('\x1bq');                                                                             // a key only the next release has
  await term.waitText(/detached from one \d\d:\d\d · running on · ccs a one/, 10000);
  await term.waitText(/left 0[^]*;/, 10000);
  await term.exited;
  const modes = (await term.lines()).join('\n').split('left 0')[1];
  assert.match(modes, /(?<!-)icanon/, 'the terminal is as it was before the first of them');
  assert.match(modes, /(?<!-)echo\b/);
});

test('a next release whose client does not start leaves the terminal with the one it had', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  // a plan that names no binary there is
  const next = release(path.join(ctx.root, 'next'), (s) => `${s}\nif (process.argv.includes('__attach-plan')) { process.stdout.write('{"bin":"/nowhere/nmux","spec":{}}\\n'); process.exit(0); }\n`);
  const { id, term, client } = await attached(t, ctx);
  assert.equal((await runCcs(ctx, ['reload', 'one'], { ccs: next })).code, 0);
  await waitFor(async () => (await status(ctx, id)).clients.length === 1, 10000, 'the terminal to be back');
  term.write('second\r');
  await term.waitText(/RECEIVED: second/, 15000);
  await new Promise((res) => setTimeout(res, 1500));                                                // the time it takes to be told, tried and not taken
  assert.equal((await status(ctx, id)).clients[0].release, client.release);
  term.write('\x1a');
  await term.waitText(/detached from one \d\d:\d\d · still running/, 10000);
});

test('a client that gives way while its session is still growing to its terminal loses nothing either', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  const next = release(path.join(ctx.root, 'next'), (s) => s.replace("const STILL = 'still running'", "const STILL = 'running on'"));
  const { id, term } = await attached(t, ctx, 120);
  assert.equal((await runCcs(ctx, ['reload', 'one'], { ccs: next })).code, 0);
  await waitFor(async () => { const c = (await status(ctx, id)).clients; return c.length === 1 && c[0].release.startsWith(path.join(ctx.root, 'next')); }, 20000, 'the client of the next release');
  await waitFor(async () => (await status(ctx, id)).pty.cols === 120, 15000, 'the session to be as wide as its terminal');
  term.write('second\r');
  await term.waitText(/RECEIVED: second/, 15000);
  const lines = (await term.lines()).join('\n');
  for (const what of [/history line 1$/m, /history line 40$/m, /RECEIVED: first/]) assert.match(lines, what);
  term.write('\x1a');
  await term.waitText(/detached from one \d\d:\d\d · running on/, 10000);
});

test('the next release\'s ccsd is there after a reload, however slow it is to start and however many sessions start the old one', { timeout: 120000, skip }, async (t) => {
  // each session's server starts a ccsd of its own release within a second of there being none
  const ctx = makeCcsEnv(t, { config: { start: { staggerMs: 50, readyTimeoutMs: 4000 }, size: { defaultCols: 100, defaultRows: 30 } } });
  const next = release(path.join(ctx.root, 'next'), (s) => s.replace("const STILL = 'still running'", "const STILL = 'running on'"));
  const main = path.join(ctx.root, 'next/src/ccsd/main.js');
  fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace("'use strict';", "'use strict';\nif (require.main === module) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);"));
  for (let i = 0; i < 5; i++) assert.equal((await runCcs(ctx, ['new', `s${i}`, '--no-attach'])).code, 0);
  const r = await runCcs(ctx, ['reload', '--all'], { ccs: next });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /could not be replaced/);
  const pid = Number(fs.readFileSync(lockFile(ctx.paths), 'utf8').trim());
  assert.ok(listProcesses().some((p) => p.pid === pid && p.argv && p.argv.includes(main)), 'the ccsd there is the next release\'s');
  await waitFor(async () => JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout).every((/** @type {any} */ s) => s.lifecycle === 'RUNNING'), 10000, 'every session to be running');
});
