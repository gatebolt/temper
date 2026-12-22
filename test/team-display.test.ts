import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blockedText,
  labelChanges,
  progressLabels,
  reviewRecord,
  roleComment,
} from '../lib/team/core/decisions/display.ts';
import type { Session } from '../lib/team/core/decisions/types.ts';
import type { MinorFinding } from '../lib/team/core/types.ts';
import { BUILT, C1, card, done, fixed, PLANNED, R1 } from './helpers/team-cards.ts';
import { SUMMARY } from './helpers/handoff-text.ts';

const SESSION: Session = {
  role: 'engineer',
  task: 2,
  round: 1,
  model: 'Haiku',
  reason: 'Task 2 is next in the plan.',
  note: null,
  restarts: [],
  reviewRange: null,
  sessionId: 's1',
};

test('blockedText: looks exactly as the agreed example', () => {
  const text = blockedText({
    from: 'watcher',
    about: { role: 'engineer', task: 2, round: 1 },
    why: [
      'The Engineer got stuck twice.',
      'Try 1: the test was waiting for a database that never started',
      'Try 2: the same',
    ],
    options: [
      'fix the database, then move the card to Ready',
      'comment "Answer: ..." to tell the Engineer what to do instead',
      'move the card to Backlog to leave it for later',
    ],
    recommended: 0,
  });
  assert.equal(
    text,
    [
      'from: watcher',
      'to: user',
      'about: engineer, task 2, round 1',
      'The Engineer got stuck twice.',
      'Try 1: the test was waiting for a database that never started',
      'Try 2: the same',
      'What you can do:',
      '  A: fix the database, then move the card to Ready (recommended)',
      '  B: comment "Answer: ..." to tell the Engineer what to do instead',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
});

test('blockedText: a note about no session is about the whole card, and recommends the option it is told to', () => {
  const text = blockedText({ from: 'watcher', about: null, why: ['Why.'], options: ['one', 'two'], recommended: 1 });
  assert.match(text, /^about: the whole card$/m);
  assert.match(text, / {2}A: one\n {2}B: two \(recommended\)$/);
});

test('roleComment: says who did what, on which model and why, with its cost and the total', () => {
  assert.equal(
    roleComment(SESSION, { costUsd: 0.416, summary: 'Added toCsv.', how: 'finished' }, 1.2),
    [
      'Engineer (task 2, round 1) finished: Added toCsv.',
      'Model: Haiku. Reason: Task 2 is next in the plan.',
      'Cost: $0.42. Card total: $1.20.',
    ].join('\n'),
  );
});

test('roleComment: without a readable handoff it says only how the session ended', () => {
  const comment = roleComment(SESSION, { costUsd: 0, summary: null, how: 'wrote no handoff' }, 0);
  assert.equal(comment.split('\n')[0], 'Engineer (task 2, round 1) wrote no handoff.');
});

test('reviewRecord: gives every review and check in order, with its minor findings', () => {
  const minor: MinorFinding = { id: 'C2', severity: 'minor', location: null, text: 'no hover text' };
  const record = reviewRecord([
    ...PLANNED,
    done('engineer', 1, 1),
    done('reviewer', 1, 1, undefined, [R1]),
    done('reviewer', 1, 2, undefined, [], [fixed(R1)]),
    done('tech-writer', 'card', 1, undefined, [{ ...minor, id: 'W1' }]),
    done('qa', 'card', 1),
    done('check', 'card', 1, undefined, [C1, minor]),
  ]);
  assert.equal(
    record,
    [
      `- Reviewer (task 1, round 1): blocking. ${SUMMARY}`,
      '  - blocking: R1 lib/export/csv.ts:12 no quotes',
      `- Reviewer (task 1, round 2): clean. ${SUMMARY}`,
      `- Tech writer (the whole card, round 1): clean. ${SUMMARY}`,
      '  - minor: W1 no hover text',
      `- Check (the whole card, round 1): blocking. ${SUMMARY}`,
      '  - blocking: C1 lib/export/csv.ts:4 two owners',
      '  - minor: C2 no hover text',
    ].join('\n'),
  );
});

test('labelChanges: swaps the old label of that kind for the new one and leaves the others', () => {
  assert.deepEqual(labelChanges(['type:chore', 'role:engineer', 'role-play'], 'role', 'investigator'), [
    { kind: 'unlabel', name: 'role:engineer' },
    { kind: 'label', name: 'role:investigator' },
  ]);
});

test('labelChanges: changes nothing when the label is already right', () => {
  assert.deepEqual(labelChanges(['role:qa'], 'role', 'qa'), []);
});

test('labelChanges: with no name it only takes the label off', () => {
  assert.deepEqual(labelChanges(['role:qa', 'points:3'], 'role', null), [{ kind: 'unlabel', name: 'role:qa' }]);
});

test('progressLabels: gives the finished tasks and the points of the plan', () => {
  const labels = ['tasks:0/2', 'points:3'];
  assert.deepEqual(progressLabels(card({ handoffs: BUILT.slice(0, 5), labels })), [
    { kind: 'unlabel', name: 'tasks:0/2' },
    { kind: 'label', name: 'tasks:1/2' },
  ]);
  assert.deepEqual(progressLabels(card({ handoffs: PLANNED })), [
    { kind: 'label', name: 'tasks:0/2' },
    { kind: 'label', name: 'points:3' },
  ]);
});

test('progressLabels: a card with no plan has neither', () => {
  assert.deepEqual(progressLabels(card({ plan: null })), []);
});
