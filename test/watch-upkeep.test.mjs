import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { blockedPr, done, fake, ready, setup } from './helpers/watch-setup.mjs';

test('a red CI sent back by upkeep counts a fix round', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async ({ rec, board, prs }) => {
      await board.moveCard(rec.cardId, 'In Progress', 'CI red: fix try 1 of 2');
      prs.update(rec.cardId, { phase: 'fixing' });
      return 'fix';
    },
  });
  const prs = join(t.state, 'prs.json');
  mkdirSync(t.state, { recursive: true });
  writeFileSync(prs, JSON.stringify([{ cardId: t.tasks.s.id, projectId: t.tasks.s.projectId, repo: 'o/app', number: 1,
    url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket', ciTries: 0, phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').fixRounds, 1);
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('an upkeep that throws is noted and the cycle goes on', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': ready },
    upkeep: async () => { throw new Error('gh: HTTP 502'); },
  });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: 'gone', projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 9, url: 'https://github.com/o/app/pull/9', branch: 'feat/x', kind: 'ticket', phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/9 failed: gh: HTTP 502$/m);
});

test('the same upkeep failure five times over 15 minutes Blocks the card once, then goes quiet', async () => {
  let message = 'gh: HTTP 403: Resource not accessible by personal access token';
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async () => { throw new Error(message); } });
  blockedPr(t, 's', 'ci');
  const rec = () => JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0];
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  const notes = () => t.events().split('\n').filter((l) => l.includes('upkeep of https://github.com/o/app/pull/1 failed:'));
  for (const min of [0, 1, 2, 3, 4]) await at(min);
  assert.equal(await t.column('s'), 'In Review', 'five tries in under 15 minutes is not enough');
  message = 'gh: HTTP 502';
  await at(5);
  assert.equal(rec().failure.count, 1, 'a different failure starts the count again');
  for (const min of [6, 7, 8, 9]) await at(min);
  assert.equal(await t.column('s'), 'In Review');
  await at(21);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('\n\nNeeds you: upkeep of https://github.com/o/app/pull/1 failed 6 '
    + 'times in a row: gh: HTTP 502.')), t.comments('s').join('\n'));
  assert.equal(rec().phase, 'blocked');
  const noted = notes().length;
  await at(22);
  await at(23);
  assert.equal(notes().length, noted, 'no note every minute once Blocked');
  assert.equal(t.comments('s').filter((c) => c.includes('Needs you: upkeep')).length, 1);
});

test('a card Blocked for failing upkeep and moved out of Blocked is followed on CI again', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready },
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; } });
  blockedPr(t, 's');
  const file = join(t.state, 'prs.json');
  const blockedFor = { message: 'gh: HTTP 403', count: 5, since: 0, blocked: true };
  writeFileSync(file, JSON.stringify([{ ...JSON.parse(readFileSync(file, 'utf8'))[0], failure: blockedFor }]));
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked']);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8'))[0].failure, blockedFor, 'kept while the card is Blocked');
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked', 'ci']);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].failure, undefined);
  assert.match(t.events(), /KAN-1 watch: following https:\/\/github\.com\/o\/app\/pull\/1 again — moved out of Blocked to In Review/);
});

test('failing upkeep of a draft still being built is noted, and never Blocks its card', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }],
    upkeep: async () => { throw new Error('gh: HTTP 502'); } });
  blockedPr(t, 's', 'building');
  for (const minute of [0, 5, 10, 15, 20]) {
    await runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + minute * 60_000 });
  }
  assert.equal(await t.column('s'), 'In Review');
  assert.equal(JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase, 'building');
  assert.equal(t.events().match(/note — upkeep of \S+ failed: gh: HTTP 502/g).length, 5);
});

test('a draft still being built stays one when its card leaves Blocked', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'skipped'; } });
  blockedPr(t, 's', 'building');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 1, blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.match(t.events(), /KAN-1 watch: budget reset/);
  assert.deepEqual(seen, ['building', 'building']);
});

test('a card whose PR upkeep left to the user resumes once the user moves it out of Blocked to In Progress',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready },
    upkeep: async () => 'skipped' });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 1, costUsd: 1, blocked: true,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
  assert.equal(JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase, 'fixing');
});

test('a card whose PR was left to the user, answered to Ready and cut short by a restart, is resumed', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], upkeep: async () => 'skipped',
    script: { 'KAN-1#1': [{ emit: 'build: task 1/1 — go' }, { sleep: 30_000 }], 'KAN-1#2': ready } });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'Ready');
  const controller = new AbortController();
  const first = runCycle({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await first;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(await runCycle({ ...t.opts }), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-1 resume base=main']);
});

test('a card gone from Kaneo right after its PR merged is noted, and the other board still builds', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done },
    upkeep: async ({ rec }) => {
      fake.state.tasks = fake.state.tasks.filter((x) => x.id !== rec.cardId);
      return 'blocked';
    },
  });
  blockedPr(t, 's', 'ci');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/1 failed: no card matches/m);
});
