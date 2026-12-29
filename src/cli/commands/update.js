'use strict';
// @ts-check
/**
 * `ccs update [VERSION] [--restart]` and `ccs --version`. The installer that came with this release does the work (install.sh):
 * here it is told where this install is, and whether it is a package, which becomes the latest release or the one named, or was
 * built from a clone, which is then built again from what the clone has now.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { parseArgs, UsageError } = require('../args.js');
const release = require('../../common/release.js');

const USAGE = 'usage: ccs update [VERSION] [--restart]';

/** What this release is: its version, and the name it is installed under. @param {string} [root] @returns {string} */
function versionLine(root = release.ROOT) {
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  return `ccs ${version} (${release.installedRelease(root) ? path.basename(root) : root})`;
}

/**
 * How the installer is run for the install `current` is the release of.
 * @param {string} current @param {{version?: string, restart?: boolean, env: Record<string, string|undefined>}} o
 * @returns {{argv: string[], env: Record<string, string|undefined>}}
 */
function updateRun(current, { version, restart = false, env }) {
  const own = { ...env };
  delete own.CCS_ID;                                          // the session this may be typed in is not what is updated
  own.CCS_HOME = path.resolve(current, '..', '..');
  if (fs.existsSync(path.join(current, 'RELEASE'))) {
    delete own.CCS_REPO;
    if (version) {
      if (!/^v?\d+\.\d+\.\d+$/.test(version)) throw new UsageError(`${USAGE}   (a version is like 0.7.0)`);
      own.CCS_VERSION = version.startsWith('v') ? version : `v${version}`;
    }
  } else {
    if (version) throw new UsageError('this ccs was built from a clone: check the version out there, then ccs update');
    own.CCS_REPO = env.CCS_REPO || execFileSync('git', ['-C', current, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    own.CCS_REF = env.CCS_REF || path.basename(current).replace(/-[0-9a-f]+$/, '');
  }
  return { argv: [path.join(current, 'install.sh'), 'update', ...(restart ? ['--restart'] : [])], env: own };
}

/** @param {string[]} argv @param {{env: Record<string, string|undefined>, out: any, err: any, root?: string}} io @returns {Promise<number>} */
async function run(argv, { env, out, err, root = release.ROOT }) {
  const { flags, positional } = parseArgs(argv, { bool: ['--restart', '--hot'] });
  if (positional.length > 1) throw new UsageError(USAGE);
  const current = release.installedRelease(root);
  if (!current) { err.write(`ccs: this ccs runs from a clone, ${root.replace(os.homedir(), '~')}: git pull there is its update\n`); return 2; }
  if (flags['--restart'] && env.CCS_ID) { err.write('ccs: --restart would stop the session this is typed in: run it in a terminal of its own\n'); return 2; }
  const { argv: args, env: own } = updateRun(current, { version: positional[0], restart: !!flags['--restart'], env });
  if (own.CCS_REPO) out.write(`ccs: from ${own.CCS_REPO} (${own.CCS_REF}), as it is there now\n`);
  const child = spawn('sh', args, { env: /** @type {any} */ (own), stdio: 'inherit' });
  return new Promise((resolve, reject) => { child.on('error', reject); child.on('close', (code) => resolve(code === null ? 1 : code)); });
}

module.exports = { run, updateRun, versionLine };
