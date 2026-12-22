import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eitherOf, fileOfLocation, repoPath } from '../lib/team/core/line-format.ts';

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

test('eitherOf: one value is itself, and more end with or', () => {
  assert.equal(eitherOf(['C']), 'C');
  assert.equal(eitherOf(['1', '2', '3', '5']), '1, 2, 3 or 5');
});
