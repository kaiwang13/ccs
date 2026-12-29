'use strict';
// @ts-check
/**
 * Whether ccs is run on a phone, where `ccs`, `ccs a` and `ccs new` open the phone view (addons/phone) in place of the picker and
 * the session's own terminal. A phone's terminal says so by its name, asked for with XTVERSION, and by its size: Termius draws with
 * libghostty, and a phone is narrow, or low when it is held sideways. Only a terminal that could be one is asked, so that no
 * other waits: one at a desk is wide, or names its program in the environment, as VS Code and Cursor do.
 */
const { addonCommand } = require('../addon/host.js');

/** The most columns of a phone held upright, and rows of one held sideways. */
const NARROW = 76;
const LOW = 26;
/** A phone may be far away; a terminal that does not know the question still answers the one after it. */
const ANSWER_MS = 1500;
const PHONE = /^(?:libghostty|termius)\b/i;

/** The terminal's name, '' when it does not say. @param {{stdin: any, stdout: any}} io @param {number} [timeoutMs] @returns {Promise<string>} */
function terminalName({ stdin, stdout }, timeoutMs = ANSWER_MS) {
  return new Promise((resolve) => {
    const raw = stdin.isRaw === true;
    let got = '';
    const done = () => {
      clearTimeout(timer);
      stdin.off('data', onData);
      try { stdin.setRawMode(raw); } catch { /* gone */ }
      stdin.pause();
      const m = /\x1bP>\|([^\x1b]*)\x1b\\/.exec(got);
      resolve(m ? m[1] : '');
    };
    const onData = (/** @type {Buffer} */ b) => { got += b.toString('latin1'); if (/\x1b\[\?[\d;]*c/.test(got)) done(); };
    const timer = setTimeout(done, timeoutMs);
    try { stdin.setRawMode(true); } catch { /* it is asked all the same */ }
    stdin.on('data', onData);
    stdin.resume();
    stdout.write('\x1b[>0q\x1b[c');
  });
}

/**
 * @param {{stdin: any, out: any, env: Record<string, string|undefined>, config: any}} ctx @returns {Promise<boolean>}
 */
async function onPhone({ stdin, out, env, config }) {
  const view = addonCommand(config, 'phone', []);
  if (!view || !('argv' in view) || !stdin || !stdin.isTTY || !out || !out.isTTY) return false;
  if (env.CCS_PHONE === 'yes' || env.CCS_PHONE === 'no') return env.CCS_PHONE === 'yes';
  const section = config.addons && config.addons.phone;
  if (section && section.auto === false) return false;
  // in a session, or a multiplexer, the terminal that answers is not the phone's
  if (env.CCS_ID || env.TMUX || env.STY || env.TERM_PROGRAM) return false;
  if (!(out.columns <= NARROW || out.rows <= LOW)) return false;
  return PHONE.test(await terminalName({ stdin, stdout: out }));
}

/** What runs the phone view, on a session when it is named. @param {any} config @param {string} [name] @returns {string[]} */
function phoneArgv(config, name) {
  const view = /** @type {{argv: string[]}} */ (addonCommand(config, 'phone', name ? [name] : []));
  return view.argv;
}

module.exports = { onPhone, phoneArgv, terminalName };
