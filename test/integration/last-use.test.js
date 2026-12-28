'use strict';
// @ts-check
/** When a session's last terminal left is kept, whichever way it left and past the session's end, and `ccs ls` is in that order; `ccs restart --all`. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { closeNfsWorker } = require('../../src/common/nfsworker.js');
const { nmuxBin } = require('../../src/common/nmuxbin.js');
const { makeCcsEnv, runCcs, waitFor } = require('../helpers/ccsenv.js');
const { connectVirtualClient } = require('../helpers/vclient.js');

test.after(() => closeNfsWorker());
const skip = !nmuxBin(process.env) && 'no nmux binary: npm run nmux:build';

/** @param {any} ctx @returns {Promise<any[]>} */
const list = async (ctx) => JSON.parse((await runCcs(ctx, ['ls', '--json'])).stdout);
/** @param {any} ctx */
const names = async (ctx) => (await list(ctx)).map((r) => r.name);

test('ls has the sessions by when their last terminal left, those with one first, and remembers it over a stop and a restart', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  for (const name of ['aa', 'bb', 'cc']) assert.equal((await runCcs(ctx, ['new', name, '--no-attach'])).code, 0);
  assert.deepEqual(await names(ctx), ['cc', 'bb', 'aa'], 'none has had a terminal: the newest first');
  assert.ok((await list(ctx)).every((r) => r.lastDetachedAt === null));
  const ids = Object.fromEntries((await list(ctx)).map((r) => [r.name, r.id]));
  const attach = (/** @type {string} */ name) => connectVirtualClient({ sockPath: ctx.paths.ctlSock(ids[name]), cols: 100, rows: 30, label: name });
  const visit = async (/** @type {string} */ name) => {
    const c = await attach(name);
    c.close();
    await waitFor(async () => (await list(ctx)).find((r) => r.name === name).clients === 0, 10000, `${name}'s terminal to be gone`);
  };
  await visit('aa');
  await visit('bb');
  assert.deepEqual(await names(ctx), ['bb', 'aa', 'cc'], 'the last to be left first');
  const cc = await attach('cc');
  t.after(() => cc.close());
  await waitFor(async () => (await names(ctx))[0] === 'cc', 10000, 'the one with a terminal to be first');
  assert.match((await runCcs(ctx, ['ls'])).stdout, /DETACHED[^\n]*\n[^\n]* cc [^\n]*attached[^\n]*\n[^\n]* bb [^\n]*\ds ago[^\n]*\n[^\n]* aa [^\n]*\ds ago/);

  // stopping one sends its terminal away, and is when it left
  const left = (await list(ctx)).find((r) => r.name === 'aa').lastDetachedAt;
  const stopping = Date.now();
  assert.equal((await runCcs(ctx, ['stop', 'cc'])).code, 0);
  assert.equal((await runCcs(ctx, ['stop', 'aa'])).code, 0);
  const rows = await list(ctx);
  assert.deepEqual(rows.map((r) => r.name), ['cc', 'bb', 'aa']);
  assert.ok(Date.parse(rows[0].lastDetachedAt) >= stopping - 1000, `cc: ${rows[0].lastDetachedAt}`);
  assert.equal(rows[2].lastDetachedAt, left, 'aa had none to send away');
  assert.equal((await runCcs(ctx, ['restart', 'aa'])).code, 0);
  assert.equal((await list(ctx)).find((r) => r.name === 'aa').lastDetachedAt, left, 'nor does starting it again change that');
});

test('restart --all restarts what is meant to be running, and leaves what was stopped and the session it is run in', { timeout: 120000, skip }, async (t) => {
  const ctx = makeCcsEnv(t);
  for (const name of ['aa', 'bb', 'cc']) assert.equal((await runCcs(ctx, ['new', name, '--no-attach'])).code, 0);
  assert.equal((await runCcs(ctx, ['stop', 'bb'])).code, 0);
  const since = async () => Object.fromEntries((await list(ctx)).map((r) => [r.name, r.live ? r.id : null]));
  const ids = await since();
  const r = await runCcs(ctx, ['restart', '--all']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /restarted 2 of 2 sessions · 1 stopped with 'ccs stop' left as it is/);
  assert.equal((r.stdout.match(/^ccs: restarted '(aa|cc)'/gm) || []).length, 2);
  assert.deepEqual(await since(), ids, 'the same two run');

  const inside = await runCcs({ ...ctx, env: { ...ctx.env, CCS_ID: String(ids.aa) } }, ['restart', '--all']);
  assert.equal(inside.code, 1);
  assert.match(inside.stdout, /restarted 1 of 1 session /);
  assert.match(inside.stderr, /'aa' is the session this ran in, so it was left alone; from another terminal: ccs restart aa/);
  assert.equal((await runCcs(ctx, ['restart', '--all', 'aa'])).code, 2);
});
