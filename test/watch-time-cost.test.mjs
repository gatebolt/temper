import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch.ts';
import { runWatcher } from '../lib/watch.ts';
import { TOKEN, sleep, setup, done, count, failingLand, blockedPr, entriesOf, landing, fake, team, settle } from './helpers/watch-setup.mjs';

test('a land logs one landing entry', async () => {
  const t = await landing(async ({ card, board }) => { await board.unlabel(card.id, 'ready-to-land'); return { ok: true }; });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description), ['temper: landing — landed']);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.userId), ['u_bot']);
});

test('a failed land logs its reason', async () => {
  const t = await landing(failingLand);
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: gate red']);
});

test('a skipped land logs nothing', async () => {
  const t = await landing(async ({ card, board }) => {
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: false, skip: true, reason: 'x' };
  });
  await runCycle(t.opts);
  assert.equal(entriesOf(t, 's', 'temper: landing').length, 0);
});

test('a land that throws logs its time as failed', async () => {
  const t = await landing(async () => { throw new Error('Kaneo hiccup'); });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: Kaneo hiccup']);
});

test('a landing time entry never carries a secret', async () => {
  const t = await landing(async () => { throw new Error(`rejected ${TOKEN}`); });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: rejected [redacted]']);
});

test('a session and a land cut short by a stop log the time they took', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await running;
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
  await fake.close();

  const l = await landing(async () => ({ ok: false, reason: 'stopped', aborted: true }));
  await runCycle(l.opts);
  assert.equal(entriesOf(l, 's', 'temper: landing — stopped').length, 1);
});

const costing = (usd, ms, ...actions) => [{ advanceClock: ms }, ...actions,
  { resultEvent: { total_cost_usd: usd, usage: { input_tokens: 1000, output_tokens: 10 } } }];

const tableOf = (description) => Object.fromEntries(description.split('\n').filter((l) => /^\| (\*\*Total|KAN-)/.test(l))
  .map((l) => l.slice(2, -2).split(' | ')).map(([ticket, ...cells]) => [ticket, cells]));

test("the Initiative's description adds up the time and cost of its whole tree", async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', description: 'The ask.\n\n## Notes\n\nKeep me.' },
      { key: 'epic', type: 'epic', column: 'Backlog', title: 'Checkout', parent: 'init' },
      { key: 'a', type: 'story', title: 'Pay', parent: 'epic' },
    ],
    script: team({ 'KAN-3:tech-lead@1': [{ advanceClock: 60_000 }, { handoff: { fields: { points: 2, plan: 'plan.md',
      question: ['Which provider?'] } } }, { resultEvent: { total_cost_usd: 1, usage: { input_tokens: 1000, output_tokens: 10 } } }] },
    { cost: 0.25 }),
    land: async ({ card, board }) => {
      await board.moveCard(card.id, 'Done');
      await board.unlabel(card.id, 'ready-to-land');
      return { ok: true };
    },
    upkeep: async () => 'waiting',
  });
  const description = async () => (await t.card('init')).description;

  await settle(t.opts);
  // A Blocked story holds back only its dependents: its Initiative goes on.
  assert.deepEqual([await t.column('a'), await t.column('init')], ['Blocked', 'In Progress']);
  let table = tableOf(await description());
  assert.deepEqual([table['KAN-3'][2], table['KAN-3'][3], table['KAN-3'][6]], ['Blocked', '1', '$1.00']);
  assert.deepEqual(table['**Total**'].slice(3, 4), ['1']);

  await t.move('a', 'Ready');
  await settle(t.opts);
  const text = await description();
  table = tableOf(text);
  const pick = (ticket) => [2, 3, 5, 6].map((i) => table[ticket][i]);
  assert.deepEqual(pick('KAN-3'), ['Done', '6 + 1 landing', '6,000 / 60', '$2.25']);
  // The epic's QA L2 and the initiative's QA L3 on the landed work are one session each; the epic's row holds its
  // story's too.
  assert.deepEqual(pick('KAN-2'), ['Done', '7 + 1 landing', '7,000 / 70', '$2.50']);
  assert.deepEqual(pick('KAN-1').slice(1), ['1', '1,000 / 10', '$0.25']);
  assert.deepEqual(table['**Total**'].slice(3, 4).concat(table['**Total**'].slice(5)),
    ['8 + 1 landing', '8,000 / 80', '$2.75']);
  const seconds = fake.state.timeEntries.reduce((sum, e) => sum + e.duration, 0);
  assert.ok(seconds >= 60);
  assert.equal(table['**Total**'][4], `${Math.floor(seconds / 60)}m ${seconds % 60}s`);

  assert.equal(count(text, '## Time and cost'), 1);
  assert.ok(text.includes('The ask.\n\n## Notes\n\nKeep me.\n\n## Time and cost\n'), text);
  const timeAndCost = fake.requests.filter((r) => r.path.startsWith('/api/time-entry')
    || r.path === `/api/task/description/${t.tasks.init.id}`);
  assert.ok(timeAndCost.some((r) => r.method === 'GET') && timeAndCost.some((r) => r.method === 'PUT'));
  assert.deepEqual([...new Set(timeAndCost.map((r) => r.userId))], ['u_bot']);
});

test('time and cost that cannot be read is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 'init', type: 'initiative', column: 'In Progress', description: 'The ask.' },
    { key: 's', type: 'story', parent: 'init' }], script: team() });
  fake.state.refuseTimeEntryReads = true;
  await settle(t.opts);
  assert.match(t.events(), /watch: note — time and cost of KAN-1 failed: time entries are down/);
  assert.equal(await t.column('s'), 'Done');
  assert.doesNotMatch((await t.card('init')).description, /Time and cost/);
});

test("a move by PR upkeep shows in the section's statuses", async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Review', labels: ['wrapped'], description: 'PR: u' }],
    upkeep: async ({ rec, board, prs }) => {
      await board.moveCard(rec.cardId, 'Done');
      prs.drop(rec.cardId);
      return 'done';
    },
  });
  blockedPr(t, 'init', 'review');
  await runCycle(t.opts);
  assert.equal(tableOf((await t.card('init')).description)['KAN-1'][2], 'Done');
});
