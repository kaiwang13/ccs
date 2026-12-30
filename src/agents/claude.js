'use strict';
// @ts-check
/**
 * Claude Code agent: a FACADE over the existing Claude modules.
 *
 * Every method here delegates. No logic from launcher.js / preflight.js / claudewatch.js is copied or
 * moved, so introducing this seam cannot change Claude behaviour — that is the point. Adding a second
 * agent must never put the working Claude path at risk.
 */
const { buildLaunch, resolveClaudeBin, writeSettingsFile } = require('../claude/launcher.js');
const { runPreflight } = require('../claude/preflight.js');
const { ClaudeWatch } = require('../claude/watch.js');
const { runNfsOp } = require('../common/nfsworker.js');

/** @typedef {import('../common/types').Capabilities} Capabilities */
/** @typedef {import('../common/types').Agent} Agent */

/** @type {Capabilities} */
const capabilities = {
  liveStatus: true,           // ~/.claude/sessions/<pid>.json reports status and waitingFor
  assignableSessionId: true,  // claude accepts --session-id, so ccs mints the id before launch
  nameInArgv: true,           // claude receives -n NAME: visible to every account when /proc lacks hidepid
  remoteControl: 'per-session',
  trustGate: true,            // an untrusted cwd shows Claude's own trust dialog in ~/.claude.json
  emptyLastRow: true,         // its cursor is parked on an empty row below its prompt, which nmux's bar can go over
};

/** @type {Agent} */
module.exports = {
  id: 'claude',
  label: 'claude',
  capabilities,
  /** The key that opens what is in Claude's input in an editor (VISUAL, else EDITOR): Ctrl+G. */
  draftKey: '\x07',
  /** The modes it sets as it starts, for a server that cannot read back so far (nmux's `recover`). It writes its page anew by itself
   * as it goes. */
  recover: { modes: '\x1b[?2004h\x1b[?2031h\x1b[?1004h\x1b[>5u', nudge: false },
  /** The key that goes to the next permission mode, Shift+Tab, how the row below Claude's input names the one it is in, after its
   * sign, and what is there instead in the one it begins in. */
  mode: { key: '\x1b[Z', shown: /[⏵⏸]\s*([a-z][a-z ]*?)(?: mode)? on\b/i, plain: /\? for shortcuts/ },
  /** The row of its input: its sign, whether a rule is above it, and whether what is typed there has a colour of its own; what
   * Claude suggests there is grey or dim, and what you type is neither. `suggests`: it suggests what to say next, and not only `hint`s
   * at what could be typed. */
  input: { sign: '❯', ruled: true, coloured: false, suggests: true, hint: /^(?:Try "|Press up to edit)/ },
  /** What is asked of it so often that a phone has a button for it; `screen`: it answers with a menu on its screen. */
  commands: [{ name: 'Continue', say: 'continue' }, { name: 'Change the model', say: '/model', screen: true },
    { name: 'Compact it', say: '/compact' }, { name: 'New conversation', say: '/clear' }],
  anew: ['/clear', '/reset', '/new'],
  resolveBin: (paths, config) => resolveClaudeBin(paths, config),
  extraArgsAllow: (config) => config.claude.extraArgsAllow,
  buildLaunch: (ctx) => buildLaunch(ctx),
  writeSettingsFile: (file, theme) => writeSettingsFile(file, theme),
  /** Plan A does not route observation through the agent — the supervisor constructs ClaudeWatch
   *  directly (src/agents/controller.js). Plan B wires this properly; until then, fail loudly.
   *  Note ClaudeWatch takes ONE options object ({claudeHome, clock, pidProvider, …}), not (pid, paths). */
  observe: () => { throw new Error('agent.observe is not implemented in Plan A — see src/agents/controller.js'); },
  preflight: (ctx) => runPreflight(ctx),
  /** Claude's checks are still inline in src/cli/doctor.js (checkClaude/checkDecoder/checkClaudeJsonHealth).
   *  Moving them here would be a pure refactor of working code with no behavioural gain; it is deliberately
   *  not done. Returning [] keeps doctor's per-agent loop uniform. */
  doctorChecks: () => [],
  /** Claude is given its session id at launch (`--session-id`) and reports it back through ClaudeWatch,
   *  so there is nothing to discover. */
  discoverSessionId: () => null,
  /** Whether a --resume id names a real Claude session: a transcript must exist for it under
   *  ~/.claude/projects (an NFS-mounted store, hence the NFS-worker lookup rather than a direct
   *  fs call). @param {string} id @param {{paths: any, nfsTimeoutMs: number}} ctx */
  findResumeSession: async (id, ctx) => {
    const found = await runNfsOp({ kind: 'findTranscript', args: [ctx.paths.claudeProjectsDir, id] }, ctx.nfsTimeoutMs);
    return { found: !!found, checkedPath: ctx.paths.claudeProjectsDir };
  },
};
