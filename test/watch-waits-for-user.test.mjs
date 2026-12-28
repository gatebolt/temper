import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { FAILS, GATE, HANG, SKILLS, DONE, teamScript } from './helpers/build-rig.mjs';
import { asksUser } from './helpers/fix-sessions.mjs';
import { inColumn, kill, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { finishCard, project, setup, start, story } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

const waiting = (t) => t.status().waitsForUser;
const setScript = (t, script) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(script));
const ASKS = { work: { 'architect card': [...SKILLS, asksUser('architect'), DONE] } };

test('the list of the last watcher is never taken over: it is not known until the boards are read', async () => {
  const t = await setup({ cards: [story({ column: 'Blocked' })] });
  mkdirSync(t.state, { recursive: true });
  const old = { blocked: ['KAN-9'], waitsForUser: [{ ticket: 'KAN-9', needs: 'ready' }] };
  writeFileSync(join(t.state, 'status.json'), JSON.stringify(old));
  await start(t);
  assert.deepEqual([t.status().blocked, waiting(t)], [['KAN-9'], null]);
  await runCycle(t.opts);
  assert.deepEqual(waiting(t), [{ ticket: 'KAN-1', needs: null }]);
});

test('a card that was cut off is in the list as soon as there is one', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: { 'architect card': [HANG] } }) });
  await waitFor(async () => (await runCycle(t.opts), t.calls().length === 1), 'the Architect');
  await kill(t);
  const lists = [];
  t.opts.fetch = (...request) => {
    lists.push(waiting(t));
    return globalThis.fetch(...request);
  };
  watch(t);
  await waitFor(() => waiting(t) !== null, 'the list');
  await inColumn(t, 'Blocked');
  await waitFor(() => lists.at(-1) !== null, 'the next request');
  assert.deepEqual(lists.find((list) => list !== null), [{ ticket: 'KAN-1', needs: 'ready' }]);
});

test('what each card needs outlives a restart, and is forgotten once the card has left Blocked', async () => {
  const t = await setup({ cards: [story(), story({ key: 'b' })], gates: GATE });
  setScript(t, { ...teamScript('KAN-1', ASKS), ...teamScript('KAN-2', { work: { 'architect card': [FAILS] } }) });
  await waitFor(async () => (await runCycle(t.opts), t.columnNow('b') === 'Blocked'), 'both cards in Blocked', { tries: 400 });
  await finishCard(t.opts);
  await kill(t);
  await runCycle(t.opts);
  assert.deepEqual(waiting(t), [{ ticket: 'KAN-1', needs: 'answer' }, { ticket: 'KAN-2', needs: 'ready' }]);
  await t.move('b', 'Backlog');
  await runCycle(t.opts);
  await t.move('b', 'Blocked');
  await runCycle(t.opts);
  assert.deepEqual(waiting(t), [{ ticket: 'KAN-1', needs: 'answer' }, { ticket: 'KAN-2', needs: null }]);
});

test('a stop keeps what the other cards need', async () => {
  const t = await setup({ cards: [story(), story({ key: 'b' })], gates: GATE });
  setScript(t, { ...teamScript('KAN-1', ASKS), ...teamScript('KAN-2', { work: { 'architect card': [HANG] } }) });
  const watcher = watch(t);
  await waitFor(() => t.calls().some(({ env }) => env.TEMPER_CARD === 'KAN-2'), 'the second card');
  await watcher.stop();
  assert.equal(t.columnNow('b'), 'Blocked');
  t.opts = { ...t.opts };
  await runCycle(t.opts);
  assert.deepEqual(waiting(t), [{ ticket: 'KAN-1', needs: 'answer' }, { ticket: 'KAN-2', needs: 'ready' }]);
});

test('an Initiative that is Blocked because of its cards does not wait for the user', async () => {
  const cards = project().map((card) => (card.key === 'a' || card.key === 'b' ? { ...card, column: 'Blocked' } : card));
  const t = await setup({ cards });
  await runCycle(t.opts);
  assert.ok(t.status().blocked.includes('KAN-1'));
  assert.deepEqual(waiting(t).map(({ ticket }) => ticket), ['KAN-3', 'KAN-4']);
});
