'use strict';
// @ts-check
/**
 * A running session taken over by this version of ccs. The holder has the agent and its pty, and starts the next server when one
 * goes; a server told to terminate leaves the session to it. So the next one is started first, from a spec made by this
 * version, and waits for the lock the old one has; then the old one is told to go. The holder would start the old version's
 * again only if nothing had come by then, which is also what makes this safe: if the new one does not get on with the session,
 * the old spec is put back and the old server returns.
 */
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tryLock, isLocked } = require('nmux/platform/locks');
const { controlRequest, createSession } = require('nmux/sdk');
const { writeAtomic } = require('nmux/base/atomic');
const { isSameProcess } = require('../common/procinfo.js');
const { hostEnv } = require('../common/nmuxbin.js');
const { loadScreens } = require('../claude/screens.js');
const { CCSD_MAIN, hostSpec } = require('./agentsession.js');
const { buildSessionSpec } = require('./startspec.js');
const { isRunning, lockFile } = require('../ccsd/main.js');

/** The next server is waiting for the lock by then: it reads one file before that. */
const NEXT_READY_MS = 300;
const TAKEN_OVER_MS = 20000;
const CCSD_LEAVES_MS = 5000;
const POLL_MS = 50;
/** Where a session is once a server has it in hand. */
const IN_HAND = new Set(['RUNNING', 'SETUP_GATED', 'SUSPENDED', 'STARTING_SLOW']);
/** And on its way there, for a moment. */
const UNDER_WAY = new Set(['STARTING', 'RECOVERING']);
const SETTLES_MS = 10000;

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Whether there is an agent running for this session. @param {any} paths @param {string} id */
const hasHolder = (paths, id) => isLocked(paths.holderLock(id));

/** @param {string} file @returns {any} */
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

/** @param {any} paths @param {string} id @returns {Promise<any>} what the session says of itself, or null */
async function statusOf(paths, id) {
  try {
    const r = await controlRequest(paths.ctlSock(id), 'STATUS', {}, { timeoutMs: 2000, label: 'ccs-reload' });
    return r.ok ? r.data : null;
  } catch { return null; }
}

/** The process serving this session, as its own record names it, if it is still that one. @param {any} paths @param {string} id */
function serverOf(paths, id) {
  const own = readJson(path.join(paths.sessionDir(id), 'state.json'));
  const w = own && own.writer;
  return w && isLocked(paths.sessiondLock(id)) && isSameProcess(w.pid, w.procStart) ? w.pid : null;
}

const agentPid = (/** @type {any} */ status) => (status && status.claude ? status.claude.pid : null);

/**
 * @param {{paths: any, config: any, rec: any, env: Record<string, string|undefined>, waitMs?: number, serverEnv?: Record<string, string|undefined>}} a
 *   serverEnv: what the next server is started with, for tests
 * @returns {Promise<{ok: boolean, clients: number, why?: string}>} clients: how many terminals were attached with a client from before
 *   there was one that gives way to the next release's
 */
async function takeOver({ paths, config, rec, env, waitMs = TAKEN_OVER_MS, serverEnv }) {
  const id = rec.id;
  const file = path.join(paths.sessionDir(id), 'session.json');
  const no = (/** @type {string} */ why) => ({ ok: false, clients: 0, why });
  const launch = tryLock(path.join(paths.sessionDir(id), 'launch.lock'));
  if (!launch) return no('it is being started');
  try {
    let before = await statusOf(paths, id);
    for (const until = Date.now() + SETTLES_MS; before && UNDER_WAY.has(before.lifecycle) && Date.now() < until;) {
      await sleep(POLL_MS);
      before = await statusOf(paths, id);
    }
    const old = serverOf(paths, id);
    if (!before || !old) return no('its server does not answer');
    if (!IN_HAND.has(before.lifecycle)) return no(`it is ${String(before.lifecycle).toLowerCase()}`);
    const had = readJson(file);
    if (!had) return no('what it was started from cannot be read');
    const spec = await buildSessionSpec(id, paths, { config, rec });
    // the session as it is, not as a new one would start
    const made = { ...hostSpec({ ...spec, name: before.name || spec.name }, config, loadScreens(spec.claude.version)), pty: before.pty };

    const { process: next } = createSession(made, { recover: true, env: serverEnv || hostEnv({ ...env, UV_THREADPOOL_SIZE: '16' }) });
    let gone = false;
    next.on('exit', () => { gone = true; });
    next.on('error', () => { gone = true; });
    await sleep(NEXT_READY_MS);
    if (gone) { writeAtomic(file, had); return no('its new server did not start'); }                 // the old one was never told
    process.kill(old, 'SIGTERM');

    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && !gone) {
      if (serverOf(paths, id) === next.pid) {
        const now = await statusOf(paths, id);
        if (now && IN_HAND.has(now.lifecycle) && agentPid(now) === agentPid(before)) return { ok: true, clients: (before.clients || []).filter((/** @type {any} */ c) => !c.release).length };
        if (now && now.lifecycle === 'BLOCKED') break;
      }
      await sleep(POLL_MS);
    }
    writeAtomic(file, had);                                                                         // before the holder starts the old one from it
    if (!gone && next.pid) { try { process.kill(next.pid, 'SIGTERM'); } catch { /* it has just gone */ } }
    return no('its new server did not get on with it');
  } finally { launch.release(); }
}

/**
 * The one ccsd there is replaced by this version's, which takes on every session, those still under an older version too.
 * @param {any} paths @param {Record<string, string|undefined>} env @returns {Promise<boolean>} whether this version's is there now
 */
async function replaceCcsd(paths, env) {
  const running = isRunning(paths);
  if (running) {
    const pid = Number(fs.readFileSync(lockFile(paths), 'utf8').trim());                            // written by whoever holds the lock
    if (!Number.isSafeInteger(pid) || pid <= 1) return false;
    try { process.kill(pid, 'SIGTERM'); } catch { /* it has just left */ }
    const deadline = Date.now() + CCSD_LEAVES_MS;
    while (isRunning(paths) && Date.now() < deadline) await sleep(POLL_MS);
    if (isRunning(paths)) return false;
  }
  const child = cp.spawn(process.execPath, [CCSD_MAIN], { detached: true, stdio: 'ignore', cwd: '/', env: { ...env, UV_THREADPOOL_SIZE: '16' } });
  child.unref();
  return true;
}

module.exports = { takeOver, replaceCcsd, hasHolder, serverOf };
