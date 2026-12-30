'use strict';
// @ts-check
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { makeTempRoot } = require('./tmp');
const { makeSessionSpec, ROOT, NODE } = require('./spawn');
const { waitFor, sleep } = require('./waitfor');
const { hangupOnMasterClose } = require('../../src/common/platform/index.js');

const HOLDER = require.resolve('nmux/internal/holder/main');

/**
 * Starts a real holder running the fake claude, without any sessiond (sessiondCmd is empty unless given).
 * @param {import('node:test').TestContext} t
 * @param {{fakeArgs?: string[], timers?: object, sessiondCmd?: string[], ringBytes?: number}} [o]
 */
async function startHolder(t, { fakeArgs = [], timers = {}, sessiondCmd = [], ringBytes = 8 * 1024 * 1024 } = {}) {
  const tmp = makeTempRoot(t);
  const spec = makeSessionSpec(tmp, { id: 'hold01', fakeArgs, pty: { cols: 100, rows: 30 } });
  for (const d of ['s', 'log', 'run', 'locks']) fs.mkdirSync(path.join(tmp.root, d), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(tmp.root, 's', 'hold01'), { recursive: true, mode: 0o700 });
  const file = path.join(tmp.root, 's', 'hold01', 'holder-1.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 'nmux.holderspec/1', id: 'hold01', argv: spec.claude.argv, env: spec.claude.env, cwd: spec.claude.cwd, cols: 100, rows: 30,
    ringBytes, sessiondCmd, gen: 1, runtimeDir: tmp.root, timers: { noConnMs: 600000, ...timers } }), { mode: 0o600 });
  const child = spawn(NODE, [HOLDER, '--spec', file], { env: { ...process.env, CCS_RUNTIME_DIR: tmp.root }, stdio: ['ignore', 'ignore', 'pipe'] });
  /** @type {Promise<number|null>} */
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const sock = path.join(tmp.root, 's', 'hold01', 'pty.sock');
  await waitFor(() => fs.existsSync(sock), { timeoutMs: 5000, what: 'pty.sock' });
  return { tmp, child, exited, sock, logFile: path.join(tmp.root, 'log', 'hold01', 'holder.log') };
}

/**
 * pty.sock exists a moment before the holder listens on it.
 * @template T @param {() => Promise<T>} connect @returns {Promise<T>}
 */
function whenListening(connect) {
  return waitFor(async () => {
    try { return await connect(); } catch (e) { if (/** @type {any} */ (e).code !== 'ECONNREFUSED') throw e; return null; }
  }, { timeoutMs: 5000, what: 'the holder to listen' });
}

/**
 * Ends claude after its terminal was closed, the way the stop sequence does. Linux hangs it up, and it ends by itself.
 * macOS as a rule does not: it runs on and needs the SIGTERM. Now and then it ends by itself there too, and then there is
 * nobody left to signal.
 * @param {number} pid @param {() => boolean} ended  whether its EXIT has arrived
 */
async function endAfterClose(pid, ended) {
  if (hangupOnMasterClose) return;
  for (const until = Date.now() + 1000; Date.now() < until && !ended();) await sleep(25);
  if (ended()) return;
  try { process.kill(pid, 'SIGTERM'); } catch (e) { if (/** @type {any} */ (e).code !== 'ESRCH') throw e; }   // it has ended, and its EXIT is on the way
}

module.exports = { startHolder, whenListening, endAfterClose };
