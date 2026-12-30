'use strict';
// @ts-check
/** `ccs` command dispatch (spec §3.14, M1 subset). */
const { resolvePaths } = require('../common/paths.js');
const { loadConfig } = require('../common/config.js');
const { ensureRuntime } = require('nmux/platform/runtime');
const { createRegistry } = require('../common/registry.js');
const { UsageError } = require('./args.js');
const { addonCommand } = require('../addon/host.js');
const { runAddon } = require('./runaddon.js');
const { onPhone, phoneArgv } = require('./phone.js');

const USAGE = `usage:
  ccs                                   picker on a terminal, otherwise ccs ls
  ccs new [NAME] [--cwd DIR] [--no-attach] [--allow-setup] [--resume SESSION_ID] [--name-from-cwd] [--agent AGENT] [--proxy URL|none] [-- --model opus …]
  ccs attach|a [NAME] [--shrink] [--allow-setup] [--full]
  ccs ls [--json]
  ccs clients [NAME] [--json]           the terminals attached to a session
  ccs kick [NAME] CLIENT…|--others      detach those terminals, or all but yours (the session keeps running)
  ccs stop NAME|--all
  ccs restart NAME|--all
  ccs reload NAME|--all                 this version of ccs under a running session, whose agent goes on
  ccs rm NAME…|--match RE|--all [--yes]   only sessions that do not run; the conversations are kept
  ccs search PATTERN [NAME…] [--since T] [--until T] [-i] [--json]   in every kept history, ended sessions too
  ccs view NAME [--at T|--row N|--grep RE] [--times]   a session's history in a pager; T: 2026-11-01 14:00, 14:00, yesterday, 2h
  ccs phone [NAME]                      the view made for a phone, which ccs opens there by itself (docs/phone.md)
  ccs font [yes|no]                     whether this terminal's font has icons for the bar's buttons
  ccs doctor [--lite] [--accept-config]
  ccs update [VERSION] [--restart]      the latest release, or that one: running sessions go on under it, their agents undisturbed
  ccs --version
  ccs proxy [default|session|feishu|no-proxy|check …]   see and change the proxies (ccs proxy help)
  ccs feishu setup|start|stop|status|disable   optional Feishu add-on (docs/feishu.md)
  ccs translate [--to en|zh] [TEXT…]    the translate add-on, when it is on (docs/translate.md)
keys while attached: Alt+S goes on in another session, Ctrl+Z or Ctrl+\\ detaches (the session keeps running)
`;

const LATER = new Set(['start', 'logs', 'rename', 'install', 'reconcile', 'shim', 'peek']);

/**
 * @param {{env: Record<string, string|undefined>, out: any, err: any, stdin: any}} io
 */
function makeContext({ env, out, err, stdin }) {
  const paths = resolvePaths(env);
  /** @type {Set<string>} */
  const warned = new Set();
  const config = loadConfig(paths.configFile, (key) => {
    if (!warned.has(key)) { warned.add(key); err.write(`ccs: config value ${key} is invalid; using its default\n`); }
  });
  const nfsTimeoutMs = config.registry.nfsTimeoutMs;
  const registry = createRegistry(paths, { nfsTimeoutMs });
  return { env, out, err, stdin, paths, config, registry, nfsTimeoutMs };
}

/**
 * @param {string[]} argv
 * @param {{env?: any, stdout?: any, stderr?: any, stdin?: any}} [io]
 * @returns {Promise<number>}
 */
async function main(argv, io = {}) {
  const env = io.env || process.env;
  const out = io.stdout || process.stdout;
  const err = io.stderr || process.stderr;
  const stdin = io.stdin || process.stdin;
  const [cmd, ...rest] = argv;
  if (cmd === 'help' || cmd === '--help' || cmd === '-h') { out.write(USAGE); return 0; }
  if (cmd === '--version' || cmd === '-v' || cmd === 'version') { out.write(`${require('./commands/update.js').versionLine()}\n`); return 0; }
  if (cmd === 'update') {                                     // needs nothing of the configuration, which a newer version may be the cure for
    try { return await require('./commands/update.js').run(rest, { env, out, err }); } catch (e) {
      if (!(e instanceof UsageError)) throw e;
      err.write(`ccs: ${e.message}\n`);
      return 2;
    }
  }
  if (cmd !== undefined && LATER.has(cmd)) { err.write(`ccs: '${cmd}' is not part of this milestone (M1); see docs/RUNBOOK.md\n`); return 2; }
  const ctx = makeContext({ env, out, err, stdin });
  try {
    if (cmd === 'doctor') return await require('./commands/doctor.js').run(rest, ctx);
    ensureRuntime(ctx.paths);
    switch (cmd) {
      case undefined:
        if (await onPhone(ctx)) return await runAddon(phoneArgv(ctx.config), ctx);
        if (stdin.isTTY && out.isTTY) return await require('./picker.js').runPicker({ paths: ctx.paths, ctx });
        return await require('./commands/ls.js').run([], ctx);
      case 'new': return await require('./commands/new.js').run(rest, ctx);
      case 'attach': case 'a': return await require('./commands/attach.js').run(rest, ctx);
      case 'ls': case 'list': return await require('./commands/ls.js').run(rest, ctx);
      case 'clients': return await require('./commands/clients.js').run(rest, ctx);
      case 'kick': return await require('./commands/kick.js').run(rest, ctx);
      case 'stop': return await require('./commands/stop.js').run(rest, ctx);
      case 'restart': return await require('./commands/restart.js').run(rest, ctx);
      case 'reload': return await require('./commands/reload.js').run(rest, ctx);
      case 'font': return await require('./commands/font.js').run(rest, ctx);
      case '__attach-plan': {                                                          // run by an attached terminal's client, not by a person
        const plan = rest.length === 1 ? await require('./attach.js').attachPlan(ctx, rest[0]) : null;
        if (plan) out.write(`${JSON.stringify(plan)}\n`);
        return plan ? 0 : 1;
      }
      case '__switch': return await require('./switch.js').runSwitch(ctx);            // run by an attached terminal's key
      case 'rm': return await require('./commands/rm.js').run(rest, ctx);
      case 'search': return await require('./commands/search.js').run(rest, ctx);
      case 'view': return await require('./commands/view.js').run(rest, ctx);
      case 'feishu': return await require('./commands/feishu.js').run(rest, ctx);
      case 'proxy': return await require('./commands/proxy.js').run(rest, ctx);
      default: {
        const addon = addonCommand(ctx.config, cmd, rest);
        if (addon && 'argv' in addon) return await runAddon(addon.argv, ctx);
        if (addon) { err.write(`ccs: '${cmd}' comes with the ${addon.off} add-on, which is off: config addons.${addon.off}.enabled\n`); return 2; }
        err.write(`ccs: unknown command '${cmd}'\n${USAGE}`);
        return 2;
      }
    }
  } catch (e) {
    const x = /** @type {any} */ (e);
    if (x instanceof UsageError) { err.write(`ccs: ${x.message}\n${USAGE}`); return 2; }
    if (x && x.code === 'RUNTIME_DIR_UNSAFE') { err.write(`ccs: ${x.message}\nccs refuses to use a runtime directory it does not own exclusively (spec §8 item 3); ask an admin to remove it\n`); return 1; }
    if (x && (x.name === 'RegistryError' || x.name === 'NfsTimeoutError' || x.name === 'UnknownAgentError')) { err.write(`ccs: ${x.message}\n`); return 1; }
    throw e;
  }
}

module.exports = { main, makeContext, USAGE };
