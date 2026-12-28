'use strict';
// @ts-check
/**
 * `ccs reload NAME|--all`: a running session goes on under this version of ccs, and its agent does not notice. A session's
 * server can be replaced while its holder keeps the agent and its pty, which is what happens when one crashes; here the next
 * one is of this version (src/sessiond/takeover.js). Attached terminals come back by themselves, and their clients give way to
 * this version's; one from before that was possible stays what it was until it is attached again. If the new server does not come up, the session goes on under the old one.
 */
const { parseArgs, UsageError } = require('../args.js');
const { resolveTarget } = require('../resolve.js');
const { recordName } = require('../../common/registry.js');
const { takeOver, replaceCcsd, hasHolder } = require('../../sessiond/takeover.js');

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

  let failed = 0;
  const attached = [];
  for (const rec of targets) {
    const name = recordName(rec);
    const r = await takeOver({ paths: ctx.paths, config: ctx.config, rec, env: ctx.env }).catch((/** @type {Error} */ e) => ({ ok: false, clients: 0, why: e.message }));
    if (r.ok) {
      ctx.out.write(`ccs: '${name}' runs on this version now; its agent never stopped\n`);
      if (r.clients) attached.push(name);
    } else {
      failed++;
      ctx.err.write(`ccs: '${name}' goes on under the version it had: ${r.why}\n`);
    }
  }
  if (failed < targets.length && !(await replaceCcsd(ctx.paths, ctx.env))) {
    ctx.err.write('ccs: the program that looks after the agents (ccsd) is still the old one; it leaves with the last session\n');
  }
  if (attached.length) ctx.out.write(`ccs: a terminal attached with an older ccs has the new keys and bar once you detach and attach again: ${attached.join(', ')}\n`);
  return failed ? 1 : 0;
}

module.exports = { run };
