'use strict';
// @ts-check
/**
 * Running sessions follow the installed ccs by themselves: `current` names another release, and within moments ccsd is that one's
 * and has taken every session over, but for one that is being typed at, which has its turn after. A release whose ccsd does not
 * start gets none, and one that fails with the first session leaves the others alone and says so. The installation is a small one of
 * copies of this checkout.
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
const { makeCcsEnv, runCcs, waitFor } = require('../helpers/ccsenv.js');
const { spawnInTerminal } = require('../helpers/ptyterm.js');
const { release } = require('../helpers/release.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';
const BROKEN = "'use strict';\nprocess.exit(1);";

/** An installation with these releases, `a` being the installed one, and sessions of it. */
async function installed(/** @type {import('node:test').TestContext} */ t, /** @type {Record<string, any>} */ others, /** @type {string[]} */ names, config = {}) {
  const ctx = makeCcsEnv(t, { config: { start: { staggerMs: 50, readyTimeoutMs: 4000 }, size: { defaultCols: 100, defaultRows: 30 }, ...config } });
  const at = path.join(ctx.root, 'inst');
  for (const [name, change] of Object.entries({ a: {}, ...others })) release(path.join(at, 'releases', name), change);
  const use = (/** @type {string} */ name) => {                                         // as the installer does it
    fs.symlinkSync(path.join(at, 'releases', name), path.join(at, 'current.new'));
    fs.renameSync(path.join(at, 'current.new'), path.join(at, 'current'));
  };
  use('a');
  const ccs = (/** @type {string[]} */ ...args) => runCcs(ctx, args, { ccs: path.join(at, 'current/bin/ccs.js') });
  for (const n of names) { const r = await ccs('new', n, '--no-attach'); assert.equal(r.code, 0, r.stderr); }
  /** @type {Record<string, string>} */
  const ids = Object.fromEntries(JSON.parse((await ccs('ls', '--json')).stdout).map((/** @type {any} */ r) => [r.name, r.id]));
  // away for a moment while its server is replaced
  const status = async (/** @type {string} */ n) => {
    /** @type {any} */ let data = null;
    await waitFor(async () => { data = (await controlRequest(ctx.paths.ctlSock(ids[n]), 'STATUS', {}, { timeoutMs: 3000 }).catch(() => ({ data: null }))).data; return data; }, 10000, `${n} to answer`);
    return data;
  };
  const mainOf = (/** @type {string} */ r) => path.join(at, 'releases', r, 'src/ccsd/main.js');
  /** The release a session is under, by what it was started from. */
  const under = (/** @type {string} */ n) => {
    const spec = JSON.parse(fs.readFileSync(path.join(ctx.paths.sessionDir(ids[n]), 'session.json'), 'utf8'));
    return path.basename(path.dirname(path.dirname(path.dirname(spec.managed.command.argv[1]))));
  };
  /** The release ccsd is of. */
  const ccsd = () => {
    const pid = Number(fs.readFileSync(lockFile(ctx.paths), 'utf8').trim());
    const p = listProcesses().find((x) => x.pid === pid);
    return p && p.argv ? Object.keys({ a: 1, ...others }).find((r) => /** @type {string} */ (p.argv).includes(mainOf(r))) : undefined;
  };
  const agents = async () => Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await status(n)).child.pid])));
  for (const n of names) await waitFor(async () => (await status(n)).lifecycle === 'RUNNING', 20000, `${n} to run`);
  return { ctx, at, use, ccs, status, under, ccsd, agents, names };
}

test('sessions go on under a newly installed release by themselves, one that is typed at once it is left alone', { timeout: 150000, skip }, async (t) => {
  const e = await installed(t, { b: { 'src/sessiond/messages.js': (/** @type {string} */ s) => s.replace("const STILL = 'still running'", "const STILL = 'running on'") } }, ['one', 'two', 'three']);
  const before = await e.agents();
  const term = spawnInTerminal({ file: process.execPath, args: [path.join(e.at, 'current/bin/ccs.js'), 'a', 'one'], env: e.ctx.env, cwd: e.ctx.work });
  t.after(() => term.kill());
  await term.waitText(/history line 40/, 30000);
  let typed = '';
  const typing = setInterval(() => { typed += 'k'; term.write('k'); }, 700);
  t.after(() => clearInterval(typing));

  e.use('b');
  await waitFor(() => e.ccsd() === 'b', 30000, 'the installed release\'s ccsd');
  await waitFor(() => e.under('two') === 'b' && e.under('three') === 'b', 30000, 'the sessions nobody types at to follow');
  await new Promise((r) => setTimeout(r, 3000));                                        // it would have had its turn by now
  assert.equal(e.under('one'), 'a', 'not while someone types at it');
  assert.match((await e.ccs('ls')).stderr, /1 running session is on another version of ccs: one\n +each moves by itself once nobody has typed in it for a moment/);
  clearInterval(typing);
  await waitFor(() => e.under('one') === 'b', 30000, 'and then it follows too');
  await waitFor(async () => (await e.status('one')).clients.some((/** @type {any} */ c) => c.release.includes('/releases/b#')), 20000, 'its terminal\'s client');
  term.write('\r');
  await term.waitText(new RegExp(`RECEIVED: ${typed}$`, 'm'), 10000);
  assert.deepEqual(await e.agents(), before, 'no agent was stopped');
  for (const n of e.names) await waitFor(async () => (await e.status(n)).lifecycle === 'RUNNING', 10000, `${n} to be running`);
  assert.equal((await e.ccs('ls')).stderr, '');
});

test('a reload by hand as the release is installed, which is what the installer does, and following it do not get in each other\'s way', { timeout: 120000, skip }, async (t) => {
  const e = await installed(t, { b: {} }, ['one', 'two', 'three', 'four']);
  const before = await e.agents();
  e.use('b');
  const r = await e.ccs('reload', '--all');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /4 of 4 sessions run on this version/);
  await new Promise((res) => setTimeout(res, 8000));                                    // by when the one that followed would have come to it
  assert.equal(e.ccsd(), 'b');
  const log = fs.readFileSync(e.ctx.paths.logFile('ccsd', 'ccsd'), 'utf8');
  assert.doesNotMatch(log, /follow\.(failed|moved|next_ccsd_failed|error)/, 'there was nothing left for it');
  assert.deepEqual(await e.agents(), before);
  for (const n of e.names) assert.equal((await e.status(n)).lifecycle, 'RUNNING');
});

test('a release whose ccsd does not start gets no session, and one that fails with the first leaves the others alone', { timeout: 150000, skip }, async (t) => {
  const e = await installed(t, {
    dud: { 'src/ccsd/main.js': () => BROKEN },
    bad: { 'src/sessiond/takeover.js': (/** @type {string} */ s) => s.replace('const { process: next } = createSession(made, { recover: true, env: ', "const { process: next } = createSession(made, { recover: true, env: { NMUX_SERVER_BIN: '/bin/false' }, no: ") },
  }, ['one', 'two']);
  const before = await e.agents();
  e.use('dud');
  await waitFor(() => /follow\.next_ccsd_failed/.test(fs.readFileSync(e.ctx.paths.logFile('ccsd', 'ccsd'), 'utf8')), 30000, 'it to be tried');
  assert.equal(e.ccsd(), 'a', 'the one there was stays');
  assert.deepEqual([e.under('one'), e.under('two')], ['a', 'a']);

  e.use('bad');
  await waitFor(() => fs.existsSync(e.ctx.paths.followFile), 40000, 'the first session to be tried');
  await new Promise((r) => setTimeout(r, 4000));
  const log = fs.readFileSync(e.ctx.paths.logFile('ccsd', 'ccsd'), 'utf8');
  assert.equal(log.match(/"ev":"follow\.failed"/g)?.length, 1, 'and no other');
  assert.deepEqual([e.under('one'), e.under('two')], ['a', 'a']);
  assert.match((await e.ccs('ls')).stderr, /2 running sessions are on another version of ccs: \w+, \w+\n +moving them stopped at '(one|two)' \(its new server did not start\); they go on as they were · again: ccs reload --all/);
  assert.deepEqual(await e.agents(), before);
});

test('with update.follow off nothing moves until it is asked to', { timeout: 100000, skip }, async (t) => {
  const e = await installed(t, { b: {} }, ['one'], { update: { follow: false } });
  e.use('b');
  await new Promise((r) => setTimeout(r, 9000));                                        // settled, and a few looks more
  assert.deepEqual([e.ccsd(), e.under('one')], ['a', 'a']);
  assert.match((await e.ccs('ls')).stderr, /1 running session is on another version of ccs: one · ccs reload --all\n/);
  assert.equal((await e.ccs('reload', '--all')).code, 0);
  assert.deepEqual([e.ccsd(), e.under('one')], ['b', 'b']);
});
