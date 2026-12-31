import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { pieceTasksProblems, piecesPlannedBy, splitProblems } from '../lib/team/core/decisions/split-checks.ts';
import { docsOwnerProblems } from '../lib/team/core/decisions/docs-owner-checks.ts';
import { criteriaOfSplit } from '../lib/team/core/decisions/pieces.ts';
import type { Plan, PlanTask } from '../lib/team/core/plan.ts';
import type { SplitPiece } from '../lib/team/core/split.ts';
import type { DoneHandoff, Fields, Note } from '../lib/team/core/types.ts';
import { accepted, ANSWER, follow, planWith } from './helpers/follow-card.ts';
import { IMPORT_PLANNED, IN_THREE, moved, stoppedAtWork, upTo } from './helpers/moved-pieces.ts';
import { withNothingRefused } from './helpers/read-plan.ts';
import {
  BOTH_PIECES,
  eventsBefore,
  EXPORT,
  FIRST_PIECE,
  followSplit,
  IMPORT,
  PLAN_OF_THREE,
  roleAfter,
  SPLIT_AFTER_DOCS,
  SPLIT_IN_ANSWER,
  SPLIT_IN_TWO,
  splitInto,
  TASK_1_FINISHED,
  taskFor,
} from './helpers/split-card.ts';

const ON_CARD = ['C1', 'C2', 'C3'];
const UNPLANNED: Progress = { plan: null, events: [] };
const ONE_FINISHED: Progress = { plan: planWith(PLAN_OF_THREE), events: TASK_1_FINISHED };
const ONE_STARTED: Progress = {
  plan: planWith(PLAN_OF_THREE),
  events: eventsBefore('reviewer 2 r1', follow(PLAN_OF_THREE)),
};
const SHARED_PLAN = [taskFor(1, 'C1', 'C2'), taskFor(2, 'C3'), taskFor(3, 'C2')];
const SHARED: Progress = { plan: planWith(SHARED_PLAN), events: TASK_1_FINISHED };

const piece = (name: string, ...criteria: string[]): SplitPiece => ({ points: 3, name, criteria });

const SPLITS: [string, SplitPiece[], Progress, string | null, string[]?][] = [
  ['a split of everything on the card', [EXPORT, IMPORT], UNPLANNED, null],
  ['a split of what is not finished', [piece('A', 'C2'), piece('B', 'C3')], ONE_FINISHED, null],
  ['no piece', [], UNPLANNED, 'split: a card is split into two pieces or more'],
  ['one piece', [piece('A', 'C1', 'C2', 'C3')], UNPLANNED, 'split: a card is split into two pieces or more'],
  [
    'a piece of 8 points',
    [EXPORT, { ...IMPORT, points: 8 }],
    UNPLANNED,
    'split: the piece Import has 8 points, and a piece has 5 at most',
  ],
  ['a piece of 5 points', [EXPORT, { ...IMPORT, points: 5 }], UNPLANNED, null],
  [
    'a criterion in two pieces',
    [EXPORT, piece('B', 'C2', 'C3')],
    UNPLANNED,
    'split: C2 is there twice, and each criterion is in one piece',
  ],
  [
    'a criterion twice in one piece',
    [EXPORT, piece('B', 'C3', 'C3')],
    UNPLANNED,
    'split: C3 is there twice, and each criterion is in one piece',
  ],
  [
    'a criterion that is not on the card',
    [EXPORT, piece('B', 'C3', 'C9')],
    UNPLANNED,
    'split: C9 is not a criterion on the card',
  ],
  [
    'a finished criterion',
    [piece('A', 'C1', 'C2'), piece('B', 'C3')],
    ONE_FINISHED,
    'split: C1 is finished already, so it goes in no piece',
  ],
  [
    'two criteria left out',
    [piece('A', 'C1'), piece('B', 'C2')],
    UNPLANNED,
    'split: C3, C4 are not finished and in no piece',
    [...ON_CARD, 'C4'],
  ],
  [
    'a started task outside the first piece',
    [piece('A', 'C3'), piece('B', 'C2')],
    ONE_STARTED,
    'split: task 2 has been started, so the first piece must have C2 too',
  ],
  [
    'a started task whose criterion is no longer on the card',
    [piece('A', 'C3'), piece('B', 'C4')],
    ONE_STARTED,
    null,
    ['C1', 'C3', 'C4'],
  ],
  [
    'a criterion left out that a finished task shares with one that has not started',
    [piece('A', 'C3'), piece('B', 'C4')],
    SHARED,
    'split: C2 is not finished and in no piece',
    [...ON_CARD, 'C4'],
  ],
  [
    'a criterion in a piece that a finished task shares with one that has not started',
    [piece('A', 'C3'), piece('B', 'C2')],
    SHARED,
    null,
  ],
];

for (const [what, pieces, progress, problem, criteria = ON_CARD] of SPLITS) {
  test(`${what}: ${problem === null ? 'allowed' : 'refused'}`, () => {
    assert.deepEqual(splitProblems(pieces, { criteria, progress }), problem === null ? [] : [problem]);
  });
}

const big = (name: string, ...criteria: string[]): SplitPiece => ({ ...piece(name, ...criteria), points: 8 });
const TOO_BIG = 'has 8 points, and a piece has 5 at most';
const PLAN_OF_FOUR = [taskFor(1, 'C1'), taskFor(2, 'C2'), taskFor(3, 'C3'), taskFor(4, 'C4')];
const TWO_FINISHED: Progress = {
  plan: planWith(PLAN_OF_FOUR),
  events: eventsBefore('engineer 3 r1', follow(PLAN_OF_FOUR)),
};

const WRONG_SPLITS: [string, SplitPiece[], Progress, string[], string[]?][] = [
  [
    'two pieces that are too big',
    [big('A', 'C1', 'C2'), big('B', 'C3')],
    UNPLANNED,
    [`split: the piece A ${TOO_BIG}`, `split: the piece B ${TOO_BIG}`],
  ],
  [
    'one piece, which is too big and leaves out criteria for the piece that is missing',
    [big('A', 'C1')],
    UNPLANNED,
    ['split: a card is split into two pieces or more', `split: the piece A ${TOO_BIG}`],
  ],
  [
    'two criteria that are there twice, two unknown ones and one left out',
    [piece('A', 'C1', 'C2', 'C8'), piece('B', 'C1', 'C2', 'C9')],
    UNPLANNED,
    [
      'split: C1 is there twice, and each criterion is in one piece',
      'split: C2 is there twice, and each criterion is in one piece',
      'split: C8 is not a criterion on the card',
      'split: C9 is not a criterion on the card',
      'split: C3 is not finished and in no piece',
    ],
  ],
  [
    'an unknown criterion that is there twice',
    [EXPORT, piece('B', 'C3', 'C9', 'C9')],
    UNPLANNED,
    ['split: C9 is not a criterion on the card'],
  ],
  [
    'two finished criteria, one of them there twice',
    [piece('A', 'C1', 'C3'), piece('B', 'C1', 'C2', 'C4')],
    TWO_FINISHED,
    ['split: C1 is finished already, so it goes in no piece', 'split: C2 is finished already, so it goes in no piece'],
    [...ON_CARD, 'C4'],
  ],
  [
    'a started task whose criterion is in no piece',
    [piece('A', 'C3'), piece('B', 'C4')],
    ONE_STARTED,
    ['split: task 2 has been started, so the first piece must have C2 too'],
    [...ON_CARD, 'C4'],
  ],
  [
    'a piece that is too big and a started task outside the first piece',
    [big('A', 'C3'), piece('B', 'C2')],
    ONE_STARTED,
    [`split: the piece A ${TOO_BIG}`, 'split: task 2 has been started, so the first piece must have C2 too'],
  ],
];

for (const [what, pieces, progress, problems, criteria = ON_CARD] of WRONG_SPLITS) {
  test(`every fault of a split is named once: ${what}`, () => {
    assert.deepEqual(splitProblems(pieces, { criteria, progress }), problems);
  });
}

const PLAN_PIECE: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 2 },
  reason: 'plan-piece',
  name: IMPORT.name,
  criteria: ['C3'],
  ticket: null,
};
const QUESTION: Note = {
  from: 'engineer',
  to: 'tech-lead',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['Which?'],
};

const SPLIT_WALK = followSplit();

function reportWith(fields: Fields): DoneHandoff {
  const techLead = roleAfter({ plan: null, events: SPLIT_WALK.events.slice(0, 1) });
  return accepted(techLead, { fields }).handoff;
}

const PLAN_REPORT = reportWith({ plan: 'plan.md' });
const ANSWER_REPORT = reportWith({ answer: ANSWER, plan: 'plan.md' });

const FIRST_BUILT: Progress = { plan: planWith(FIRST_PIECE), events: eventsBefore('tech-lead card r2', SPLIT_WALK) };
const SECOND_PLANNED: Progress = { plan: planWith(BOTH_PIECES), events: eventsBefore('engineer 3 r1', SPLIT_WALK) };
const DOCS_BEGUN: Progress = { plan: planWith(BOTH_PIECES), events: eventsBefore('merge-base', SPLIT_WALK) };
const ALL_AFTER_DOCS = [...SPLIT_AFTER_DOCS.plan.tasks, taskFor(3, 'C2')];
const WALK_AFTER_DOCS = follow(
  SPLIT_AFTER_DOCS.plan,
  { newPlans: { 'tech-lead card r4': ALL_AFTER_DOCS } },
  SPLIT_AFTER_DOCS.events,
);
const FIX_BEGUN = {
  plan: planWith(ALL_AFTER_DOCS),
  events: WALK_AFTER_DOCS.events.slice(
    0,
    SPLIT_AFTER_DOCS.events.length + WALK_AFTER_DOCS.order.indexOf('reviewer card r2'),
  ),
};
const SPLIT_AT_FIRST_PLAN = { at: 1, pieces: [EXPORT, IMPORT] };

for (const [what, handoff, note, progress, expected] of [
  [
    'a report with a split plans the first piece',
    reportWith(SPLIT_IN_TWO),
    null,
    { plan: null, events: SPLIT_WALK.events.slice(0, 1) },
    { split: SPLIT_AT_FIRST_PLAN, planned: [EXPORT] },
  ],
  [
    'the note about the next piece adds that one',
    PLAN_REPORT,
    PLAN_PIECE,
    FIRST_BUILT,
    { split: SPLIT_AT_FIRST_PLAN, planned: [EXPORT, IMPORT] },
  ],
  [
    'an answer that changes the plan adds none',
    ANSWER_REPORT,
    QUESTION,
    FIRST_BUILT,
    { split: SPLIT_AT_FIRST_PLAN, planned: [EXPORT] },
  ],
  [
    'an answer in the second piece counts both',
    ANSWER_REPORT,
    QUESTION,
    SECOND_PLANNED,
    { split: SPLIT_AT_FIRST_PLAN, planned: [EXPORT, IMPORT] },
  ],
] satisfies [string, DoneHandoff, Note | null, Progress, object][]) {
  test(`the pieces that are planned by now: ${what}`, () => {
    assert.deepEqual(piecesPlannedBy(handoff, note, progress), { ...expected, progress });
  });
}

test('a card that is not split has no pieces that are planned', () => {
  assert.equal(piecesPlannedBy(ANSWER_REPORT, QUESTION, ONE_FINISHED), null);
});

const SHARED_SPLIT = splitInto('2 points — Import — C3', '3 points — Quoting — C2');

function problemsOf(after: PlanTask[], handoff: DoneHandoff, note: Note | null, progress: Progress): string[] {
  return problemsWithDocs(planWith(after), handoff, note, progress);
}

function problemsWithDocs(after: Plan, handoff: DoneHandoff, note: Note | null, progress: Progress): string[] {
  const pieces = piecesPlannedBy(handoff, note, progress);
  assert.ok(pieces !== null);
  const known = criteriaOfSplit(progress, pieces.split);
  return [
    ...docsOwnerProblems(after, { nameable: known, note, pieces, isSplitWrong: false, progressBeforePlan: progress }),
    ...pieceTasksProblems(withNothingRefused(after), pieces, note),
  ];
}

const NOBODY = 'name it in a task, or under "## For the Tech writer" when only docs are needed';
const NOT_IN_ONE_PIECE = 'must all be of one piece that is planned by now';

for (const [what, after, handoff, note, progress, problem] of [
  ['the first piece', FIRST_PIECE, reportWith(SPLIT_IN_TWO), null, UNPLANNED, null],
  [
    'the first piece with a criterion that no task covers',
    [taskFor(1, 'C1')],
    reportWith(SPLIT_IN_TWO),
    null,
    UNPLANNED,
    `nobody covers C2 of the piece Export: ${NOBODY}`,
  ],
  [
    'a task for a piece that is not planned yet',
    BOTH_PIECES,
    reportWith(SPLIT_IN_TWO),
    null,
    UNPLANNED,
    `task 3: its criteria C3 ${NOT_IN_ONE_PIECE}`,
  ],
  ['the second piece', BOTH_PIECES, PLAN_REPORT, PLAN_PIECE, FIRST_BUILT, null],
  [
    'the second piece without a task',
    FIRST_PIECE,
    PLAN_REPORT,
    PLAN_PIECE,
    FIRST_BUILT,
    `nobody covers C3 of the piece Import: ${NOBODY}`,
  ],
  [
    'a task over two pieces that are both planned',
    [...FIRST_PIECE, taskFor(3, 'C3'), taskFor(4, 'C2', 'C3')],
    ANSWER_REPORT,
    QUESTION,
    SECOND_PLANNED,
    `task 4: its criteria C2, C3 ${NOT_IN_ONE_PIECE}`,
  ],
  [
    'a task over two pieces once the docs have begun',
    [...BOTH_PIECES, taskFor(4, 'C2', 'C3')],
    ANSWER_REPORT,
    QUESTION,
    DOCS_BEGUN,
    null,
  ],
  [
    'a task over two pieces once a fix of the whole card has begun, with no docs since the split',
    [...FIX_BEGUN.plan.tasks, taskFor(4, 'C1', 'C2')],
    ANSWER_REPORT,
    QUESTION,
    FIX_BEGUN,
    null,
  ],
  [
    'a task over two pieces, when only the work on the whole card from before the split is there',
    [...SPLIT_AFTER_DOCS.plan.tasks, taskFor(3, 'C1', 'C2')],
    ANSWER_REPORT,
    QUESTION,
    SPLIT_AFTER_DOCS,
    `task 3: its criteria C1, C2 ${NOT_IN_ONE_PIECE}`,
  ],
  [
    'a task for work that was finished before the split',
    [taskFor(1, 'C1'), taskFor(2, 'C2'), taskFor(3, 'C1')],
    ANSWER_REPORT,
    QUESTION,
    SPLIT_IN_ANSWER,
    null,
  ],
  [
    'the first piece beside a finished task that shares a criterion with a later piece',
    [taskFor(1, 'C1', 'C2'), taskFor(2, 'C3')],
    reportWith(SHARED_SPLIT),
    null,
    SHARED,
    null,
  ],
] satisfies [string, PlanTask[], DoneHandoff, Note | null, Progress, string | null][]) {
  test(`a plan with ${what}: ${problem === null ? 'allowed' : 'refused'}`, () => {
    assert.deepEqual(problemsOf(after, handoff, note, progress), problem === null ? [] : [problem]);
  });
}

const nextPieceOnNothing = (...tasks: PlanTask[]) =>
  problemsOf(tasks, PLAN_REPORT, PLAN_PIECE, { ...FIRST_BUILT, plan: planWith([]) });

test('a plan with two tasks over two pieces: each is named, and what they cover is not said to be uncovered', () => {
  assert.deepEqual(nextPieceOnNothing(taskFor(1, 'C1'), taskFor(2, 'C2', 'C3'), taskFor(3, 'C1', 'C3')), [
    `task 2: its criteria C2, C3 ${NOT_IN_ONE_PIECE}`,
    `task 3: its criteria C1, C3 ${NOT_IN_ONE_PIECE}`,
  ]);
});

test('a task with a criterion that is on no card is judged by its other ones, as the plan check names that one', () => {
  assert.deepEqual(nextPieceOnNothing(taskFor(1, 'C1', 'C2', 'C9'), taskFor(2, 'C3')), []);
  assert.deepEqual(nextPieceOnNothing(taskFor(1, 'C1', 'C2'), taskFor(2, 'C2', 'C3', 'C9')), [
    `task 2: its criteria C2, C3 ${NOT_IN_ONE_PIECE}`,
  ]);
});

test('a task with a criterion from before the split and one of a piece is over two pieces', () => {
  const plan = [taskFor(1, 'C1'), taskFor(2, 'C1', 'C2')];
  assert.deepEqual(problemsOf(plan, ANSWER_REPORT, QUESTION, SPLIT_IN_ANSWER), [
    `task 2: its criteria C1, C2 ${NOT_IN_ONE_PIECE}`,
  ]);
});

test('a plan that leaves out a criterion of two pieces: both pieces are named', () => {
  assert.deepEqual(nextPieceOnNothing(taskFor(1, 'C1')), [
    `nobody covers C2 of the piece Export: ${NOBODY}`,
    `nobody covers C3 of the piece Import: ${NOBODY}`,
  ]);
});

for (const covered of [['C1', 'C2'], ['C2']]) {
  test(`a later piece needs a task of its own for C2, though task 1 from before the split has ${covered.join(' and ')}`, () => {
    const plan = [taskFor(1, ...covered), taskFor(2, 'C3')];
    const split: CardEvent = { kind: 'round', handoff: reportWith(SHARED_SPLIT), startCommit: 'c1', endCommit: 'c2' };
    const events = [...TASK_1_FINISHED, split];
    for (const name of ['engineer', 'reviewer']) {
      const step = roleAfter({ plan: planWith(plan), events });
      assert.equal(step.role, name);
      events.push({ kind: 'round', ...accepted(step) });
    }
    const progress = { plan: planWith(plan), events };
    assert.deepEqual(problemsOf(plan, PLAN_REPORT, PLAN_PIECE, progress), [
      `nobody covers C2 of the piece Quoting: ${NOBODY}`,
    ]);
    assert.deepEqual(problemsOf([...plan, taskFor(3, 'C2')], PLAN_REPORT, PLAN_PIECE, progress), []);
  });
}

const IMPORT_HALF_BUILT = stoppedAtWork(upTo('engineer 3 r1', IN_THREE, IMPORT_PLANNED));
const IMPORT_OUT = upTo('tech-lead card r3', moved(IMPORT_HALF_BUILT, 'KAN-3', 'left-out'));
const WITH_IMPORT = IMPORT_PLANNED['tech-lead card r2'];
const planNext = (after: PlanTask[], progress: Progress) => problemsOf(after, PLAN_REPORT, PLAN_PIECE, progress);

test('the plan of the piece after one that was taken out keeps the tasks of that one', () => {
  assert.deepEqual(planNext([...WITH_IMPORT, taskFor(4, 'C4')], IMPORT_OUT), []);
  assert.deepEqual(planNext(WITH_IMPORT, IMPORT_OUT), [`nobody covers C4 of the piece Print: ${NOBODY}`]);
  assert.deepEqual(planNext([...WITH_IMPORT, taskFor(4, 'C3'), taskFor(5, 'C4')], IMPORT_OUT), [
    `task 4: its criteria C3 ${NOT_IN_ONE_PIECE}`,
  ]);
});

test('a piece that is back needs a new task for what a dropped task covered', () => {
  const back = moved(IMPORT_OUT, 'KAN-3', 'back');
  assert.deepEqual(planNext(WITH_IMPORT, back), [`nobody covers C3 of the piece Import: ${NOBODY}`]);
  assert.deepEqual(planNext([...WITH_IMPORT, taskFor(4, 'C3')], back), []);
});

const docsFor = (id: string, file = 'README.md') => ({ id, file, what: 'explain it' });
const NOT_PLANNED_YET = 'is of a piece that is not planned yet';

test('a docs line covers a criterion of the piece that is planned', () => {
  const split = reportWith(SPLIT_IN_TWO);
  const [first] = FIRST_PIECE;
  assert.deepEqual(problemsWithDocs(planWith([first], [docsFor('C2')]), split, null, UNPLANNED), []);
});

test('a later piece whose criteria are all for the Tech writer needs no new task', () => {
  const plan = planWith(FIRST_PIECE, [docsFor('C3')]);
  assert.deepEqual(problemsWithDocs(plan, PLAN_REPORT, PLAN_PIECE, FIRST_BUILT), []);
});

test('a new docs line for a piece that is not planned yet is refused', () => {
  const plan = planWith(FIRST_PIECE, [docsFor('C3')]);
  const refused = [`for the Tech writer: C3 ${NOT_PLANNED_YET}`];
  assert.deepEqual(problemsWithDocs(plan, reportWith(SPLIT_IN_TWO), null, UNPLANNED), refused);
  assert.deepEqual(problemsWithDocs(plan, ANSWER_REPORT, QUESTION, FIRST_BUILT), refused);
});

test('a docs line that the plan had before is not refused for a piece that was taken out, but a new one is', () => {
  const plan = planWith([taskFor(1, 'C1'), taskFor(2, 'C2')], [docsFor('C3')]);
  const events = upTo('tech-lead card r3', moved({ ...IMPORT_HALF_BUILT, plan }, 'KAN-3', 'left-out')).events;
  const before = { plan, events };
  const next = [...plan.tasks, taskFor(3, 'C4')];
  assert.deepEqual(problemsWithDocs(planWith(next, [docsFor('C3')]), PLAN_REPORT, PLAN_PIECE, before), []);
  const twoFiles = planWith(next, [docsFor('C3'), docsFor('C3', 'CHANGELOG.md')]);
  assert.deepEqual(problemsWithDocs(twoFiles, PLAN_REPORT, PLAN_PIECE, before), [
    `for the Tech writer: C3 ${NOT_PLANNED_YET}`,
  ]);
});

test('a piece that is back may give the Tech writer what its dropped task covered', () => {
  const back = moved(IMPORT_OUT, 'KAN-3', 'back');
  assert.deepEqual(problemsWithDocs(planWith(WITH_IMPORT, [docsFor('C3')]), PLAN_REPORT, PLAN_PIECE, back), []);
});

test('what a later piece still has open may go to the Tech writer, though a task from before the split has it', () => {
  const quotingFirst = reportWith(splitInto('2 points — Quoting — C2', '3 points — Import — C3'));
  const plan = planWith(SHARED_PLAN.slice(0, 1), [docsFor('C2')]);
  assert.deepEqual(problemsWithDocs(plan, quotingFirst, null, SHARED), []);
  const withFinished = planWith(SHARED_PLAN.slice(0, 1), [docsFor('C1'), docsFor('C2')]);
  assert.deepEqual(problemsWithDocs(withFinished, quotingFirst, null, SHARED), [
    'C1 is in task 1, which is finished, so take it out of "## For the Tech writer"',
  ]);
});

test('a split that breaks a rule does not say which pieces are planned, so no docs line is refused for its piece', () => {
  const report = reportWith(SPLIT_IN_TWO);
  const pieces = piecesPlannedBy(report, null, UNPLANNED);
  const against = { nameable: ON_CARD, note: null, pieces, isSplitWrong: true, progressBeforePlan: UNPLANNED };
  assert.deepEqual(docsOwnerProblems(planWith([taskFor(1, 'C1', 'C2')], [docsFor('C2'), docsFor('C3')]), against), [
    'C2 is given to task 1 and to the Tech writer: keep one',
  ]);
});

test('an answer about the whole card that leaves a piece uncovered is not told to cover it in the plan', () => {
  const note: Note = { ...QUESTION, about: { role: 'check', task: 'card', round: 1 } };
  assert.deepEqual(problemsOf(FIRST_PIECE, ANSWER_REPORT, note, SECOND_PLANNED), [
    'nobody covers C3 of the piece Import, but the question is about the whole card: keep what the plan had for it, or else put the plan back as it was, and put that work in your answer',
  ]);
});
