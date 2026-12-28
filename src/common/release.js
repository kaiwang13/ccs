'use strict';
// @ts-check
/**
 * Which release of ccs this is, as sessions and the clients attached to them tell theirs apart: where it is installed, which for a
 * release is a directory of its own, and its nmux binary, which in a checkout is built anew in place.
 */
const fs = require('node:fs');
const path = require('node:path');
const { nmuxBin } = require('./nmuxbin.js');

const ROOT = fs.realpathSync(path.join(__dirname, '..', '..'));

/** @param {Record<string, string|undefined>} [env] @returns {string} */
function releaseId(env = process.env) {
  const bin = nmuxBin(env);
  let built = 0;
  try { if (bin) built = Math.floor(fs.statSync(bin).mtimeMs); } catch { /* it has just gone */ }
  return `${ROOT}#${built}`;
}

/** What to run to be told how this release attaches to a session: see `attachPlan` in src/cli/attach.js. @param {string} id */
const attachPlanArgv = (id) => [process.execPath, path.join(ROOT, 'bin', 'ccs.js'), '__attach-plan', id];

/**
 * The release that is installed here now, where this is an installed one: `current`, beside the directory of releases, names it, and
 * an update or a rollback changes that. Null for a checkout.
 * @param {string} [root] @returns {string|null}
 */
function installedRelease(root = ROOT) {
  const releases = path.dirname(root);
  if (path.basename(releases) !== 'releases') return null;
  try { return fs.realpathSync(path.join(releases, '..', 'current')); } catch { return null; }
}

module.exports = { ROOT, installedRelease, releaseId, attachPlanArgv };
