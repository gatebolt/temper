import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileName, pathFrom } from '../lib/team/core/paths.ts';

test('fileName: the last part of a path', () => {
  assert.equal(fileName('.scratch/qa/c2.png'), 'c2.png');
  assert.equal(fileName('c2.png'), 'c2.png');
});

test('pathFrom: a path is followed from its folder', () => {
  assert.equal(pathFrom('/work/tree', 'a/b'), '/work/tree/a/b');
  assert.equal(pathFrom('/work/tree/', './a/'), '/work/tree/a');
  assert.equal(pathFrom('/work/tree', '../b/./c'), '/work/b/c');
  assert.equal(pathFrom('/work/tree', '/elsewhere//a'), '/elsewhere/a');
  assert.equal(pathFrom('/work', '../../..'), '/');
});
