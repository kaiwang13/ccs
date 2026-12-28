'use strict';
// @ts-check
/**
 * Sessions follow the installed ccs: once another release is installed (`current`, beside the releases, names it), this ccsd gives
 * way to that one's, and that one takes the sessions over, one after another, as `ccs reload` does (src/sessiond/takeover.js). Each is
 * left alone while someone types at it, since its terminals are away for a moment.
 *
 * A release that does no good must not get far. Its ccsd has to say that it waits before this one goes. The first session it fails to
 * take over is the last it tries, all the others going on as they were; a later one that fails, when some have not, is tried a few
 * times more. What came of it is kept (`follow.json`), as a ccsd can go and come back meanwhile. A person's `ccs reload` starts over.
 */
const cp = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { tryLock, isLocked } = require('nmux/platform/locks');
const { controlRequest } = require('nmux/sdk');
const { writeAtomic } = require('nmux/base/atomic');
const { loadConfig } = require('../common/config.js');
const { ROOT, installedRelease } = require('../common/release.js');
const { CCSD_MAIN } = require('../sessiond/agentsession.js');

const TIMERS = Object.freeze({
  stepMs: 1000,                                                                        // between looks, and between two sessions
  settleMs: 5000,                                                                      // a release is the installed one this long first
  quietMs: 10000,                                                                      // nobody has typed at a session this long
  retryMs: [60000, 300000, 1800000],                                                   // after each failure; then it is left alone
  nextUpMs: 5000,
});
/** Asked and not ready, which is nobody's failure. */
const NOT_NOW_MS = 15000;

/** @typedef {{release: string, moved: number, stopped: null|{name: string, why: string}, failed: Record<string, {tries: number, notBefore: number, why: string}>}} Progress */

/** @param {string} file @returns {any} */
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

/** How far a release has got with the sessions. @param {any} paths @param {string} release @returns {Progress} */
function progressOf(paths, release) {
  const p = readJson(paths.followFile);
  return p && p.release === release ? p : { release, moved: 0, stopped: null, failed: {} };
}

/** Which release a session's server is of, by the ccsd it starts, or null for one from before there was one. @param {any} paths @param {string} id */
function ccsdOf(paths, id) {
  const spec = readJson(path.join(paths.sessionDir(id), 'session.json'));
  const command = spec && spec.agentSpec && spec.managed && spec.managed.command;
  return command && Array.isArray(command.argv) ? command.argv[1] : null;
}

/** The sessions whose agent runs under another release's server than this one's. @param {any} paths @returns {string[]} */
function onOtherReleases(paths) {
  /** @type {string[]} */ let ids = [];
  try { ids = fs.readdirSync(path.join(paths.runtimeDir, 's')); } catch { /* nothing yet */ }
  return ids.filter((id) => {
    const main = ccsdOf(paths, id);
    return main !== null && main !== CCSD_MAIN && isLocked(paths.holderLock(id));
  });
}

class Follower {
  /**
   * @param {{paths: any, registry: any, log: any, leave: () => void, timers?: Partial<typeof TIMERS>, takeOver?: Function, now?: () => number}} o
   *   leave: this ccsd goes, another being there for the lock
   */
  constructor({ paths, registry, log, leave, timers = {}, takeOver, now = Date.now }) {
    this.paths = paths;
    this.registry = registry;
    this.log = log;
    this.leave = leave;
    this.t = { ...TIMERS, ...timers };
    this.now = now;
    this.takeOver = takeOver || ((/** @type {any} */ a) => require('../sessiond/takeover.js').takeOver(a));
    this.nextStep = 0;
    this.busy = false;
    /** @type {{release: string, at: number, notBefore: number, tries: number}|null} another release, since when it is the installed one */
    this.other = null;
    /** Sessions to leave alone for now, and until when. @type {Map<string, number>} */
    this.later = new Map();
  }

  /** From ccsd's scan, several times a second: a step now and then, never two at once. */
  tick() {
    if (this.busy || this.now() < this.nextStep) return;
    this.busy = true;
    this._step().catch((e) => this.log.warn('follow.error', { error: String(e && e.message) }))
      .finally(() => { this.busy = false; this.nextStep = this.now() + this.t.stepMs; });
  }

  async _step() {
    const installed = installedRelease();
    if (installed === null) return;                                                    // a checkout, which nothing is installed over
    if (installed === ROOT) { this.other = null; await this._bring(); } else await this._giveWay(installed);
  }

  _follows() { return loadConfig(this.paths.configFile).update.follow; }

  /** @param {string} release */
  async _giveWay(release) {
    const now = this.now();
    if (!this.other || this.other.release !== release) this.other = { release, at: now, notBefore: 0, tries: 0 };
    const o = this.other;
    if (now - o.at < this.t.settleMs || now < o.notBefore || o.tries > this.t.retryMs.length || !this._follows()) return;
    const lock = tryLock(this.paths.reloadLock);                                       // an installer or a person is at it
    if (!lock) return;
    try {
      const main = path.join(release, 'src', 'ccsd', 'main.js');
      const own = path.join(release, 'runtime', 'bin', 'node');                          // a release package carries its own
      const child = cp.spawn(fs.existsSync(own) ? own : process.execPath, [main, '--next'], { detached: true, stdio: 'ignore', cwd: '/', env: process.env });
      let gone = false;
      child.on('exit', () => { gone = true; });
      child.on('error', () => { gone = true; });
      child.unref();
      const waits = () => { try { return Number(fs.readFileSync(this.paths.ccsdNextFile, 'utf8').trim()) === child.pid; } catch { return false; } };
      const until = Date.now() + this.t.nextUpMs;
      while (!waits() && !gone && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      if (waits() && !gone) {
        this.log.info('follow.gives_way', { release });
        this.leave();
        return;
      }
      if (!gone && child.pid) { try { process.kill(child.pid, 'SIGTERM'); } catch { /* it has just gone */ } }
      o.notBefore = this.now() + (this.t.retryMs[o.tries++] || 0);
      this.log.warn('follow.next_ccsd_failed', { release, tries: o.tries });
    } finally { lock.release(); }
  }

  /** One session of another release's, if there is one that nobody is typing at. */
  async _bring() {
    const now = this.now();
    const ids = onOtherReleases(this.paths);
    if (!ids.length) return;
    const p = progressOf(this.paths, ROOT);
    if (p.stopped) return;
    const ready = (/** @type {string} */ id) => {
      const f = p.failed[id];
      return (this.later.get(id) || 0) <= now && (!f || (f.tries <= this.t.retryMs.length && f.notBefore <= now));
    };
    for (const id of ids.filter(ready)) {
      if (!(await this._quiet(id))) continue;
      if (!this._follows()) return;
      const lock = tryLock(this.paths.reloadLock);
      if (!lock) return;
      try { await this._take(id, p); } finally { lock.release(); }
      return;
    }
  }

  /** Whether nobody has typed at a session for a while, or has just come to it. @param {string} id */
  async _quiet(id) {
    try {
      const r = await controlRequest(this.paths.ctlSock(id), 'CLIENTS', {}, { timeoutMs: 2000, label: 'ccsd-follow' });
      return r.ok && r.data.clients.every((/** @type {any} */ c) => Math.min(c.attachedMs, c.idleMs ?? Infinity) >= this.t.quietMs);
    } catch { return false; }
  }

  /** @param {string} id @param {Progress} p */
  async _take(id, p) {
    const rec = await this.registry.get(id);
    if (!rec) { this.later.set(id, this.now() + NOT_NOW_MS); return; }
    const r = await this.takeOver({ paths: this.paths, config: loadConfig(this.paths.configFile), rec, env: process.env })
      .catch((/** @type {Error} */ e) => ({ ok: false, tried: true, why: e.message }));
    if (r.ok) {
      p.moved++;
      delete p.failed[id];
      this.log.info('follow.moved', { id });
    } else if (!r.tried) {
      this.later.set(id, this.now() + NOT_NOW_MS);
      return;
    } else {
      const tries = ((p.failed[id] || {}).tries || 0) + 1;
      p.failed[id] = { tries, notBefore: this.now() + (this.t.retryMs[tries - 1] || 0), why: r.why };
      if (!p.moved) p.stopped = { name: rec.state && rec.state.lastName ? rec.state.lastName : rec.intent.nameAtCreate, why: r.why };
      this.log.warn('follow.failed', { id, tries, why: r.why, stopped: !!p.stopped });
    }
    writeAtomic(this.paths.followFile, p);
  }
}

module.exports = { Follower, onOtherReleases, progressOf };
