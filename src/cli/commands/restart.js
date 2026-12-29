'use strict';
// @ts-check
/**
 * `ccs restart NAME|--all`: a running session is stopped (the full §3.10 sequence, so Remote Control archives
 * cleanly) and started again with --resume; a FAILED/BLOCKED/EXITED/STOPPED one just starts. Either way
 * intent.retryGen is bumped (spec §3.12) — ccs restart never edits state.json.
 *
 * --all is every session that is meant to be running: one that was stopped with `ccs stop` stays stopped. They go one after
 * another, since starts wait for each other anyway, so each is away only for its own restart.
 */
const { parseArgs, UsageError } = require('../args.js');
const { resolveTarget } = require('../resolve.js');
const { recordName } = require('../../common/registry.js');
const { isLive, stopAndWait, stopTimeoutMs, startAndWait } = require('../lifecycle.js');
const { queryTermColors } = require('nmux/sdk');
const { reportStartFailure } = require('./attach.js');

/** @param {any} ctx @param {any} rec @param {{fg?: any, bg?: any}} termColors @returns {Promise<number>} */
async function restartOne(ctx, rec, termColors) {
  const name = recordName(rec);
  if (isLive(ctx.paths, rec.id)) {
    ctx.out.write(`ccs: stopping '${name}'…\n`);
    const r = await stopAndWait({ paths: ctx.paths, registry: ctx.registry, id: rec.id, timeoutMs: stopTimeoutMs(ctx.config) });
    if (!r.ok) { ctx.err.write(`ccs: '${name}' did not stop cleanly${r.stuck ? ' (stop stuck)' : ''}; not restarting — check 'ccs ls'\n`); return 1; }
  }
  await ctx.registry.updateIntent(rec.id, (/** @type {any} */ i) => {
    i.desired = 'running';
    i.retryGen = (i.retryGen || 0) + 1;
    if (termColors.fg || termColors.bg) i.termColors = termColors;
  });
  ctx.out.write(`ccs: starting '${name}'…\n`);
  const started = await startAndWait({ paths: ctx.paths, registry: ctx.registry, id: rec.id, env: ctx.env });
  if (!started.ok) return reportStartFailure(ctx, rec.id, name, started);
  ctx.out.write(`ccs: restarted '${name}' · ccs a ${name}\n`);
  return 0;
}

/** @param {string[]} argv @param {any} ctx */
async function run(argv, ctx) {
  const { flags, positional } = parseArgs(argv, { bool: ['--all'] });
  if (flags['--all'] ? positional.length : positional.length !== 1) throw new UsageError('usage: ccs restart NAME|--all');
  // Refresh the stored terminal colours from THIS terminal: picks them up for sessions created before this
  // feature existed, or restarted from a different terminal than the one that created them. Only overwrite
  // when something was actually captured, so a restart from a non-TTY context (e.g. a script) does not
  // wipe previously good colours.
  const colors = () => queryTermColors({ stdin: ctx.stdin, stdout: ctx.out });
  if (!flags['--all']) {
    const rec = await resolveTarget({ registry: ctx.registry, query: positional[0], err: ctx.err });
    return rec ? restartOne(ctx, rec, await colors()) : 2;
  }

  const records = await ctx.registry.list();
  const meant = records.filter((/** @type {any} */ r) => r.intent.desired !== 'stopped' || isLive(ctx.paths, r.id));
  // This command runs in that one, and would go down with it before it could start it again.
  const own = meant.find((/** @type {any} */ r) => r.id === ctx.env.CCS_ID);
  const targets = meant.filter((/** @type {any} */ r) => r !== own);
  const termColors = targets.length ? await colors() : {};
  const failed = [];
  for (const rec of targets) if (await restartOne(ctx, rec, termColors) !== 0) failed.push(recordName(rec));
  const stopped = records.length - meant.length;
  ctx.out.write(`ccs: restarted ${targets.length - failed.length} of ${targets.length} session${targets.length === 1 ? '' : 's'}`
    + `${stopped ? ` · ${stopped} stopped with 'ccs stop' left as ${stopped === 1 ? 'it is' : 'they are'}` : ''}\n`);
  if (failed.length) ctx.err.write(`ccs: not restarted: ${failed.join(', ')} — check 'ccs ls'\n`);
  if (own) ctx.err.write(`ccs: '${recordName(own)}' is the session this ran in, so it was left alone; from another terminal: ccs restart ${recordName(own)}\n`);
  return failed.length || own ? 1 : 0;
}

module.exports = { run, restartOne };
