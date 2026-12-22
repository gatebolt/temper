import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY, nextStep } from '../lib/team/core/decisions/pipeline.ts';
import type { CardFacts, SessionPlan } from '../lib/team/core/decisions/types.ts';
import type { DoneHandoff, MinorFinding, Model, Note } from '../lib/team/core/types.ts';
import {
  BUILT,
  C1,
  C2_FAILED,
  card,
  COUNTERS,
  DOCS_FAILED,
  DOCUMENTED,
  done,
  failedQa,
  PLANNED,
  R1,
  TASK_3,
  TASK_3_BUILT,
  TESTED,
  W1,
} from './helpers/team-cards.ts';

const R2: MinorFinding = { id: 'R2', severity: 'minor', location: null, text: 'a vague name' };
const W2: MinorFinding = { id: 'W2', severity: 'minor', location: null, text: 'a long line' };
const C2: MinorFinding = { id: 'C2', severity: 'minor', location: null, text: 'no hover text' };
const DOCS_FAILURE = `docs ${DOCS_FAILED}`;

const REVIEW_BLOCKED = [...BUILT.slice(0, 3), done('reviewer', 1, 1, undefined, [R1, R2])];
const DOCS_BLOCKED = [...BUILT, done('tech-writer', 'card', 1, undefined, [W1, W2])];
const QA_FAILED = [...DOCUMENTED, failedQa(1, { product: true, docs: true })];
const CHECK_BLOCKED = [...TESTED, done('check', 'card', 1, undefined, [C1, C2])];
const CARD_FIX = [done('engineer', 'card', 1), done('reviewer', 'card', 1)];

function started(handoffs: readonly DoneHandoff[], changes: Partial<CardFacts> = {}): SessionPlan {
  const step = nextStep(card({ handoffs, ...changes }), COUNTERS, true);
  assert.equal(step.kind, 'run');
  if (step.kind !== 'run') throw new Error('no session was started');
  return step.plan;
}

const PLAN_WITH_TASK_3 = [...(card().plan ?? []), TASK_3];
const wholeCard = (round: number): Note['about'] => ({ role: null, task: 'card', round });

const notes: [string, readonly DoneHandoff[], Partial<CardFacts>, Note | null][] = [
  [
    'the Engineer of a fix round is given the findings of a blocking review',
    REVIEW_BLOCKED,
    {},
    {
      from: 'reviewer',
      to: 'engineer',
      about: { role: 'engineer', task: 1, round: 2 },
      reason: 'review-blocking',
      task: 1,
      round: 1,
      findings: [R1],
    },
  ],
  [
    'the Engineer of a fix round is given the findings of blocking docs',
    DOCS_BLOCKED,
    {},
    { from: 'tech-writer', to: 'engineer', about: wholeCard(1), reason: 'docs-blocking', findings: [W1] },
  ],
  [
    'the Engineer of a fix round is given the findings of a failed QA, without those of the docs',
    QA_FAILED,
    {},
    { from: 'qa', to: 'engineer', about: wholeCard(1), reason: 'qa-failed', level: 1, failures: [C2_FAILED] },
  ],
  [
    'the Engineer of a fix round is given the findings of a blocking Check',
    CHECK_BLOCKED,
    {},
    { from: 'check', to: 'engineer', about: wholeCard(1), reason: 'check-blocking', findings: [C1] },
  ],
  [
    'a Reviewer of a later round is given all its last findings',
    [...REVIEW_BLOCKED, done('engineer', 1, 2)],
    {},
    {
      from: 'reviewer',
      to: 'reviewer',
      about: { role: 'engineer', task: 1, round: 2 },
      reason: 'review-blocking',
      task: 1,
      round: 1,
      findings: [R1, R2],
    },
  ],
  [
    'a Tech writer of a later round is given all its last findings',
    [...DOCS_BLOCKED, ...CARD_FIX],
    {},
    { from: 'tech-writer', to: 'tech-writer', about: wholeCard(2), reason: 'docs-blocking', findings: [W1, W2] },
  ],
  [
    'a Tech writer is given only the docs that failed QA',
    [...QA_FAILED, ...CARD_FIX],
    {},
    { from: 'qa', to: 'tech-writer', about: wholeCard(2), reason: 'qa-failed', level: 1, failures: [DOCS_FAILURE] },
  ],
  [
    'a Tech writer run again for a new task is still given the docs that failed QA',
    [...DOCUMENTED, failedQa(1, { product: false, docs: true }), ...TASK_3_BUILT],
    { plan: PLAN_WITH_TASK_3 },
    { from: 'qa', to: 'tech-writer', about: wholeCard(2), reason: 'qa-failed', level: 1, failures: [DOCS_FAILURE] },
  ],
  [
    'a Tech writer on a docs-only Chore is given the blocking findings of the Check',
    [done('tech-writer', 'card', 1), done('check', 'card', 1, undefined, [C1, C2])],
    { type: 'chore', labels: [DOCS_ONLY], plan: null },
    { from: 'check', to: 'tech-writer', about: wholeCard(2), reason: 'check-blocking', findings: [C1] },
  ],
  [
    'a Check of a later round is given all its last findings',
    [...CHECK_BLOCKED, ...CARD_FIX, done('qa', 'card', 2)],
    {},
    { from: 'check', to: 'check', about: wholeCard(2), reason: 'check-blocking', findings: [C1, C2] },
  ],
  [
    'the first QA is given its level',
    DOCUMENTED,
    {},
    { from: 'watcher', to: 'qa', about: wholeCard(1), reason: 'qa-level', level: 1 },
  ],
  [
    'QA after a failed QA is given everything that failed',
    [...QA_FAILED, ...CARD_FIX, done('tech-writer', 'card', 2)],
    {},
    {
      from: 'qa',
      to: 'qa',
      about: wholeCard(2),
      reason: 'qa-failed',
      level: 1,
      failures: [C2_FAILED, DOCS_FAILURE],
    },
  ],
  [
    'QA after a QA that passed is given its level',
    [...CHECK_BLOCKED, ...CARD_FIX],
    {},
    { from: 'watcher', to: 'qa', about: wholeCard(2), reason: 'qa-level', level: 1 },
  ],
  [
    'the Investigator of a Bug is asked for its root cause',
    [],
    { type: 'bug', plan: null },
    { from: 'watcher', to: 'investigator', about: wholeCard(1), reason: 'root-cause' },
  ],
  [
    'a Reviewer whose last review was clean is not given its minor findings',
    [...DOCS_BLOCKED, CARD_FIX[0], done('reviewer', 'card', 1, undefined, [R2]), done('engineer', 'card', 2)],
    {},
    null,
  ],
  [
    'a Tech writer whose last docs were clean is not given its minor findings',
    [...BUILT, done('tech-writer', 'card', 1, undefined, [W2]), ...TASK_3_BUILT],
    { plan: PLAN_WITH_TASK_3 },
    null,
  ],
  [
    'a Check whose last result was clean is not given its minor findings',
    [...TESTED, done('check', 'card', 1, undefined, [C2]), ...CARD_FIX, done('qa', 'card', 2)],
    {},
    null,
  ],
  ['the Architect of a new card has no note', [], { plan: null }, null],
  ['the Tech lead of a designed card has no note', [PLANNED[0]], { plan: null }, null],
  ['the Researcher of a Spike has no note', [], { type: 'spike', plan: null }, null],
  ['the Engineer of a first round has no note', PLANNED, {}, null],
  ['the Reviewer of a first round has no note', BUILT.slice(0, 3), {}, null],
  ['the first Tech writer has no note', BUILT, {}, null],
  ['the first Check has no note', TESTED, {}, null],
];

for (const [what, handoffs, changes, note] of notes) {
  test(what, () => {
    assert.deepEqual(started(handoffs, changes).note, note);
  });
}

const TASK_1_ROUND_2 = [...REVIEW_BLOCKED, done('engineer', 1, 2)];
const CARD_BLOCKED = [...CHECK_BLOCKED, CARD_FIX[0], done('reviewer', 'card', 1, undefined, [R1])];
const models: [string, readonly DoneHandoff[], SessionPlan['model']][] = [
  ['the Architect runs on Opus', [], 'Opus'],
  ['the Tech writer runs on Sonnet', BUILT, 'Sonnet'],
  ['the Engineer builds a task on the model of the plan', PLANNED, 'Haiku'],
  ['the Engineer of a second round steps up one model', REVIEW_BLOCKED, 'Sonnet'],
  ['the Reviewer is one model above the Engineer', BUILT.slice(0, 3), 'Sonnet'],
  ['the Reviewer of a second round is one model above the stepped-up Engineer', TASK_1_ROUND_2, 'Opus'],
  ['the Engineer first fixes the whole card on Sonnet', CHECK_BLOCKED, 'Sonnet'],
  ['the Reviewer of that fix is on Opus', [...CHECK_BLOCKED, CARD_FIX[0]], 'Opus'],
  ['the Engineer of a second round on the whole card steps up to Opus', CARD_BLOCKED, 'Opus'],
];

for (const [what, handoffs, model] of models) {
  test(what, () => {
    assert.equal(started(handoffs).model, model);
  });
}

test('a Reviewer is given every commit since the task or the card fix started, in every round', () => {
  assert.equal(started(BUILT.slice(0, 3)).reviewRange, 'start1..head999');
  assert.equal(started(TASK_1_ROUND_2).reviewRange, 'start1..head999');
  assert.equal(started([...CHECK_BLOCKED, CARD_FIX[0]]).reviewRange, 'startC..head999');
});

test('only a Reviewer is given a review range', () => {
  assert.equal(started(PLANNED).reviewRange, null);
});

test('a session says why it runs', () => {
  assert.equal(started(BUILT).reason, 'Every task is built and reviewed.');
  assert.equal(started(QA_FAILED).reason, 'The product failed QA.');
});

const plannedOn = (model: Model, reason = 'one file'): Partial<CardFacts> => ({
  plan: [{ ...TASK_3, n: 1, model, reason }],
});
const taskReasons: [string, readonly DoneHandoff[], Partial<CardFacts>, string][] = [
  [
    'in round 1 the reason the plan gives',
    PLANNED,
    plannedOn('Haiku'),
    'Task 1 is next in the plan. The plan chose Haiku: one file.',
  ],
  [
    'the reason of the plan with one full stop, when it already ends in one',
    PLANNED,
    plannedOn('Haiku', 'It is one file.'),
    'Task 1 is next in the plan. The plan chose Haiku: It is one file.',
  ],
  [
    'in a later round that it was stepped up',
    REVIEW_BLOCKED,
    plannedOn('Haiku'),
    'The review of task 1, round 1 is blocking. The plan chose Haiku, and this later round steps up to Sonnet.',
  ],
  [
    'in a later round that the planned model is already the strongest',
    REVIEW_BLOCKED,
    plannedOn('Opus'),
    'The review of task 1, round 1 is blocking. The plan chose Opus, which is already the strongest.',
  ],
];
for (const [what, handoffs, changes, reason] of taskReasons) {
  test(`the Engineer of a task says why it has its model: ${what}`, () => {
    assert.equal(started(handoffs, changes).reason, reason);
  });
}

test('the Reviewer of a task says why it has its model', () => {
  const built = BUILT.slice(0, 3);
  assert.equal(
    started(built, plannedOn('Haiku')).reason,
    'The Engineer finished task 1, round 1. A Reviewer is one step stronger than the Engineer, who ran on Haiku.',
  );
  assert.equal(
    started(built, plannedOn('Opus')).reason,
    'The Engineer finished task 1, round 1. The Engineer ran on Opus, which is already the strongest.',
  );
  assert.equal(
    started(TASK_1_ROUND_2, plannedOn('Haiku')).reason,
    'The Engineer finished task 1, round 2. A Reviewer is one step stronger than the Engineer, who ran on Sonnet.',
  );
});

test('the Engineer of a fix on the whole card names no planned model', () => {
  assert.equal(started(CARD_BLOCKED).reason, 'The review of the whole card, round 1 is blocking.');
});
