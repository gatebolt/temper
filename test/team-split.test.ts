import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSplit } from '../lib/team/core/split.ts';

const CRITERIA = ['C1', 'C2', 'C3', 'C4'];
const EXPORT = '3 points — Export to CSV — C1, C2';
const IMPORT = '5 points — Import from CSV — C3, C4';

test('readSplit: each piece is read as its points, name and criteria', () => {
  assert.deepEqual(readSplit([EXPORT, IMPORT], CRITERIA), [
    { points: 3, name: 'Export to CSV', criteria: ['C1', 'C2'] },
    { points: 5, name: 'Import from CSV', criteria: ['C3', 'C4'] },
  ]);
});

test('readSplit: a piece of 1 point may say so in the singular', () => {
  const read = readSplit(['1 point — Export to CSV — C1', IMPORT], CRITERIA);
  assert.deepEqual('refused' in read ? read : read[0], { points: 1, name: 'Export to CSV', criteria: ['C1'] });
});

test('readSplit: a name may hold a dash', () => {
  const read = readSplit(['2 points — Export — all of it — C1', IMPORT], CRITERIA);
  assert.deepEqual('refused' in read ? read : read[0].name, 'Export — all of it');
});

test('readSplit: a criterion left out is allowed, since it may be finished already', () => {
  assert.equal('refused' in readSplit(['3 points — Export to CSV — C2', IMPORT], CRITERIA), false);
});

const PIECE_SHAPE = 'a piece is "<points> points — <name> — C1, C2"';

for (const [what, items, reason] of [
  ['one piece', [EXPORT], 'give at least 2 pieces'],
  ['a piece over 5 points', [EXPORT, '8 points — Import — C3'], 'a piece has 1, 2, 3 or 5 points: 8'],
  ['a piece of 4 points', [EXPORT, '4 points — Import — C3'], 'a piece has 1, 2, 3 or 5 points: 4'],
  [
    'an unknown criterion',
    [EXPORT, '5 points — Import — C3, C9'],
    "C9 is not one of the card's criteria, C1, C2, C3, C4",
  ],
  [
    'a criterion in two pieces',
    [EXPORT, '5 points — Import — C2, C3'],
    'C2 is given twice: put each criterion in exactly one piece',
  ],
  [
    'a criterion twice in one piece',
    ['3 points — Export — C1, C1', IMPORT],
    'C1 is given twice: put each criterion in exactly one piece',
  ],
  ['a piece with no name', [EXPORT, '5 points — C3'], `${PIECE_SHAPE}: 5 points — C3`],
  ['an empty criterion', [EXPORT, '5 points — Import — C3,, C4'], `${PIECE_SHAPE}: 5 points — Import — C3,, C4`],
] satisfies [string, string[], string][]) {
  test(`readSplit: ${what} is refused`, () => {
    assert.deepEqual(readSplit(items, CRITERIA), { refused: reason });
  });
}
