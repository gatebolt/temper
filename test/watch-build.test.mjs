import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { alive } from './helpers/alive.mjs';
import { MOVE_MARKER } from '../lib/board.ts';
import { readVersion } from '../lib/version.ts';
import { FIX_LINE } from '../lib/watch/card-spawn.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { ROOT, blockedNote, done, failingLand, git, ready, setup } from './helpers/watch-setup.mjs';

// --- Claiming and picking --------------------------------------------------------------------------------------

test('claims a Ready ticket by moving it to In Progress and starts /temper:card with base=main', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)), t.comments('s').join('\n'));
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(realpathSync(t.calls()[0].cwd), realpathSync(t.clone()));
});

test('resumes a card left In Progress after a restart', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('builds the top Ready card, then the other board\'s top card next', async () => {
  const t = await setup({
    cards: [{ key: 'low', type: 'story', position: 2 }, { key: 'top', type: 'story', position: 1 }],
    other: [{ key: 'o', type: 'story', position: 5 }],
    script: { '*': done },
  });
  for (let i = 0; i < 3; i++) assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(),
    ['/temper:card KAN-2 base=main', '/temper:card APP-1 base=main', '/temper:card KAN-1 base=main']);
});

test('one build at a time', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('b'), 'Ready');
});

test('a built ticket is landed as a PR to main in the next cycle', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', title: 'Add thing' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.head, pr.base, pr.title], ['feat/kan-1-add-thing', 'main', 'feat(KAN-1): add thing']);
  assert.ok(t.onRemote('refs/heads/feat/kan-1-add-thing'));
  const card = await t.card('s');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.match(card.description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.ok(t.comments('s').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('s').join('\n'));
  assert.equal(t.calls().length, 1, 'no session for a landed card');
});

test('a card answered from Blocked back to Ready resumes from its branch', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'idle');
  git(['-C', t.clone(), 'branch', 'feat/kan-1-thing']);
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
  assert.match(t.events(), /^KAN-1 watch: resume — resuming from branch feat\/kan-1-thing at [0-9a-f]+$/m);
});

test('a ticket with two branches is Blocked, and no session starts', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'idle');
  git(['-C', t.clone(), 'branch', 'feat/kan-1-thing']);
  git(['-C', t.clone(), 'branch', 'fix/kan-1-other']);
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: several branches for KAN-1: feat/kan-1-thing, fix/kan-1-other'));
});

// --- Fix rounds ------------------------------------------------------------------------------------------------

test('the card skill words its fix lines as the watcher matches them', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'card', 'SKILL.md'), 'utf8');
  const examples = [...skill.matchAll(/`([a-z][\w-]*: fixes — round[^`]*)`/g)].map((m) => m[1]);
  assert.ok(examples.length, 'the skill gives a fix line');
  for (const line of examples) assert.match(`KAN-12 ${line}`, FIX_LINE);
});

test('a fix line counts a fix round; the fourth blocks', async () => {
  const fixes = [1, 2, 3, 4].flatMap((n) => [{ emit: `check: fixes — round ${n}, fixing 1 finding` }, { sleep: 60 }]);
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [...fixes, { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — 4th fix round'), t.comments('s').join('\n'));
  assert.equal(t.cardState('KAN-1').fixRounds, 4);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('three fix lines leave the card to finish', async () => {
  const fixes = [1, 2, 3].map((n) => ({ emit: `check: fixes — round ${n}, fixing 1 finding` }));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [...fixes, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.cardState('KAN-1').fixRounds, 3);
});

test('a failed land counts a fix round, and the fourth blocks', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] }],
    script: { '*': ready },
    land: failingLand,
  });
  for (let round = 1; round <= 3; round++) {
    assert.equal(await runCycle(t.opts), 'ran');
    assert.equal(t.cardState('KAN-1').fixRounds, round);
  }
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — 4th fix round. Got to: land failed: gate red'),
    t.comments('s').join('\n'));
  assert.equal(t.calls().length, 3, 'no session after the fourth round');
});

// A land that ends in Blocked, as a Claude config change makes it, the way landCard leaves the card.
async function blockingLand({ card, board }) {
  await board.unlabel(card.id, 'ready-to-land');
  await board.moveCard(card.id, 'Blocked', 'Needs you: the Claude config changed');
  return { ok: false, reason: 'the Claude config changed' };
}

test('a land that Blocks its card spends no fix round, hands the card back, and resets once it is answered', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready }, land: blockingLand });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.cardState('KAN-1').fixRounds, 0);
  assert.equal(t.cardState('KAN-1').blocked, true);
  assert.equal(t.assignee('s'), 'u_owner');
  await t.move('s', 'In Progress');
  await runCycle(t.opts);
  assert.match(t.events(), /KAN-1 watch: budget reset — moved out of Blocked to In Progress/);
});

test('a stop during a land spends no fix round and lands no other card', async () => {
  const card = (key) => ({ key, type: 'story', column: 'In Progress', labels: ['ready-to-land'] });
  const controller = new AbortController();
  const landed = [];
  const t = await setup({ cards: [card('a'), card('b')], land: async (args) => {
    landed.push(args.card.ticket);
    controller.abort();
    return failingLand(args);
  } });
  assert.equal(await runCycle({ ...t.opts, signal: controller.signal }), 'idle');
  assert.equal(landed.length, 1);
  assert.equal(existsSync(join(t.state, 'cards', `${landed[0]}.json`)), false, 'no fix round written');
  assert.equal(t.comments('a').concat(t.comments('b')).some((c) => c.includes('Moved to Blocked')), false);
});
