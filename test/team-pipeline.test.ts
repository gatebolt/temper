import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY, isDocsOnly, nextStep, type Step } from '../lib/team/core/decisions/pipeline.ts';
import { NEW_CARD, type CardFacts } from '../lib/team/core/decisions/types.ts';
import type { CardType, DoneHandoff, Role, TaskRef } from '../lib/team/core/types.ts';
import {
  BUILT,
  C1,
  card,
  CHORE_BUILD,
  COUNTERS,
  DOCUMENTED,
  done,
  failedQa,
  fixed,
  PLANNED,
  R1,
  still,
  TASK_3,
  TASK_3_BUILT,
  TESTED,
  W1,
} from './helpers/team-cards.ts';

const DOCS_CHORE: Partial<CardFacts> = { type: 'chore', labels: [DOCS_ONLY], plan: null };
const WITH_TASK_3 = { plan: [...(card().plan ?? []), TASK_3] };
const WRITTEN = done('tech-writer', 'card', 1);
const REPLANNED = done('tech-lead', 'card', 1, { ...PLANNED[1].fields, answer: 'a task of its own' });

function next(handoffs: readonly DoneHandoff[], changes: Partial<CardFacts> = {}, baseMerged = true): Step {
  return nextStep(card({ handoffs, ...changes }), COUNTERS, baseMerged);
}

function assertStarts(step: Step, role: Role, task: TaskRef, round: number): void {
  assert.partialDeepStrictEqual(step, { kind: 'run', plan: { role, task, round } });
}

function assertImpossible(step: Step, reason: RegExp, options?: readonly string[]): void {
  assert.ok(step.kind === 'impossible');
  assert.match(step.reason, reason);
  if (options !== undefined) assert.deepEqual(step.options, options);
}

const firstRoles: [CardType, Role][] = [
  ['story', 'architect'],
  ['improvement', 'architect'],
  ['chore', 'architect'],
  ['bug', 'investigator'],
  ['spike', 'researcher'],
];
for (const [type, role] of firstRoles) {
  test(`a new ${type} starts with the ${role}`, () => {
    assertStarts(next([], { type, plan: null }), role, 'card', 1);
  });
}

test('a researched Spike is put to the user', () => {
  const research = done('researcher', 'card', 1);
  assert.deepEqual(next([research], { type: 'spike', plan: null }), { kind: 'ask-spike', handoff: research });
});

test('a Bug whose structure stays goes from its root cause to the Tech lead', () => {
  assertStarts(next([done('investigator', 'card', 1)], { type: 'bug', plan: null }), 'tech-lead', 'card', 1);
});

test('a Bug whose structure changes goes from its root cause to the Architect', () => {
  const { fields } = done('investigator', 'card', 1);
  const rootCause = done('investigator', 'card', 1, { ...fields, structure: 'yes' });
  assertStarts(next([rootCause], { type: 'bug', plan: null }), 'architect', 'card', 1);
});

test('an investigation of a failure is not the root cause of a Bug', () => {
  const investigation = done('investigator', 'card', 1, {
    path: 'B',
    affects: 'this card',
    cause: 'the tool is missing',
    evidence: ['pnpm test — command not found'],
  });
  assertStarts(next([investigation], { type: 'bug', plan: null }), 'investigator', 'card', 1);
});

test('a designed card goes to the Tech lead', () => {
  assertStarts(next([PLANNED[0]], { plan: null }), 'tech-lead', 'card', 1);
});

test('an Architect who only answered has not designed the card', () => {
  assertStarts(next([done('architect', 'card', 1, { answer: 'yes' })], { plan: null }), 'architect', 'card', 1);
});

test('a Tech lead who only answered has not planned the card', () => {
  const answered = done('tech-lead', 'card', 1, { answer: 'no' });
  assertStarts(next([PLANNED[0], answered], { plan: null }), 'tech-lead', 'card', 1);
});

test('a finished Tech lead with no readable plan is impossible', () => {
  assertImpossible(next(PLANNED, { plan: null }), /plan/, [
    "correct the plan file on the card's branch, then move the card to Ready",
  ]);
});

test('a planned card has its first task built, then reviewed, then its second task built', () => {
  assertStarts(next(PLANNED), 'engineer', 1, 1);
  assertStarts(next(BUILT.slice(0, 3)), 'reviewer', 1, 1);
  assertStarts(next(BUILT.slice(0, 4)), 'engineer', 2, 1);
});

test('a blocking review sends the task back for another round, which is reviewed again', () => {
  const blocked = [...BUILT.slice(0, 3), done('reviewer', 1, 1, undefined, [R1])];
  assertStarts(next(blocked), 'engineer', 1, 2);
  assertStarts(next([...blocked, done('engineer', 1, 2)]), 'reviewer', 1, 2);
});

test('a clean review of an older round never completes a newer one', () => {
  assertStarts(next([...BUILT.slice(0, 4), done('engineer', 1, 2)]), 'reviewer', 1, 2);
});

test('building task 2 does not reopen task 1', () => {
  assertStarts(next(BUILT.slice(0, 5)), 'reviewer', 2, 1);
});

test('a design or plan changed while answering reopens no finished step or task', () => {
  const answers = [done('architect', 'card', 1, { ...PLANNED[0].fields, answer: 'its own file' }), REPLANNED];
  assertStarts(next([...BUILT, ...answers]), 'tech-writer', 'card', 1);
});

test('a task added to the plan is built, and the docs are written after its review', () => {
  const answered = [...TESTED, done('tech-lead', 'card', 1, { answer: 'a task of its own' })];
  assertStarts(next(answered, WITH_TASK_3), 'engineer', 3, 1);
  const added = [...answered, ...TASK_3_BUILT];
  assertStarts(next(added, WITH_TASK_3), 'tech-writer', 'card', 2);
});

test('a Reviewer with no known start of the task is impossible, naming the task', () => {
  const facts = card({ handoffs: BUILT.slice(0, 3) });
  assertImpossible(nextStep(facts, NEW_CARD), /task 1/, [
    "undo the Engineer's commits for task 1 and delete the Engineer's handoffs for it on the card's branch, then move the card to Ready",
  ]);
});

test('blocking docs go to the Engineer, the Reviewer and back to the Tech writer', () => {
  const blocked = [...BUILT, done('tech-writer', 'card', 1, undefined, [W1])];
  assertStarts(next(blocked), 'engineer', 'card', 1);
  const fixed = [...blocked, done('engineer', 'card', 1)];
  assertStarts(next(fixed), 'reviewer', 'card', 1);
  assertStarts(next([...fixed, done('reviewer', 'card', 1)]), 'tech-writer', 'card', 2);
});

test('a blocking review of the whole card means another Engineer round on it', () => {
  const blocked = [
    ...BUILT,
    done('tech-writer', 'card', 1, undefined, [W1]),
    done('engineer', 'card', 1),
    done('reviewer', 'card', 1, undefined, [R1]),
  ];
  assertStarts(next(blocked), 'engineer', 'card', 2);
  assertStarts(next([...blocked, done('engineer', 'card', 2)]), 'reviewer', 'card', 2);
});

test('a card with its docs written has the base merged in before QA', () => {
  assert.deepEqual(next(DOCUMENTED, {}, false), { kind: 'merge-base' });
  assertStarts(next(DOCUMENTED), 'qa', 'card', 1);
});

test('a missing QA file is impossible once QA is reached, and not before', () => {
  assertStarts(next(BUILT, { qaFile: 'missing' }), 'tech-writer', 'card', 1);
  assertImpossible(next(DOCUMENTED, { qaFile: 'missing' }, false), /QA/, [
    'add a QA file to the repo, then move the card to Ready',
    'name the card that will create the QA file, then move this card to Ready',
  ]);
});

test('a card whose QA file comes from another card skips QA and the merge before it', () => {
  assertStarts(next(DOCUMENTED, { qaFile: { comesFrom: 'KAN-9' } }, false), 'check', 'card', 1);
});

const ENGINEER_FIX = [done('engineer', 'card', 1), done('reviewer', 'card', 1)];

test('a product that fails QA goes to the Engineer, the Reviewer and QA again, not to the Tech writer', () => {
  const failed = [...DOCUMENTED, failedQa(1, { product: true, docs: false })];
  assertStarts(next(failed), 'engineer', 'card', 1);
  assertStarts(next([...failed, ENGINEER_FIX[0]]), 'reviewer', 'card', 1);
  assert.deepEqual(next([...failed, ...ENGINEER_FIX], {}, false), { kind: 'merge-base' });
  assertStarts(next([...failed, ...ENGINEER_FIX]), 'qa', 'card', 2);
});

test('docs that fail QA go to the Tech writer and QA again', () => {
  const failed = [...DOCUMENTED, failedQa(1, { product: false, docs: true })];
  assertStarts(next(failed), 'tech-writer', 'card', 2);
  assertStarts(next([...failed, done('tech-writer', 'card', 2)]), 'qa', 'card', 2);
});

test('a product and docs that both fail QA go to the Engineer first, then to the Tech writer', () => {
  const failed = [...DOCUMENTED, failedQa(1, { product: true, docs: true })];
  assertStarts(next(failed), 'engineer', 'card', 1);
  assertStarts(next([...failed, ...ENGINEER_FIX]), 'tech-writer', 'card', 2);
  assertStarts(next([...failed, ...ENGINEER_FIX, done('tech-writer', 'card', 2)]), 'qa', 'card', 2);
});

test('a card that passes QA is checked, and lands when the Check is clean', () => {
  assertStarts(next(TESTED), 'check', 'card', 1);
  assert.deepEqual(next([...TESTED, done('check', 'card', 1)]), { kind: 'land' });
});

test('a blocking Check goes to the Engineer, the Reviewer, QA and the Check again', () => {
  const blocked = [...TESTED, done('check', 'card', 1, undefined, [C1])];
  assertStarts(next(blocked), 'engineer', 'card', 1);
  assertStarts(next([...blocked, ENGINEER_FIX[0]]), 'reviewer', 'card', 1);
  assertStarts(next([...blocked, ...ENGINEER_FIX]), 'qa', 'card', 2);
  assertStarts(next([...blocked, ...ENGINEER_FIX, done('qa', 'card', 2)]), 'check', 'card', 2);
});

test('an Engineer round after a clean Check is reviewed, tested and checked again', () => {
  const changed = [...TESTED, done('check', 'card', 1), ENGINEER_FIX[0]];
  assertStarts(next(changed), 'reviewer', 'card', 1);
  assertStarts(next([...changed, ENGINEER_FIX[1]]), 'qa', 'card', 2);
  assertStarts(next([...changed, ENGINEER_FIX[1], done('qa', 'card', 2)]), 'check', 'card', 2);
});

test('a Check from before the first QA does not count as the last word', () => {
  const testedLate = [...DOCUMENTED, done('check', 'card', 1), done('qa', 'card', 1)];
  assertStarts(next(testedLate), 'check', 'card', 2);
});

test('isDocsOnly: only a Chore with the label is docs-only', () => {
  assert.equal(isDocsOnly(card(DOCS_CHORE)), true);
  assert.equal(isDocsOnly(card({ type: 'chore' })), false);
  assert.equal(isDocsOnly(card({ type: 'story', labels: [DOCS_ONLY] })), false);
});

test('a docs-only Chore is the Tech writer, then the Check, then lands', () => {
  assertStarts(next([], DOCS_CHORE), 'tech-writer', 'card', 1);
  assertStarts(next([WRITTEN], { ...DOCS_CHORE, qaFile: 'missing' }, false), 'check', 'card', 1);
  assert.deepEqual(next([WRITTEN, done('check', 'card', 1)], DOCS_CHORE), { kind: 'land' });
});

test('a blocking Check on a docs-only Chore goes to the Tech writer and the Check again', () => {
  const blocked = [WRITTEN, done('check', 'card', 1, undefined, [C1])];
  assertStarts(next(blocked, DOCS_CHORE), 'tech-writer', 'card', 2);
  assertStarts(
    next([...blocked, done('tech-writer', 'card', 2, undefined, [], [fixed(C1)])], DOCS_CHORE),
    'check',
    'card',
    2,
  );
});

const DOCS_CHORE_BLOCKED = [done('tech-writer', 'card', 1, undefined, [W1])];

test('a docs-only Chore whose Tech writer finds a code problem is impossible, saying what the user can do', () => {
  const step = next(DOCS_CHORE_BLOCKED, DOCS_CHORE);
  assertImpossible(step, /problem in the code/, [
    'take the docs-only label off, so the whole team builds it, and move the card to Ready',
    'comment "Answer: ..." to say what the Tech writer should do instead',
  ]);
});

test('an answer with the docs-only label still on settles the code problem, and the Tech writer runs again', () => {
  const answered = { ...COUNTERS, freshFrom: DOCS_CHORE_BLOCKED.length };
  const facts = card({ ...DOCS_CHORE, handoffs: DOCS_CHORE_BLOCKED });
  const step = nextStep(facts, answered);
  assertStarts(step, 'tech-writer', 'card', 2);
  assert.partialDeepStrictEqual(step, { plan: { note: { reason: 'docs-blocking', findings: [W1] } } });
});

test('a code problem found after the answer stops a docs-only Chore again', () => {
  const handoffs = [...DOCS_CHORE_BLOCKED, done('tech-writer', 'card', 2, undefined, [W1], [still(W1)])];
  const answered = { ...COUNTERS, freshFrom: DOCS_CHORE_BLOCKED.length };
  assertImpossible(nextStep(card({ ...DOCS_CHORE, handoffs }), answered), /docs-only/);
});

test('an answer to a docs-only Chore whose label was taken off starts the Architect', () => {
  const facts = card({ type: 'chore', plan: null, handoffs: DOCS_CHORE_BLOCKED });
  assertStarts(nextStep(facts, { ...COUNTERS, freshFrom: DOCS_CHORE_BLOCKED.length }), 'architect', 'card', 1);
});

test('an Engineer round on a docs-only Chore is reviewed before the Check runs again', () => {
  const landed = [WRITTEN, done('check', 'card', 1), done('engineer', 'card', 1, CHORE_BUILD)];
  assertStarts(next(landed, DOCS_CHORE), 'reviewer', 'card', 1);
  assertStarts(next([...landed, ENGINEER_FIX[1]], DOCS_CHORE), 'check', 'card', 2);
});

const blockingResults: [string, DoneHandoff[], string][] = [
  ['a failed QA', [...DOCUMENTED, failedQa(1, { product: true, docs: false })], 'qa-failed'],
  ['a blocking Check', [...TESTED, done('check', 'card', 1, undefined, [C1])], 'check-blocking'],
  ['a blocking Tech writer', [...BUILT, done('tech-writer', 'card', 1, undefined, [W1])], 'docs-blocking'],
];
for (const [what, blocked, reason] of blockingResults) {
  test(`a late task after ${what} does not stand in for its fix`, () => {
    const lateTaskBuilt = [...blocked, ...TASK_3_BUILT];
    const step = next(lateTaskBuilt, WITH_TASK_3);
    assertStarts(step, 'engineer', 'card', 1);
    assert.partialDeepStrictEqual(step, { plan: { note: { reason } } });
    assertStarts(next([...lateTaskBuilt, ENGINEER_FIX[0]], WITH_TASK_3), 'reviewer', 'card', 1);
    assertStarts(next([...lateTaskBuilt, ...ENGINEER_FIX], WITH_TASK_3), 'tech-writer', 'card', 2);
  });
}

test('a late task after docs that failed QA leaves them to the Tech writer', () => {
  const failed = [...DOCUMENTED, failedQa(1, { product: false, docs: true }), ...TASK_3_BUILT];
  assertStarts(next(failed, WITH_TASK_3), 'tech-writer', 'card', 2);
});

test('a plan changed after a failed QA does not make the failure out of date', () => {
  const failed = [...DOCUMENTED, failedQa(1, { product: true, docs: false }), REPLANNED, ...TASK_3_BUILT];
  assertStarts(next(failed, WITH_TASK_3), 'engineer', 'card', 1);
});

const CHORE_BUILT = BUILT.map((handoff) =>
  handoff.role === 'engineer' ? done('engineer', handoff.task, handoff.round, CHORE_BUILD) : handoff,
);

test('a Chore whose docs-only label was taken off gets the whole team, and its docs written again', () => {
  const begun = [WRITTEN, done('check', 'card', 1)];
  assertStarts(next(begun, { type: 'chore', plan: null }), 'architect', 'card', 1);
  assertStarts(next([...begun, ...CHORE_BUILT], { type: 'chore' }), 'tech-writer', 'card', 2);
});

test('a docs-only label taken off after a blocking Tech writer has the docs written again, with no Engineer', () => {
  const built = [...DOCS_CHORE_BLOCKED, ...CHORE_BUILT];
  assertStarts(next(built, { type: 'chore' }), 'tech-writer', 'card', 2);
});

test('a docs-only label taken off after a blocking Check has the branch checked again, with no Engineer', () => {
  const built = [WRITTEN, done('check', 'card', 1, undefined, [C1]), ...CHORE_BUILT];
  assertStarts(next(built, { type: 'chore' }), 'tech-writer', 'card', 2);
  const tested = [...built, done('tech-writer', 'card', 2), done('qa', 'card', 1)];
  assertStarts(next(tested, { type: 'chore' }), 'check', 'card', 2);
});
