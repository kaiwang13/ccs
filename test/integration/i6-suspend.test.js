'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestSession } = require('../helpers/session');
const { waitFor, sleep } = require('../helpers/waitfor');

test('I6: a forced suspend (raw 0x1a straight to the holder, bypassing the filter) gates input and gets exactly one SIGCONT', { timeout: 60000 }, async (t) => {
  const e = await startTestSession(t);
  const a = await e.attach();
  await a.waitForText(/❯/, 5000);
  // the 250 ms LFLAG poll must have seen Claude in raw mode first: a suspend is only confirmed after raw was seen
  await waitFor(() => e.s.controller.suspendNet && e.s.controller.suspendNet.rawSeen && e.s.session.lifecycle === 'RUNNING', { timeoutMs: 5000, what: 'RUNNING in raw mode' });
  /** @type {string[]} */
  const lifecycles = [];
  e.s.session.client.on('event', (ev) => { if (ev.event === 'lifecycle') lifecycles.push(ev.lifecycle); });
  const sawSuspendedGate = waitFor(async () => (await e.gates()).includes('SUSPENDED'), { timeoutMs: 5000, what: 'SUSPENDED gate' });
  e.s.session.write('\x1a');
  await sawSuspendedGate;
  // the mirror says RUNNING before the session's own word on it has arrived, so that may yet be heard here
  const sinceSuspending = () => (lifecycles.includes('SUSPENDED') ? lifecycles.slice(lifecycles.indexOf('SUSPENDED')) : []);
  await waitFor(() => sinceSuspending().includes('RUNNING'), { timeoutMs: 5000, what: 'resumed' });
  assert.deepEqual(sinceSuspending(), ['SUSPENDED', 'RUNNING']);
  await sleep(1000);
  const rec = e.record();
  assert.equal(rec.signals.filter((/** @type {any} */ s) => s.sig === 'SIGCONT').length, 1);
  assert.deepEqual([rec.suspended, rec.resumed], [1, 1]);
  a.send('after resume\r');
  await a.waitForText(/echo: after resume/, 5000);
});

test('I6: a child owning the terminal in cooked mode (foreground pgrp ≠ claude) never gates and never gets SIGCONT', { timeout: 60000 }, async (t) => {
  const e = await startTestSession(t);
  const a = await e.attach();
  await a.waitForText(/❯/, 5000);
  await waitFor(() => e.s.controller.suspendNet && e.s.controller.suspendNet.rawSeen && e.s.session.lifecycle === 'RUNNING', { timeoutMs: 5000, what: 'RUNNING in raw mode' });
  /** @type {string[]} */
  const lifecycles = [];
  e.s.session.client.on('event', (ev) => { if (ev.event === 'lifecycle') lifecycles.push(ev.lifecycle); });
  a.send('/child-cooked 3000\r');
  await waitFor(() => { const l = e.s.controller.suspendNet && e.s.controller.suspendNet.lflag; return l && l.icanon && !l.fgIsChild; }, { timeoutMs: 5000, what: 'child holds the terminal in cooked mode' });
  await sleep(3500);
  // as above, that it runs may yet be heard, once and first; a gate would be SUSPENDED
  assert.deepEqual(lifecycles[0] === 'RUNNING' ? lifecycles.slice(1) : lifecycles, []);
  assert.equal(e.record().signals.filter((/** @type {any} */ s) => s.sig === 'SIGCONT').length, 0);
  assert.equal(a.notices.some((n) => n.code === 'COOKED_UNCONFIRMED' || n.code === 'SUSPEND_STUCK'), false);
  await waitFor(() => { const l = e.s.controller.suspendNet && e.s.controller.suspendNet.lflag; return l && !l.icanon && l.fgIsChild; }, { timeoutMs: 5000, what: 'claude back in raw mode' });
});
