import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BranchReports } from '../lib/team/core/decisions/branch-texts.ts';
import { builtAsIn } from '../lib/team/core/decisions/built-as.ts';
import { mustChangeDocs } from '../lib/team/core/decisions/docs-only-steps.ts';
import type {
  BuiltAsEvent,
  CardEvent,
  CommitRange,
  LandingFailure,
  RoundSoFar,
} from '../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import { piecesOf, splitToMake, withSplitMade } from '../lib/team/core/decisions/pieces.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import {
  walkOfRebased,
  walkTheChain,
  walkWithoutProgress,
  type Walk,
} from '../lib/team/core/decisions/walk-the-chain.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import type { Fields, Party, PrComment, Refusal, Role, TaskRef } from '../lib/team/core/types.ts';
import { walkOfFinished } from '../lib/team/finished-again.ts';
import { placeOfFinished } from '../lib/team/finished-cards.ts';
import type { Options } from '../lib/watch/types.ts';
import {
  A_BUG,
  accepted,
  ANSWER,
  answersComments,
  answersTo,
  blockingFinding,
  CI_FAILED,
  commented,
  CONFLICT,
  DOCS_ONLY,
  eventAfter,
  follow,
  found,
  GATE_FAILED,
  LEFT,
  nameOf,
  planned,
  ROOT_CAUSE,
  SECOND_TRY,
  STILL_R1,
  twoTasks,
  type Script,
  planWith,
} from './helpers/follow-card.ts';
import {
  assertGoesOnFrom,
  cardOnBranch,
  commitOf,
  planText,
  sessionOf,
  type CardOnBranch,
} from './helpers/going-on.ts';
import {
  BOTH_PIECES,
  FIRST_PIECE,
  followSplit,
  PLAN_OF_THREE,
  roleAfter,
  SPLIT_REST,
  TASK_1_FINISHED,
} from './helpers/split-card.ts';

const BY_A_ROLE = 'words of a role';
const ASKS = `from: x\nto: user\nabout: x\nsummary: ${BY_A_ROLE}\nquestion: ${BY_A_ROLE}?\ndone`;
const FINISHED = `from: x\nto: watcher\nabout: x\nsummary: ${BY_A_ROLE}\nanswer: ${BY_A_ROLE}\ndone`;

function eventsBefore(name: string, script: Script = {}): CardEvent[] {
  const { order, events } = follow(twoTasks, script);
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return events.slice(0, order.indexOf(name));
}

const cardWith = (events: readonly CardEvent[], plan: PlanTask[] | null = twoTasks) =>
  cardOnBranch({ plan: plan && planWith(plan), events });
const cardBefore = (name: string, script: Script = {}) => cardWith(eventsBefore(name, script));

function walked({ recorded, reports, elsewhere }: CardOnBranch, changed: Partial<BranchReports> = {}): Walk {
  const walk = walkTheChain(recorded, { ...reports, ...changed }, elsewhere);
  assert.ok(!('refused' in walk), 'refused' in walk ? walk.refused : '');
  return walk;
}

function walkedWithoutProgress(
  { reports }: CardOnBranch,
  changed: Partial<BranchReports> = {},
  start: readonly CardEvent[] = [],
): Walk {
  const walk = walkWithoutProgress({ ...reports, ...changed }, start);
  assert.ok(!('refused' in walk), 'refused' in walk ? walk.refused : '');
  return walk;
}

function nextAfter({ progress }: Walk): RoleStep {
  const step = nextStep(progress);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

// The steps from there to landing, when each passes and each expert answers.
function playedOn({ progress: { plan, events } }: Walk): string[] {
  const played = [...events];
  const order: string[] = [];
  for (;;) {
    assert.ok(order.length < 30, order.join(', '));
    const step = nextStep({ plan, events: played });
    order.push(nameOf(step));
    if (step.kind === 'land') return order;
    assert.ok(
      step.kind !== 'ask-user' && step.kind !== 'ask-question' && step.kind !== 'wait-for-sub-ticket',
      order.join(', '),
    );
    played.push(isAsked(step) ? answerOf(step) : eventAfter(step, {}, undefined));
  }
}

function isAsked(step: Step): step is RoleStep {
  return step.kind === 'run' && step.note?.reason === 'question';
}

function answerOf(expert: RoleStep, more: Fields = {}): CardEvent {
  const answer: Fields =
    expert.role === 'researcher' ? { recommendation: ANSWER, research: 'notes.md' } : { answer: ANSWER };
  return { kind: 'answered', ...accepted(expert, { fields: { ...answer, ...more } }) };
}

function withReport({ reports }: CardOnBranch, role: Role, task: TaskRef, text: string | null): Partial<BranchReports> {
  return {
    report: (name, at) => (name.role === role && name.task === task ? text : reports.report(name, at)),
  };
}

function withoutCommit({ reports }: CardOnBranch, ...gone: string[]): Partial<BranchReports> {
  const isGone = (short: string) => gone.some((name) => commitOf(name).startsWith(short));
  return { fullCommit: (short) => (isGone(short) ? null : reports.fullCommit(short)) };
}

const soFarOf = ({ model, reason }: RoleStep, startCommit: string): RoundSoFar => ({
  startCommit,
  sessions: ['s1'],
  failedTries: [],
  model,
  reason,
});

const REVIEWED = eventsBefore('engineer 2 r1');
const ON_REVIEWED = cardWith(REVIEWED);
const ENGINEER_2 = nextStep({ plan: planWith(twoTasks), events: REVIEWED }) as RoleStep;
const STOPPED = cardWith([
  ...REVIEWED,
  { kind: 'stopped', soFar: soFarOf(ENGINEER_2, 'the start') },
  { kind: 'retried' },
]);
const asks = (asker: RoleStep, to: Party): CardEvent => ({
  kind: 'asked',
  handoff: {
    kind: 'question',
    role: asker.role,
    task: asker.task,
    round: asker.round,
    sessionId: 's1',
    summary: 'Asked.',
    to,
    questions: ['Which?'],
  },
  soFar: soFarOf(asker, asker.role === 'engineer' ? 'the start' : `the start of ${nameOf(asker)}`),
  endCommit: 'the question',
});
const ASKED = cardWith([...REVIEWED, asks(ENGINEER_2, 'user')]);
const FULL = cardWith([
  ...REVIEWED,
  {
    kind: 'memory-full',
    worker: { role: 'engineer', task: 2, round: 1 },
    soFar: soFarOf(ENGINEER_2, 'the start'),
    tip: 'the saved work',
    tokens: 210_000,
    next: 'split',
  },
]);
const ASKS_ARCHITECT = asks(ENGINEER_2, 'architect');
const EXPERT = nextStep({ plan: planWith(twoTasks), events: [...REVIEWED, ASKS_ARCHITECT] }) as RoleStep;
const ANSWERED: CardEvent = { kind: 'answered', ...accepted(EXPERT, { fields: { answer: ANSWER } }) };
const DROPPED = cardWith([
  ...REVIEWED,
  {
    kind: 'piece-dropped',
    ticket: 'KAN-42',
    tasks: [2],
    undone: { from: 'after reviewer 1 r1', to: 'the work taken out' },
  },
]);
const takenOut = commitOf('the work taken out').slice(0, 12);
const start = commitOf('the start').slice(0, 12);
const savedWork = commitOf('the saved work').slice(0, 12);
const engineerEnd = commitOf('after engineer 1 r1').slice(0, 12);
const engineerStart = commitOf('before engineer 1 r1').slice(0, 12);

for (const [what, card, changed, kept, unclear] of [
  [
    'a report that is gone',
    ON_REVIEWED,
    withReport(ON_REVIEWED, 'reviewer', 1, null),
    3,
    'The Reviewer (task 1, round 1): its report is not in the branch',
  ],
  [
    "a report that can't be read",
    ON_REVIEWED,
    withReport(ON_REVIEWED, 'engineer', 1, BY_A_ROLE),
    2,
    "The Engineer (task 1, round 1): its report can't be read",
  ],
  [
    'a report that asks where the step was finished',
    ON_REVIEWED,
    withReport(ON_REVIEWED, 'engineer', 1, ASKS),
    2,
    'The Engineer (task 1, round 1): its report asks a question, so it had not finished',
  ],
  [
    'a finished report where the step asked',
    ASKED,
    withReport(ASKED, 'engineer', 2, FINISHED),
    4,
    'The Engineer (task 2, round 1): its report asks no question',
  ],
  [
    "a plan that can't be read",
    ON_REVIEWED,
    { plan: () => BY_A_ROLE },
    1,
    "The Tech lead (the whole card, round 1): its plan can't be read",
  ],
  [
    'a design that is gone',
    ON_REVIEWED,
    { design: () => null },
    0,
    'The Architect (the whole card, round 1): its design is not in the branch',
  ],
  [
    'a start commit that is gone',
    ON_REVIEWED,
    withoutCommit(ON_REVIEWED, 'before engineer 1 r1'),
    2,
    `The Engineer (task 1, round 1): its commit ${engineerStart} is not in the branch`,
  ],
  [
    'an end commit that is gone',
    ON_REVIEWED,
    withoutCommit(ON_REVIEWED, 'after engineer 1 r1'),
    2,
    `The Engineer (task 1, round 1): its commit ${engineerEnd} is not in the branch`,
  ],
  [
    'a question whose start commit is gone',
    ASKED,
    withoutCommit(ASKED, 'the start'),
    4,
    `The Engineer (task 2, round 1): its commit ${start} is not in the branch`,
  ],
  [
    'a stopped round whose start is gone',
    STOPPED,
    withoutCommit(STOPPED, 'the start'),
    4,
    `The Engineer (task 2, round 1): its commit ${start} is not in the branch`,
  ],
  [
    'a full memory whose start is gone',
    FULL,
    withoutCommit(FULL, 'the start'),
    4,
    `The Engineer (task 2, round 1): its commit ${start} is not in the branch`,
  ],
  [
    'a full memory whose saved work is gone',
    FULL,
    withoutCommit(FULL, 'the saved work'),
    4,
    `The Engineer (task 2, round 1): its commit ${savedWork} is not in the branch`,
  ],
  [
    'a dropped piece whose undo is gone',
    DROPPED,
    withoutCommit(DROPPED, 'the work taken out'),
    4,
    `What was taken out of KAN-42: its commit ${takenOut} is not in the branch`,
  ],
] satisfies [string, CardOnBranch, Partial<BranchReports>, number, string][]) {
  test(`the walk stops at the first step that is not proven: ${what}`, () => {
    const walk = walked(card, changed);
    assert.equal(walk.unclear, unclear);
    assert.deepEqual(walk.progress.events, card.progress.events.slice(0, kept));
    assert.equal(walk.checked.length, kept);
  });
}

test('a full memory is proven up to the work that was saved then', () => {
  const { unclear, provenUpTo } = walked(FULL);
  assert.deepEqual([unclear, provenUpTo], [null, commitOf('the saved work')]);
});

test('a dropped piece is proven up to the commit that took its work out', () => {
  const { unclear, provenUpTo, progress } = walked(DROPPED);
  assert.deepEqual([unclear, provenUpTo], [null, commitOf('the work taken out')]);
  assert.deepEqual(progress.events, DROPPED.progress.events);
});

test('each step that is proven has a line of its own, and no text of a role', () => {
  const { checked, unclear, provenUpTo } = walked(ON_REVIEWED);
  assert.equal(unclear, null);
  assert.equal(provenUpTo, commitOf('after reviewer 1 r1'));
  assert.deepEqual(checked, [
    'The Architect (the whole card, round 1): its report and its commits are in the branch',
    'The Tech lead (the whole card, round 1): its report and its commits are in the branch',
    'The Engineer (task 1, round 1): its report and its commits are in the branch',
    'The Reviewer (task 1, round 1): its report and its commits are in the branch',
  ]);
});

const LAND_FAILS: Script = { landings: [CI_FAILED] };

test('what needs no proof: the commit of a CI failure is gone', () => {
  const card = cardBefore('engineer card r1', LAND_FAILS);
  assert.ok(CI_FAILED.reason === 'ci-failed');
  const walk = walked(card, withoutCommit(card, CI_FAILED.commit));
  assert.equal(walk.unclear, null);
  assert.equal(walk.provenUpTo, commitOf('after check card r1'));
  const { note } = nextAfter(walk);
  assert.ok(note?.reason === 'ci-failed');
  assert.deepEqual(note.checks, ['CI / test', 'ci/ext']);
  assert.match(note.log, /run the failed checks yourself/);
});

const OTHERS: CardEvent[] = [
  { kind: 'stopped', soFar: null },
  { kind: 'retried' },
  { kind: 'others-committed', from: 'theirs 1', to: 'theirs 2' },
];
for (const [gone, from, to] of [
  [['theirs 1'], 'after reviewer 1 r1', 'theirs 2'],
  [['theirs 2'], 'theirs 1', 'theirs 1'],
  [['theirs 1', 'theirs 2'], 'after reviewer 1 r1', 'after reviewer 1 r1'],
] as [string[], string, string][]) {
  test(`what needs no proof: the last proven commit takes the place of ${gone.join(' and ')} of others`, () => {
    const card = cardWith([...REVIEWED, ...OTHERS]);
    const { progress, unclear, provenUpTo } = walked(card, withoutCommit(card, ...gone));
    assert.equal(unclear, null);
    assert.deepEqual(progress.events.at(-1), { kind: 'others-committed', from: commitOf(from), to: commitOf(to) });
    assert.equal(provenUpTo, commitOf(to));
  });
}

const BROUGHT = { from: 'before the merge', to: 'after the merge' };
for (const [what, gone, intoRound, provenUpTo] of [
  ['is kept', [], { from: commitOf(BROUGHT.from), to: commitOf(BROUGHT.to) }, BROUGHT.to],
  ['is left out when a commit of it is gone', [BROUGHT.to], undefined, 'after reviewer 1 r1'],
] as [string, string[], CommitRange | undefined, string][]) {
  test(`what needs no proof: what main brought into a round ${what}`, () => {
    const card = cardWith([...REVIEWED, { kind: 'base-merged', intoRound: BROUGHT }]);
    const walk = walked(card, withoutCommit(card, ...gone));
    assert.equal(walk.unclear, null);
    const merged = intoRound === undefined ? { kind: 'base-merged' } : { kind: 'base-merged', intoRound };
    assert.deepEqual(walk.progress.events.at(-1), merged);
    assert.equal(walk.provenUpTo, commitOf(provenUpTo));
  });
}

const comment = (n: number): PrComment => ({ id: `line-${n}`, author: 'ana', text: `change ${n}`, place: null });

test('what needs no proof: a deleted pull request comment keeps its place, and the others their numbers', () => {
  const card = cardWith([...follow(twoTasks).events, commented(comment(1), comment(2), comment(3))]);
  const prComments = new Map([1, 3].map((n) => [`line-${n}`, comment(n)]));
  const walk = walked({ ...card, elsewhere: { ...card.elsewhere, prComments } });
  assert.equal(walk.unclear, null);
  const { note } = nextAfter(walk);
  assert.ok(note?.reason === 'changes-requested');
  assert.deepEqual(
    note.comments.map(({ n, text }) => [n, text]),
    [
      [1, 'change 1'],
      [2, 'this comment was deleted'],
      [3, 'change 3'],
    ],
  );
});

for (const [what, answers, word] of [
  [
    'both are there',
    { m1: 'Yes.', m2: 'No.' },
    { kind: 'user-answered', answer: 'Yes.\n\nNo.', comments: ['m1', 'm2'] },
  ],
  ['one is deleted', { m2: 'No.' }, { kind: 'user-answered', answer: 'No.', comments: ['m2'] }],
  ['all are deleted', {}, { kind: 'retried' }],
] satisfies [string, Record<string, string>, CardEvent][]) {
  test(`what needs no proof: of two answers of the user ${what}`, () => {
    const recorded = { ...ON_REVIEWED.recorded, events: [...ON_REVIEWED.recorded.events] };
    recorded.events.push({ kind: 'stopped', soFar: null }, { kind: 'user-answered', comments: ['m1', 'm2'] });
    const elsewhere = { answers: new Map(Object.entries(answers)), prComments: new Map() };
    const { progress, unclear } = walked({ ...ON_REVIEWED, recorded, elsewhere });
    assert.deepEqual([progress.events.at(-1), unclear], [word, null]);
  });
}

const planOf = (...reasons: string[]) =>
  planText(reasons.map((reason, index) => ({ ...planned(index + 1, 'Sonnet'), reason })));

test('the plan and the design are those of the newest report that gave one', () => {
  const failsTwice: Script = {
    rounds: {
      'reviewer 1 r1': found(blockingFinding('R1')),
      'reviewer 1 r2': STILL_R1,
      'tech-lead card r2': { fields: { answer: ANSWER, plan: 'plan.md' } },
    },
  };
  const card = cardBefore('engineer 1 r3', failsTwice);
  const decidedAt = commitOf('after tech-lead card r2');
  const plan = (at: string) => (at === decidedAt ? planOf('decided', 'later') : planOf('at first'));
  const design = (at: string) =>
    `## Files\n\n- lib/${at === commitOf('after architect card r1') ? 'designed' : 'changed since'}.ts — new — it\n`;
  const { progress, designFiles, unclear } = walked(card, { plan, design });
  assert.equal(unclear, null);
  assert.deepEqual(
    progress.plan?.tasks.map(({ reason }) => reason),
    ['decided', 'later'],
  );
  assert.deepEqual(designFiles, ['lib/designed.ts']);
  const before = cardBefore('tech-lead card r2', failsTwice);
  assert.deepEqual(
    walked(before, { plan, design }).progress.plan?.tasks.map(({ reason }) => reason),
    ['at first'],
  );
});

test('a card whose criteria were edited keeps its finished tasks', () => {
  const plan = twoTasks.map((task) => ({ ...task, criteria: ['C7'] }));
  const walk = walked(cardWith(REVIEWED, plan));
  assert.equal(walk.unclear, null);
  assert.equal(nameOf(nextAfter(walk)), 'engineer 2 r1');
  assert.deepEqual(walk.progress.plan?.tasks[0].criteria, ['C7']);
});

const TASK_2_BUILT = cardBefore('reviewer 2 r1');
const NOBODY_BUILT_IT = { refused: 'the branch has code, but no step that built any of it can be proven' };
const CODE: Partial<BranchReports> = { filesSince: () => ['lib/part-2.ts'] };

test("code that the next role can't have written is reviewed", () => {
  const walk = walked(TASK_2_BUILT, { ...withReport(TASK_2_BUILT, 'reviewer', 1, BY_A_ROLE), ...CODE });
  assert.equal(walk.unclear, "The Reviewer (task 1, round 1): its report can't be read");
  const step = nextAfter(walk);
  assert.equal(nameOf(step), 'reviewer 1 r1');
  assert.deepEqual(
    [step.reviewed?.startCommit, step.reviewed?.endCommit],
    [commitOf('before engineer 1 r1'), commitOf('tip')],
  );
  assert.equal(walk.provenUpTo, commitOf('tip'));
});

test('code that the next role can have written drops nothing, and its round starts after the step before', () => {
  const walk = walked(TASK_2_BUILT, { ...withReport(TASK_2_BUILT, 'engineer', 2, null), ...CODE });
  assert.equal(nameOf(nextAfter(walk)), 'engineer 2 r1');
  assert.equal(walk.progress.events.length, REVIEWED.length);
  assert.equal(walk.provenUpTo, commitOf('after reviewer 1 r1'));
});

test('a round that stopped after its question is proven up to the question, not only up to its start', () => {
  const stopped = { kind: 'stopped', soFar: soFarOf(EXPERT, 'the start') } as const;
  const { unclear, provenUpTo } = walked(cardWith([...REVIEWED, ASKS_ARCHITECT, stopped]));
  assert.deepEqual([unclear, provenUpTo], [null, commitOf('the question, event 4')]);
});

test('files are asked for since the last proven commit', () => {
  const asked: string[] = [];
  const filesSince = (commit: string) => {
    asked.push(commit);
    return [];
  };
  walked(TASK_2_BUILT, { ...withReport(TASK_2_BUILT, 'engineer', 2, null), filesSince });
  assert.deepEqual(asked, [commitOf('after reviewer 1 r1')]);
});

test('code of the role whose question is open drops nothing', () => {
  const card = cardWith([...REVIEWED, ASKS_ARCHITECT, ANSWERED]);
  const walk = walked(card, { ...CODE, ...withoutCommit(card, 'after architect card r2') });
  assert.match(walk.unclear ?? '', /^The Architect \(the whole card, round 2\)/);
  assert.deepEqual(kindsAndNames(walk).at(-1), 'asked engineer 2 r1');
  assert.equal(walk.provenUpTo, commitOf('tip'), "the Architect's round must not start before the Engineer's code");
  assert.deepEqual(playedOn(walk).slice(0, 3), ['architect card r2', 'engineer 2 r1', 'reviewer 2 r1']);
  assert.equal(nextAfterAnswer(walk).soFar?.startCommit, commitOf('the start'), 'so its code is still reviewed');
});

function nextAfterAnswer({ progress: { plan, events } }: Walk): RoleStep {
  const expert = nextStep({ plan, events }) as RoleStep;
  return nextStep({ plan, events: [...events, answerOf(expert)] }) as RoleStep;
}

for (const [task, before] of [
  [1, eventsBefore('engineer 1 r1')],
  [2, REVIEWED],
] as const) {
  test(`code of the Engineer of task ${task} drops nothing while the role it asked waits for another`, () => {
    const at = (events: CardEvent[]) => nextStep({ plan: planWith(twoTasks), events }) as RoleStep;
    const engineer = at(before);
    const asked = [...before, asks(engineer, 'tech-lead')];
    const askedOn = [...asked, asks(at(asked), 'researcher')];
    const card = cardWith([...askedOn, answerOf(at(askedOn))]);
    const walk = walked(card, { ...withReport(card, 'researcher', 'card', null), ...CODE });
    assert.equal(walk.progress.events.length, askedOn.length);
    assert.equal(walk.provenUpTo, commitOf('tip'));
    assert.deepEqual(playedOn(walk).slice(0, 4), [
      'researcher card r1',
      'tech-lead card r2',
      nameOf(engineer),
      `reviewer ${task} r1`,
    ]);
  });
}

test('a plan and a design that a dropped answer changed are kept, so the task it added is built', () => {
  const built = eventsBefore('reviewer 1 r1');
  const reviewer = nextStep({ plan: planWith(twoTasks), events: built }) as RoleStep;
  const asked = [...built, asks(reviewer, 'tech-lead')];
  const planner = nextStep({ plan: planWith(twoTasks), events: asked }) as RoleStep;
  const wider = [...twoTasks, planned(3, 'Sonnet')];
  const answered = [...asked, answerOf(planner, { plan: 'plan.md' })];
  const askedAgain = [
    ...answered,
    asks(nextStep({ plan: planWith(wider), events: answered }) as RoleStep, 'architect'),
  ];
  const designer = nextStep({ plan: planWith(wider), events: askedAgain }) as RoleStep;
  const both = [...askedAgain, answerOf(designer, { design: 'design.md', files: '1' })];
  const card = cardWith([...both, { kind: 'round', ...accepted(reviewer) }], wider);
  const isAnswered = (at: string, step: RoleStep) => at === commitOf(`after ${nameOf(step)}`);
  const walk = walked(card, {
    ...withoutLastReport(card),
    ...CODE,
    plan: (at) => planText(isAnswered(at, planner) ? wider : twoTasks),
    design: (at) => `## Files\n\n- lib/${isAnswered(at, designer) ? 'wider' : 'first'}.ts — new — it\n`,
  });
  assert.deepEqual(kindsAndNames(walk).at(-1), 'round engineer 1 r1');
  assert.deepEqual([walk.progress.plan?.tasks.map(({ n }) => n), walk.designFiles], [[1, 2, 3], ['lib/wider.ts']]);
  assert.equal(walk.planText, planText(wider));
  assert.equal(walk.designText, '## Files\n\n- lib/wider.ts — new — it\n');
  assert.deepEqual(playedOn(walk).slice(0, 6), [
    'reviewer 1 r1',
    'engineer 2 r1',
    'reviewer 2 r1',
    'engineer 3 r1',
    'reviewer 3 r1',
    'tech-writer card r1',
  ]);
});

test('a split whose answer is dropped is kept with its plan, so the second piece is still planned', () => {
  const built = [
    ...TASK_1_FINISHED,
    eventAfter(roleAfter({ plan: planWith(PLAN_OF_THREE), events: TASK_1_FINISHED }), {}, undefined),
  ];
  const reviewer = roleAfter({ plan: planWith(PLAN_OF_THREE), events: built });
  const asked = [...built, asks(reviewer, 'tech-lead')];
  const split = answerOf(roleAfter({ plan: planWith(PLAN_OF_THREE), events: asked }), SPLIT_REST);
  const firstPiece = PLAN_OF_THREE.slice(0, 2);
  const card = cardWith([...asked, split, { kind: 'round', ...accepted(reviewer) }], firstPiece);
  const walk = walked(card, { ...withoutLastReport(card), ...CODE });
  assert.deepEqual(kindsAndNames(walk).slice(-2), ['round engineer 2 r1', 'round tech-lead card r2']);
  assert.deepEqual(
    piecesOf(walk.progress)?.map(({ name, state }) => [name, state]),
    [
      ['Quoting', 'being-built'],
      ['Import', 'waiting'],
    ],
  );
  assert.deepEqual(playedOn(walk).slice(0, 2), ['reviewer 2 r1', 'tech-lead card r3']);
});

test('sub-tickets that are dropped with the newest code are to be made again for the same split', () => {
  const built = [
    ...TASK_1_FINISHED,
    eventAfter(roleAfter({ plan: planWith(PLAN_OF_THREE), events: TASK_1_FINISHED }), {}, undefined),
  ];
  const reviewer = roleAfter({ plan: planWith(PLAN_OF_THREE), events: built });
  const asked = [...built, asks(reviewer, 'tech-lead')];
  const split = answerOf(roleAfter({ plan: planWith(PLAN_OF_THREE), events: asked }), SPLIT_REST);
  const made = withSplitMade([...asked, split], ['KAN-41', 'KAN-42']);
  const card = cardWith([...made, { kind: 'round', ...accepted(reviewer) }], PLAN_OF_THREE.slice(0, 2));
  assert.equal(splitToMake(card.progress.events), null);
  const { events } = walked(card, { ...withoutLastReport(card), ...CODE }).progress;
  assert.equal(splitToMake(events)?.session, sessionOf('tech-lead card r2'));
});

test('a dropped answer that only changed the plan is not kept as a piece of its own', () => {
  const { order, events } = followSplit();
  const built = events.slice(0, order.indexOf('reviewer 2 r1'));
  const reviewer = roleAfter({ plan: planWith(FIRST_PIECE), events: built });
  const asked = [...built, asks(reviewer, 'tech-lead')];
  const answered = answerOf(roleAfter({ plan: planWith(FIRST_PIECE), events: asked }), { plan: 'plan.md' });
  const card = cardWith([...asked, answered, { kind: 'round', ...accepted(reviewer) }], FIRST_PIECE);
  const walk = walked(card, { ...withoutLastReport(card), ...CODE });
  assert.equal(kindsAndNames(walk).at(-1), 'round engineer 2 r1');
  assert.deepEqual(playedOn(walk).slice(0, 2), ['reviewer 2 r1', 'tech-lead card r2']);
});

test('without a step that gave a plan or a design there is no text of either', () => {
  const { planText: plan, designText: design } = walked(cardBefore('tech-lead card r1'));
  assert.equal(plan, null);
  assert.notEqual(design, null);
  assert.equal(walked(cardBefore('architect card r1')).designText, null);
});

function withoutLastReport({ reports }: CardOnBranch): Partial<BranchReports> {
  const at = reports.all().at(-1)?.commit;
  return { report: (name, commit) => (commit === at ? null : reports.report(name, commit)) };
}

const FINISHED_CARD = follow(twoTasks).events;
const COMMENTED = [...FINISHED_CARD, commented({ id: 'line-1', author: 'ana', text: 'Rename it', place: null })];
const CHANGED = [
  'tech-lead card r2',
  'reviewer 2 r1',
  'engineer card r1',
  'reviewer card r1',
  'tech-writer card r1',
  'merge-base',
  'qa card r1',
  'clear-scratch',
  'check card r1',
  'land',
];

function assertCommentIsHandled(walk: Walk): void {
  const { note } = nextAfter(walk);
  assert.ok(note?.reason === 'changes-requested');
  assert.deepEqual(
    note.comments.map(({ text }) => text),
    ['Rename it'],
  );
  assert.deepEqual(playedOn(walk), CHANGED);
}

test('a pull request comment is kept when the steps before it are done again', () => {
  const { events } = follow(twoTasks, {}, COMMENTED);
  const card = cardWith(events.slice(0, COMMENTED.length + 2));
  const isGone = commitOf('after tech-lead card r2');
  const { report } = card.reports;
  const walk = walked(card, { ...CODE, report: (name, at) => (at === isGone ? null : report(name, at)) });
  assert.deepEqual(kindsAndNames(walk).slice(-2), ['round engineer 2 r1', 'commented']);
  assertCommentIsHandled(walk);
});

test('a pull request comment that came before the fix of a failure had started comes first', () => {
  const [comment] = COMMENTED.slice(-1);
  const walk = walked(cardWith([...FINISHED_CARD, { kind: 'landing-failed', failure: CI_FAILED }, comment]));
  assert.equal(walk.unclear, null);
  assert.deepEqual(kindsAndNames(walk).slice(-2), ['landing-failed', 'commented']);
  const next = nextAfter(walk);
  assert.equal(nameOf(next), 'tech-lead card r2');
  assert.ok(next.note?.reason === 'changes-requested');
  assert.deepEqual(
    next.note.comments.map(({ text }) => text),
    ['Rename it'],
  );
});

test('a pull request comment that came after the step that is not proven is kept too', () => {
  const card = cardWith(COMMENTED);
  for (const files of [CODE, {}]) {
    const walk = walked(card, { ...withReport(card, 'reviewer', 2, null), ...files });
    assert.deepEqual(kindsAndNames(walk).slice(-2), ['round engineer 2 r1', 'commented']);
    assert.equal(walk.provenUpTo, commitOf('tip'));
    assertCommentIsHandled(walk);
  }
});

test("an Engineer's round that changed nothing is not the one that ends at the tip", () => {
  const card = cardBefore('engineer 1 r3', {
    rounds: {
      'reviewer 1 r1': found(blockingFinding('R1')),
      'engineer 1 r2': { fields: { 'outside-design': ['README.md — it is needed'] } },
    },
  });
  const isDecided = (name: string) => name === commitOf('after architect card r2').slice(0, 12);
  const { fullCommit } = card.reports;
  const walk = walked(card, { ...CODE, fullCommit: (short) => (isDecided(short) ? null : fullCommit(short)) });
  const step = nextAfter(walk);
  assert.deepEqual([nameOf(step), step.reviewed?.startCommit], ['reviewer 1 r1', commitOf('before engineer 1 r1')]);
});

test('code without any proven step is refused', () => {
  for (const card of [TASK_2_BUILT, ON_REVIEWED]) {
    const { recorded, reports, elsewhere } = card;
    const allGone = { ...reports, ...CODE, fullCommit: () => null };
    assert.deepEqual(walkTheChain(recorded, allGone, elsewhere), NOBODY_BUILT_IT);
  }
  const nothingWritten = { ...ON_REVIEWED.reports, ...CODE, all: () => [] };
  assert.deepEqual(walkWithoutProgress(nothingWritten, []), NOBODY_BUILT_IT);
});

// As after a rebase: the reports are in the branch, and no commit that PROGRESS names is.
function walkedRebased({ recorded, reports, elsewhere }: CardOnBranch, changed: Partial<BranchReports> = {}): Walk {
  const walk = walkOfRebased(recorded, { ...reports, filesSince: () => [], ...changed }, elsewhere);
  assert.ok(!('refused' in walk), 'refused' in walk ? walk.refused : '');
  return walk;
}

test('a finished card that was rebased goes on by the reports on its branch', () => {
  const walk = walkedRebased(cardWith(FINISHED_CARD));
  assert.match(walk.unclear ?? '', /^the branch does not prove the steps that PROGRESS names\. /);
  assert.deepEqual(kindsAndNames(walk).slice(-2), ['base-merged', 'round qa card r1']);
  assert.deepEqual(playedOn(walk), ['clear-scratch', 'check card r1', 'land']);
});

test('each pull request comment that was taken before a rebase is kept, once', () => {
  const later = commented({ id: 'line-2', author: 'ana', text: 'And move it', place: null });
  const { events } = follow(twoTasks, {}, COMMENTED);
  const walk = walkedRebased(cardWith([...events, later]));
  assert.deepEqual(kindsAndNames(walk).slice(-3), ['round engineer 2 r1', 'commented', 'commented']);
  const { note } = nextAfter(walk);
  assert.ok(note?.reason === 'changes-requested');
  assert.deepEqual(
    note.comments.map(({ text }) => text),
    ['Rename it', 'And move it'],
  );
});

const ONLY_TASK_1_HAS_PROOF = planText(twoTasks).replace(/(?<=### Task 2:[^]*)- Proof: .*\n/, '');
const NO_TASK_HAS_PROOF = planText(twoTasks).replaceAll(/- Proof: .*\n/g, '');
const OLD_PLAN = 'the plan was written before plans had a "- Proof:" line, and temper can\'t go on with it';
const reasonOf = (walk: Walk | Refusal) => ('refused' in walk ? walk.refused : 'it goes on');

for (const [what, text, tasks] of [
  ['one task', ONLY_TASK_1_HAS_PROOF, 'task 2 has none'],
  ['every task', NO_TASK_HAS_PROOF, 'tasks 1, 2 have none'],
]) {
  test(`an accepted plan without the proof line of ${what} ends the walk, with or without code`, () => {
    const old: Partial<BranchReports> = { plan: () => text };
    for (const [card, changed] of [
      [cardBefore('engineer 1 r1'), old],
      [ON_REVIEWED, { ...old, ...CODE }],
    ] as const) {
      const { recorded, reports, elsewhere } = card;
      assert.equal(reasonOf(walkTheChain(recorded, { ...reports, ...changed }, elsewhere)), `${OLD_PLAN}: ${tasks}`);
    }
    const reports = { ...ON_REVIEWED.reports, ...old, ...CODE };
    assert.equal(reasonOf(walkWithoutProgress(reports, [])), `${OLD_PLAN}: ${tasks}`);
  });
}

test('a finished card with an old plan is told so, also after a rebase and when its reports alone prove no code', () => {
  const { recorded, reports, elsewhere } = cardWith(COMMENTED);
  const old = { ...reports, ...CODE, plan: () => NO_TASK_HAS_PROOF };
  const rebased = { ...old, fullCommit: () => null };
  const [designed, ...later] = reports.all();
  const lookedAt = { name: { ...designed.name, round: 2, sessionId: sessionOf('the look') }, commit: designed.commit };
  const withLook = { ...old, all: () => [designed, lookedAt, ...later] };
  for (const branch of [old, rebased, withLook]) {
    assert.equal(reasonOf(walkOfFinished(recorded, branch, elsewhere)), `${OLD_PLAN}: tasks 1, 2 have none`);
  }
});

test('without PROGRESS: a plan without proof lines that temper never accepted is written again', () => {
  const planned = cardBefore('engineer 1 r1');
  const all = planned.reports.all();
  const look = {
    name: { role: 'architect' as const, task: 'card' as const, round: 2, sessionId: sessionOf('the look') },
    commit: commitOf('tip'),
  };
  for (const written of [all, [...all, look]]) {
    const walk = walkedWithoutProgress(planned, { plan: () => NO_TASK_HAS_PROOF, all: () => written });
    assert.equal(nameOf(nextAfter(walk)), 'tech-lead card r1');
    assert.match(walk.unclear ?? '', /The Tech lead .*: nothing shows that its report was accepted$/);
  }
});

const NO_REPORT = 'PROGRESS was not there, and the branch has no report';

test('with only a design on the branch the Architect starts again', () => {
  const designed = walkedWithoutProgress(cardBefore('tech-lead card r1'));
  assert.equal(nameOf(nextAfter(designed)), 'architect card r1');
  assert.deepEqual([designed.provenUpTo, designed.progress.plan, designed.designFiles], [commitOf('base'), null, null]);
  assert.equal(
    designed.unclear,
    'PROGRESS was not there. The Architect (the whole card, round 1): nothing shows that its report was accepted',
  );
  assert.equal(walkedWithoutProgress(ON_REVIEWED, { all: () => [] }).unclear, NO_REPORT);
});

const kindsAndNames = ({ progress }: Walk) =>
  progress.events.map((event) =>
    event.kind === 'round' || event.kind === 'asked' || event.kind === 'answered'
      ? `${event.kind} ${event.handoff.role} ${event.handoff.task} r${event.handoff.round}`
      : event.kind,
  );

test('without PROGRESS: a whole card stops before its newest step', () => {
  const walk = walkedWithoutProgress(cardWith(follow(twoTasks).events));
  assert.deepEqual(kindsAndNames(walk), [
    'round architect card r1',
    'round tech-lead card r1',
    'round engineer 1 r1',
    'round reviewer 1 r1',
    'round engineer 2 r1',
    'round reviewer 2 r1',
    'round tech-writer card r1',
    'base-merged',
    'round qa card r1',
  ]);
  assert.equal(walk.provenUpTo, commitOf('after qa card r1'));
  assert.match(walk.unclear ?? '', /^PROGRESS was not there\. The Check \(the whole card, round 1\): /);
  assert.deepEqual(walk.progress.events[0], {
    ...(cardWith(REVIEWED).progress.events[0] as Extract<CardEvent, { kind: 'round' }>),
    startCommit: commitOf('base'),
    endCommit: commitOf('after tech-lead card r1'),
  });
});

test('without PROGRESS: a split card is found again from its reports', () => {
  const card = cardWith(followSplit().events, BOTH_PIECES);
  const splitAccepted = commitOf('after engineer 1 r1');
  const walk = walkedWithoutProgress(card, {
    plan: (at) => planText(at === splitAccepted ? FIRST_PIECE : BOTH_PIECES),
  });
  assert.deepEqual(kindsAndNames(walk).slice(5), [
    'round reviewer 2 r1',
    'round tech-lead card r2',
    'round engineer 3 r1',
    'round reviewer 3 r1',
    'round tech-writer card r1',
    'base-merged',
    'round qa card r1',
  ]);
  assert.deepEqual(piecesOf(walk.progress), piecesOf(card.progress));
});

test('without PROGRESS: a question and its answer are found, and the round keeps its start', () => {
  const built: CardEvent = { kind: 'round', ...accepted(ENGINEER_2) };
  const reviewed: CardEvent = { kind: 'round', ...accepted({ ...ENGINEER_2, role: 'reviewer' }) };
  const walk = walkedWithoutProgress(cardWith([...REVIEWED, ASKS_ARCHITECT, ANSWERED, built, reviewed]));
  assert.deepEqual(kindsAndNames(walk).slice(REVIEWED.length), [
    'asked engineer 2 r1',
    'answered architect card r2',
    'round engineer 2 r1',
  ]);
  const step = nextAfter(walk);
  assert.deepEqual([nameOf(step), step.reviewed?.startCommit], ['reviewer 2 r1', commitOf('after reviewer 1 r1')]);
});

// A first try of the newest task's Engineer, whose report temper refused.
function withRefusedTry(card: CardOnBranch, isAcceptedLater: boolean): Partial<BranchReports> {
  const all = card.reports.all();
  const at = all.findIndex(({ name }) => name.role === 'engineer' && name.task === 2);
  const refused = { name: { ...all[at].name, sessionId: sessionOf('refused') }, commit: commitOf('the refused try') };
  const { report } = card.reports;
  return {
    all: () => (isAcceptedLater ? all.toSpliced(at, 0, refused) : all.toSpliced(at, Infinity, refused)),
    report(name, commit) {
      if (name.sessionId === refused.name.sessionId) return BY_A_ROLE;
      return report(name, commit === refused.commit ? all[at - 1].commit : commit);
    },
  };
}

test('without PROGRESS: a refused try before the accepted one is passed over', () => {
  const card = cardBefore('tech-writer card r1');
  const walk = walkedWithoutProgress(card, withRefusedTry(card, true));
  const built = walk.progress.events.at(-1);
  assert.ok(built?.kind === 'round');
  assert.deepEqual([built.handoff.role, built.handoff.task], ['engineer', 2]);
  assert.equal(built.handoff.sessionId, sessionOf('engineer 2 r1'));
  assert.equal(built.startCommit, commitOf('after reviewer 1 r1'));
  const before = walk.progress.events.at(-2);
  assert.ok(before?.kind === 'round');
  assert.equal(before.endCommit, commitOf('the refused try'), 'the next step had begun by then');
});

test("without PROGRESS: a refused try alone doesn't count", () => {
  const card = cardBefore('tech-writer card r1');
  const walk = walkedWithoutProgress(card, { ...withRefusedTry(card, false), ...CODE });
  assert.equal(nameOf(nextAfter(walk)), 'engineer 2 r1');
  assert.equal(walk.provenUpTo, commitOf('after reviewer 1 r1'));
});

test("without PROGRESS: code committed after the Engineer's report is in the review", () => {
  const card = cardBefore('tech-writer card r1');
  const engineersReport = commitOf('after engineer 2 r1');
  const filesSince = (commit: string) => (commit === engineersReport ? ['lib/late.ts'] : []);
  const lost = walkedWithoutProgress(card, { filesSince });
  assert.equal(lost.provenUpTo, commitOf('tip'));
  const { reviewed } = nextAfter(lost);
  assert.deepEqual([nameOf(nextAfter(lost)), reviewed?.endCommit], ['reviewer 2 r1', commitOf('tip')]);
  const clean = nextAfter(walkedWithoutProgress(card)).reviewed;
  assert.equal(clean?.endCommit, commitOf('after reviewer 2 r1'), 'up to the report of the next step');
});

test("without PROGRESS: a fix after red CI, which the chain doesn't expect, is reviewed and tested", () => {
  const card = cardBefore('reviewer card r1', LAND_FAILS);
  const walk = walkedWithoutProgress(card, CODE);
  assert.match(walk.unclear ?? '', /The Engineer \(the whole card, round 1\)/);
  const step = nextAfter(walk);
  assert.deepEqual([nameOf(step), step.reviewed?.endCommit], ['reviewer 2 r1', commitOf('tip')]);
  const later = [...walk.progress.events, { kind: 'round' as const, ...accepted(step) }];
  const afterReview = nextStep({ plan: walk.progress.plan, events: later });
  assert.equal(nameOf(afterReview), 'tech-writer card r1', 'the docs, QA and the Check come again');
});

test('without PROGRESS: a report that the chain does not expect ends the walk', () => {
  const card = cardBefore('land', LAND_FAILS);
  const all = card.reports.all();
  const withoutReviewer = all.filter(({ name }) => !(name.role === 'reviewer' && name.task === 1));
  const walk = walkedWithoutProgress(card, { all: () => withoutReviewer });
  assert.equal(
    walk.unclear,
    'PROGRESS was not there. The Engineer (task 2, round 1): its report is not the one that comes next',
  );
  assert.equal(nameOf(nextAfter(walk)), 'reviewer 1 r1');
});

test("without PROGRESS: the report of a look doesn't make the report before it count", () => {
  const card = cardBefore('engineer 2 r1');
  const look = {
    name: { role: 'architect' as const, task: 'card' as const, round: 2, sessionId: sessionOf('the look') },
    commit: commitOf('tip'),
  };
  const walk = walkedWithoutProgress(card, { all: () => [...card.reports.all(), look] });
  assert.equal(nameOf(nextAfter(walk)), 'reviewer 1 r1');
  assert.equal(
    walk.unclear,
    'PROGRESS was not there. The Reviewer (task 1, round 1): nothing shows that its report was accepted',
  );
});

const A_CHORE: BuiltAsEvent = { kind: 'built-as', type: 'chore', docsOnly: false };
const AS_CHORE = { type: 'chore', docsOnly: false };

test('a Chore stays a Chore, with both events when it was docs-only first', () => {
  const [designed, ...later] = REVIEWED;
  const walk = walked(cardWith([DOCS_ONLY, designed, A_CHORE, ...later]));
  assert.equal(walk.unclear, null);
  const { events } = walk.progress;
  assert.deepEqual([events[0], events[2]], [DOCS_ONLY, A_CHORE]);
  assert.equal(events.length, REVIEWED.length + 2);
  assert.deepEqual(nextAfter(walk).builtAs, AS_CHORE);
});

test('without PROGRESS: a Chore starts with its event, and goes on as a Chore', () => {
  const card = cardWith([A_CHORE, ...REVIEWED]);
  const walk = walkedWithoutProgress(card, {}, [A_CHORE]);
  assert.deepEqual(kindsAndNames(walk).slice(0, 2), ['built-as', 'round architect card r1']);
  assert.deepEqual(nextAfter(walk).builtAs, AS_CHORE);
  const nothingWritten = walkedWithoutProgress(card, { all: () => [] }, [A_CHORE]);
  assert.deepEqual(nothingWritten.progress.events, [A_CHORE]);
});

test('a finished Chore that was rebased is still a Chore', () => {
  const walk = walkedRebased(cardWith(follow(twoTasks, {}, [A_CHORE]).events));
  assert.deepEqual(kindsAndNames(walk).slice(0, 2), ['built-as', 'round architect card r1']);
  assert.deepEqual(builtAsIn(walk.progress.events), AS_CHORE);
});

test('a Chore with code that no step proves is reviewed as a Chore', () => {
  const card = cardWith([A_CHORE, ...eventsBefore('reviewer 2 r1')]);
  const walk = walked(card, { ...withReport(card, 'reviewer', 1, null), ...CODE });
  assert.equal(kindsAndNames(walk)[0], 'built-as');
  assert.equal(walk.provenUpTo, commitOf('tip'));
  assert.deepEqual(nextAfter(walk).builtAs, AS_CHORE);
});

const BUG_REVIEWED = follow(twoTasks, {}, [A_BUG]).events.slice(0, 5);

test('without PROGRESS: a Bug has its root cause, and goes on at the same step', () => {
  const card = cardWith(BUG_REVIEWED);
  const step = nextAfter(walkedWithoutProgress(card, {}, [A_BUG]));
  assert.equal(nameOf(step), 'reviewer 1 r1');
  assert.deepEqual(step.rootCause, ROOT_CAUSE);
});

test("without PROGRESS: the Investigator's report as the last one does not count", () => {
  const card = cardWith(BUG_REVIEWED.slice(0, 2));
  const walk = walkedWithoutProgress(card, {}, [A_BUG]);
  assert.deepEqual(walk.progress.events, [A_BUG]);
  assert.match(walk.unclear ?? '', /The Investigator .*: nothing shows that its report was accepted/);
  assert.equal(nameOf(nextAfter(walk)), 'investigator card r1');
});

test('a finished Bug that was rebased has its root cause, and a comment starts the Tech lead', () => {
  const comment: PrComment = { id: 'line-1', author: 'ana', text: 'Say "Download"', place: null };
  const walk = walkedRebased(cardWith([...follow(twoTasks, {}, [A_BUG]).events, commented(comment)]));
  assert.deepEqual(kindsAndNames(walk).slice(0, 2), ['built-as', 'round investigator card r1']);
  const step = nextAfter(walk);
  assert.equal(nameOf(step), 'tech-lead card r2');
  assert.deepEqual(step.rootCause, ROOT_CAUSE);
});

test('a second try at a bug, without PROGRESS or rebased, goes on at the same step and is not looked at again', () => {
  const { events } = follow(twoTasks, {}, SECOND_TRY);
  const card = cardWith(events.slice(0, 7));
  const kinds = ['built-as', 'fix-did-not-help', 'round tech-lead card r1', 'round investigator card r1'];
  for (const walk of [walkedWithoutProgress(card, {}, SECOND_TRY), walkedRebased(card)]) {
    assert.deepEqual(kindsAndNames(walk), [...kinds, 'round tech-lead card r2', 'round engineer 1 r1']);
    assert.equal(nameOf(nextAfter(walk)), 'reviewer 1 r1');
  }
  const onlyLooked = walkedWithoutProgress(cardWith(events.slice(0, 4), null), {}, SECOND_TRY);
  assert.equal(nameOf(nextAfter(onlyLooked)), 'investigator card r1');
});

const DOCS_AFTER_RED_CI = cardWith(follow([], LAND_FAILS, [DOCS_ONLY]).events.slice(0, 7), null);
const README: Partial<BranchReports> = { filesSince: () => ['README.md'] };

for (const [what, walk] of [
  ['without PROGRESS', () => walkedWithoutProgress(DOCS_AFTER_RED_CI, README, [DOCS_ONLY])],
  ['rebased', () => walkedRebased(DOCS_AFTER_RED_CI, README)],
] as const) {
  test(`${what}: a docs-only Chore whose Tech writer fixed red CI goes on with main and the Check`, () => {
    const goesOn = walk();
    assert.match(goesOn.unclear ?? '', /The Tech writer \(the whole card, round 2\)/);
    assert.deepEqual(kindsAndNames(goesOn), ['built-as', 'round tech-writer card r1']);
    assert.equal(goesOn.provenUpTo, commitOf('tip'));
    assert.deepEqual(playedOn(goesOn), ['merge-base', 'clear-scratch', 'check card r1', 'land']);
  });
}

const DOCS_BLOCKED = follow([], { rounds: { 'check card r1': found(blockingFinding('K1')) } }, [
  DOCS_ONLY,
]).events.slice(0, 5);
const DOCS_CLEAN = follow([], {}, [DOCS_ONLY]).events.slice(0, -1);

for (const [what, docsTime, open] of [
  ['whose Check had blocked', DOCS_BLOCKED, 1],
  ['that had landed', DOCS_CLEAN, 0],
] satisfies [string, CardEvent[], number][]) {
  const card = cardWith(follow(twoTasks, {}, [...docsTime, LEFT]).events.slice(0, docsTime.length + 6));
  for (const [how, walk] of [
    ['without PROGRESS', () => walkedWithoutProgress(card, {}, [LEFT])],
    ['rebased', () => walkedRebased(card)],
  ] as const) {
    test(`${how}: a Chore ${what} and that was docs-only first goes on at the same step`, () => {
      const goesOn = walk();
      const { events } = goesOn.progress;
      assert.deepEqual([events[0], events[docsTime.length]], [DOCS_ONLY, LEFT]);
      const step = nextAfter(goesOn);
      assert.equal(nameOf(step), 'engineer 2 r1');
      assert.equal(step.leftOpen?.length, open);
    });
  }
}

test('without PROGRESS: a Chore with only a report of the Tech writer was docs-only, though the label is off', () => {
  const walk = walkedWithoutProgress(cardWith(DOCS_CLEAN.slice(0, 2), null), {}, [LEFT]);
  assert.deepEqual(walk.progress.events, [DOCS_ONLY]);
  assert.match(walk.unclear ?? '', /The Tech writer .*: nothing shows that its report was accepted/);
});

test("the Architect's look at a lost place doesn't take a card off docs-only", () => {
  const lost: CardEvent[] = [...DOCS_BLOCKED, { kind: 'place-unclear', what: 'its report is gone' }];
  const look = nextStep({ plan: null, events: lost });
  assert.ok(look.kind === 'run');
  const { events } = walkedWithoutProgress(cardWith([...lost, answerOf(look)], null), {}, [DOCS_ONLY]).progress;
  assert.deepEqual(
    events.filter(({ kind }) => kind === 'built-as'),
    [DOCS_ONLY],
  );
});

const DESIGNED = cardWith(follow(twoTasks, {}, [...DOCS_BLOCKED, LEFT]).events.slice(0, DOCS_BLOCKED.length + 2));
const DESIGN_GONE = withReport(DESIGNED, 'architect', 'card', null);

test('when the design is not proven and the branch has only docs, the card stays off docs-only', () => {
  const walk = walked(DESIGNED, { ...DESIGN_GONE, ...README });
  assert.deepEqual(kindsAndNames(walk), ['built-as', 'round tech-writer card r1', 'built-as']);
  assert.equal(walk.provenUpTo, commitOf('tip'));
  assert.equal(nameOf(nextAfter(walk)), 'architect card r1');
});

test('when the design is not proven and the branch has code, the card is left to the user', () => {
  const { recorded, reports, elsewhere } = DESIGNED;
  assert.deepEqual(walkTheChain(recorded, { ...reports, ...DESIGN_GONE, ...CODE }, elsewhere), NOBODY_BUILT_IT);
});

test('a rebased docs-only pull request to which somebody added code is left to the user', () => {
  const { recorded, reports, elsewhere } = cardWith(DOCS_CLEAN, null);
  assert.deepEqual(walkOfRebased(recorded, { ...reports, ...CODE }, elsewhere), NOBODY_BUILT_IT);
});

const NEEDED_CODE: Script = {
  rounds: {
    'tech-writer card r1': { fields: { docs: 'none — it is code' }, findings: [blockingFinding('W1')] },
    'tech-writer card r2': { fields: { commit: 'c1', docs: ['README.md'] } },
  },
};
const AFTER_NEEDED_CODE = follow([], NEEDED_CODE, [
  ...follow([], NEEDED_CODE, [DOCS_ONLY]).events,
  { kind: 'user-answered', answer: ANSWER, comments: ['m1'] },
]).events.slice(0, -1);

for (const [how, walk] of [
  ['without PROGRESS', (card: CardOnBranch) => walkedWithoutProgress(card, {}, [DOCS_ONLY])],
  ['rebased', (card: CardOnBranch) => walkedRebased(card)],
] as const) {
  test(`${how}: a question about code that the user answered is not asked again`, () => {
    const goesOn = walk(cardWith(AFTER_NEEDED_CODE, null));
    assert.deepEqual(playedOn(goesOn), ['merge-base', 'clear-scratch', 'check card r1', 'land']);
    assert.equal(mustChangeDocs(goesOn.progress.events), false);
  });

  test(`${how}: a card whose question about code was answered goes on after docs-only came off`, () => {
    const events = follow(twoTasks, {}, [...AFTER_NEEDED_CODE, LEFT]).events.slice(0, AFTER_NEEDED_CODE.length + 4);
    const goesOn = walk(cardWith(events));
    assert.equal(nameOf(nextAfter(goesOn)), 'engineer 1 r1');
    assert.deepEqual(builtAsIn(goesOn.progress.events), AS_CHORE);
  });
}

const UNCLEAR: CardEvent = { kind: 'place-unclear', what: 'The Engineer (task 2, round 1): its report is gone' };
const LOOKING: CardEvent[] = [...REVIEWED, UNCLEAR];
const LOOK = nextStep({ plan: planWith(twoTasks), events: LOOKING }) as RoleStep;

test('stopped during the look, the Architect goes on with it', () => {
  const stopped: CardEvent[] = [{ kind: 'stopped', soFar: soFarOf(LOOK, 'the look') }, { kind: 'retried' }];
  const walk = walked(cardWith([...LOOKING, ...stopped]));
  assert.equal(walk.unclear, null);
  assert.equal(walk.progress.events.filter(({ kind }) => kind === 'place-unclear').length, 1);
  const step = nextAfter(walk);
  assert.deepEqual([nameOf(step), step.note], [nameOf(LOOK), LOOK.note]);
});

test("when the look's answer is not proven, the old unclear place is gone from the list", () => {
  const looked: CardEvent = { kind: 'answered', ...accepted(LOOK, { fields: { answer: 'Nothing is built.' } }) };
  const card = cardWith([...LOOKING, looked]);
  const walk = walked(card, withoutCommit(card, 'after architect card r2'));
  assert.match(walk.unclear ?? '', /^The Architect \(the whole card, round 2\)/);
  assert.deepEqual(kindsAndNames(walk), kindsAndNames(walked(ON_REVIEWED)));
  assert.equal(walk.provenUpTo, commitOf('after reviewer 1 r1'));
});

test('a look that was answered stays in the list when a later step is not proven', () => {
  const looked: CardEvent = { kind: 'answered', ...accepted(LOOK, { fields: { answer: 'Nothing is built.' } }) };
  const card = cardWith([...LOOKING, looked, { kind: 'round', ...accepted(ENGINEER_2) }]);
  const walk = walked(card, withReport(card, 'engineer', 2, null));
  assert.deepEqual(kindsAndNames(walk).slice(-2), ['place-unclear', 'answered architect card r2']);
  assert.equal(answersTo(nextAfter(walk))[0].answer, 'Nothing is built.');
});

const ASKED_ABOUT: Script = { rounds: { 'tech-lead card r2': answersComments('unclear') } };
const LANDED = follow(twoTasks).events.slice(0, -1);
const READY_TO_MERGE: CardEvent = { kind: 'ready-to-merge' };
const failed = (failure: LandingFailure): CardEvent => ({ kind: 'landing-failed', failure });
const FIRST = commented({ id: 'comment-1', author: 'ana', text: 'Move the button', place: null });
const SECOND = commented({ id: 'line-2', author: 'ana', text: 'The top one', place: { file: 'lib/a.ts', line: 3 } });

for (const [what, events] of [
  ['was handed over', LANDED],
  ['had a red gate at landing', [...LANDED, failed(GATE_FAILED)]],
  ['has red CI', [...LANDED, failed(CI_FAILED)]],
  ['conflicts with main', [...LANDED, failed(CONFLICT)]],
  ['was ready and then broke', [...LANDED, READY_TO_MERGE, failed(CONFLICT)]],
  ['has a comment', [...LANDED, READY_TO_MERGE, FIRST]],
  [
    'has a comment that was asked about, and then a second one',
    [...follow(twoTasks, ASKED_ABOUT, [...LANDED, FIRST]).events, SECOND],
  ],
  [
    'had two rounds of comments',
    follow(twoTasks, {}, [...follow(twoTasks, {}, [...LANDED, FIRST]).events, SECOND]).events.slice(0, -1),
  ],
] satisfies [string, readonly CardEvent[]][]) {
  test(`a finished card that ${what} goes on the same from the PROGRESS that temper keeps of it`, () => {
    const card = cardWith(events);
    const { ticket, branch } = card.recorded;
    const finished = {
      names: { ticket, slug: 'export', branch },
      progress: card.progress,
      tipAtHandOver: { commit: card.reports.tip },
    };
    const { progress } = placeOfFinished({ secrets: () => [] } as unknown as Options, { ticket }, finished);
    const recorded = readProgress(progress);
    assert.ok(!('refused' in recorded), 'refused' in recorded ? recorded.refused : '');
    assert.deepEqual(recorded.now, { kind: 'done', tip: card.reports.tip.slice(0, 12) });
    assertGoesOnFrom({ ...card, recorded });
  });
}
