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
/** And how long before it was seen empty a conversation may have been begun. */
const BEGUN_MS = 5000;

const plain = (/** @type {string} */ s) => s.replace(/\s+/g, ' ').trim();

/** The last message that was sent, as the screen has it: the last row with Codex's sign is its input, or a list's choice. @param {string} screen */
function sentOn(screen) {
  const rows = screen.split('\n').filter((l) => /^\s?›\s/.test(l)).map((l) => plain(l.replace(/^\s?›/, '')));
  return rows.length > 1 ? rows[rows.length - 2] : '';
}

/** Whether nothing was said yet in the conversation on the screen: below Codex's name, which it begins with, is its input alone. @param {string} screen */
function isBare(screen) {
  const rows = screen.split('\n');
  const top = rows.findLastIndex((l) => /^\s*>_ OpenAI Codex\b/.test(l));
  return top >= 0 && rows.slice(top).filter((l) => /^\s?›\s/.test(l)).length === 1;
}

/** Whether a message is the one that begins with this row. @param {string} text @param {string} row */
function begins(text, row) {
  const first = plain(text.trim().split('\n')[0]);
  return !!row && (first === row || (row.length >= WHOLE && first.startsWith(row)));
}

/** When a conversation was begun (ms), which its id begins with; 0 for an id of another kind. @param {string} id */
const bornAt = (id) => (/^[0-9a-f]{8}-[0-9a-f]{4}-7/i.test(id) ? parseInt(id.slice(0, 8) + id.slice(9, 13), 16) : 0);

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
 * The conversation the session is in now, null when that is not sure. It is another than `id` only when the message is not the last of
 * `id`, and is the last of exactly one other, sent no earlier than it came on the screen: a wrong one would be what a restart goes on
 * with. Once a conversation with nothing in it was on the screen, at `bareAt`, what `id` was sent before that says nothing: the same
 * words may well be the first of the next. That one was begun then; an older one, which may be another session's in the same folder, is
 * it only when none such has turned up by the `last` time this is asked. `id` is '' when none is known yet.
 * @param {Last[]} all @param {{id: string, row: string, seenAt: number, bareAt?: number, last?: boolean}} a @returns {string|null}
 */
function whichThread(all, { id, row, seenAt, bareAt = 0, last = false }) {
  const now = all.find((t) => t.id === id);
  if (!now && !bareAt) return null;
  const own = !!now && begins(now.text, row);
  if (own && now.at >= bareAt) return id;
  const others = all.filter((t) => t.id !== id && t.at >= Math.max(seenAt - LAG_MS, bareAt) && begins(t.text, row));
  const begun = bareAt ? others.filter((t) => bornAt(t.id) >= bareAt - BEGUN_MS) : [];
  if (begun.length === 1) return begun[0].id;
  if (others.length === 1 && (!bareAt || last)) return others[0].id;
  return own ? id : null;                               // it may have been gone back to
}

module.exports = { sentOn, isBare, begins, lastPrompts, whichThread };
