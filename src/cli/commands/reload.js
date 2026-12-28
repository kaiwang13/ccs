'use strict';
// @ts-check
/**
 * `ccs reload NAME|--all`: a running session goes on under this version of ccs, and its agent does not notice. A session's
 * server can be replaced while its holder keeps the agent and its pty, which is what happens when one crashes; here the next
 * one is of this version (src/sessiond/takeover.js). Attached terminals come back by themselves, and their clients give way to
 * this version's; one from before that was possible stays what it was until it is attached again. If the new server does not come up, the session goes on under the old one.
 */
const fs = require('node:fs');
const { tryLock } = require('nmux/platform/locks');
const { parseArgs, UsageError } = require('../args.js');
const { resolveTarget } = require('../resolve.js');
const { recordName } = require('../../common/registry.js');
const { hasOldClient, takeOver, replaceCcsd, hasHolder } = require('../../sessiond/takeover.js');

/** ccsd moves one session at a time, which takes it this long at the most (src/ccsd/follow.js). */
const OTHER_DONE_MS = 30000;

/** @param {string} file @param {number} ms */
async function lockWithin(file, ms) {
  for (const until = Date.now() + ms; ;) {
    const lock = tryLock(file);
    if (lock || Date.now() > until) return lock;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** @param {string[]} argv @param {any} ctx */
async function run(argv, ctx) {
  const { flags, positional } = parseArgs(argv, { bool: ['--all'] });
  if (flags['--all'] ? positional.length : positional.length !== 1) throw new UsageError('usage: ccs reload NAME|--all');
  let targets;
  if (flags['--all']) targets = (await ctx.registry.list()).filter((/** @type {any} */ r) => hasHolder(ctx.paths, r.id));
  else {
    const rec = await resolveTarget({ registry: ctx.registry, query: positional[0], err: ctx.err });
    if (!rec) return 2;
    if (!hasHolder(ctx.paths, rec.id)) { ctx.err.write(`ccs: '${recordName(rec)}' is not running, and starts on this version: ccs a ${recordName(rec)}\n`); return 1; }
    targets = [rec];
  }
  if (!targets.length) { ctx.out.write('ccs: no running sessions\n'); return 0; }

  const lock = await lockWithin(ctx.paths.reloadLock, OTHER_DONE_MS);
  if (!lock) { ctx.err.write('ccs: sessions are being moved to another version already; try again in a moment\n'); return 1; }
  try { return await reload(targets, ctx); } finally { lock.release(); }
}

/** @param {any[]} targets @param {any} ctx @returns {Promise<number>} */
async function reload(targets, ctx) {
  fs.rmSync(ctx.paths.followFile, { force: true });                                    // what came of moving them by themselves starts over
  // first, so that it is there for the sessions as they come: it is this version's that knows how
  if (!(await replaceCcsd(ctx.paths, ctx.env))) ctx.err.write('ccs: the program that looks after the agents (ccsd) could not be replaced by this version\'s\n');
  let failed = 0;
  const attached = [];
  for (const rec of targets) {
    const name = recordName(rec);
    const r = await takeOver({ paths: ctx.paths, config: ctx.config, rec, env: ctx.env }).catch((/** @type {Error} */ e) => ({ ok: false, clients: 0, why: e.message }));
    if (r.ok) {
      ctx.out.write(`ccs: '${name}' runs on this version now; its agent never stopped\n`);
      if (r.clients) attached.push({ name, id: rec.id, clients: r.clients });
    } else {
      failed++;
      ctx.err.write(`ccs: '${name}' goes on under the version it had: ${r.why}\n`);
    }
  }
  if (targets.length > 1) ctx.out.write(`ccs: ${targets.length - failed} of ${targets.length} sessions run on this version${failed ? ` · again for the rest: ccs reload --all` : ''}\n`);
  const old = (await Promise.all(attached.map(async (a) => (await hasOldClient(ctx.paths, a.id, a.clients) ? a.name : null)))).filter(Boolean);
  if (old.length) ctx.out.write(`ccs: a terminal attached with an older ccs has the new keys and bar once you detach and attach again: ${old.join(', ')}\n`);
  return failed ? 1 : 0;
}

module.exports = { run };
