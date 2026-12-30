'use strict';
// @ts-check
/**
 * Which of Codex's conversations a session is in. /new, /clear, /fork and /resume put another one on its screen, and Codex says
 * so to nobody; the last message on the screen does. The conversation is the one whose last message that is.
 */
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { parseCodexRecord } = require('../agents/transcript/codex.js');

/** @typedef {{id: string, text: string, at: number}} Last a conversation, and the last message to it, sent `at` (ms) */

/** How much of the end of a conversation's file is read for that, and of how many conversations. */
const TAIL = 512 * 1024;
const MOST = 8;
/** A message shorter than this was not cut at the edge of the screen: all of its first line is there. */
const WHOLE = 30;
/** By how much a clock in a file may be behind the moment its message was seen. */
const LAG_MS = 15000;

const plain = (/** @type {string} */ s) => s.replace(/\s+/g, ' ').trim();

/** The last message that was sent, as the screen has it: the last row with Codex's sign is its input, or a list's choice. @param {string} screen */
function sentOn(screen) {
  const rows = screen.split('\n').filter((l) => /^\s?›\s/.test(l)).map((l) => plain(l.replace(/^\s?›/, '')));
  return rows.length > 1 ? rows[rows.length - 2] : '';
}

/** Whether a message is the one that begins with this row. @param {string} text @param {string} row */
function begins(text, row) {
  const first = plain(text.trim().split('\n')[0]);
  return !!row && (first === row || (row.length >= WHOLE && first.startsWith(row)));
}

/** @param {string} file @returns {{text: string, at: number}|null} */
function lastPrompt(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const buf = Buffer.alloc(Math.min(TAIL, size));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      let r;
      try { r = JSON.parse(lines[i]); } catch { continue; }       // the first may be the end of one
      const p = parseCodexRecord(r).find((e) => e.kind === 'prompt');
      if (p) return { text: /** @type {any} */ (p).text, at: Date.parse(r.timestamp) || 0 };
    }
  } finally { fs.closeSync(fd); }
  return null;
}

/**
 * The last message to the conversation `id` and to those last used in `cwd`. Codex's own files, only read; anything unexpected in
 * them leaves a conversation out. @param {{codexStateDb: string}} paths @param {{cwd: string, id: string}} a @returns {Last[]}
 */
function lastPrompts(paths, { cwd, id }) {
  let db;
  try { db = new DatabaseSync(paths.codexStateDb, { readOnly: true }); } catch { return []; }
  try {
    const rows = db.prepare(`SELECT id, rollout_path AS file FROM threads WHERE id = ? OR (cwd = ? AND CAST(archived AS INTEGER) = 0 AND source IN ('cli', 'vscode'))
      ORDER BY id = ? DESC, CAST(updated_at_ms AS INTEGER) DESC LIMIT ${MOST}`).all(id, cwd, id);
    return rows.flatMap((r) => {
      try { const p = lastPrompt(String(r.file)); return p ? [{ id: String(r.id), ...p }] : []; } catch { return []; }
    });
  } catch { return []; } finally { try { db.close(); } catch { /* already gone */ } }
}

/**
 * The conversation the session is in now. It is another than `id` only when the message is not the last of `id`, and is the last of
 * exactly one other, sent no earlier than it came on the screen: a wrong one would be what a restart goes on with.
 * @param {Last[]} all @param {{id: string, row: string, seenAt: number}} a @returns {string}
 */
function whichThread(all, { id, row, seenAt }) {
  const now = all.find((t) => t.id === id);
  if (!now || begins(now.text, row)) return id;
  const others = all.filter((t) => t.id !== id && t.at >= seenAt - LAG_MS && begins(t.text, row));
  return others.length === 1 ? others[0].id : id;
}

module.exports = { sentOn, begins, lastPrompts, whichThread };
