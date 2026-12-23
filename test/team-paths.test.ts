import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileName, isPathInRepo, pathFrom } from '../lib/team/core/paths.ts';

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

test('isPathInRepo: only a path written from the top of the repo, with no way round', () => {
  for (const path of ['a', 'a/b.md', '.scratch/a']) assert.ok(isPathInRepo(path), path);
  for (const path of ['', '.', './a', '/a', 'a/', 'a//b', '../a', 'a/../b']) assert.ok(!isPathInRepo(path), path);
});
