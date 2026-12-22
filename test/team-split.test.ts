import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemsOf } from '../lib/team/core/handoff-lines.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { readSplit } from '../lib/team/core/split.ts';

test('each piece of a split is read into its points, name and criteria', () => {
  assert.deepEqual(readSplit(['3 points — Export to CSV — C1, C2', '1 point — Fix the docs — C3']), [
    { points: 3, name: 'Export to CSV', criteria: ['C1', 'C2'] },
    { points: 1, name: 'Fix the docs', criteria: ['C3'] },
  ]);
});

test('a piece of one point may say "1 points"', () => {
  assert.deepEqual(readSplit(['1 points — Fix the docs — C3']), [
    { points: 1, name: 'Fix the docs', criteria: ['C3'] },
  ]);
});

test('a name may hold a dash: the points come before the first and the criteria after the last', () => {
  assert.deepEqual(readSplit(['2 points — Export — the CSV half — C1']), [
    { points: 2, name: 'Export — the CSV half', criteria: ['C1'] },
  ]);
});

for (const [what, item] of [
  ['no points', 'Export to CSV — C1, C2'],
  ['no name', '3 points — C1, C2'],
  ['no criteria', '3 points — Export to CSV'],
  ['words in place of criteria', '3 points — Export to CSV — all of them'],
  ['0 points', '0 points — Export to CSV — C1'],
  ['words for points', 'three points — Export to CSV — C1'],
]) {
  test(`a split piece with ${what} is refused, showing the shape of a piece`, () => {
    assert.deepEqual(readSplit(['1 point — Fix the docs — C3', item]), {
      refused: `a split piece is "<points> points — <name> — C1, C2": ${item}`,
    });
  });
}

// Slice 4.8 judges a split as a whole, so reading one judges nothing it says.
for (const [what, items] of [
  ['a piece of 8 points', ['8 points — Export to CSV — C1']],
  ['one piece alone', ['3 points — Export to CSV — C1']],
  ['a criterion in two pieces', ['3 points — Export — C1', '2 points — Import — C1']],
  ['a criterion that is not on the card', ['3 points — Export — C99']],
] satisfies [string, string[]][]) {
  test(`${what} is read, not judged`, () => {
    assert.ok(!('refused' in readSplit(items)));
  });
}

test('the Tech lead has an example of a split', () => {
  const splits = ROLE_SPECS['tech-lead'].examples.flatMap(({ text, facts }) => {
    const read = readHandoff('card.tech-lead.r1.s1.md', text, facts);
    return 'fields' in read && 'split' in read.fields ? [readSplit(itemsOf(read.fields.split))] : [];
  });
  assert.deepEqual(splits, [
    [
      { points: 5, name: 'Export to CSV', criteria: ['C1'] },
      { points: 3, name: 'Import from CSV', criteria: ['C2'] },
    ],
  ]);
});
