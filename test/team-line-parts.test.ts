import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repoPath } from '../lib/team/core/line-parts.ts';

test('repoPath: only a leading ./ is dropped', () => {
  assert.deepEqual(['./lib/a.ts', 'lib/a.ts', '../lib/a.ts', 'lib/./a.ts'].map(repoPath), [
    'lib/a.ts',
    'lib/a.ts',
    '../lib/a.ts',
    'lib/./a.ts',
  ]);
});
