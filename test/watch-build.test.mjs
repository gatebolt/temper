import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitFiles } from './helpers/card-repo.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { BRANCH } from './helpers/build-rig.mjs';
import { buildNextCard, git, leaveBranch, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

test('builds the top Ready card, then the other board\'s top card next', async () => {
  const t = await setup({
    cards: [story({ key: 'low', position: 2 }), story({ key: 'top', position: 1 })],
    other: [story({ key: 'o', position: 5 })],
  });
  for (let i = 0; i < 3; i++) await buildNextCard(t.opts);
  assert.deepEqual(sessionTickets(t), ['KAN-2', 'APP-1', 'KAN-1']);
});

test('the log line of a Blocked card holds the first line of the reason too', async () => {
  const t = await setup({ cards: [story({ description: 'Export the rows.' })] });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 watch: blocked — temper cannot read what to build: \S.*criteria/mi);
});

test('a card whose branch is only in temper\'s clone is Blocked, and no session starts', async () => {
  const t = await setup({ cards: [story({ column: 'Blocked' })] });
  assert.equal(await runCycle(t.opts), 'idle');
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'feat/kan-1-thing']);
  commitFiles(t.clone(), { 'mine.txt': 'mine\n' });
  git(['-C', t.clone(), 'checkout', '-q', 'main']);
  await t.move('s', 'Ready');
  await buildNextCard(t.opts);
  assert.deepEqual(sessionTickets(t), []);
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.needsYou('s')[0], /This card already has the branch feat\/kan-1-thing, from earlier work\./);
});

test('a land that Blocks its card hands the card back, and its budget is reset once it is answered', async () => {
  const t = await setup({ cards: [story({ column: 'Backlog' })], gates: 'false' });
  assert.equal(await runCycle(t.opts), 'idle');
  leaveBranch(t, BRANCH);
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ sessions: ['s1'], costUsd: 9 }));
  await t.move('s', 'In Progress');
  await t.kan.board.label(t.tasks.s.id, 'ready-to-land');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.needsYou('s')[0], /temper could not land the card:\n```text\nthis gate fails on main too, so temper starts no fix: false\n/);
  assert.equal(t.cardState('KAN-1').blocked, true);
  assert.equal(t.assignee('s'), 'u_owner');
  await t.move('s', 'Backlog');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.match(t.events(), /KAN-1 watch: budget reset — moved out of Blocked to Backlog/);
  assert.equal(t.cardState('KAN-1').costUsd, 0);
  assert.deepEqual(t.cardState('KAN-1').sessions, ['s1']);
});

test('a stop during a land Blocks no card and lands no other', async () => {
  const card = (key) => ({ key, type: 'story', column: 'In Progress', labels: ['ready-to-land'] });
  const controller = new AbortController();
  const landed = [];
  const t = await setup({ cards: [card('a'), card('b')], land: async ({ card: { ticket } }) => {
    landed.push(ticket);
    controller.abort();
    return { ok: false, reason: 'stopped', aborted: true };
  } });
  assert.equal(await runCycle({ ...t.opts, signal: controller.signal }), 'idle');
  assert.equal(landed.length, 1);
  assert.equal(t.comments('a').concat(t.comments('b')).some((c) => c.includes('Moved to Blocked')), false);
});
