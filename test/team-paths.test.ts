import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileName } from '../lib/team/core/paths.ts';

test('fileName: the last part of a path', () => {
  assert.equal(fileName('.scratch/qa/c2.png'), 'c2.png');
  assert.equal(fileName('c2.png'), 'c2.png');
});
