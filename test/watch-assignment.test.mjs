import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { runCycle } from '../lib/watch/cycle.ts';
import { count, done, fake, ready, result, setup } from './helpers/watch-setup.mjs';

test('a card in Ready without a type label is noted once and never run', async () => {
  const t = await setup();
  const mine = fake.state.addTask({ projectId: t.kan.project.id, title: 'by hand', column: 'Ready' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), `watch: note — card KAN-${mine.number} is in Ready without a type: label; `
    + 'it won\'t be built\n'), 1);
  assert.equal(t.calls().length, 0);
});

test('idling says how many cards are Blocked, once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', column: 'Blocked' }], other: [{ key: 'b', type: 'story', column: 'Blocked' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'watch: idle — 2 Blocked, nothing Ready\n'), 1);
});

const crash = { '*': [{ exit: 3 }] };

test('a claimed card is assigned to AI Snr Dev', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.assignee('s'), 'u_bot');
});

test('a card sent to Blocked is handed to whoever moved it to Ready', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', createdBy: 'u_alice' }],
    script: crash });
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_owner');
});

test('a card nobody moved to Ready goes to its creator, else the workspace owner', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', createdBy: 'u_alice', position: 1 },
      { key: 'b', type: 'story', createdBy: 'u_bot', position: 2 }],
    script: crash });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual([await t.column('a'), await t.column('b')], ['Blocked', 'Blocked']);
  assert.equal(t.assignee('a'), 'u_alice');
  assert.equal(t.assignee('b'), 'u_owner');
});

test('a card session that Blocks its own card is handed back after the session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }],
    script: { '*': [{ move: 'Blocked' }, result()] } });
  await t.moveAsAlice('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a card moving to In Review is handed back the same way', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', title: 'Add thing' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] } });
  await t.moveAsAlice('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.assignee('s'), 'u_bot');
  assert.equal(await runCycle(t.opts), 'idle');
  const gh = t.ghState();
  gh.prs[0].checks = ['pass'];
  writeFileSync(t.repos['o/app'].stateFile, JSON.stringify(gh));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Review');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a project card goes back to whoever said go on the project', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it', createdBy: 'u_owner' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot' },
    ],
    script: crash });
  await t.moveAsAlice('init', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('a'), 'Blocked');
  assert.equal(t.assignee('a'), 'u_alice');
});

test('a project card landed to Done is handed back to whoever said go', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot', title: 'a' },
    ],
    script: { '*': [{ worktree: 'kan-2-a' }, { commit: 'feat: add a' }, ...ready] } });
  await t.moveAsAlice('init', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.assignee('a'), 'u_bot');
  await runCycle(t.opts);
  assert.equal(await t.column('a'), 'Done');
  assert.equal(t.assignee('a'), 'u_alice');
});

test('a session that moves its card to Done leaves it with whoever said go', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'spike', column: 'Backlog' }], script: { '*': done } });
  await t.moveAsAlice('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.assignee('s'), 'u_alice');
  const assigns = () => fake.requests.filter((r) => r.path.startsWith('/api/task/assignee/')).length;
  const before = assigns();
  await runCycle(t.opts);
  assert.equal(assigns(), before, 'a card already handed back is not assigned again');
});
