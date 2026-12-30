import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sessionEntry } from '../lib/time-cost.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { FAILS, teamScript } from './helpers/build-rig.mjs';
import {
  TOKEN, blockedPr, buildNextCard, count, entriesOf, fake, finishCard, initEvent, landingCard, lastQaCard, pluginOf, sessionIdOf,
  sessionTickets, setup, story,
} from './helpers/watch-setup.mjs';

const landing = (land) => setup({ cards: [landingCard], land });

test('a session with no result still logs its time, with its figures unknown', async () => {
  const t = await setup({ cards: [story()], script: { '*': [{ exit: 3 }] } });
  await buildNextCard(t.opts);
  const unknown = 'temper: card session — tokens unknown, cost unknown';
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), [unknown, unknown], 'one for each try');
  assert.match(t.comment('s', 'REPORTS'), /^tokens unknown\ncost: unknown$/m);
  assert.doesNotMatch(t.comment('s', 'REPORTS'), /\$0\.00/);
});

test('a refused time entry is a note, and the card goes on', async () => {
  const t = await setup({ cards: [story()], script: teamScript('KAN-1', { work: { 'tech-lead card': [FAILS] } }) });
  fake.state.refuseTimeEntries = true;
  await buildNextCard(t.opts);
  assert.match(t.events(), /watch: note — time entry for KAN-1 failed: /);
  assert.deepEqual(entriesOf(t, 's'), []);
  assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-1'], 'the next role started');
  assert.match(t.needsYou('s')[0], /The Tech lead .* stopped before it was done/);
});

test('each session adds one line to sessions.jsonl', async () => {
  const resultEvent = { is_error: true, total_cost_usd: 0.6, modelUsage: { 'claude-opus-5-5': { inputTokens: 10, cacheReadInputTokens: 90, outputTokens: 50 } } };
  const t = await setup({ cards: [story()], script: { '*': [initEvent, { ...FAILS, resultEvent }] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  await buildNextCard({ ...t.opts, pluginDir });
  const [line, ...others] = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.deepEqual(others, []);
  assert.equal(typeof line.minutes, 'number');
  assert.match(line.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...line, minutes: null, at: null }, { at: null, repo: 'o/app', ticket: 'KAN-1', type: 'story',
    session: sessionIdOf(t.calls()[0]), temper: '0.17.0', minutes: null, outcome: 'the Architect: stopped before it was done',
    tokens: { 'claude-opus-5-5': { in: 100, out: 50 } }, costUsd: 0.6 });
});

test('a session log that cannot be written is only a note, and the role is still on the ticket', async () => {
  const t = await setup({ cards: [story()], script: { '*': [FAILS] } });
  mkdirSync(join(t.state, 'sessions.jsonl'), { recursive: true });
  await buildNextCard(t.opts);
  assert.match(t.events(), /^KAN-1 watch: note — a session's cost or log line not written: /m);
  assert.equal(count(t.comment('s', 'REPORTS'), ', from the Architect:'), 1);
  assert.match(t.needsYou('s')[0], /stopped before it was done/);
});

test('a land logs one landing entry', async () => {
  const t = await landing(async ({ card, board }) => { await board.unlabel(card.id, 'ready-to-land'); return { ok: true }; });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description), ['temper: landing — landed']);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.userId), ['u_bot']);
});

test('a failed land logs its reason', async () => {
  const t = await landing(async ({ card, board }) => {
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: false, reason: 'gate red' };
  });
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

test('a land cut short by a stop logs the time it took', async () => {
  const t = await landing(async () => ({ ok: false, reason: 'stopped', aborted: true }));
  await runCycle(t.opts);
  assert.equal(entriesOf(t, 's', 'temper: landing — stopped').length, 1);
});

const logSession = (t, key, seconds, usage) => fake.state.timeEntries.push(
  { id: `${key}-${seconds}`, taskId: t.tasks[key].id, duration: seconds, description: sessionEntry(usage) });
const costing = (cost_usd) => ({ cost_usd, input_tokens: 1000, output_tokens: 10 });
const tableOf = (description) => Object.fromEntries(description.split('\n').filter((l) => /^\| (\*\*Total|KAN-)/.test(l))
  .map((l) => l.slice(2, -2).split(' | ')).map(([ticket, ...cells]) => [ticket, cells]));

test("the Initiative's description adds up the time and cost of its whole tree", async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'],
        description: 'The ask.\n\n## Notes\n\nKeep me.' },
      { key: 'epic', type: 'epic', column: 'Backlog', title: 'Checkout', parent: 'init' },
      { key: 'a', type: 'story', title: 'Pay', parent: 'epic' },
      { key: 'b', type: 'story', column: 'Done', title: 'Refund', parent: 'epic' },
      { key: 'qa', type: 'qa', column: 'Done', parent: 'epic' },
      lastQaCard(['epic'], { column: 'Backlog', tests: undefined }),
    ],
    land: async ({ card, board }) => {
      writeFileSync(t.clockFile, '45000');
      await board.moveCard(card.id, 'Done');
      await board.unlabel(card.id, 'ready-to-land');
      return { ok: true };
    },
  });
  const description = async () => (await t.card('init')).description;
  const pick = (table, ticket) => [2, 3, 5, 6].map((i) => table[ticket][i]);

  logSession(t, 'a', 60, costing(1));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual([await t.column('a'), await t.column('init')], ['Blocked', 'In Progress']);
  const atFirst = tableOf(await description());
  assert.deepEqual(pick(atFirst, 'KAN-3'), ['Blocked', '1', '1,000 / 10', '$1.00']);
  assert.equal(atFirst['**Total**'][3], '1');

  logSession(t, 'a', 30, costing(0.5));
  logSession(t, 'b', 120, null);
  logSession(t, 'epic', 20, costing(0.25));
  logSession(t, 'init', 10, costing(0.1));
  await t.move('a', 'In Progress');
  await t.kan.board.label(t.tasks.a.id, 'ready-to-land');
  // A new watcher, which has read no time entry yet.
  assert.equal(await runCycle({ ...t.opts }), 'idle');
  const text = await description();
  const table = tableOf(text);
  assert.deepEqual(Object.keys(table), ['KAN-2', 'KAN-3', 'KAN-4', 'KAN-5', 'KAN-6', 'KAN-1', '**Total**']);
  assert.deepEqual(pick(table, 'KAN-3'), ['Done', '2 + 1 landing', '2,000 / 20', '$1.50']);
  assert.deepEqual(pick(table, 'KAN-4'), ['Done', '1', 'unknown', 'unknown']);
  assert.deepEqual(pick(table, 'KAN-2'), ['In Progress', '4 + 1 landing', '3,000 / 30 + 1 unknown', '$1.75 + 1 unknown']);
  assert.deepEqual(pick(table, 'KAN-1').slice(1), ['1', '1,000 / 10', '$0.10']);
  assert.deepEqual(pick(table, '**Total**').slice(1), ['5 + 1 landing', '4,000 / 40 + 1 unknown', '$1.85 + 1 unknown']);
  const seconds = fake.state.timeEntries.reduce((sum, e) => sum + e.duration, 0);
  assert.ok(seconds >= 240 + 45, `${seconds}`);
  assert.equal(table['**Total**'][4], `${Math.floor(seconds / 60)}m ${seconds % 60}s`);

  assert.equal(count(text, '## Time and cost'), 1);
  assert.ok(text.includes('The ask.\n\n## Notes\n\nKeep me.\n\n## Time and cost\n'), text);
  assert.equal(entriesOf(t, 'init').length, 1, "only the Initiative's own session is on it");
  const timeAndCost = fake.requests.filter((r) => r.path.startsWith('/api/time-entry')
    || r.path === `/api/task/description/${t.tasks.init.id}`);
  assert.ok(timeAndCost.some((r) => r.method === 'GET') && timeAndCost.some((r) => r.method === 'PUT'));
  assert.deepEqual([...new Set(timeAndCost.map((r) => r.userId))], ['u_bot']);
});

describe('a card of an Initiative that is Blocked at its claim', () => {
  const claimed = () => setup({ cards: [
    { key: 'init', type: 'initiative', column: 'In Progress', labels: ['designed'], description: 'The ask.' },
    { key: 's', type: 'story', parent: 'init' }, lastQaCard(['s'])] });

  test('is Blocked in the time and cost table too, with no land', async () => {
    const t = await claimed();
    assert.equal(await runCycle(t.opts), 'ran');
    assert.deepEqual(tableOf((await t.card('init')).description)['KAN-2'].slice(2, 4), ['Blocked', '0']);
  });

  test('stays Blocked, and is told once, when time and cost cannot be read', async () => {
    const t = await claimed();
    fake.state.refuseTimeEntryReads = true;
    assert.equal(await runCycle(t.opts), 'ran');
    assert.equal(await runCycle(t.opts), 'idle');
    assert.match(t.events(), /watch: note — time and cost of KAN-1 failed: time entries are down/);
    assert.equal(await t.column('s'), 'Blocked');
    assert.equal(t.needsYou('s').length, 1);
    assert.equal((await t.card('init')).description, 'The ask.');
  });

  test('leaves the table alone when the watcher is told to stop meanwhile', async () => {
    const t = await claimed();
    const controller = new AbortController();
    const fetch = async (...args) => {
      const answer = await globalThis.fetch(...args);
      if (t.columnNow('s') === 'Blocked') controller.abort();
      return answer;
    };
    await runCycle({ ...t.opts, fetch, signal: controller.signal });
    assert.equal(controller.signal.aborted, true);
    assert.equal((await t.card('init')).description, 'The ask.');
  });
});

test('a build that finishes brings the table of its Initiative up to date', async () => {
  const t = await setup({ cards: [story({ position: 1, parent: 'init' }),
    { key: 'init', type: 'initiative', column: 'In Progress', labels: ['designed'] }, lastQaCard(['s'])] });
  assert.equal(await runCycle(t.opts), 'ran');
  await finishCard(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  const row = tableOf((await t.card('init')).description)['KAN-1'];
  assert.deepEqual([row[2], row[3], row[6]], ['Blocked', '1', 'unknown']);
});

test('time and cost that cannot be read is a note, and the card goes on', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress', description: 'The ask.' }, { ...landingCard, parent: 'init' },
      lastQaCard(['s'], { column: 'Backlog' })],
    land: async ({ card, board }) => { await board.moveCard(card.id, 'Done'); return { ok: true }; },
  });
  fake.state.refuseTimeEntryReads = true;
  assert.equal(await runCycle(t.opts), 'idle');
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
