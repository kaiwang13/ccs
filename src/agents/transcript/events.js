'use strict';
// @ts-check
/**
 * What an agent's transcript says, whichever agent wrote it: `claude.js` and `codex.js` read their records into these,
 * and `tail.js` reads the records as they are written. Add-ons have them through the SDK (src/addon/sdk.js). JSDoc only.
 *
 * @typedef {{kind: 'prompt', key: string, text: string}
 *   | {kind: 'text', key: string, text: string}
 *   | {kind: 'thinking', key: string, text: string}
 *   | {kind: 'tool', key: string, toolId: string, name: string, input: string, about?: string}
 *   | {kind: 'tool_result', key: string, toolId: string, text: string, isError: boolean}
 *   | {kind: 'command', key: string, name: string, args: string}
 *   | {kind: 'command_output', key: string, text: string}
 *   | {kind: 'shell', key: string, command: string}
 *   | {kind: 'shell_output', key: string, text: string}
 *   | {kind: 'turn_end', key: string, durationMs: number|null}} TEvent
 *   `about`: what a tool call is for, in the agent's words, when it said. One normalised transcript event. `key` is unique per event within a session and is used to drop duplicates.
 */

/**
 * What a record says was done to a file, for whoever shows the files of a conversation: `hunks` are the lines that changed,
 * each with its ' ', '+' or '-', where they were when it changed them; a new file has none.
 * @typedef {{oldStart: number, newStart: number, lines: string[]}} Hunk
 * @typedef {{path: string, did: 'read'|'changed'|'new'|'gone', hunks: Hunk[], plus: number, minus: number}} FileEvent
 */

/** The hunks of a unified diff. @param {string} diff @returns {Hunk[]} */
function hunksOf(diff) {
  /** @type {Hunk[]} */ const out = [];
  for (const line of diff.split('\n')) {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (at) out.push({ oldStart: Number(at[1]), newStart: Number(at[2]), lines: [] });
    else if (out.length && /^[ +-]/.test(line)) out[out.length - 1].lines.push(line);
  }
  return out;
}

/** @param {string} path @param {FileEvent['did']} did @param {Hunk[]} [hunks] @param {number} [added] lines of a new file @returns {FileEvent} */
function fileEvent(path, did, hunks = [], added = 0) {
  const count = (/** @type {string} */ sign) => hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === sign).length, 0);
  return { path, did, hunks, plus: did === 'new' ? added : count('+'), minus: count('-') };
}

/** How many lines a text has. @param {unknown} s */
const linesIn = (s) => (typeof s === 'string' && s ? s.replace(/\n$/, '').split('\n').length : 0);

module.exports = { hunksOf, fileEvent, linesIn };
