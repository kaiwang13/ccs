'use strict';
// @ts-check
/**
 * `node src/ccsd/main.js`: one per user, and a second one leaves at once. With `--next` it is to take the place of the one there
 * is, and waits for that to go: every session's server starts a ccsd of its own version within a second of there being none, and
 * one that starts only then may find another version's there.
 */
const fs = require('node:fs');
const { createLogger } = require('nmux/base/log');
const { tryLock, isLocked } = require('nmux/platform/locks');
const { ensureRuntime } = require('nmux/platform/runtime');
const { resolvePaths } = require('../common/paths.js');
const { loadConfig } = require('../common/config.js');
const { createRegistry } = require('../common/registry.js');
const { closeNfsWorker } = require('../common/nfsworker.js');
const { Ccsd } = require('./daemon.js');
const { Follower } = require('./follow.js');

/** @param {any} paths */
const lockFile = (paths) => `${paths.runtimeDir}/locks/ccsd.lock`;

/** Where one that waits for the lock says so, by its pid. @param {any} paths */
const nextFile = (paths) => paths.ccsdNextFile;

/** Whether one is running. @param {any} paths */
const isRunning = (paths) => isLocked(lockFile(paths));

const NEXT_WAIT_MS = 15000;
const NEXT_POLL_MS = 5;

/** The lock, once whoever has it lets go, or null if it does not. @param {any} paths */
async function lockNext(paths) {
  fs.writeFileSync(nextFile(paths), `${process.pid}\n`, { mode: 0o600 });
  try {
    for (const until = Date.now() + NEXT_WAIT_MS; Date.now() < until;) {
      const lock = tryLock(lockFile(paths));
      if (lock) return lock;
      await new Promise((r) => setTimeout(r, NEXT_POLL_MS));
    }
    return null;
  } finally { fs.rmSync(nextFile(paths), { force: true }); }
}

async function main() {
  const paths = resolvePaths(process.env);
  ensureRuntime(paths);
  const lock = tryLock(lockFile(paths)) || (process.argv.includes('--next') ? await lockNext(paths) : null);
  if (!lock) return 0;
  // Which process holds it, for a person or a test to find on a system where another process's environment cannot be read.
  fs.ftruncateSync(lock.fd, 0);
  fs.writeSync(lock.fd, `${process.pid}\n`, 0);
  const log = createLogger({ file: paths.logFile('ccsd', 'ccsd'), comp: 'ccsd' });
  const config = loadConfig(paths.configFile, (key) => log.warn('config.invalid', { key }));
  const registry = createRegistry(paths, { nfsTimeoutMs: config.registry.nfsTimeoutMs });
  process.on('SIGHUP', () => {});
  await new Promise((resolve) => {
    const leave = () => { daemon.close().finally(() => resolve(undefined)); };
    const daemon = new Ccsd({ paths, config, registry, log, onIdle: leave, follower: new Follower({ paths, registry, log, leave }) });
    process.on('SIGTERM', leave);
    log.info('ccsd.started', {});
    daemon.start();
  });
  log.info('ccsd.exit', {});
  closeNfsWorker();
  lock.release();
  return 0;
}

if (require.main === module) {
  require('../common/warnings.js').suppressExperimentalSqliteWarning();
  main().then((code) => process.exit(code), (e) => { process.stderr.write(`ccsd: ${e && e.stack}\n`); process.exit(1); });
}

module.exports = { main, isRunning, lockFile, nextFile };
