import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repoPath, fileOfLocation, fileName, fileOutsideDesign } from '../lib/team/core/line-parts.ts';

test('repoPath: only a leading ./ is dropped', () => {
  assert.deepEqual(['./lib/a.ts', 'lib/a.ts', '../lib/a.ts', 'lib/./a.ts'].map(repoPath), [
    'lib/a.ts',
    'lib/a.ts',
    '../lib/a.ts',
    'lib/./a.ts',
  ]);
});

test('fileOfLocation: the file without its line number or leading ./', () => {
  assert.equal(fileOfLocation('./lib/a.ts:12'), 'lib/a.ts');
});

test('fileName: the last part of a path', () => {
  assert.equal(fileName('.scratch/qa/c2.png'), 'c2.png');
  assert.equal(fileName('c2.png'), 'c2.png');
});

test('fileOutsideDesign: the first file the design does not list, written with or without ./', () => {
  assert.equal(fileOutsideDesign(['lib/a.ts', 'lib/b.ts'], ['./lib/a.ts']), 'lib/b.ts');
  assert.equal(fileOutsideDesign(['lib/a.ts'], ['./lib/a.ts']), undefined);
  assert.equal(fileOutsideDesign(['lib/a.ts'], null), undefined);
});
