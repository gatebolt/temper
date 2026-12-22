import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEW_CARD } from '../lib/team/core/decisions/types.ts';

test('NEW_CARD: it is unchanged after being written as JSON and read back', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(NEW_CARD)), NEW_CARD);
});
