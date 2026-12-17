import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionFigures, timeAndCostTable, withTimeAndCost } from '../lib/time-cost.mjs';

const card = (n, type, parentId, extra = {}) => ({
  id: `c${n}`, ticket: `KAN-${n}`, title: `Card ${n}`, type, column: 'Done', parentId: parentId ?? null, ...extra,
});
const session = (duration, figures) => ({ duration, description: `temper: card session — ${figures}` });
const landing = (duration, how = 'landed') => ({ duration, description: `temper: landing — ${how}` });
const rowsOf = (cards, entries) => timeAndCostTable(cards[0], cards, new Map(Object.entries(entries)))
  .slice(2).map((l) => l.slice(2, -2).split(' | '));

test('adds up the whole tree, counting each session once', () => {
  // The figures of a real project: its Initiative alone showed 1m 13s and $0.74.
  const cards = [card(2, 'initiative', null, { column: 'In Review' }), card(3, 'chore', 'c2'), card(4, 'epic', 'c2'),
    card(5, 'story', 'c4'), card(6, 'chore', 'c4'), card(7, 'chore', 'c2', { column: 'Backlog' })];
  assert.deepEqual(rowsOf(cards, {
    c2: [session(73, 'tokens in 802717 / out 6346, $0.74')],
    c3: [session(117, 'tokens in 881994 / out 14630, $1.20'), landing(9)],
    c5: [session(338, 'tokens in 1926662 / out 30583, $2.13'), landing(29)],
    c6: [session(153, 'tokens in 1467226 / out 18465, $1.38'), landing(13)],
  }), [
    ['KAN-3', 'Card 3', 'chore', 'Done', '1 + 1 landing', '2m 6s', '881,994 / 14,630', '$1.20'],
    ['KAN-4', 'Card 4 (subtotal)', 'epic', 'Done', '2 + 2 landings', '8m 53s', '3,393,888 / 49,048', '$3.51'],
    ['KAN-5', 'Card 5', 'story', 'Done', '1 + 1 landing', '6m 7s', '1,926,662 / 30,583', '$2.13'],
    ['KAN-6', 'Card 6', 'chore', 'Done', '1 + 1 landing', '2m 46s', '1,467,226 / 18,465', '$1.38'],
    ['KAN-7', 'Card 7', 'chore', 'Backlog', '0', '0s', '—', '—'],
    ['KAN-2', 'Card 2 (wrap-up)', 'initiative', 'In Review', '1', '1m 13s', '802,717 / 6,346', '$0.74'],
    ['**Total**', '', '', '', '4 + 3 landings', '12m 12s', '5,078,599 / 70,024', '$5.45'],
  ]);
});

test('an unknown cost is said, never counted as zero', () => {
  const cards = [card(1, 'initiative'), card(2, 'story', 'c1'), card(3, 'story', 'c1')];
  const rows = rowsOf(cards, {
    c2: [session(3600, 'tokens unknown, cost unknown')],
    c3: [session(65, 'tokens in 10 / out 2, $0.50'), session(5, 'tokens in 5 / out 1, cost unknown')],
  });
  assert.deepEqual(rows.map((r) => r.slice(4)), [
    ['1', '1h 0m 0s', 'unknown', 'unknown'],
    ['2', '1m 10s', '15 / 3', '$0.50 + 1 unknown'],
    ['0', '0s', '—', '—'],
    ['3', '1h 1m 10s', '15 / 3 + 1 unknown', '$0.50 + 2 unknown'],
  ]);
});

test("an epic's own sessions are in its subtotal and in the total, once; nested cards count at any depth", () => {
  const cards = [card(1, 'initiative'), card(2, 'epic', 'c1'), card(3, 'story', 'c2'), card(4, 'bug', 'c3')];
  const one = [session(60, 'tokens in 1 / out 1, $1.00')];
  const rows = rowsOf(cards, { c2: one, c3: one, c4: one });
  assert.deepEqual(rows.map((r) => [r[0], r[1], r[4], r[7]]), [
    ['KAN-2', "Card 2 (subtotal, with the epic's own sessions)", '3', '$3.00'],
    ['KAN-3', 'Card 3', '1', '$1.00'],
    ['KAN-4', 'Card 4', '1', '$1.00'],
    ['KAN-1', 'Card 1 (wrap-up)', '0', '—'],
    ['**Total**', '', '3', '$3.00'],
  ]);
});

test("entries a person logged are left out, and a title can't break the table", () => {
  const cards = [card(1, 'initiative', null, { title: 'a | b\\\nc' })];
  const [row] = rowsOf(cards, { c1: [{ duration: 900, description: 'reviewed it' }, { duration: 9, description: null }] });
  assert.deepEqual([row[1], row[4], row[5]], ['a \\| b\\\\ c (wrap-up)', '0', '0s']);
});

test('the section is added once, then replaced in place, and the rest is left alone', () => {
  const table = (n) => ['| Ticket | Title |', '|---|---|', `| KAN-${n} | x |`];
  const first = withTimeAndCost('PR: u\n\nThe ask.', table(1));
  assert.equal(first, `PR: u\n\nThe ask.\n\n## Time and cost\n\n${table(1).join('\n')}`);
  const around = `${first}\n\nMy own note.\n\n## Wrap-up\n\n| Mine |\n|---|\n`;
  assert.equal(withTimeAndCost(around, table(2)), around.replace('KAN-1', 'KAN-2'));
  assert.equal(withTimeAndCost('', table(1)), `## Time and cost\n\n${table(1).join('\n')}`);
  assert.equal(withTimeAndCost('## Time and cost\n\nA note.', table(1)),
    `## Time and cost\n\n${table(1).join('\n')}\n\nA note.`);
});

test('missing figures are unknown, and a real zero is zero', () => {
  assert.deepEqual(sessionFigures(null), { tokens: 'tokens unknown', cost: 'unknown' });
  assert.deepEqual(sessionFigures({ input_tokens: 3, output_tokens: 1, cost_usd: null }),
    { tokens: 'tokens in 3 / out 1', cost: 'unknown' });
  assert.deepEqual(sessionFigures({ input_tokens: 0, output_tokens: 0, cost_usd: 0 }),
    { tokens: 'tokens in 0 / out 0', cost: '$0.00' });
});
