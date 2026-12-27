import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { blockedPr, buildNextCard, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const spend = (t, costUsd) => writeFileSync(join(t.state, 'cards', 'KAN-1.json'),
  JSON.stringify({ ...t.cardState('KAN-1'), costUsd, tokens: { input: 9, output: 9 } }));

async function claimedAndSpent(costUsd, options) {
  const t = await setup({ cards: [story()], ...options });
  assert.equal(await runCycle(t.opts), 'ran');
  spend(t, costUsd);
  return t;
}

test('a watch.json that already sets cardCostLimitUsd keeps that limit', async () => {
  const t = await claimedAndSpent(30, { watch: '{ "cardCostLimitUsd": 25 }' });
  await buildNextCard(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.needsYou('s')[0], /The card has reached its cost limit:\n```text\ncost \$30\.00 of \$25\.00\n```/);
  assert.deepEqual(sessionTickets(t), []);
});

test('a caller passing null for the cost limit overrides watch.json', async () => {
  const t = await claimedAndSpent(30, {
    watch: '{ "cardCostLimitUsd": 25 }', limits: { cardCostLimitUsd: null } });
  await buildNextCard(t.opts);
  assert.deepEqual(sessionTickets(t), ['KAN-1']);
  assert.doesNotMatch(t.needsYou('s').join('\n'), /cost limit/);
});

test('moving a Blocked card out of Blocked resets its spend', async () => {
  const t = await claimedAndSpent(9, { watch: '{ "cardCostLimitUsd": 5 }', upkeep: async () => 'waiting' });
  await buildNextCard(t.opts);
  assert.equal(t.cardState('KAN-1').costUsd, 9);
  assert.equal(t.cardState('KAN-1').blocked, true);
  blockedPr(t, 's', 'review');
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'idle');
  const { costUsd, tokens, blocked } = t.cardState('KAN-1');
  assert.deepEqual({ costUsd, tokens, blocked }, { costUsd: 0, tokens: { input: 0, output: 0 }, blocked: undefined });
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to In Progress$/m);
});
