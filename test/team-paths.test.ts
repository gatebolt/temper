import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileName, pathFrom } from '../lib/team/core/paths.ts';

test('fileName: the last part of a path', () => {
  assert.equal(fileName('.scratch/qa/c2.png'), 'c2.png');
  assert.equal(fileName('c2.png'), 'c2.png');
});

test('pathFrom: a path is followed from its folder, and one that climbs above the start keeps its dots', () => {
  assert.equal(pathFrom('./packages/a/', '../b/./x.ts'), 'packages/b/x.ts');
  assert.equal(pathFrom('/work/tree', 'x.ts'), '/work/tree/x.ts');
  assert.equal(pathFrom('packages', '/work/x.ts'), '/work/x.ts');
  assert.equal(pathFrom('a', '../../x.ts'), '../x.ts');
});
