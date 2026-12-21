import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { TOKEN, blockedPr, count, done, entriesOf, failingLand, fake, landingCard, ready, setup } from './helpers/watch-setup.mjs';

const landing = (land) => setup({ cards: [landingCard], script: { '*': ready }, land });

test('a card session logs one time entry with its tokens and cost', async () => {
  const resultEvent = { total_cost_usd: 1.25, modelUsage: { a: { inputTokens: 1010, outputTokens: 205 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  await runCycle(t.opts);
  const [entry, ...rest] = entriesOf(t, 's');
  assert.equal(rest.length, 0);
  assert.equal(entry.description, 'temper: card session — tokens in 1010 / out 205, $1.25');
  assert.ok(Date.parse(entry.startTime) <= Date.parse(entry.endTime));
  assert.equal(entry.userId, 'u_bot', 'written as AI Snr Dev');
  const sessions = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^Time \d+ min · tokens in 1010 \/ out 205 · cost \$1\.25 · fix round /m);
  assert.ok(!t.comments('s').some((c) => /Duration \d+ min/.test(c)), 'no second comment with the duration and cost');
});

test('a session with no result still logs its time, with its figures unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }] } });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
  const sessions = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^Time \d+ min · tokens unknown · cost unknown · fix round /m);
  assert.doesNotMatch(sessions[0], /\$0\.00/);
});

test('a refused time entry is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  fake.state.refuseTimeEntries = true;
  await runCycle(t.opts);
  assert.match(t.events(), /watch: note — time entry for KAN-1 failed: /);
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.comments('s').filter((c) => /^🔧 temper: Session /.test(c)).length, 1);
});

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
  const running = runCycle({ ...t.opts, signal: controller.signal });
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
async function untilIdle(opts) {
  for (let i = 0; i < 20; i++) if (await runCycle(opts) === 'idle') return;
  assert.fail('the watcher never went idle');
}

test("the Initiative's description adds up the time and cost of its whole tree", async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', description: 'The ask.\n\n## Notes\n\nKeep me.' },
      { key: 'epic', type: 'epic', column: 'Backlog', title: 'Checkout', parent: 'init' },
      { key: 'a', type: 'story', title: 'Pay', parent: 'epic' },
      { key: 'b', type: 'story', title: 'Refund', parent: 'epic' },
    ],
    script: {
      'KAN-3#1': costing(1, 60_000, { move: 'Blocked' }),
      'KAN-3#2': costing(0.5, 30_000, { label: 'ready-to-land' }),
      'KAN-4': [{ advanceClock: 120_000 }, { move: 'Done' }],
      'KAN-2': costing(0.25, 20_000, { move: 'Done' }),
      'KAN-1': costing(0.1, 10_000, { label: 'wrapped' }),
    },
    limits: { stallMs: 1e9, endGraceMs: 1e9 },
    land: async ({ card, board }) => {
      await board.moveCard(card.id, 'Done');
      await board.unlabel(card.id, 'ready-to-land');
      return { ok: true };
    },
    upkeep: async () => 'waiting',
  });
  const description = async () => (await t.card('init')).description;

  await untilIdle(t.opts);
  assert.deepEqual([await t.column('a'), await t.column('init')], ['Blocked', 'Blocked']);
  let table = tableOf(await description());
  assert.deepEqual([table['KAN-3'][2], table['KAN-3'][3], table['KAN-3'][6]], ['Blocked', '1', '$1.00']);
  assert.deepEqual(table['**Total**'].slice(3, 4), ['1']);

  await t.move('a', 'Ready');
  await untilIdle(t.opts);
  const text = await description();
  table = tableOf(text);
  const pick = (ticket) => [2, 3, 5, 6].map((i) => table[ticket][i]);
  assert.deepEqual(Object.keys(table), ['KAN-2', 'KAN-3', 'KAN-4', 'KAN-1', '**Total**']);
  assert.deepEqual(pick('KAN-3'), ['Done', '2 + 1 landing', '2,000 / 20', '$1.50']);
  assert.deepEqual(pick('KAN-4'), ['Done', '1', 'unknown', 'unknown']);
  assert.deepEqual(pick('KAN-2'), ['Done', '4 + 1 landing', '3,000 / 30 + 1 unknown', '$1.75 + 1 unknown']);
  assert.deepEqual(pick('KAN-1').slice(1), ['1', '1,000 / 10', '$0.10']);
  assert.deepEqual(table['**Total**'].slice(3, 4).concat(table['**Total**'].slice(5)),
    ['5 + 1 landing', '4,000 / 40 + 1 unknown', '$1.85 + 1 unknown']);
  const seconds = fake.state.timeEntries.reduce((sum, e) => sum + e.duration, 0);
  assert.ok(seconds >= 240);
  assert.equal(table['**Total**'][4], `${Math.floor(seconds / 60)}m ${seconds % 60}s`);

  assert.equal(count(text, '## Time and cost'), 1);
  assert.ok(text.includes('The ask.\n\n## Notes\n\nKeep me.\n\n## Time and cost\n'), text);
  assert.equal(entriesOf(t, 'init').length, 1, "only the Initiative's own session is on it");
  const timeAndCost = fake.requests.filter((r) => r.path.startsWith('/api/time-entry')
    || r.path === `/api/task/description/${t.tasks.init.id}`);
  assert.ok(timeAndCost.some((r) => r.method === 'GET') && timeAndCost.some((r) => r.method === 'PUT'));
  assert.deepEqual([...new Set(timeAndCost.map((r) => r.userId))], ['u_bot']);
});

test('time and cost that cannot be read is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 'init', type: 'initiative', column: 'In Progress', description: 'The ask.' },
    { key: 's', type: 'story', parent: 'init' }], script: { 'KAN-2': done } });
  fake.state.refuseTimeEntryReads = true;
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /watch: note — time and cost of KAN-1 failed: time entries are down/);
  assert.equal(await t.column('s'), 'Done');
  assert.equal((await t.card('init')).description, 'The ask.');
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
