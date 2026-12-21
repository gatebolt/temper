import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { MIN, blockedNote, every5Min, failingLand, ready, setup } from './helpers/watch-setup.mjs';

test('a watch.json that already sets cardCostLimitUsd keeps that limit', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }], watch: '{ "cardCostLimitUsd": 25 }',
    script: { 'KAN-1': [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 30, usage: {} } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(blockedNote(t, 'epic', 'Needs you: budget exceeded — cost $30.00 of $25.00'), t.comments('epic').join('\n'));
});

test('with no cost limit a card is never blocked for cost', async () => {
  const session = [{ label: 'ready-to-land' }, { resultEvent: { total_cost_usd: 1000, usage: {} } }];
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': session }, land: failingLand });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').costUsd, 2000);
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 5000,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 3);
  assert.doesNotMatch(t.events(), /budget exceeded/);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('no total time limit', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...every5Min(36), ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 180 * MIN);
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('a caller passing null for the cost limit overrides watch.json', async () => {
  const session = [{ label: 'ready-to-land' }, { resultEvent: { total_cost_usd: 5, usage: {} } }];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': session }, land: failingLand,
    limits: { cardCostLimitUsd: null }, watch: '{ "cardCostLimitUsd": 1 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').costUsd, 10);
  assert.doesNotMatch(t.events(), /budget exceeded/);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('the cost ceiling blocks after summed sessions', async () => {
  const session = [{ label: 'ready-to-land' }, { resultEvent: { total_cost_usd: 0.6, usage: {} } }];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': session }, watch: '{ "cardCostLimitUsd": 1 }',
    land: failingLand,
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').costUsd, 0.6);
  assert.equal(await runCycle(t.opts), 'ran');
  // The second session left the card ready to land: over the ceiling, it may still land.
  assert.equal(t.cardState('KAN-1').costUsd, 1.2);
  assert.equal(await t.column('s'), 'In Progress');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  // Its land fails, and the next session would go over: Blocked before it starts.
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — cost $1.20 of $1.00'), t.comments('s').join('\n'));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 2, 'no third session');
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 3);
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to Ready$/m);
  assert.equal(t.cardState('KAN-1').costUsd, 0.6);
});

test('a session that leaves its card needing another session, over the ceiling, Blocks it at once', async () => {
  // The epic's whole-flow run fails: it files a bug that blocks the epic, and leaves it waiting on it.
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }], watch: '{ "cardCostLimitUsd": 0.5 }',
    script: { 'KAN-1': [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 0.6, usage: {} } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(blockedNote(t, 'epic', 'Needs you: budget exceeded — cost $0.60 of $0.50'), t.comments('epic').join('\n'));
});

test('a card already at its cost ceiling is Blocked before a session starts', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': ready },
    watch: '{ "cardCostLimitUsd": 2 }' });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 2.5,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 0);
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — cost $2.50 of $2.00'), t.comments('s').join('\n'));
});

test('moving a Blocked card out of Blocked resets its fix rounds and spend', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready } });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'),
    JSON.stringify({ fixRounds: 4, costUsd: 9, tokens: { input: 9, output: 9 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.cardState('KAN-1').blocked, true);
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  const state = t.cardState('KAN-1');
  assert.equal(state.fixRounds, 0);
  assert.equal(state.blocked, undefined);
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to In Progress$/m);
});
