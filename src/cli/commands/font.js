'use strict';
// @ts-check
/**
 * `ccs font [yes|no]`: whether this terminal's font has a Nerd Font's icons, which the bar's buttons then have. No terminal can be
 * asked that, so its user is: here is one, is it there? The answer is kept for terminals that look like this one, its name and the
 * shape of its characters' cells, which is the font's; so on another computer, or with another font, the bar is the plain one.
 */
const fs = require('node:fs');
const cp = require('node:child_process');
const readline = require('node:readline/promises');
const { writeAtomic } = require('nmux/base/atomic');
const { parseArgs, UsageError } = require('../args.js');
const { nmuxBin } = require('../../common/nmuxbin.js');
const { setConfigValue } = require('../../common/config.js');
const { iconsSeenIn } = require('../attach.js');

/** nf-md-pencil between Powerline's half circles, in the bar's colours. */
const PILL = '\x1b[38;5;37m\ue0b6\x1b[48;5;37;38;5;234m\u{f03eb} ccs\x1b[0;38;5;37m\ue0b4\x1b[0m';

/** What the terminal this runs in says of itself. @param {string} bin @param {any} ctx @returns {{looks: string|null, builtIn: boolean}|null} */
function thisTerminal(bin, ctx) {
  const r = cp.spawnSync(bin, ['__terminal'], { stdio: ['inherit', 'pipe', 'ignore'], env: ctx.env, encoding: 'utf8', timeout: 5000 });
  try { return JSON.parse(r.stdout); } catch { return null; }
}

/** The name in `NAME SHAPE`. @param {string} looks */
const nameOf = (looks) => looks.slice(0, looks.lastIndexOf(' '));

/** @param {string[]} argv @param {any} ctx */
async function run(argv, ctx) {
  const { positional } = parseArgs(argv, {});
  if (positional.length > 1 || (positional.length && !['yes', 'no'].includes(positional[0]))) throw new UsageError('usage: ccs font [yes|no]');
  const bin = nmuxBin(ctx.env);
  const term = ctx.stdin.isTTY && bin ? thisTerminal(bin, ctx) : null;
  if (!bin || !term) { ctx.err.write(`ccs: run this in the terminal it is about${bin ? '' : ', with the nmux binary built (npm run nmux:build)'}\n`); return 1; }
  if (term.builtIn) { ctx.out.write('ccs: this terminal has the icons built in, and the bar uses them\n'); return 0; }
  if (!term.looks) {
    ctx.err.write('ccs: this terminal does not say what it is, so ccs could not tell it from one without the icons. If every terminal you use has\n'
      + `     them, set this in ${ctx.paths.configFile}: { "overlay": { "nerdFont": true } }\n`);
    return 1;
  }

  let answer = positional[0];
  if (!answer) {
    ctx.out.write(`\n   ${PILL}\n\n`);
    const rl = readline.createInterface({ input: ctx.stdin, output: ctx.out });
    try { answer = /^y/i.test((await rl.question('Is this a pencil in a rounded pill, with no boxes or question marks? [y/N] ')).trim()) ? 'yes' : 'no'; } finally { rl.close(); }
  }
  // one answer for a terminal and a font: what was said of this one before goes
  const others = iconsSeenIn(ctx.paths).filter((/** @type {string} */ l) => l !== term.looks);
  fs.mkdirSync(ctx.paths.stateDir, { recursive: true, mode: 0o700 });
  writeAtomic(ctx.paths.fontsFile, { schema: 'ccs.fonts/1', nerdFontIn: answer === 'yes' ? [...others, term.looks] : others.filter((/** @type {string} */ l) => nameOf(l) !== nameOf(/** @type {string} */ (term.looks))) });
  if (ctx.config.overlay.nerdFont !== 'auto') {
    setConfigValue(ctx.paths.configFile, 'overlay.nerdFont', undefined);
    ctx.out.write(`ccs: took overlay.nerdFont out of ${ctx.paths.configFile}, which had it the same for every terminal\n`);
  }
  ctx.out.write(answer === 'yes'
    ? 'ccs: the bar has the icons in this terminal from the next time you attach, and the plain look in any without them\n'
    : 'ccs: the bar keeps the plain look here. The icons need a Nerd Font (https://www.nerdfonts.com) as this terminal\'s font; then: ccs font\n');
  return 0;
}

module.exports = { run };
