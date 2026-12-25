import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFindings, readPrevious } from '../lib/team/core/findings.ts';

test('readFindings: a blocking finding has a location and a minor one has none', () => {
  const read = readFindings(['blocking: R1 src/a.ts:12 the thing', 'minor: R10 a name'], 'R');
  assert.deepEqual(read, [
    { id: 'R1', severity: 'blocking', location: 'src/a.ts:12', text: 'the thing' },
    { id: 'R10', severity: 'minor', location: null, text: 'a name' },
  ]);
});

test('readFindings: the single value none is no findings', () => {
  assert.deepEqual(readFindings(['none'], 'K'), []);
});

const SHAPE = 'a finding is "blocking: <id> <file:line> <what>" or "minor: <id> <what>"';
const LOCATED = 'a blocking finding is "blocking: <id> <file:line> <what>"';

for (const [what, items, reason] of [
  ['no line number', ['blocking: R1 src/a.ts the thing'], `${LOCATED}: blocking: R1 src/a.ts the thing`],
  ['a column', ['blocking: R1 src/a.ts:3:7 the thing'], `${LOCATED}: blocking: R1 src/a.ts:3:7 the thing`],
  ['no text after the location', ['blocking: R1 src/a.ts:3'], `${LOCATED}: blocking: R1 src/a.ts:3`],
  ['a capitalised severity', ['Blocking: R1 src/a.ts:3 x'], `${SHAPE}: Blocking: R1 src/a.ts:3 x`],
  ['no text', ['minor: R1'], `${SHAPE}: minor: R1`],
  ['none beside a finding', ['none', 'minor: R1 x'], `${SHAPE}: none`],
  ['another prefix', ['minor: C1 x'], 'finding ids here are R<n>: C1'],
  ['a zero id', ['minor: R0 x'], 'finding ids here are R<n>: R0'],
  ['a duplicate id', ['minor: R1 x', 'blocking: R1 a.ts:1 y'], 'finding R1 is given twice'],
] as const) {
  test(`readFindings: ${what} is refused`, () => {
    assert.deepEqual(readFindings(items, 'R'), { refused: reason });
  });
}

test('readPrevious: each note id is answered fixed or still', () => {
  const read = readPrevious(['R2 still — the check is missing', 'R1 fixed'], ['R1', 'R2']);
  assert.deepEqual(read, [
    { id: 'R2', status: 'still', text: 'the check is missing' },
    { id: 'R1', status: 'fixed', text: '' },
  ]);
});

test('readPrevious: an en dash after still is accepted too', () => {
  assert.deepEqual(readPrevious(['R1 still – no'], ['R1']), [{ id: 'R1', status: 'still', text: 'no' }]);
});

const ANSWER = 'a previous answer is "<id> fixed" or "<id> still — <what>"';

for (const [what, items, noteIds, reason] of [
  ['a skipped id', ['R1 fixed'], ['R1', 'R2'], 'previous does not answer R2'],
  ['every id skipped', [], ['R1', 'R2'], 'previous does not answer R1, R2'],
  ['an id not in the note', ['R1 fixed', 'R3 fixed'], ['R1'], 'previous answers R3, which the note does not list'],
  ['an id answered twice', ['R1 fixed', 'R1 still — no'], ['R1'], 'previous answers R1 twice'],
  ['still with no reason', ['R1 still'], ['R1'], `${ANSWER}: R1 still`],
  ['a hyphen after still', ['R1 still - no'], ['R1'], `${ANSWER}: R1 still - no`],
  ['text after fixed', ['R1 fixed now'], ['R1'], `${ANSWER}: R1 fixed now`],
  ['a capitalised status', ['R1 Fixed'], ['R1'], `${ANSWER}: R1 Fixed`],
] as const) {
  test(`readPrevious: ${what} is refused`, () => {
    assert.deepEqual(readPrevious(items, noteIds), { refused: reason });
  });
}
