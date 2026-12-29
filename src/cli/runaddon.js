'use strict';
// @ts-check
const { spawn } = require('node:child_process');

/**
 * Runs an add-on's command until it ends, on this terminal, or with what it says passed on when ccs writes elsewhere: its exit
 * code.
 * @param {string[]} argv @param {any} ctx @returns {Promise<number>}
 */
function runAddon(argv, ctx) {
  return new Promise((resolve) => {
    const own = (/** @type {any} */ stream, /** @type {number} */ fd) => (stream && stream.fd === fd ? 'inherit' : fd ? 'pipe' : 'ignore');
    const child = spawn(argv[0], argv.slice(1), { stdio: [own(ctx.stdin, 0), own(ctx.out, 1), own(ctx.err, 2)], env: ctx.env });
    if (child.stdout) child.stdout.pipe(ctx.out, { end: false });
    if (child.stderr) child.stderr.pipe(ctx.err, { end: false });
    child.on('error', (e) => { ctx.err.write(`ccs: could not run ${argv[1]}: ${e.message}\n`); resolve(1); });
    child.on('close', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

module.exports = { runAddon };
