import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findingIdsOf, type Note } from '../lib/team/core/note.ts';

const finding = { id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text: 'the port is hard-coded' } as const;

for (const note of [
  { reason: 'review-blocking', task: 2, round: 1, findings: [finding, { ...finding, id: 'R4' }] },
  { reason: 'check-blocking', findings: [finding, { ...finding, id: 'R4' }] },
  { reason: 'docs-blocking', findings: [finding, { ...finding, id: 'R4' }] },
] satisfies Note[]) {
  test(`findingIdsOf: a ${note.reason} note gives its finding ids in order`, () => {
    assert.deepEqual(findingIdsOf(note), ['R1', 'R4']);
  });
}

for (const note of [null, { reason: 'answer', text: 'use port 8080' }, { reason: 'root-cause' }] satisfies (Note | null)[]) {
  test(`findingIdsOf: ${note === null ? 'no note' : `a ${note.reason} note`} gives no ids`, () => {
    assert.deepEqual(findingIdsOf(note), []);
  });
}
