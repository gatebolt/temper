import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitBySession, withoutFilesFromBase, withoutFilesOnlyOthersTouched } from '../lib/team/core/round-files.ts';

const MERGED_A = { filesMergedFromBase: ['a.ts'], filesChangedBeforeRound: [], filesUnlikeBase: [] };

for (const [what, base, expected] of [
  ['the base changed, and is as the base has it, is left out', {}, []],
  ['the base never changed counts', { filesMergedFromBase: ['b.ts'] }, ['a.ts']],
  ['is no longer as the base has it counts', { filesUnlikeBase: ['a.ts'] }, ['a.ts']],
  ['the card had changed before the round counts', { filesChangedBeforeRound: ['a.ts'] }, ['a.ts']],
] as const) {
  test(`a changed file that ${what}`, () => {
    assert.deepEqual(withoutFilesFromBase(['a.ts'], { ...MERGED_A, ...base }), expected);
  });
}

test('a file of the base that did not change in the round is not added, and the order is kept', () => {
  const base = { ...MERGED_A, filesUnlikeBase: ['e.ts'], filesChangedBeforeRound: ['f.ts'] };
  assert.deepEqual(withoutFilesFromBase(['c.ts', 'a.ts', 'b.ts'], base), ['c.ts', 'b.ts']);
});

test("a commit is another session's only when it names sessions and none of them is the round's", () => {
  const commit = (id: string, ...sessionIds: string[]) => ({ id, sessionIds });
  const [other, own, shared, unmarked] = [commit('1', 's3'), commit('2', 's1'), commit('3', 's3', 's2'), commit('4')];
  assert.deepEqual(splitBySession([other, own, shared, unmarked], ['s1', 's2']), {
    ofRound: [own, shared, unmarked],
    ofOthers: [other],
  });
});

test('a changed file is left out only when others touched it and the round did not', () => {
  const touched = { byOthers: new Set(['others.ts', 'both.ts']), byRound: new Set(['both.ts', 'round.ts']) };
  const changed = ['others.ts', 'both.ts', 'round.ts', 'unexplained.ts'];
  assert.deepEqual(withoutFilesOnlyOthersTouched(changed, touched), ['both.ts', 'round.ts', 'unexplained.ts']);
});
