import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { MirrorRefusal } from '../lib/githost/mirror.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { HANG } from './helpers/build-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, git, leaveBranch, MIN, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const BRANCH = 'feat/KAN-1-export-csv';
const urlOf = (number) => `https://github.com/o/app/pull/${number}`;
const other = { key: 'b', type: 'story', column: 'In Review' };
const ARCHITECT_WORKS = { '*': [HANG] };
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await runCycle(t.opts); };
// The first role of the other card stays at work. It must have started, or nothing ends it after the test.
async function pollUntilTheOtherIsBuilt(t, ticket) {
  await polls(t, 3);
  await waitFor(async () => (await runCycle(t.opts), t.calls().length > 0), 'the other card to be built');
  assert.deepEqual(sessionTickets(t), [ticket]);
}
const taskOf = (t, key) => fake.state.tasks.find(({ id }) => id === t.tasks[key].id);

const pushToGithub = (t, ...branches) =>
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', ...branches.map((branch) => `main:refs/heads/${branch}`)]);

function followPullRequests(t, keys) {
  mkdirSync(t.state, { recursive: true });
  const records = keys.map((key, index) => ({
    cardId: t.tasks[key].id, projectId: t.tasks[key].projectId, repo: 'o/app', number: index + 1, url: urlOf(index + 1),
    branch: index === 0 ? BRANCH : `feat/KAN-${index + 1}-b`, kind: 'ticket', phase: 'review',
  }));
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify(records));
}

describe('an archived card', () => {
  test('is noted once, and temper goes on with the others', async () => {
    const t = await setup({ cards: [story({ column: 'In Review' }), other], other: [story({ key: 'o' })], script: ARCHITECT_WORKS });
    pushToGithub(t, BRANCH, 'feat/KAN-2-b');
    followPullRequests(t, ['s', 'b']);
    t.setGh({ prs: [{ number: 1, head: BRANCH, state: 'OPEN' }, { number: 2, head: 'feat/KAN-2-b', state: 'MERGED' }] });
    taskOf(t, 's').status = 'archived';
    await pollUntilTheOtherIsBuilt(t, 'APP-1');
    const note = `watch: note — the card of ${urlOf(1)} is not on the board any more, so temper only follows the pull request\n`;
    assert.equal(count(t.events(), note), 1, t.events());
    assert.doesNotMatch(t.events(), /upkeep of \S+ failed/);
    assert.equal(await t.column('b'), 'Done');
  });

  test('whose pull request is merged leaves no branch in the clone', async () => {
    const t = await setup({ cards: [story({ column: 'In Review' })] });
    await runCycle(t.opts);
    leaveBranch(t, BRANCH);
    git(['-C', t.clone(), 'push', '-q', t.repos['o/app'].remote, BRANCH]);
    followPullRequests(t, ['s']);
    t.setGh({ prs: [{ number: 1, head: BRANCH, state: 'MERGED' }] });
    taskOf(t, 's').status = 'archived';
    await runCycle(t.opts);
    assert.equal(git(['-C', t.clone(), 'branch', '--list', BRANCH]), '');
    assert.equal(taskOf(t, 's').status, 'archived');
  });
});

test('upkeep that Kaneo refuses for good is noted once, and again only after it has worked', async () => {
  let isRefused = true;
  const t = await setup({ cards: [story({ column: 'In Review' })], upkeep: async () => {
    if (isRefused) throw new KaneoError({ status: 400, code: undefined, message: 'the card is broken' });
    return 'waiting';
  } });
  followPullRequests(t, ['s']);
  const noted = () => count(t.events(), `watch: note — upkeep of ${urlOf(1)} failed: the card is broken\n`);
  await polls(t, 3);
  assert.equal(noted(), 1, t.events());
  isRefused = false;
  await runCycle(t.opts);
  isRefused = true;
  await polls(t, 2);
  assert.equal(noted(), 2, t.events());
});

test('a card that can not be Blocked for failing upkeep is noted once', async () => {
  const t = await setup({ cards: [story({ column: 'In Review' })], upkeep: async () => { throw new Error('gh: HTTP 502'); } });
  followPullRequests(t, ['s']);
  t.opts.fetch = async (url, init) => (String(url).endsWith(`/task/${t.tasks.s.id}`)
    ? new Response('{"message":"the card is broken"}', { status: 400 }) : globalThis.fetch(url, init));
  let minute = 0;
  const opts = { ...t.opts, now: () => Date.UTC(2026, 0, 1) + minute * 60_000 };
  for (; minute <= 40; minute += 5) await runCycle(opts);
  assert.equal(count(t.events(), `watch: note — could not block the card of ${urlOf(1)}: `), 1, t.events());
});

for (const column of ['Ready', 'In Progress']) {
  test(`a card in ${column} on which git fails is noted once and left there, and another card is built`, async () => {
    const t = await setup({ other: [story({ key: 'o', column: 'Backlog' })], script: ARCHITECT_WORKS });
    await runCycle(t.opts);
    git(['-C', t.clone(), 'branch', '-q', BRANCH, 'origin/main']);
    t.tasks.s = fake.state.addTask({ ...story(), projectId: t.kan.project.id, column, labels: ['type:story'] });
    t.tasks.s.projectId = t.kan.project.id;
    await t.move('o', 'Ready');
    t.hosts['o/app'].findPr = () => { throw new Error('fatal: bad object HEAD'); };
    await pollUntilTheOtherIsBuilt(t, 'APP-1');
    const note = 'KAN-1 watch: note — temper fails on this card, and goes on with the others: fatal: bad object HEAD\n';
    assert.equal(count(t.events(), note), 1, t.events());
    assert.deepEqual([t.columnNow('s'), t.needsYou('s')], [column, []]);
  });
}

test('a Done card whose comments Kaneo refuses is noted once, and another card is built', async () => {
  const t = await setup({ cards: [story({ column: 'Done' }), story({ key: 'b' })], script: ARCHITECT_WORKS });
  t.opts.fetch = async (url, init) => (String(url).includes(`/comment/${t.tasks.s.id}`)
    ? new Response('{"message":"the card is broken"}', { status: 400 }) : globalThis.fetch(url, init));
  await pollUntilTheOtherIsBuilt(t, 'KAN-2');
  const note = 'KAN-1 watch: note — Kaneo fails on this card, so temper goes on with the others: the card is broken\n';
  assert.equal(count(t.events(), note), 1, t.events());
});

describe('a card whose moves Kaneo refuses for good', () => {
  const refuseMovesOf = (t, key) => {
    t.opts.fetch = async (url, init) => (init?.method === 'PUT' && String(url).endsWith(`/task/status/${t.tasks[key].id}`)
      ? new Response('{"message":"the card is broken"}', { status: 400 }) : globalThis.fetch(url, init));
  };
  const epic = (key, column) => ({ key, type: 'epic', column });
  const initiative = (key, column) => ({ key, type: 'initiative', column });
  const minutePasses = async (t) => {
    await runCycle(t.opts);
    writeFileSync(t.clockFile, String(MIN));
  };
  const child = (key, parent, column) => ({ key, type: 'story', parent, column });

  // Of `cards`, Kaneo refuses to move the first.
  async function withRefused(cards, beforeItGoesOn = () => {}) {
    const t = await setup({ cards, other: [story({ key: 'o' })], script: ARCHITECT_WORKS });
    refuseMovesOf(t, cards[0].key);
    await beforeItGoesOn(t);
    await pollUntilTheOtherIsBuilt(t, 'APP-1');
    const note = 'KAN-1 watch: note — Kaneo fails on this card, so temper goes on with the others: the card is broken\n';
    assert.equal(count(t.events(), note), 1, t.events());
    assert.equal(t.columnNow(cards[0].key), cards[0].column);
    return t;
  }

  test('an Epic to be rolled up: the next Epic is, and another card is built', async () => {
    const t = await withRefused([epic('e1', 'In Progress'), epic('e2', 'In Progress'),
      ...['a', 'b'].map((key) => child(key, 'e1', 'Done')), ...['c', 'd'].map((key) => child(key, 'e2', 'Done'))]);
    assert.equal(t.columnNow('e2'), 'Done');
  });

  test('an Initiative in Ready: the next one is picked up, and another card is built', async () => {
    const t = await withRefused([initiative('i1', 'Ready'), initiative('i2', 'Ready')]);
    assert.equal(t.columnNow('i2'), 'In Progress');
  });

  test('an Initiative without a last QA card: the next one is Blocked, temper frees that later, and another card is built', async () => {
    const t = await withRefused([initiative('i1', 'In Progress'), initiative('i2', 'In Progress'),
      child('a', 'i1', 'Ready'), child('b', 'i2', 'Ready')], minutePasses);
    assert.equal(t.columnNow('i2'), 'Blocked');
    await t.move('b', 'Backlog');
    await runCycle(t.opts);
    assert.equal(t.columnNow('i2'), 'In Progress');
  });
});

test('a mirror that can not be used is not taken for the failure of one card', async () => {
  const t = await setup();
  await runCycle(t.opts);
  git(['-C', t.clone(), 'branch', '-q', BRANCH, 'origin/main']);
  fake.state.addTask({ ...story(), projectId: t.kan.project.id, column: 'Ready', labels: ['type:story'] });
  t.hosts['o/app'].findPr = () => { throw new MirrorRefusal('/mirrors/app.git', 'has hooks'); };
  await assert.rejects(runCycle(t.opts), { name: 'MirrorRefusal' });
  assert.doesNotMatch(t.events(), /fails on this card/);
});
