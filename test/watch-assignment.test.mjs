import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCycle } from '../lib/watch/cycle.ts';
import { BRANCH } from './helpers/build-rig.mjs';
import { buildNextCard, count, fake, lastQaCard, leaveToLanding, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

test('a card in Ready without a type label is Blocked once, told to get one, and never run', async () => {
  const t = await setup();
  const mine = fake.state.addTask({ projectId: t.kan.project.id, title: 'by hand', column: 'Ready', userId: 'u_alice' });
  const later = fake.state.addTask({ projectId: t.kan.project.id, title: 'an idea', column: 'Backlog' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  const told = fake.state.comments.filter(({ content }) => content.includes('**NEEDS YOU**'));
  assert.deepEqual(told.map(({ taskId }) => taskId), [mine.id]);
  assert.match(told[0].content, /This card has no type label\.[^]*\n1\. Give the card the label that fits: `type:story`, `type:improvement`, `type:bug` or `type:chore`\n2\. Move the card to Ready\n/);
  assert.equal((await t.kan.board.getCard(mine.id)).column, 'Blocked');
  assert.equal((await t.kan.board.getCard(later.id)).column, 'Backlog');
  assert.equal(mine.assigneeId, 'u_alice');
  assert.equal(t.calls().length, 0);
});

test('a card in Ready with docs-only and no type is told what docs-only goes with', async () => {
  const t = await setup();
  fake.state.addTask({ projectId: t.kan.project.id, title: 'by hand', column: 'Ready', labels: ['docs-only'] });
  assert.equal(await runCycle(t.opts), 'idle');
  const [told] = fake.state.comments.filter(({ content }) => content.includes('**NEEDS YOU**'));
  assert.match(told.content, /It also has the label docs-only, which goes only with type:chore\./);
});

test('an Epic in Ready stays there', async () => {
  const t = await setup({ cards: [{ key: 'e', type: 'epic' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('e'), 'Ready');
  assert.deepEqual(t.needsYou('e'), []);
});

test('idling says how many cards are Blocked, once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', column: 'Blocked' }], other: [{ key: 'b', type: 'story', column: 'Blocked' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'watch: idle — 2 Blocked, nothing Ready\n'), 1);
});

test('a claimed card is assigned to AI Snr Dev', async () => {
  const t = await setup({ cards: [story()] });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.assignee('s'), 'u_bot');
});

test('a card sent to Blocked is handed to whoever moved it to Ready', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', createdBy: 'u_alice' }] });
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_owner');
});

test('a card nobody moved to Ready goes to its creator, else the workspace owner', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', createdBy: 'u_alice', position: 1 },
      { key: 'b', type: 'story', createdBy: 'u_bot', position: 2 }] });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual([await t.column('a'), await t.column('b')], ['Blocked', 'Blocked']);
  assert.equal(t.assignee('a'), 'u_alice');
  assert.equal(t.assignee('b'), 'u_owner');
});

test('a card that is Blocked after one of its roles is handed back to whoever said go', async () => {
  const t = await setup({ cards: [story({ column: 'Backlog' })] });
  await t.moveAsAlice('s', 'Ready');
  await buildNextCard(t.opts);
  assert.deepEqual(sessionTickets(t), ['KAN-1']);
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a card moving to In Review is handed back the same way', async () => {
  const t = await setup({ cards: [story({ column: 'Backlog' })] });
  assert.equal(await runCycle(t.opts), 'idle');
  await t.moveAsAlice('s', 'Ready');
  await leaveToLanding(t, 's', BRANCH);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.assignee('s'), 'u_bot');
  t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, checks: ['pass'] })) });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Review');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a project card goes back to whoever said go on the project', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it', createdBy: 'u_owner', labels: ['designed'] },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot' },
      lastQaCard(['a']),
    ] });
  await t.moveAsAlice('init', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('a'), 'Blocked');
  assert.equal(t.assignee('a'), 'u_alice');
});

test('a project card that temper merged is handed back to whoever said go', async () => {
  const t = await setup({
    mergesOnGithub: true,
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot', title: 'a', column: 'Backlog' },
      lastQaCard(['a']),
    ] });
  assert.equal(await runCycle(t.opts), 'idle');
  await t.moveAsAlice('init', 'Ready');
  await leaveToLanding(t, 'a', 'feat/KAN-2-a');
  await runCycle(t.opts);
  t.setGh({ prs: t.ghState().prs.map((pr) => ({ ...pr, checks: ['pass'] })) });
  await runCycle(t.opts);
  assert.equal(await t.column('a'), 'Done');
  assert.equal(t.assignee('a'), 'u_alice');
  const assigns = () => fake.requests.filter((r) => r.path.startsWith('/api/task/assignee/')).length;
  const before = assigns();
  await runCycle(t.opts);
  assert.equal(assigns(), before, 'a card already handed back is not assigned again');
});
