'use strict';
// @ts-check
/** `ccs rm NAME…|--match RE|--all [--yes]`: only sessions that do not run; removes ccs's registry entry and local runtime files, never
 *  the agent's transcripts (spec §3.14). What a pattern or --all takes in is shown first, and asked about. */
const fs = require('fs');
const readline = require('node:readline/promises');
const { parseArgs, UsageError } = require('../args.js');
const { resolveTarget } = require('../resolve.js');
const { recordName } = require('../../common/registry.js');
const { isLocked } = require('nmux/platform/locks');
const { isLive } = require('../lifecycle.js');

const USAGE = 'usage: ccs rm NAME… | ccs rm --match RE [--yes] | ccs rm --all [--yes]';

/** @param {any} rec what `ccs new --resume` takes to go on with its conversation */
function resumeOf(rec) {
  const id = (rec.state && rec.state.lastSessionId) || rec.intent.initialSessionId;
  return `ccs new ${rec.intent.agent && rec.intent.agent !== 'claude' ? `--agent ${rec.intent.agent} ` : ''}--resume ${id}`;
}

/** @param {any} rec @param {any} ctx */
async function remove(rec, ctx) {
  await ctx.registry.remove(rec.id);
  fs.rmSync(ctx.paths.sessionDir(rec.id), { recursive: true, force: true });
  const whose = rec.intent.agent === 'codex' ? "Codex's" : "Claude's";
  ctx.out.write(`ccs: removed '${recordName(rec)}' (${rec.id}); ${whose} transcript is kept — resume it with: ${resumeOf(rec)}\n`);
}

/** @param {any} ctx @param {string} question */
async function asked(ctx, question) {
  const rl = readline.createInterface({ input: ctx.stdin, output: ctx.out });
  // Ctrl+D or Ctrl+C is a no
  const gone = new Promise((resolve) => { rl.once('close', () => resolve('')); rl.once('SIGINT', () => rl.close()); });
  try { return /^y(?:es)?$/i.test(String(await Promise.race([rl.question(question), gone])).trim()); } finally { rl.close(); }
}

/** @param {string[]} argv @param {any} ctx */
async function run(argv, ctx) {
  const { flags, positional } = parseArgs(argv, { bool: ['--all', '--yes', '-y'], value: ['--match'] });
  const re = flags['--match'];
  const [all, many, yes] = [!!flags['--all'], !!flags['--all'] || re !== undefined, !!flags['--yes'] || !!flags['-y']];
  if (many ? positional.length || (all && re !== undefined) : !positional.length) throw new UsageError(USAGE);
  const runs = (/** @type {any} */ rec) => isLive(ctx.paths, rec.id) || isLocked(ctx.paths.holderLock(rec.id));

  if (!many) {
    // all of the names are looked up before any session goes
    /** @type {Map<string, any>} */ const found = new Map();
    let missing = false;
    for (const query of positional) {
      const rec = await resolveTarget({ registry: ctx.registry, query, err: ctx.err });
      if (rec) found.set(rec.id, rec); else missing = true;
    }
    if (missing) { if (positional.length > 1) ctx.err.write('ccs: nothing was removed\n'); return 2; }
    let code = 0;
    for (const rec of found.values()) {
      if (runs(rec)) { const name = recordName(rec); ctx.err.write(`ccs: '${name}' is running — 'ccs stop ${name}' first\n`); code = 1; } else await remove(rec, ctx);
    }
    return code;
  }

  let wanted = () => true;
  if (re !== undefined) {
    let pattern;
    try { pattern = new RegExp(re); } catch (e) { throw new UsageError(`--match takes a regular expression: ${/** @type {Error} */ (e).message}`); }
    wanted = (/** @type {any} */ rec) => pattern.test(recordName(rec));
  }
  const records = (await ctx.registry.list()).filter(wanted).sort((/** @type {any} */ a, /** @type {any} */ b) => (recordName(a) < recordName(b) ? -1 : 1));
  const live = records.filter(runs);
  const gone = records.filter((/** @type {any} */ r) => !live.includes(r));
  if (live.length) ctx.err.write(`ccs: ${live.length === 1 ? '1 that runs stays' : `${live.length} that run stay`}: ${live.map(recordName).join(', ')}\n`);
  if (!gone.length) { ctx.out.write(`ccs: no stopped session${re === undefined ? '' : ` matches /${re}/`}\n`); return 0; }
  if (!yes) {
    const wide = Math.max(...gone.map((/** @type {any} */ r) => recordName(r).length));
    for (const r of gone) ctx.out.write(`  ${recordName(r).padEnd(wide)}  ${(r.intent.agent || 'claude').padEnd(6)}  ${r.intent.cwd}\n`);
    const what = gone.length === 1 ? 'this session' : `these ${gone.length} sessions`;
    if (!ctx.stdin.isTTY) { ctx.err.write(`ccs: nothing was removed: add --yes to remove ${what}\n`); return 1; }
    if (!await asked(ctx, `Remove ${what} from ccs? The conversations are kept. [y/N] `)) { ctx.out.write('ccs: nothing was removed\n'); return 1; }
  }
  for (const rec of gone) {
    // one may have been started while the question was on the screen
    if (runs(rec)) ctx.err.write(`ccs: '${recordName(rec)}' runs now, and stays\n`); else await remove(rec, ctx);
  }
  return 0;
}

module.exports = { run };
