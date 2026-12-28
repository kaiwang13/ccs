'use strict';
// @ts-check
/** `ccs ls [--json]` */
const { parseArgs } = require('../args.js');
const { collectSessions, formatTable } = require('../ls.js');
const { ROOT, installedRelease } = require('../../common/release.js');
const { onOtherReleases, progressOf } = require('../../ccsd/follow.js');

/** What there is to say of sessions still under another version than the installed one, which this is. @param {any} ctx @param {any[]} rows */
function versionNote(ctx, rows) {
  if (installedRelease() !== ROOT) return '';
  const others = new Set(onOtherReleases(ctx.paths));
  const names = rows.filter((r) => others.has(r.id)).map((r) => r.name);
  if (!names.length) return '';
  const are = `${names.length} running session${names.length === 1 ? ' is' : 's are'} on another version of ccs: ${names.join(', ')}`;
  const { stopped, failed } = progressOf(ctx.paths, ROOT);
  if (stopped) return `ccs: ${are}\n     moving them stopped at '${stopped.name}' (${stopped.why}); they go on as they were · again: ccs reload --all\n`;
  if (!ctx.config.update.follow) return `ccs: ${are} · ccs reload --all\n`;
  const why = Object.values(failed).map((f) => f.why)[0];
  return `ccs: ${are}\n     each moves by itself once nobody has typed in it for a moment${why ? ` (one has not yet: ${why})` : ''} · now: ccs reload --all\n`;
}

/** @param {string[]} argv @param {any} ctx */
async function run(argv, ctx) {
  const { flags } = parseArgs(argv, { bool: ['--json'] });
  const { rows, registryError } = await collectSessions({ paths: ctx.paths, registry: ctx.registry });
  if (flags['--json']) {
    ctx.out.write(`${JSON.stringify(rows.map((r) => ({
      id: r.id, name: r.name, host: ctx.paths.hostname, live: r.live, source: r.source, lifecycle: r.lifecycle,
      status: r.status, waitingFor: r.waitingFor, statusText: r.text, needsYou: r.needsYou, unknownStatus: r.unknownStatus,
      clients: r.clients, pty: r.pty, cwd: r.cwd, desired: r.desired, ageMs: r.ageMs, lastDetachedAt: r.lastDetachedAt, blocked: r.blocked, warnings: r.warnings,
      agent: r.agent, sessionId: r.sessionId, threadName: r.threadName || null, threadTitle: r.threadTitle || null,
    })), null, 2)}\n`);
  } else {
    ctx.out.write(formatTable(rows, { cols: ctx.out.columns || 160 }));
  }
  if (!flags['--json']) ctx.err.write(versionNote(ctx, rows));
  if (registryError) ctx.err.write(`ccs: session registry unreachable (${registryError.message}); only live sessions are listed\n`);
  return 0;
}

module.exports = { run };
