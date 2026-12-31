import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, LandingFailure, Progress, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { turnAfter } from '../lib/team/core/decisions/turn-after.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { findingIdsOf, noteFileText } from '../lib/team/core/note.ts';
import type { Plan } from '../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { reviewRecord } from '../lib/team/core/ticket/review-record.ts';
import type { Model, Role, TaskRef } from '../lib/team/core/types.ts';
import {
  accepted,
  ANSWER,
  asksFor,
  blockingFinding,
  CI_FAILED,
  CONFLICT,
  follow,
  found,
  GATE_FAILED,
  minorFinding,
  MAKES_CARD,
  nameOf,
  NEEDS_README,
  NOTHING_TO_FIX,
  oneTask,
  orderAfter,
  type Outcome,
  planned,
  type Script,
  stepNamed,
  STILL_R1,
  testedAs,
  twoTasks,
  type Walk,
  planWith,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';
import { startLines } from './helpers/handoff-text.ts';
import {
  answers,
  asks,
  eventsBefore,
  EXPORT,
  FIRST_PIECE,
  followSplit,
  IMPORT,
  roleAfter,
  SPLIT_AFTER_DOCS,
  SPLIT_IN_ANSWER,
} from './helpers/split-card.ts';

const NOTHING_DONE: Progress = { plan: null, events: [] };

const modelsOf = (role: string, { roleSteps }: Walk) =>
  roleSteps.filter((step) => step.role === role).map(({ model }) => model);
const rangeOf = ({ reviewed }: RoleStep) => [reviewed?.startCommit, reviewed?.endCommit];

test('a card with two tasks goes through every role in order', () => {
  const walk = follow(twoTasks);
  assert.deepEqual(walk.order, [
    'architect card r1',
    'tech-lead card r1',
    'engineer 1 r1',
    'reviewer 1 r1',
    'engineer 2 r1',
    'reviewer 2 r1',
    'tech-writer card r1',
    'merge-base',
    'qa card r1',
    'clear-scratch',
    'check card r1',
    'land',
  ]);
  assert.deepEqual(
    walk.roleSteps.map(({ model }) => model),
    ['Opus', 'Opus', 'Haiku', 'Sonnet', 'Opus', 'Opus', 'Sonnet', 'Sonnet', 'Sonnet'],
  );
});

test('a card with one task has one Engineer and one Reviewer', () => {
  assert.deepEqual(orderAfter('tech-lead card r1', follow(oneTask)).slice(0, 3), [
    'engineer 1 r1',
    'reviewer 1 r1',
    'tech-writer card r1',
  ]);
});

test('a card that is split goes through its pieces, and then through the docs, QA and the Check once', () => {
  assert.deepEqual(followSplit().order, [
    'architect card r1',
    'tech-lead card r1',
    'engineer 1 r1',
    'reviewer 1 r1',
    'engineer 2 r1',
    'reviewer 2 r1',
    'tech-lead card r2',
    'engineer 3 r1',
    'reviewer 3 r1',
    'tech-writer card r1',
    'merge-base',
    'qa card r1',
    'clear-scratch',
    'check card r1',
    'land',
  ]);
});

test('the Tech lead that plans the next piece is told which one it is', () => {
  const { note, model } = stepNamed('tech-lead card r2', followSplit());
  assert.equal(model, 'Opus');
  assert.deepEqual(note, {
    from: 'watcher',
    to: 'tech-lead',
    about: { role: null, task: 'card', round: 2 },
    reason: 'plan-piece',
    name: 'Import',
    criteria: ['C3'],
    ticket: null,
  });
});

test('each role after the split knows the pieces and the criteria that count', () => {
  const cardSplit = {
    pieces: [EXPORT, IMPORT].map(({ name, criteria }) => ({ name, criteria, ticket: null, isLeftOut: false })),
    criteria: ['C1', 'C2', 'C3'],
    droppedTasks: [],
  };
  const [architect, techLead, ...afterSplit] = followSplit().roleSteps;
  assert.deepEqual([architect.cardSplit, techLead.cardSplit], [null, null]);
  for (const step of afterSplit) assert.deepEqual(step.cardSplit, cardSplit, nameOf(step));
  for (const step of follow(twoTasks).roleSteps) assert.equal(step.cardSplit, null, nameOf(step));
});

test('after an answer that splits the card, the Engineer that asked goes on in its round', () => {
  assertGoesOnTheSame(SPLIT_IN_ANSWER);
  const engineer = roleAfter(SPLIT_IN_ANSWER);
  assert.deepEqual([nameOf(engineer), engineer.soFar?.startCommit], ['engineer 2 r1', 'before engineer 2 r1']);
  assert.equal(engineer.answers.length, 1);
});

test('what follows the last task of a piece is the Tech lead, and what follows that Tech lead is not known', () => {
  const before = (name: string): Progress => ({
    plan: planWith(FIRST_PIECE),
    events: eventsBefore(name, followSplit()),
  });
  const during = before('reviewer 2 r1');
  const after = turnAfter(during, nextStep(during));
  assert.equal(after !== null && nameOf(after), 'tech-lead card r2');
  const planning = before('tech-lead card r2');
  assert.equal(turnAfter(planning, nextStep(planning)), null);
});

test('a Tech lead that asks while it plans the next piece goes on planning it', () => {
  const events = eventsBefore('tech-lead card r2', followSplit());
  const techLead = roleAfter({ plan: planWith(FIRST_PIECE), events });
  const asked = [...events, asks(techLead, 'architect')];
  const answered = [...asked, answers(roleAfter({ plan: planWith(FIRST_PIECE), events: asked }))];
  assertGoesOnTheSame({ plan: planWith(FIRST_PIECE), events: answered });
  const goesOn = roleAfter({ plan: planWith(FIRST_PIECE), events: answered });
  assert.deepEqual([nameOf(goesOn), goesOn.note], ['tech-lead card r2', techLead.note]);
});

const FROM_THE_FIX_TO_LANDING = [
  'engineer card r1',
  'reviewer card r1',
  'merge-base',
  'qa card r2',
  'clear-scratch',
  'check card r2',
  'land',
];
const QA_TO_LANDING = ['merge-base', 'qa card r2', 'clear-scratch', 'check card r1', 'land'];
const QA_FAILED_BOTH: Script = { rounds: { 'qa card r1': testedAs('fail', 'fail') } };

for (const [what, script, failed, order] of [
  [
    'a blocking review of a task goes back to its Engineer and Reviewer',
    { rounds: { 'reviewer 1 r1': found(blockingFinding('R1')) } },
    'reviewer 1 r1',
    [
      'engineer 1 r2',
      'reviewer 1 r2',
      'engineer 2 r1',
      'reviewer 2 r1',
      'tech-writer card r1',
      'merge-base',
      'qa card r1',
      'clear-scratch',
      'check card r1',
      'land',
    ],
  ],
  [
    'a code problem of the Tech writer is fixed and reviewed before the Tech writer goes on',
    { rounds: { 'tech-writer card r1': found(blockingFinding('W1')) } },
    'tech-writer card r1',
    [
      'engineer card r1',
      'reviewer card r1',
      'tech-writer card r2',
      'merge-base',
      'qa card r1',
      'clear-scratch',
      'check card r1',
      'land',
    ],
  ],
  [
    'a product that fails QA is fixed, reviewed and tested again',
    { rounds: { 'qa card r1': testedAs('fail', 'pass') } },
    'qa card r1',
    ['engineer card r1', 'reviewer card r1', ...QA_TO_LANDING],
  ],
  [
    'docs that fail QA go to the Tech writer, without an Engineer',
    { rounds: { 'qa card r1': testedAs('pass', 'fail') } },
    'qa card r1',
    ['tech-writer card r2', ...QA_TO_LANDING],
  ],
  [
    'the product is fixed before the docs when both fail QA',
    QA_FAILED_BOTH,
    'qa card r1',
    ['engineer card r1', 'reviewer card r1', 'tech-writer card r2', ...QA_TO_LANDING],
  ],
  [
    'a blocking Check goes through the Engineer, the Reviewer and QA',
    { rounds: { 'check card r1': found(blockingFinding('K1')) } },
    'check card r1',
    FROM_THE_FIX_TO_LANDING,
  ],
  [
    "a blocking review inside the Check's fix is fixed first, and then QA and the Check follow",
    {
      rounds: { 'check card r1': found(blockingFinding('K1')), 'reviewer card r1': found(blockingFinding('R1')) },
    },
    'reviewer card r1',
    ['engineer card r2', 'reviewer card r2', 'merge-base', 'qa card r2', 'clear-scratch', 'check card r2', 'land'],
  ],
  ['a gate that fails at landing', { landings: [GATE_FAILED] }, 'land', FROM_THE_FIX_TO_LANDING],
  ['red CI', { landings: [CI_FAILED] }, 'land', FROM_THE_FIX_TO_LANDING],
  ['a conflict', { landings: [CONFLICT] }, 'land', FROM_THE_FIX_TO_LANDING],
  [
    'red CI with nothing to fix only lands again',
    { rounds: { 'engineer card r1': NOTHING_TO_FIX }, landings: [CI_FAILED] },
    'land',
    ['engineer card r1', 'clear-scratch', 'land'],
  ],
] satisfies [string, Script, string, string[]][]) {
  test(`the order after a failure: ${what}`, () => {
    assert.deepEqual(orderAfter(failed, follow(twoTasks, script)), order);
  });
}

test('minor findings start no round', () => {
  const rounds = { 'reviewer 1 r1': found(minorFinding('R1')), 'check card r1': found(minorFinding('K1')) };
  assert.deepEqual(follow(twoTasks, { rounds }).order, follow(twoTasks).order);
});

test('the Reviewer of a first round reviews that round', () => {
  const walk = follow(twoTasks);
  assert.deepEqual(rangeOf(stepNamed('reviewer 1 r1', walk)), ['before engineer 1 r1', 'after engineer 1 r1']);
  assert.deepEqual(rangeOf(stepNamed('reviewer 2 r1', walk)), ['before engineer 2 r1', 'after engineer 2 r1']);
  assert.ok(walk.roleSteps.every(({ role, reviewed }) => (role === 'reviewer') === (reviewed !== null)));
});

const REVIEWED_TWICE = follow(twoTasks, {
  rounds: { 'reviewer 1 r1': found(blockingFinding('R1'), minorFinding('R2')) },
});

test("a second review covers all of the task's commits, with the newest report of the Engineer", () => {
  const step = stepNamed('reviewer 1 r2', REVIEWED_TWICE);
  assert.deepEqual(rangeOf(step), ['before engineer 1 r1', 'after engineer 1 r2']);
  assert.equal(step.reviewed?.handoff.sessionId, 'engineer 1 r2');
});

test('the Reviewer gets all its findings back, and the Engineer only the blocking ones', () => {
  const fields = { from: 'reviewer', reason: 'review-blocking', task: 1, round: 1 };
  const about = { role: null, task: 1, round: 2 };
  assert.deepEqual(stepNamed('engineer 1 r2', REVIEWED_TWICE).note, {
    ...fields,
    to: 'engineer',
    about,
    findings: [blockingFinding('R1')],
  });
  assert.deepEqual(stepNamed('reviewer 1 r2', REVIEWED_TWICE).note, {
    ...fields,
    to: 'reviewer',
    about,
    findings: [blockingFinding('R1'), minorFinding('R2')],
  });
});

const TWO_CARD_FIXES = follow(twoTasks, {
  rounds: {
    'tech-writer card r1': found(blockingFinding('W1')),
    'reviewer card r1': found(minorFinding('R1')),
    'check card r1': found(blockingFinding('K1')),
    'reviewer card r2': found(blockingFinding('R1'), minorFinding('R2')),
  },
});

test('the review of a card fix starts at that fix, not at an older one that was reviewed', () => {
  const first = stepNamed('reviewer card r2', TWO_CARD_FIXES);
  assert.deepEqual(rangeOf(first), ['before engineer card r2', 'after engineer card r2']);
  assert.equal(first.note, null);
  const second = stepNamed('reviewer card r3', TWO_CARD_FIXES);
  assert.deepEqual(rangeOf(second), ['before engineer card r2', 'after engineer card r3']);
  assert.deepEqual(second.note, {
    from: 'reviewer',
    to: 'reviewer',
    about: { role: null, task: 'card', round: 3 },
    reason: 'review-blocking',
    task: 'card',
    round: 2,
    findings: [blockingFinding('R1'), minorFinding('R2')],
  });
});

test('the review of a split task starts where its Engineer began, before the split', () => {
  const before = follow(oneTask);
  const events: CardEvent[] = before.events.slice(0, before.order.indexOf('engineer 1 r1'));
  const run = (): RoleStep => {
    const step = nextStep({ plan: planWith(twoTasks), events });
    assert.ok(step.kind === 'run', step.kind);
    return step;
  };
  const engineer = run();
  const soFar: RoundSoFar = {
    startCommit: 'the first start',
    sessions: ['s1'],
    failedTries: [],
    model: engineer.model,
    reason: engineer.reason,
  };
  const worker = { role: 'engineer', task: 1, round: 1 } as const;
  events.push({ kind: 'memory-full', worker, soFar, tip: 'saved', tokens: null, next: 'split' });
  events.push({ kind: 'answered', ...accepted(run(), { fields: { answer: ANSWER, 'split-into': '2' } }) });
  const goesOn = run();
  assert.deepEqual([nameOf(goesOn), goesOn.isFromSplit], ['engineer 1 r1', true]);
  assert.ok(goesOn.soFar !== null);
  events.push({ kind: 'round', ...accepted(goesOn), startCommit: goesOn.soFar.startCommit });
  const reviewer = run();
  assert.deepEqual([nameOf(reviewer), reviewer.isFromSplit], ['reviewer 1 r1', true]);
  assert.deepEqual(rangeOf(reviewer), ['the first start', 'after engineer 1 r1']);
});

test('the tasks of a split are known as such, and the one after them is not', () => {
  const planOfFour = [1, 2, 3, 4].map((n) => planned(n, 'Haiku'));
  const { events } = follow(twoTasks);
  const [design, plan] = events;
  const worker = { role: 'engineer', task: 2, round: 1 } as const;
  const soFar: RoundSoFar = { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Opus', reason: 'x' };
  const beforeSplit = [design, plan, ...events.slice(2, 4)];
  const full: CardEvent = { kind: 'memory-full', worker, soFar, tip: 'b', tokens: null, next: 'split' };
  const techLead = nextStep({ plan: planWith(twoTasks), events: [...beforeSplit, full] });
  assert.ok(techLead.kind === 'run');
  const split: CardEvent = {
    kind: 'answered',
    ...accepted(techLead, { fields: { answer: ANSWER, plan: 'plan.md', 'split-into': '2' } }),
  };
  const { roleSteps } = follow(planOfFour, {}, [...beforeSplit, full, split]);
  assert.deepEqual(roleSteps.map((step) => [nameOf(step), step.isFromSplit]).slice(0, 7), [
    ['engineer 2 r1', true],
    ['reviewer 2 r1', true],
    ['engineer 3 r1', true],
    ['reviewer 3 r1', true],
    ['engineer 4 r1', false],
    ['reviewer 4 r1', false],
    ['tech-writer card r1', false],
  ]);
});

test('a round with nothing to fix is not part of the fix that is reviewed later', () => {
  const walk = follow(twoTasks, {
    rounds: { 'engineer card r1': NOTHING_TO_FIX },
    landings: [CI_FAILED, CI_FAILED],
  });
  assert.deepEqual(rangeOf(stepNamed('reviewer card r1', walk)), ['before engineer card r2', 'after engineer card r2']);
});

const TO_THE_ENGINEER = { to: 'engineer', about: { role: null, task: 'card', round: 1 } };
for (const [what, script, note] of [
  [
    "the Tech writer's blocking findings",
    { rounds: { 'tech-writer card r1': found(blockingFinding('W1'), minorFinding('W2')) } },
    { from: 'tech-writer', reason: 'docs-blocking', findings: [blockingFinding('W1')] },
  ],
  [
    'what failed in the product at QA, and not the docs',
    QA_FAILED_BOTH,
    { from: 'qa', reason: 'qa-failed', level: 1, failures: ['C2 fail — a comma splits a field'], findings: [] },
  ],
  [
    "the Check's blocking findings",
    { rounds: { 'check card r1': found(blockingFinding('K1'), minorFinding('K2')) } },
    { from: 'check', reason: 'check-blocking', findings: [blockingFinding('K1')] },
  ],
  [
    'what failed at landing',
    { landings: [GATE_FAILED] },
    { from: 'watcher', reason: 'land-failed', detail: 'pnpm test failed' },
  ],
  [
    'the checks of red CI and a log',
    { landings: [CI_FAILED] },
    { from: 'watcher', reason: 'ci-failed', checks: ['CI / test', 'ci/ext'], log: 'no space left' },
  ],
  ['the files in conflict', { landings: [CONFLICT] }, { from: 'watcher', reason: 'conflict', files: ['lib/a.ts'] }],
] satisfies [string, Script, object][]) {
  test(`the Engineer's note for the whole card has ${what}`, () => {
    assert.deepEqual(stepNamed('engineer card r1', follow(twoTasks, script)).note, { ...TO_THE_ENGINEER, ...note });
  });
}

for (const [role, id, reason] of [
  ['tech-writer', 'W', 'docs-blocking'],
  ['check', 'K', 'check-blocking'],
] as const) {
  test(`the ${role} gets all its own findings back, minor ones too`, () => {
    const findings = [blockingFinding(`${id}1`), minorFinding(`${id}2`)];
    const walk = follow(twoTasks, { rounds: { [`${role} card r1`]: found(...findings) } });
    assert.deepEqual(stepNamed(`${role} card r2`, walk).note, {
      from: role,
      to: role,
      about: { role: null, task: 'card', round: 2 },
      reason,
      findings,
    });
  });
}

// The examples of a role's report before and after a fix, each read with the note that temper gave.
for (const [role, task, before, after, landings] of [
  ['reviewer', 1, 0, 1, []],
  ['tech-writer', 'card', 0, 2, []],
  // This first example is clean, so a failed landing is what brings the Check back.
  ['check', 'card', 0, 1, [GATE_FAILED]],
] satisfies [Role, TaskRef, number, number, LandingFailure[]][]) {
  test(`the note of the ${role} lists what its first report found, and its next report answers that`, () => {
    const examples = [before, after].map((index) => ROLE_SPECS[role].examples[index]);
    const [first, next] = examples;
    const report = readHandoff(handoffName({ role, task, round: 1, sessionId: 's1' }), first.text, first.facts);
    assert.ok('kind' in report && report.kind === 'done', JSON.stringify(report));
    const walk = follow(twoTasks, { rounds: { [`${role} ${task} r1`]: report }, landings });
    const { note } = stepNamed(`${role} ${task} r2`, walk);
    const answered = { ...next.facts, note };
    const reply = readHandoff(handoffName({ role, task, round: 2, sessionId: 's2' }), next.text, answered);
    assert.ok('kind' in reply, JSON.stringify(reply));
    assert.deepEqual(
      findingIdsOf(note),
      report.findings.map(({ id }) => id),
    );
  });
}

test('a Check that found only minor things gets them back after a failed landing', () => {
  const walk = follow(twoTasks, { rounds: { 'check card r1': found(minorFinding('K1')) }, landings: [GATE_FAILED] });
  const { note } = stepNamed('check card r2', walk);
  assert.deepEqual(note !== null && 'findings' in note && note.findings, [minorFinding('K1')]);
});

test('the Tech writer gets only what failed in the docs at QA', () => {
  assert.deepEqual(stepNamed('tech-writer card r2', follow(twoTasks, QA_FAILED_BOTH)).note, {
    from: 'qa',
    to: 'tech-writer',
    about: { role: null, task: 'card', round: 2 },
    reason: 'qa-failed',
    level: 1,
    failures: ['docs: fail — the README on the flag'],
    findings: [],
  });
});

const DOCS_FAILED_AFTER_MINOR_FINDING: Record<string, Outcome> = {
  'tech-writer card r1': found(minorFinding('W1')),
  'qa card r1': testedAs('fail', 'fail'),
};

test('the Tech writer gets its own findings back beside what failed in the docs, and the Engineer does not', () => {
  const walk = follow(twoTasks, { rounds: DOCS_FAILED_AFTER_MINOR_FINDING });
  assert.deepEqual(findingIdsOf(stepNamed('tech-writer card r2', walk).note), ['W1']);
  assert.deepEqual(findingIdsOf(stepNamed('engineer card r1', walk).note), []);
});

for (const [what, answer, findings, shown] of [
  [
    'still open is in the review record once',
    'W1 still — it is old',
    '- minor: W1 it is old',
    ['- The Tech writer (the whole card, round 2): minor: W1 it is old'],
  ],
  ['fixed is not in the review record', 'W1 fixed', '- none', []],
] satisfies [string, string, string, string[]][]) {
  test(`a finding of the Tech writer that is ${what} after the docs failed QA`, () => {
    const { note } = stepNamed('tech-writer card r2', follow(twoTasks, { rounds: DOCS_FAILED_AFTER_MINOR_FINDING }));
    const start = startLines('tech-writer', { about: 'the whole card, round 2' });
    const lines = [...start, 'docs: none — they are right', 'previous:', `- ${answer}`, 'findings:', findings, 'done'];
    const name = handoffName({ role: 'tech-writer', task: 'card', round: 2, sessionId: 's2' });
    const report = readHandoff(name, lines.join('\n'), { ...STORY_FACTS, changedFiles: [], committedFiles: [], note });
    assert.ok('kind' in report && report.kind === 'done', JSON.stringify(report));
    const rounds = { ...DOCS_FAILED_AFTER_MINOR_FINDING, 'tech-writer card r2': report };
    const record = reviewRecord({ plan: planWith(twoTasks), events: follow(twoTasks, { rounds }).events }).split('\n');
    assert.deepEqual(
      record.filter((line) => line.includes('W1')),
      shown,
    );
  });
}

test('QA gets the level to test at in every round', () => {
  const walk = follow(twoTasks, QA_FAILED_BOTH);
  for (const round of [1, 2]) {
    assert.deepEqual(stepNamed(`qa card r${round}`, walk).note, {
      from: 'watcher',
      to: 'qa',
      about: { role: null, task: 'card', round },
      reason: 'qa-level',
      level: 1,
    });
  }
});

test('a first round has no note, except for QA', () => {
  const withNote = follow(twoTasks).roleSteps.filter(({ note }) => note !== null);
  assert.deepEqual(withNote.map(nameOf), ['qa card r1']);
});

test('each round of a task is one model stronger, and so is its Reviewer', () => {
  const blocked = found(blockingFinding('R1'));
  const walk = follow([planned(1, 'Haiku')], { rounds: { 'reviewer 1 r1': blocked, 'reviewer 1 r2': blocked } });
  assert.deepEqual(modelsOf('engineer', walk), ['Haiku', 'Sonnet', 'Opus']);
  assert.deepEqual(modelsOf('reviewer', walk), ['Sonnet', 'Opus', 'Opus']);
});

for (const [models, first, second] of [
  [['Haiku', 'Sonnet'], 'Opus', 'Opus'],
  [['Haiku', 'Haiku'], 'Sonnet', 'Opus'],
] satisfies [Model[], Model, Model][]) {
  test(`a card fix with tasks on ${models.join(' and ')} starts on ${first}`, () => {
    const plan = models.map((model, index) => planned(index + 1, model));
    const walk = follow(plan, {
      rounds: { 'check card r1': found(blockingFinding('K1')), 'reviewer card r1': found(blockingFinding('R1')) },
    });
    assert.equal(stepNamed('engineer card r1', walk).model, first);
    assert.equal(stepNamed('engineer card r2', walk).model, second);
  });
}

test('rounds are counted for each role and task over the whole card', () => {
  const walk = follow(twoTasks, {
    rounds: {
      'reviewer 1 r1': found(blockingFinding('R1')),
      'tech-writer card r1': found(blockingFinding('W1')),
      'check card r1': found(blockingFinding('K1')),
    },
  });
  assert.deepEqual(
    walk.order.filter((name) => /^(engineer|reviewer) /.test(name)),
    [
      'engineer 1 r1',
      'reviewer 1 r1',
      'engineer 1 r2',
      'reviewer 1 r2',
      'engineer 2 r1',
      'reviewer 2 r1',
      'engineer card r1',
      'reviewer card r1',
      'engineer card r2',
      'reviewer card r2',
    ],
  );
});

test("the Engineer's reason is the plan's, and then the step up", () => {
  const blocked = found(blockingFinding('R1'));
  const walk = follow(twoTasks, {
    rounds: {
      'reviewer 1 r1': blocked,
      'reviewer 2 r1': blocked,
      'check card r1': found(blockingFinding('K1')),
      'reviewer card r1': blocked,
    },
  });
  assert.deepEqual(
    walk.roleSteps.flatMap(({ role, reason }) => (role === 'engineer' ? [reason] : [])),
    [
      'why task 1 gets Haiku',
      'one step stronger than the Engineer of round 1, who was on Haiku',
      'why task 2 gets Opus',
      'the Engineer of round 1 was on Opus, and no model is stronger',
      'the strongest Engineer in the plan was on Opus, and no model is stronger',
      'the Engineer of round 1 was on Opus, and no model is stronger',
    ],
  );
});

test("the Reviewer's reason compares its model with the Engineer's", () => {
  const reasons = follow(twoTasks).roleSteps.flatMap(({ role, reason }) => (role === 'reviewer' ? [reason] : []));
  assert.deepEqual(reasons, [
    'one step stronger than the Engineer, who was on Haiku',
    'the Engineer was on Opus, and no model is stronger',
  ]);
});

test('what follows a step when it passes is known before the step is done', () => {
  const { order, events } = follow(twoTasks);
  const during = (name: string): Progress => ({
    plan: planWith(twoTasks),
    events: events.slice(0, order.indexOf(name)),
  });
  const nameAfter = (progress: Progress) => {
    const after = turnAfter(progress, nextStep(progress));
    return after === null ? null : nameOf(after);
  };
  assert.equal(nameAfter(NOTHING_DONE), 'tech-lead card r1');
  assert.equal(nameAfter(during('reviewer 1 r1')), 'engineer 2 r1');
  assert.equal(nameAfter(during('merge-base')), 'qa card r1');
  assert.equal(nameAfter(during('clear-scratch')), 'check card r1');
  assert.equal(nameAfter(during('land')), null);
});

test('what follows the Tech lead is not known before there is a plan', () => {
  const progress = { plan: null, events: follow(twoTasks).events.slice(0, 1) };
  assert.equal(turnAfter(progress, nextStep(progress)), null);
});

test('after a fix comes its review, and then the judge that asked for it', () => {
  const script = { rounds: { 'tech-writer card r1': found(blockingFinding('W1')) } };
  const { order, events } = follow(twoTasks, script);
  const progress = { plan: planWith(twoTasks), events: events.slice(0, order.indexOf('reviewer card r1')) };
  const after = turnAfter(progress, nextStep(progress));
  assert.equal(after !== null && nameOf(after), 'tech-writer card r2');
});

test('a finished Tech lead with no plan is a mistake in temper', () => {
  const events = follow(oneTask).events.slice(0, 2);
  assert.throws(() => nextStep({ plan: null, events }), {
    message: 'the Tech lead has finished, but there is no plan',
  });
});

test('nothing follows a pull request that is ready to merge', () => {
  const { events } = follow(oneTask);
  assert.throws(() => nextStep({ plan: planWith(oneTask), events }), {
    message: 'the pull request is ready to merge, so there is no next step',
  });
});

test('a QA that failed without naming a failure is a mistake in temper', () => {
  const rounds = { 'qa card r1': { fields: { result: 'fail' } } };
  assert.throws(() => follow(oneTask, { rounds }), {
    message: 'QA failed, but its report names nothing that failed',
  });
});

for (const [what, script, work] of [
  ['a first build', { rounds: { 'engineer 1 r1': NOTHING_TO_FIX } }, 'task 1'],
  [
    'a blocking Check',
    { rounds: { 'check card r1': found(blockingFinding('K1')), 'engineer card r1': NOTHING_TO_FIX } },
    'the whole card',
  ],
  ['a failed gate', { rounds: { 'engineer card r1': NOTHING_TO_FIX }, landings: [GATE_FAILED] }, 'the whole card'],
] satisfies [string, Script, string][]) {
  test(`nothing to fix is a mistake in temper after ${what}`, () => {
    assert.throws(() => follow(oneTask, script), {
      message: `the Engineer had nothing to fix on ${work}, but only red CI or a new card may need no fix`,
    });
  });
}

const SAME_FINDING_TWICE: Script = {
  rounds: { 'reviewer 1 r1': found(blockingFinding('R1'), minorFinding('R2')), 'reviewer 1 r2': STILL_R1 },
};
const WHY_R1 = 'the Reviewer has blocked 2 times in a row on task 1, with R1 still open';

test('the same finding still open after a fix: the Tech lead decides, and then the Engineer and the Reviewer go on', () => {
  const walk = follow(oneTask, SAME_FINDING_TWICE);
  assert.deepEqual(orderAfter('reviewer 1 r2', walk).slice(0, 4), [
    'tech-lead card r2',
    'engineer 1 r3',
    'reviewer 1 r3',
    'tech-writer card r1',
  ]);
  const { model, reason, note, decision } = stepNamed('tech-lead card r2', walk);
  assert.deepEqual([model, reason], ['Opus', 'a fix did not help, so someone senior decides']);
  assert.equal(decision, null);
  assert.deepEqual(note, {
    from: 'watcher',
    to: 'tech-lead',
    about: { role: 'engineer', task: 1, round: 3 },
    reason: 'decision-needed',
    mayMakeCard: false,
    why: WHY_R1,
    open: ['blocking: R1 lib/a.ts:3 R1 is wrong'],
  });
});

test('the Engineer after a decision keeps its own note, with the decision on top in its file', () => {
  const { note, decision } = stepNamed('engineer 1 r3', follow(oneTask, SAME_FINDING_TWICE));
  assert.deepEqual(decision, {
    reason: 'decision',
    newCard: null,
    from: 'tech-lead',
    to: 'engineer',
    about: { role: 'engineer', task: 1, round: 3 },
    why: WHY_R1,
    answer: ANSWER,
  });
  assert.equal(
    noteFileText(note, [decision]),
    [
      'Decided:',
      'from: tech-lead',
      'to: engineer',
      'about: engineer, task 1, round 3',
      `why: ${WHY_R1}`,
      `answer: ${ANSWER}`,
      '',
      'Review blocking on task 1, round 2:',
      'from: reviewer',
      'to: engineer',
      'about: task 1, round 3',
      'findings:',
      '- blocking: R1 lib/a.ts:3 R1 is wrong',
    ].join('\n'),
  );
});

test('a decision that changes the model of the task being fixed counts for its next Engineer', () => {
  const newPlans = { 'tech-lead card r2': [planned(1, 'Opus')] };
  const walk = follow([planned(1, 'Haiku')], { ...SAME_FINDING_TWICE, newPlans });
  assert.deepEqual(modelsOf('engineer', walk), ['Haiku', 'Sonnet', 'Opus']);
  assert.match(stepNamed('engineer 1 r3', walk).reason, /^the Engineer of round 2 was on Opus/);
});

const FROM_THE_DECIDED_FIX_TO_LANDING = [
  'engineer card r2',
  'reviewer card r2',
  'merge-base',
  'qa card r3',
  'clear-scratch',
  'check card r3',
  'land',
];
const WITH_ADDED_TASK = { 'tech-lead card r2': twoTasks };

for (const [what, script] of [
  [
    'the Check blocked twice',
    { rounds: { 'check card r1': asksFor('tech-lead', 'K1'), 'check card r2': asksFor('tech-lead', 'K2') } },
  ],
  ['landing failed twice', { landings: [GATE_FAILED, CONFLICT] }],
] satisfies [string, Script][]) {
  test(`a task that a decision adds after ${what} is built and reviewed, and then the fixer gets its round`, () => {
    const walk = follow(oneTask, { ...script, newPlans: WITH_ADDED_TASK });
    assert.deepEqual(orderAfter('tech-lead card r2', walk), [
      'engineer 2 r1',
      'reviewer 2 r1',
      ...FROM_THE_DECIDED_FIX_TO_LANDING,
    ]);
    const added = stepNamed('engineer 2 r1', walk);
    assert.deepEqual([added.note, added.decision, added.model], [null, null, 'Opus']);
    const { note, decision } = stepNamed('engineer card r2', walk);
    assert.deepEqual(decision?.about, { role: 'engineer', task: 'card', round: 2 });
    assert.equal(decision.answer, ANSWER);
    assert.deepEqual(note?.about, { role: null, task: 'card', round: 2 });
  });
}

test('an added task has fix rounds of its own, and the decision still reaches the fix it was made for', () => {
  const walk = follow(oneTask, {
    rounds: {
      'check card r1': asksFor('tech-lead', 'K1'),
      'check card r2': asksFor('tech-lead', 'K2'),
      'reviewer 2 r1': found(blockingFinding('R1')),
      'reviewer 2 r2': STILL_R1,
    },
    newPlans: WITH_ADDED_TASK,
  });
  assert.deepEqual(orderAfter('tech-lead card r2', walk), [
    'engineer 2 r1',
    'reviewer 2 r1',
    'engineer 2 r2',
    'reviewer 2 r2',
    'tech-lead card r3',
    'engineer 2 r3',
    'reviewer 2 r3',
    ...FROM_THE_DECIDED_FIX_TO_LANDING,
  ]);
  assert.match(stepNamed('engineer 2 r3', walk).decision?.why ?? '', /^the Reviewer has blocked 2 times/);
  assert.match(stepNamed('engineer card r2', walk).decision?.why ?? '', /^the Check has blocked 2 times/);
});

test('a fix without a decision before it has none', () => {
  const walk = follow(oneTask, SAME_FINDING_TWICE);
  const decided = walk.roleSteps.filter(({ decision }) => decision !== null);
  assert.deepEqual(decided.map(nameOf), ['engineer 1 r3']);
});

const CHECK_BLOCKS_TWICE = { 'check card r1': asksFor('tech-lead', 'K1'), 'check card r2': asksFor('architect', 'K2') };

test('the role that the last Check names decides, and that is not the design of the card', () => {
  const walk = follow(oneTask, { rounds: CHECK_BLOCKS_TWICE });
  assert.deepEqual(orderAfter('check card r2', walk), [
    'architect card r2',
    'engineer card r2',
    'reviewer card r2',
    'merge-base',
    'qa card r3',
    'clear-scratch',
    'check card r3',
    'land',
  ]);
  const { model, note } = stepNamed('architect card r2', walk);
  assert.equal(model, 'Opus');
  assert.equal(
    note?.reason === 'decision-needed' && note.why,
    'the Check has blocked 2 times in a row on the whole card',
  );
});

test("a review that blocks the decided fix is fixed without the decision, which was the Check's", () => {
  const rounds = { ...CHECK_BLOCKS_TWICE, 'reviewer card r2': found(blockingFinding('R1')) };
  const walk = follow(oneTask, { rounds });
  assert.deepEqual(orderAfter('reviewer card r2', walk).slice(0, 2), ['engineer card r3', 'reviewer card r3']);
  assert.equal(stepNamed('engineer card r2', walk).decision?.from, 'architect');
  assert.equal(stepNamed('engineer card r3', walk).decision, null);
});

test('the decision after QA failed the product and the docs goes to the Engineer and the Tech writer', () => {
  const rounds = { 'qa card r1': testedAs('fail', 'fail'), 'qa card r2': testedAs('fail', 'fail') };
  const walk = follow(oneTask, { rounds });
  assert.deepEqual(orderAfter('qa card r2', walk).slice(0, 4), [
    'tech-lead card r2',
    'engineer card r2',
    'reviewer card r2',
    'tech-writer card r3',
  ]);
  const { note } = stepNamed('tech-lead card r2', walk);
  assert.deepEqual(note?.reason === 'decision-needed' && note.open, [
    'C2 fail — a comma splits a field',
    'docs: fail — the README on the flag',
  ]);
  for (const role of ['engineer', 'tech-writer'] as const) {
    const { decision, round } = stepNamed(role === 'engineer' ? 'engineer card r2' : 'tech-writer card r3', walk);
    assert.equal(decision?.answer, ANSWER);
    assert.equal(decision.to, role);
    assert.deepEqual(decision.about, { role, task: 'card', round });
  }
});

test('docs that fail QA twice: the Tech lead decides, and the Tech writer goes on without an Engineer', () => {
  const rounds = { 'qa card r1': testedAs('pass', 'fail'), 'qa card r2': testedAs('pass', 'fail') };
  const walk = follow(oneTask, { rounds });
  assert.deepEqual(orderAfter('qa card r2', walk).slice(0, 3), [
    'tech-lead card r2',
    'tech-writer card r3',
    'merge-base',
  ]);
  assert.equal(stepNamed('tech-writer card r3', walk).decision?.answer, ANSWER);
  const { note } = stepNamed('tech-lead card r2', walk);
  assert.deepEqual(note?.about, { role: 'tech-writer', task: 'card', round: 3 });
});

test("the Tech writer's third code problem in a row goes to the Tech lead, and a fourth to the user", () => {
  const rounds = Object.fromEntries(
    [1, 2, 3, 4].map((n) => [`tech-writer card r${n}`, found(blockingFinding(`W${n}`))]),
  );
  const walk = follow(oneTask, { rounds });
  const fixAndReview = (n: number) => [`engineer card r${n}`, `reviewer card r${n}`, `tech-writer card r${n + 1}`];
  assert.deepEqual(orderAfter('tech-writer card r1', walk), [
    ...fixAndReview(1),
    ...fixAndReview(2),
    'tech-lead card r2',
    ...fixAndReview(3),
    'ask-user',
  ]);
  assert.equal(
    walk.asked?.what,
    'The Tech writer has blocked 4 times in a row on the whole card, the last time after a decision',
  );
});

for (const [who, rounds, what] of [
  [
    'QA',
    [1, 2, 3].map((n) => [`qa card r${n}`, testedAs('fail', 'pass')]),
    'QA has failed 3 times in a row on the whole card, the last time after a decision',
  ],
  [
    'the Check',
    [1, 2, 3].map((n) => [`check card r${n}`, asksFor('tech-lead', `K${n}`)]),
    'The Check has blocked 3 times in a row on the whole card, the last time after a decision',
  ],
] as const) {
  test(`the user is told that ${who} stopped the card, once the fix after a decision fails too`, () => {
    const { order, asked } = follow(oneTask, { rounds: Object.fromEntries(rounds) });
    assert.equal(order.at(-1), 'ask-user');
    assert.equal(asked?.what, what);
  });
}

for (const [what, failure, open] of [
  ['a gate', GATE_FAILED, ['landing failed: pnpm test failed']],
  ['CI', CI_FAILED, ['CI failed on commit c1: CI / test, ci/ext\nno space left']],
  ['a conflict', CONFLICT, ['conflict in lib/a.ts']],
] satisfies [string, LandingFailure, string[]][]) {
  test(`the second failed landing in a row, by ${what}, goes to the Tech lead`, () => {
    const { note } = stepNamed('tech-lead card r2', follow(oneTask, { landings: [GATE_FAILED, failure] }));
    assert.deepEqual(note?.reason === 'decision-needed' && [note.why, note.open], [
      'landing has failed 2 times in a row on the whole card',
      open,
    ]);
  });
}

test('red CI with nothing to fix lands again, and a second one still has a decision first', () => {
  const walk = follow(oneTask, {
    rounds: { 'engineer card r1': NOTHING_TO_FIX, 'engineer card r2': NOTHING_TO_FIX },
    landings: [CI_FAILED, CI_FAILED],
  });
  assert.deepEqual(orderAfter('engineer card r1', walk), [
    'clear-scratch',
    'land',
    'tech-lead card r2',
    'engineer card r2',
    'clear-scratch',
    'land',
  ]);
});

test('a finding after the decision asks the user, with each round and the decision in order', () => {
  const rounds = { ...SAME_FINDING_TWICE.rounds, 'reviewer 1 r3': found(blockingFinding('R3')) };
  const { order, asked } = follow(oneTask, { rounds });
  assert.deepEqual(order.slice(-3), ['engineer 1 r3', 'reviewer 1 r3', 'ask-user']);
  assert.deepEqual(asked, {
    kind: 'ask-user',
    what: 'The Reviewer has blocked 3 times in a row on task 1, the last time after a decision',
    tried: [
      { text: 'The Reviewer (task 1, round 1):\nblocking: R1 lib/a.ts:3 R1 is wrong', log: null },
      { text: 'The Reviewer (task 1, round 2):\nblocking: R1 lib/a.ts:3 R1 is wrong', log: null },
      { text: `The Tech lead (the whole card, round 2) decided:\n${ANSWER}`, log: null },
      { text: 'The Reviewer (task 1, round 3):\nblocking: R3 lib/a.ts:3 R3 is wrong', log: null },
    ],
    needsCode: false,
  });
});

test('a landing that fails after the decision asks the user, whatever failed before', () => {
  const { asked } = follow(oneTask, { landings: [GATE_FAILED, CI_FAILED, CONFLICT] });
  assert.deepEqual(asked?.tried, [
    { text: 'landing failed: pnpm test failed', log: null },
    { text: 'CI failed on commit c1: CI / test, ci/ext', log: 'no space left' },
    { text: `The Tech lead (the whole card, round 2) decided:\n${ANSWER}`, log: null },
    { text: 'conflict in lib/a.ts', log: null },
  ]);
});

test('what follows a decision is the fix, and nothing follows a question to the user', () => {
  const twice = follow(oneTask, SAME_FINDING_TWICE);
  const deciding = { plan: planWith(oneTask), events: twice.events.slice(0, twice.order.indexOf('tech-lead card r2')) };
  const after = turnAfter(deciding, nextStep(deciding));
  assert.equal(after !== null && nameOf(after), 'engineer 1 r3');
  const { events } = follow(oneTask, { landings: [GATE_FAILED, GATE_FAILED, GATE_FAILED] });
  const asking = { plan: planWith(oneTask), events };
  assert.equal(turnAfter(asking, nextStep(asking)), null);
});

const OFF_PLAN = { 'reviewer 1 r1': found(blockingFinding('R1')), 'engineer 1 r2': NEEDS_README };
const WHY_OFF_PLAN = 'the Engineer (task 1) needs a file outside the design';

test('a fix that needs a file outside the design goes to the Architect as a decision, and then the Engineer goes on', () => {
  const walk = follow(oneTask, { rounds: OFF_PLAN });
  assert.deepEqual(orderAfter('reviewer 1 r1', walk).slice(0, 5), [
    'engineer 1 r2',
    'architect card r2',
    'engineer 1 r3',
    'reviewer 1 r2',
    'tech-writer card r1',
  ]);
  assert.equal(walk.order.at(-1), 'land');
  const { reason, note } = stepNamed('architect card r2', walk);
  assert.equal(reason, 'the fix needs a file outside the design, so the Architect decides');
  assert.deepEqual(note, {
    from: 'watcher',
    to: 'architect',
    about: { role: 'engineer', task: 1, round: 3 },
    reason: 'decision-needed',
    mayMakeCard: true,
    why: WHY_OFF_PLAN,
    open: ['outside the design: README.md — the merge dropped a line of main', 'blocking: R1 lib/a.ts:3 R1 is wrong'],
  });
  const decided = stepNamed('engineer 1 r3', walk);
  assert.deepEqual(findingIdsOf(decided.note), ['R1']);
  assert.deepEqual([decided.decision?.from, decided.decision?.why], ['architect', WHY_OFF_PLAN]);
});

test('a round that only sent a file up is not part of what is reviewed', () => {
  const reviewed = rangeOf(stepNamed('reviewer 1 r2', follow(oneTask, { rounds: OFF_PLAN })));
  assert.deepEqual(reviewed, ['before engineer 1 r1', 'after engineer 1 r3']);
});

for (const [what, script, sentUp] of [
  [
    'a failed QA',
    { rounds: { 'qa card r1': testedAs('fail', 'pass'), 'engineer card r1': NEEDS_README } },
    'engineer card r1',
  ],
  ['a failed landing', { rounds: { 'engineer card r1': NEEDS_README }, landings: [GATE_FAILED] }, 'engineer card r1'],
] satisfies [string, Script, string][]) {
  test(`a file outside the design after ${what} goes to the Architect too, who cannot make a card of it`, () => {
    const walk = follow(oneTask, script);
    const after = orderAfter(sentUp, walk);
    assert.deepEqual(after.slice(0, 3), ['architect card r2', 'engineer card r2', 'reviewer card r1']);
    const { note } = stepNamed('architect card r2', walk);
    assert.equal(note?.reason === 'decision-needed' && note.mayMakeCard, false);
  });
}

test('a file sent up again right after the decision asks the user, with what was tried', () => {
  const { order, asked } = follow(oneTask, { rounds: { ...OFF_PLAN, 'engineer 1 r3': NEEDS_README } });
  assert.deepEqual(order.slice(-3), ['architect card r2', 'engineer 1 r3', 'ask-user']);
  assert.deepEqual(asked, {
    kind: 'ask-user',
    what: 'The Engineer (task 1) needs a file outside the design, again after a decision',
    tried: [
      { text: 'The Reviewer (task 1, round 1):\nblocking: R1 lib/a.ts:3 R1 is wrong', log: null },
      { text: `The Architect (the whole card, round 2) decided:\n${ANSWER}`, log: null },
      {
        text: 'The Engineer (task 1, round 3):\noutside the design: README.md — the merge dropped a line of main',
        log: null,
      },
    ],
    needsCode: false,
  });
});

test('a fix that fails after the decision about a file asks the user', () => {
  const { order } = follow(oneTask, { rounds: { ...OFF_PLAN, 'reviewer 1 r2': STILL_R1 } });
  assert.deepEqual(order.slice(-3), ['engineer 1 r3', 'reviewer 1 r2', 'ask-user']);
});

test('the Architect is still asked about a file after the Tech lead has decided', () => {
  const walk = follow(oneTask, { rounds: { ...SAME_FINDING_TWICE.rounds, 'engineer 1 r3': NEEDS_README } });
  assert.deepEqual(orderAfter('tech-lead card r2', walk).slice(0, 4), [
    'engineer 1 r3',
    'architect card r2',
    'engineer 1 r4',
    'reviewer 1 r3',
  ]);
  assert.equal(stepNamed('engineer 1 r4', walk).decision?.from, 'architect');
});

for (const [judge, task, id, sentUp, nothingLeft, looksAgain] of [
  ['reviewer', 1, 'R', 'engineer 1 r2', 'engineer 1 r3', ['reviewer 1 r2', 'tech-writer card r1']],
  ['tech-writer', 'card', 'W', 'engineer card r1', 'engineer card r2', ['tech-writer card r2', 'merge-base']],
  ['check', 'card', 'K', 'engineer card r1', 'engineer card r2', ['clear-scratch', 'check card r2', 'land']],
] satisfies [Role, TaskRef, string, string, string, string[]][]) {
  const rounds = {
    [`${judge} ${task} r1`]: found(blockingFinding(`${id}1`), blockingFinding(`${id}2`)),
    [sentUp]: NEEDS_README,
    'architect card r2': MAKES_CARD,
    [nothingLeft]: NOTHING_TO_FIX,
  };

  test(`with nothing left to fix after a new card, the ${judge} looks again before the card goes on`, () => {
    const walk = follow(oneTask, { rounds });
    assert.deepEqual(orderAfter(nothingLeft, walk).slice(0, looksAgain.length), looksAgain);
    assert.equal(walk.order.at(-1), 'land');
  });

  test(`what follows each step is known when the ${judge}'s finding went to a new card`, () => {
    const { events } = follow(oneTask, { rounds });
    for (const at of events.keys()) {
      const progress = { plan: planWith(oneTask), events: events.slice(0, at) };
      assert.doesNotThrow(() => turnAfter(progress, nextStep(progress)));
    }
  });

  test(`a finding that the Engineer dropped after a new card goes to the user, as the ${judge} still has it`, () => {
    const again = { findings: [blockingFinding(`${id}2`)] };
    const { order } = follow(oneTask, { rounds: { ...rounds, [`${judge} ${task} r2`]: again } });
    assert.deepEqual(order.slice(-2), [`${judge} ${task} r2`, 'ask-user']);
  });
}

for (const [role, task, finding, first] of [
  ['reviewer', 1, 'R1', 'engineer 1 r2'],
  ['tech-writer', 'card', 'W1', 'engineer card r1'],
  ['check', 'card', 'K1', 'engineer card r1'],
] satisfies [Role, TaskRef, string, string][]) {
  test(`the ${role} that found the work of a new card is told of the decision`, () => {
    const rounds = {
      [`${role} ${task} r1`]: found(blockingFinding(finding)),
      [first]: NEEDS_README,
      'architect card r2': MAKES_CARD,
    };
    const { note, decision } = stepNamed(`${role} ${task} r2`, follow(oneTask, { rounds }));
    assert.deepEqual(findingIdsOf(note), [finding]);
    assert.deepEqual([decision?.to, decision?.newCard], [role, 'Tidy the readme — it is out of date']);
  });
}

test('a judge is not told of a decision that made no card', () => {
  assert.equal(stepNamed('reviewer 1 r2', follow(oneTask, { rounds: OFF_PLAN })).decision, null);
});

test('a file sent up for a later review does not bring the docs of an earlier QA back to the Architect', () => {
  const walk = follow(oneTask, {
    rounds: {
      ...QA_FAILED_BOTH.rounds,
      'reviewer card r1': found(blockingFinding('R1')),
      'engineer card r2': NEEDS_README,
    },
  });
  assert.deepEqual(orderAfter('engineer card r2', walk).slice(0, 5), [
    'architect card r2',
    'engineer card r3',
    'reviewer card r2',
    'tech-writer card r2',
    'merge-base',
  ]);
});

const forWriter = (id: string, file = 'README.md') => ({ id, file, what: 'explain it' });
const TASKS_WITH_C1 = [{ ...planned(1, 'Sonnet'), criteria: ['C1'] }];
const WITH_C3 = planWith(TASKS_WITH_C1, [forWriter('C3')]);
const WITH_C3_AND_C4 = planWith(TASKS_WITH_C1, [forWriter('C3'), forWriter('C4')]);
const WITH_CHANGELOG = planWith(TASKS_WITH_C1, [forWriter('C3'), forWriter('C3', 'CHANGELOG.md')]);
const CHANGES_PLAN: Outcome = { fields: { answer: ANSWER, plan: 'plan.md' } };
const PRODUCT_FAILS_TWICE = {
  'qa card r1': testedAs('fail', 'pass'),
  'qa card r2': testedAs('fail', 'pass'),
  'tech-lead card r2': CHANGES_PLAN,
};
const afterDecision = (newPlan: Plan, rounds: Script['rounds'] = {}) =>
  orderAfter(
    'reviewer card r2',
    follow(WITH_C3, {
      rounds: { ...PRODUCT_FAILS_TWICE, ...rounds },
      newPlans: { 'tech-lead card r2': newPlan },
    }),
  ).slice(0, 2);

test('only the Tech writer is given the docs criteria, and QA is next once they are answered', () => {
  const walk = follow(WITH_C3);
  assert.deepEqual(walk.order, follow(TASKS_WITH_C1).order);
  for (const step of walk.roleSteps) {
    assert.deepEqual(step.docsCriteria, step.role === 'tech-writer' ? WITH_C3.docsCriteria : [], nameOf(step));
  }
});

for (const [what, newPlan] of [
  ['another criterion', WITH_C3_AND_C4],
  ['a second file for one that they answered', WITH_CHANGELOG],
] satisfies [string, Plan][]) {
  test(`a decision that gives the Tech writer ${what} runs them again before QA`, () => {
    assert.deepEqual(afterDecision(newPlan), ['tech-writer card r2', 'merge-base']);
  });
}

for (const [what, newPlan, answer] of [
  ['gives the Tech writer nothing new', WITH_C3, 'C3 — README.md — it is there'],
  ['gives them the file that they wrote with ./', WITH_C3, 'C3 — ./README.md — it is there'],
  [
    'leaves them no criterion',
    planWith([{ ...TASKS_WITH_C1[0], criteria: ['C1', 'C3'] }]),
    'C3 — README.md — it is there',
  ],
] satisfies [string, Plan, string][]) {
  test(`a decision that ${what} goes on to QA`, () => {
    const rounds = { 'tech-writer card r1': { fields: { criteria: [answer] } } };
    assert.deepEqual(afterDecision(newPlan, rounds), ['merge-base', 'qa card r3']);
  });
}

test('after a new plan, a Tech writer who answered in another doc than the plan names runs once more, and only once', () => {
  const inOtherDoc: Outcome = { fields: { criteria: ['C3 — docs/export.md — it is there'] } };
  const rounds = { ...PRODUCT_FAILS_TWICE, 'tech-writer card r1': inOtherDoc, 'tech-writer card r2': inOtherDoc };
  const { order } = follow(WITH_C3, { rounds, newPlans: { 'tech-lead card r2': WITH_C3 } });
  assert.deepEqual(
    order.filter((name) => name.startsWith('tech-writer')),
    ['tech-writer card r1', 'tech-writer card r2'],
  );
  assert.ok(order.indexOf('tech-writer card r2') > order.indexOf('tech-lead card r2'));
  assert.equal(order.at(-1), 'land');
});

test('an answer that gives the Tech writer a second file does not put them before the role that asked', () => {
  const events = eventsBefore('check card r1', follow(WITH_C3));
  const asked = [...events, asks(roleAfter({ plan: WITH_C3, events }), 'tech-lead')];
  const techLead = roleAfter({ plan: WITH_C3, events: asked });
  const progress = { plan: WITH_CHANGELOG, events: [...asked, answers(techLead, { plan: 'plan.md' })] };
  assert.equal(nameOf(nextStep(progress)), 'clear-scratch');
});

test('a plan with more for the Tech writer never takes the reason from their note', () => {
  const newPlans = { 'tech-lead card r2': WITH_C3_AND_C4 };
  const qaFails = {
    'qa card r1': testedAs('pass', 'fail'),
    'qa card r2': testedAs('pass', 'fail'),
    'tech-lead card r2': CHANGES_PLAN,
  };
  const afterQa = follow(WITH_C3, { rounds: qaFails, newPlans });
  assert.equal(stepNamed('tech-writer card r3', afterQa).note?.reason, 'qa-failed');
  assert.deepEqual(orderAfter('tech-writer card r3', afterQa).slice(0, 2), ['merge-base', 'qa card r3']);
  const stillW1: Outcome = {
    findings: [blockingFinding('W1')],
    previous: [{ id: 'W1', status: 'still', text: 'it is wrong' }],
  };
  const blocks = {
    'tech-writer card r1': found(blockingFinding('W1')),
    'tech-writer card r2': stillW1,
    'tech-lead card r2': CHANGES_PLAN,
  };
  const afterOwn = follow(WITH_C3, { rounds: blocks, newPlans });
  assert.equal(stepNamed('tech-writer card r3', afterOwn).note?.reason, 'docs-blocking');
  assert.deepEqual(orderAfter('tech-writer card r3', afterOwn).slice(0, 2), ['merge-base', 'qa card r1']);
});

const ANSWERS_C3: Outcome = { fields: { criteria: ['C3 — README.md — it is there'] } };
for (const [what, answered, mayMakeCard] of [
  ['leaves a criterion of theirs unanswered stays', { fields: {} }, false],
  ['answers all of theirs may go', ANSWERS_C3, true],
] satisfies [string, Outcome, boolean][]) {
  test(`the work of a blocking report of the Tech writer that ${what} on the card`, () => {
    const rounds = {
      'tech-writer card r1': { ...found(blockingFinding('W1')), ...answered },
      'engineer card r1': NEEDS_README,
    };
    const { note } = stepNamed('architect card r2', follow(WITH_C3, { rounds }));
    assert.equal(note?.reason === 'decision-needed' && note.mayMakeCard, mayMakeCard);
  });
}

test('what follows a Tech writer with docs criteria is the step after them', () => {
  const progress = { plan: WITH_C3, events: eventsBefore('tech-writer card r1', follow(WITH_C3)) };
  const after = turnAfter(progress, nextStep(progress));
  assert.equal(after !== null && nameOf(after), 'merge-base');
});

const C1_FAILS = 'C1 fail — the header row is missing';
const C2_FAILS = 'C2 fail — a comma splits a field';
const DOCS_FAIL = 'docs: fail — the README on the flag';
const TASK_1 = { ...planned(1, 'Sonnet'), criteria: ['C1'] };
const TASK_2 = planned(2, 'Sonnet');
const TASK_3 = { ...planned(3, 'Sonnet'), criteria: ['C2'] };
const WRITER_HAS_C2 = planWith([TASK_1, TASK_2], [forWriter('C2')]);
const C2_IN_TASK_3 = planWith([TASK_1, TASK_2, TASK_3]);
const BOTH_CRITERIA_FAIL: Outcome = { fields: { ...testedAs('fail', 'pass').fields, criteria: [C1_FAILS, C2_FAILS] } };

function qaFailuresIn({ note }: RoleStep): readonly string[] | null {
  return note?.reason === 'qa-failed' ? note.failures : null;
}

const failsAtQa = (...outcomes: Outcome[]): Record<string, Outcome> =>
  Object.fromEntries(outcomes.map((outcome, index) => [`qa card r${index + 1}`, outcome]));

for (const [what, plan, failed, next] of [
  [
    'of the Tech writer goes to them alone',
    WRITER_HAS_C2,
    testedAs('fail', 'pass'),
    { 'tech-writer card r2': [C2_FAILS] },
  ],
  [
    'of the Tech writer goes to them, and one of a task to the Engineer',
    WRITER_HAS_C2,
    BOTH_CRITERIA_FAIL,
    { 'engineer card r1': [C1_FAILS], 'reviewer card r1': null, 'tech-writer card r2': [C2_FAILS] },
  ],
  [
    'of the Tech writer goes to them in one round with what failed in the docs',
    WRITER_HAS_C2,
    testedAs('fail', 'fail'),
    { 'tech-writer card r2': [C2_FAILS, DOCS_FAIL] },
  ],
  [
    'of a task goes to the Engineer beside one that the Tech writer owns',
    planWith([TASK_1, { ...TASK_2, criteria: ['C2'] }], [forWriter('C3')]),
    testedAs('fail', 'pass'),
    { 'engineer card r1': [C2_FAILS], 'reviewer card r1': null },
  ],
] satisfies [string, Plan, Outcome, Record<string, string[] | null>][]) {
  test(`a criterion that fails QA: one ${what}`, () => {
    const walk = follow(plan, { rounds: failsAtQa(failed) });
    assert.deepEqual(orderAfter('qa card r1', walk), [...Object.keys(next), ...QA_TO_LANDING]);
    for (const [name, failures] of Object.entries(next)) {
      assert.deepEqual(qaFailuresIn(stepNamed(name, walk)), failures, name);
    }
  });
}

test('a criterion of the Tech writer that fails QA twice: the Tech lead decides, and they go on with that', () => {
  const failed = testedAs('fail', 'pass');
  const walk = follow(WRITER_HAS_C2, { rounds: failsAtQa(failed, failed) });
  assert.deepEqual(orderAfter('qa card r2', walk).slice(0, 4), [
    'tech-lead card r2',
    'tech-writer card r3',
    'merge-base',
    'qa card r3',
  ]);
  const { note } = stepNamed('tech-lead card r2', walk);
  assert.deepEqual(note?.reason === 'decision-needed' && note.open, [C2_FAILS]);
  const fix = stepNamed('tech-writer card r3', walk);
  assert.deepEqual([fix.decision?.answer, qaFailuresIn(fix)], [ANSWER, [C2_FAILS]]);
});

const C2_MOVES_TO_TASK_3: Script = {
  rounds: {
    ...failsAtQa(testedAs('fail', 'pass'), testedAs('fail', 'pass')),
    'tech-lead card r2': CHANGES_PLAN,
  },
  newPlans: { 'tech-lead card r2': C2_IN_TASK_3 },
};

test('a failed criterion that a decision moves from the Tech writer to a new task is fixed in that task alone', () => {
  const walk = follow(WRITER_HAS_C2, C2_MOVES_TO_TASK_3);
  assert.deepEqual(orderAfter('tech-lead card r2', walk), [
    'engineer 3 r1',
    'reviewer 3 r1',
    'tech-writer card r3',
    'merge-base',
    'qa card r3',
    'clear-scratch',
    'check card r1',
    'land',
  ]);
});

const ANSWERED_BY_USER: CardEvent = { kind: 'user-answered', answer: 'Go on.', comments: ['m1'] };

test('a criterion that a decision moved to a task goes to the Engineer when it fails QA after a Tech writer round', () => {
  const failsAgain = { ...C2_MOVES_TO_TASK_3.rounds, 'qa card r3': testedAs('fail', 'pass') };
  const { asked, events } = follow(WRITER_HAS_C2, { ...C2_MOVES_TO_TASK_3, rounds: failsAgain });
  assert.ok(asked);
  const answered: CardEvent[] = [...events, ANSWERED_BY_USER];
  const next = roleAfter({ plan: C2_IN_TASK_3, events: answered });
  assert.deepEqual([nameOf(next), qaFailuresIn(next)], ['engineer card r1', [C2_FAILS]]);
});

test('the user is shown every criterion that failed QA, whoever had to fix it', () => {
  const rounds = failsAtQa(BOTH_CRITERIA_FAIL, BOTH_CRITERIA_FAIL, BOTH_CRITERIA_FAIL);
  const { asked } = follow(WRITER_HAS_C2, { rounds });
  const failures = asked?.tried.filter(({ text }) => text.startsWith('QA'));
  assert.equal(failures?.length, 3);
  for (const { text } of failures) assert.ok(text.endsWith(`:\n${C1_FAILS}\n${C2_FAILS}`), text);
});

const CHECK_BLOCKS_AND_PLAN_CHANGES: Record<string, Outcome> = {
  'check card r1': asksFor('tech-lead', 'K1'),
  'check card r2': asksFor('tech-lead', 'K2'),
  'tech-lead card r2': CHANGES_PLAN,
  'qa card r3': testedAs('fail', 'pass'),
};

test('a criterion that fails QA once its new task is built goes to the Engineer, though the Tech writer answered it', () => {
  const walk = follow(WRITER_HAS_C2, {
    rounds: CHECK_BLOCKS_AND_PLAN_CHANGES,
    newPlans: { 'tech-lead card r2': C2_IN_TASK_3 },
  });
  assert.deepEqual(orderAfter('tech-lead card r2', walk).slice(0, 2), ['engineer 3 r1', 'reviewer 3 r1']);
  assert.deepEqual(orderAfter('qa card r3', walk).slice(0, 3), ['engineer card r3', 'reviewer card r3', 'merge-base']);
  assert.deepEqual(qaFailuresIn(stepNamed('engineer card r3', walk)), [C2_FAILS]);
});

test('an old failure stays with the Tech writer when a later decision moves it, whatever plan came before it', () => {
  const rounds = {
    ...CHECK_BLOCKS_AND_PLAN_CHANGES,
    'qa card r4': testedAs('fail', 'pass'),
    'tech-lead card r3': CHANGES_PLAN,
  };
  const newPlans = { 'tech-lead card r2': WRITER_HAS_C2, 'tech-lead card r3': C2_IN_TASK_3 };
  assert.deepEqual(orderAfter('tech-lead card r3', follow(WRITER_HAS_C2, { rounds, newPlans })).slice(0, 5), [
    'engineer 3 r1',
    'reviewer 3 r1',
    'tech-writer card r3',
    'merge-base',
    'qa card r5',
  ]);
});

test('an old failure stays with the Tech writer when a task from before the split names the criterion too', () => {
  const { plan, events } = SPLIT_AFTER_DOCS;
  const tasks = [...plan.tasks, planned(3, 'Sonnet')];
  const failed = testedAs('fail', 'pass');
  const script: Script = {
    rounds: { 'qa card r3': failed, 'qa card r4': failed, 'tech-lead card r5': CHANGES_PLAN },
    newPlans: {
      'tech-lead card r4': planWith(tasks, [forWriter('C2')]),
      'tech-lead card r5': planWith([...tasks, { ...planned(4, 'Sonnet'), criteria: ['C2'] }]),
    },
  };
  assert.deepEqual(orderAfter('tech-lead card r5', follow(plan, script, events)).slice(0, 4), [
    'engineer 4 r1',
    'reviewer 4 r1',
    'tech-writer card r4',
    'merge-base',
  ]);
});
