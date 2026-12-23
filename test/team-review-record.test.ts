import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AcceptedRound } from '../lib/team/core/decisions/next-step.ts';
import { reviewRecord } from '../lib/team/core/ticket/review-record.ts';
import type { Finding, Role, TaskRef } from '../lib/team/core/types.ts';

function round(role: Role, task: TaskRef, summary: string, findings: Finding[] = []): AcceptedRound {
  return {
    handoff: {
      kind: 'done',
      role,
      task,
      round: 1,
      sessionId: 's1',
      summary,
      fields: {},
      proof: [],
      findings,
      previous: [],
    },
    startCommit: 'a'.repeat(40),
    endCommit: 'b'.repeat(40),
  };
}

const ROUNDS = [
  round('architect', 'card', 'three files to change'),
  round('engineer', 1, 'added the export button'),
  round('reviewer', 1, 'the button is sound'),
  round('engineer', 2, 'wrote the rows'),
];

test('the review record lists what each task did, then the minor findings', () => {
  const minor: Finding = { id: 'R1', severity: 'minor', location: null, text: 'rename rows' };
  const blocking: Finding = { id: 'C1', severity: 'blocking', location: 'lib/a.ts:8', text: 'loses a row' };
  const rounds = [...ROUNDS, round('reviewer', 2, 'one name', [minor]), round('check', 'card', 'no', [blocking])];
  assert.equal(
    reviewRecord(rounds),
    [
      'What each task did:',
      '- The Engineer (task 1, round 1): added the export button',
      '- The Engineer (task 2, round 1): wrote the rows',
      '',
      'Minor findings:',
      '- The Reviewer (task 2, round 1): minor: R1 rename rows',
    ].join('\n'),
  );
});

test('the review record says when there are no minor findings', () => {
  assert.ok(reviewRecord(ROUNDS).endsWith('\n\nNo minor findings.'));
});
