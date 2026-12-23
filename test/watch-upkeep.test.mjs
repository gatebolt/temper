import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { blockedPr, fake, landingCard, MIN, setup, story } from './helpers/watch-setup.mjs';

test('an upkeep that throws is noted and the cycle goes on', async () => {
  const t = await setup({
    cards: [story()],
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
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }],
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
  assert.match(t.needsYou('s')[0],
    /temper could not follow the pull request https:\/\/github\.com\/o\/app\/pull\/1: it failed 6 times in a row:\n```text\ngh: HTTP 502/);
  assert.equal(rec().phase, 'blocked');
  const noted = notes().length;
  await at(22);
  await at(23);
  assert.equal(notes().length, noted, 'no note every minute once Blocked');
  assert.equal(t.needsYou('s').length, 1);
});

test('a card Blocked for failing upkeep and moved out of Blocked is followed on CI again', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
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

// One watcher for 20 minutes, with the build that it holds.
async function pollFor20Minutes(t, build = null) {
  let minute = 0;
  const opts = { ...t.opts, now: () => Date.UTC(2026, 0, 1) + minute * MIN };
  memoOf(opts).build = build;
  for (; minute <= 20; minute += 5) await runCycle(opts);
}
const buildOf = (t, over = {}) => ({
  card: { id: t.tasks.s.id, ticket: 'KAN-1' }, claimedOn: { projectId: t.tasks.s.projectId }, letGo: async () => {},
  backUp: async () => {}, tick: async () => 'working', isRunning: () => true, isFinished: () => false, isOver: () => false,
  current: () => null, ...over,
});

test('failing upkeep of a draft never Blocks its card while a build holds it', async () => {
  const t = await setup({ cards: [story({ column: 'In Progress' })],
    upkeep: async () => { throw new Error('gh: HTTP 502'); } });
  blockedPr(t, 's', 'building');
  await pollFor20Minutes(t, buildOf(t));
  assert.equal(await t.column('s'), 'In Progress');
  assert.deepEqual(t.needsYou('s'), []);
  assert.match(t.events(), /upkeep of \S+ failed: gh: HTTP 502/);
});

test('failing upkeep Blocks the card of a build that has finished, though something it started still runs', async () => {
  const t = await setup({ cards: [story({ column: 'In Progress' })],
    upkeep: async () => { throw new Error('gh: HTTP 502'); } });
  blockedPr(t, 's', 'building');
  await pollFor20Minutes(t, buildOf(t, { tick: async () => 'finished', isFinished: () => true }));
  assert.equal(await t.column('s'), 'Blocked');
});

test('failing upkeep never Blocks a card that waits to land', async () => {
  for (const phase of ['building', 'ci']) {
    const t = await setup({ cards: [landingCard], upkeep: async () => { throw new Error('gh: HTTP 502'); },
      land: async () => ({ ok: false, skip: true, reason: 'HTTP 502' }) });
    blockedPr(t, 's', phase);
    await pollFor20Minutes(t);
    assert.equal(await t.column('s'), 'In Progress', phase);
    assert.ok(t.labelsNow('s').includes('ready-to-land'));
    assert.deepEqual(t.needsYou('s'), []);
    await fake.close();
  }
});

test('failing upkeep of a draft leaves its card alone where the build or the user put it', async () => {
  for (const column of ['Blocked', 'Backlog']) {
    const t = await setup({ cards: [story({ column })], upkeep: async () => { throw new Error('gh: HTTP 502'); } });
    blockedPr(t, 's', 'building');
    await pollFor20Minutes(t);
    assert.equal(await t.column('s'), column);
    assert.deepEqual(t.needsYou('s'), []);
    await fake.close();
  }
});

test('a draft still being built stays one when its card leaves Blocked', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'skipped'; } });
  blockedPr(t, 's', 'building');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.match(t.events(), /KAN-1 watch: budget reset/);
  assert.deepEqual(seen, ['building', 'building']);
});

for (const column of ['In Progress', 'In Review']) {
  test(`a card Blocked for its pull request and moved to ${column} is followed again, not built`, async () => {
    const seen = [];
    const t = await setup({ cards: [story({ column: 'Blocked' })],
      upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; } });
    blockedPr(t, 's');
    assert.equal(await runCycle(t.opts), 'idle');
    await t.move('s', column);
    assert.equal(await runCycle(t.opts), 'idle');
    assert.deepEqual(seen, ['blocked', 'ci']);
    assert.equal(await t.column('s'), column);
    assert.equal(t.calls().length, 0);
  });
}

test('a card moved back to In Progress while another card lands is followed at the next poll, not built', async () => {
  const seen = [];
  const t = await setup({ cards: [story({ column: 'Blocked' }), { ...landingCard, key: 'b' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; },
    land: async () => { await t.move('s', 'In Progress'); return { ok: false, skip: true, reason: 'not now' }; } });
  blockedPr(t, 's');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Progress');
  assert.deepEqual(t.needsYou('s'), []);
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked', 'ci']);
});

test('a card whose draft upkeep could not settle is not claimed, and one that a killed watcher left is Blocked', async () => {
  let isFailing = true;
  const t = await setup({ cards: [story({ column: 'In Progress' })], upkeep: async () => {
    if (isFailing) throw new Error('Kaneo request failed: socket hang up');
    return 'skipped';
  } });
  blockedPr(t, 's', 'building');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Progress');
  isFailing = false;
  await runCycle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.needsYou('s')[0], /already In Progress when temper came to it/);
});

test('upkeep goes no further while something the build started still runs', async () => {
  let isRunning = true;
  const seen = [];
  const t = await setup({ cards: [story({ column: 'In Progress' })],
    upkeep: async ({ stopBuild }) => { await stopBuild('its pull request was closed'); seen.push('stopped'); return 'backlog'; } });
  blockedPr(t, 's', 'building');
  memoOf(t.opts).build = buildOf(t, { tick: async () => 'finished', isFinished: () => true,
    isRunning: () => isRunning, isOver: () => !isRunning });
  await runCycle(t.opts);
  assert.deepEqual(seen, []);
  assert.match(t.events(), /upkeep of \S+ failed: what KAN-1 started is still running/);
  isRunning = false;
  await runCycle(t.opts);
  assert.deepEqual(seen, ['stopped']);
});

test('a card Blocked for its pull request and put back in Backlog is left there', async () => {
  const seen = [];
  const t = await setup({ cards: [story({ column: 'Blocked' })],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'skipped'; } });
  blockedPr(t, 's');
  await t.move('s', 'Backlog');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(seen, ['blocked']);
});

test('a card gone from Kaneo while its PR is open is no failure, and the other board still builds', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], other: [story({ key: 'o' })] });
  blockedPr(t, 's', 'ci');
  t.setGh({ prs: [{ number: 1, head: 'feat/kan-1-x', state: 'OPEN' }] });
  fake.state.tasks = fake.state.tasks.filter((x) => x.id !== t.tasks.s.id);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('o'), 'In Progress');
  assert.doesNotMatch(t.events(), /upkeep of \S+ failed/);
});

test('a Blocked pull request is still followed once its card is gone from Kaneo', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }],
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'cardless'; } });
  blockedPr(t, 's');
  fake.state.tasks = [];
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked']);
  assert.doesNotMatch(t.events(), /upkeep of \S+ failed/);
});
