import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep, type RoleStep } from '../lib/team/core/decisions/next-step.ts';
import { walkTheChain, type BranchReports, type Walk } from '../lib/team/core/decisions/walk-the-chain.ts';
import type { PrComment, Role, TaskRef } from '../lib/team/core/types.ts';
import {
  accepted,
  ANSWER,
  blockingFinding,
  CI_FAILED,
  commented,
  follow,
  found,
  nameOf,
  planned,
  STILL_R1,
  twoTasks,
  type Script,
} from './helpers/follow-card.ts';
import { cardOnBranch, commitOf, planText, sessionOf, type CardOnBranch } from './helpers/going-on.ts';

const BY_A_ROLE = 'words of a role';
const ASKS = `from: x\nto: user\nabout: x\nsummary: ${BY_A_ROLE}\nquestion: ${BY_A_ROLE}?\ndone`;
const FINISHED = `from: x\nto: watcher\nabout: x\nsummary: ${BY_A_ROLE}\nanswer: ${BY_A_ROLE}\ndone`;

function eventsBefore(name: string, script: Script = {}): CardEvent[] {
  const { order, events } = follow(twoTasks, script);
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return events.slice(0, order.indexOf(name));
}

const cardWith = (events: readonly CardEvent[], plan = twoTasks) => cardOnBranch({ plan, events });
const cardBefore = (name: string, script: Script = {}) => cardWith(eventsBefore(name, script));

function walked({ recorded, reports, elsewhere }: CardOnBranch, changed: Partial<BranchReports> = {}): Walk {
  const walk = walkTheChain(recorded, { ...reports, ...changed }, elsewhere);
  assert.ok(!('refused' in walk), 'refused' in walk ? walk.refused : '');
  return walk;
}

function walkedWithoutProgress({ reports }: CardOnBranch, changed: Partial<BranchReports> = {}): Walk {
  const walk = walkTheChain(null, { ...reports, ...changed }, { answers: new Map(), prComments: new Map() });
  assert.ok(!('refused' in walk), 'refused' in walk ? walk.refused : '');
  return walk;
}

function nextAfter({ progress }: Walk): RoleStep {
  const step = nextStep(progress);
  assert.ok(step.kind === 'run', step.kind);
  return step;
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
  refusedTries: [],
  model,
  reason,
});

const REVIEWED = eventsBefore('engineer 2 r1');
const ON_REVIEWED = cardWith(REVIEWED);
const ENGINEER_2 = nextStep({ plan: twoTasks, events: REVIEWED }) as RoleStep;
const STOPPED = cardWith([
  ...REVIEWED,
  { kind: 'stopped', soFar: soFarOf(ENGINEER_2, 'the start') },
  { kind: 'retried' },
]);
const asksAs = (to: 'architect' | 'user'): CardEvent => ({
  kind: 'asked',
  handoff: {
    kind: 'question',
    role: 'engineer',
    task: 2,
    round: 1,
    sessionId: 's1',
    summary: 'Asked.',
    to,
    questions: ['Which?'],
  },
  soFar: soFarOf(ENGINEER_2, 'the start'),
  endCommit: 'the question',
});
const ASKED = cardWith([...REVIEWED, asksAs('user')]);
const ASKS_ARCHITECT = asksAs('architect');
const EXPERT = nextStep({ plan: twoTasks, events: [...REVIEWED, ASKS_ARCHITECT] }) as RoleStep;
const ANSWERED: CardEvent = { kind: 'answered', ...accepted(EXPERT, { fields: { answer: ANSWER } }) };
const start = commitOf('the start').slice(0, 12);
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
] satisfies [string, CardOnBranch, Partial<BranchReports>, number, string][]) {
  test(`the walk stops at the first step that is not proven: ${what}`, () => {
    const walk = walked(card, changed);
    assert.equal(walk.unclear, unclear);
    assert.deepEqual(walk.progress.events, card.progress.events.slice(0, kept));
    assert.equal(walk.checked.length, kept);
  });
}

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
    progress.plan?.map(({ reason }) => reason),
    ['decided', 'later'],
  );
  assert.deepEqual(designFiles, ['lib/designed.ts']);
  const before = cardBefore('tech-lead card r2', failsTwice);
  assert.deepEqual(
    walked(before, { plan, design }).progress.plan?.map(({ reason }) => reason),
    ['at first'],
  );
});

test('a card whose criteria were edited keeps its finished tasks', () => {
  const plan = twoTasks.map((task) => ({ ...task, criteria: ['C7'] }));
  const walk = walked(cardWith(REVIEWED, plan));
  assert.equal(walk.unclear, null);
  assert.equal(nameOf(nextAfter(walk)), 'engineer 2 r1');
  assert.deepEqual(walk.progress.plan?.[0].criteria, ['C7']);
});

const TASK_2_BUILT = cardBefore('reviewer 2 r1');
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
  assert.equal(walk.provenUpTo, commitOf('the question, event 4'));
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
  const refusal = { refused: 'the branch has code, but no step that built any of it can be proven' };
  for (const card of [TASK_2_BUILT, ON_REVIEWED]) {
    const { recorded, reports, elsewhere } = card;
    const allGone = { ...reports, ...CODE, fullCommit: () => null };
    assert.deepEqual(walkTheChain(recorded, allGone, elsewhere), refusal);
  }
  const nothingWritten = { ...ON_REVIEWED.reports, ...CODE, all: () => [] };
  assert.deepEqual(walkTheChain(null, nothingWritten, ON_REVIEWED.elsewhere), refusal);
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

const UNCLEAR: CardEvent = { kind: 'place-unclear', what: 'The Engineer (task 2, round 1): its report is gone' };
const LOOKING: CardEvent[] = [...REVIEWED, UNCLEAR];
const LOOK = nextStep({ plan: twoTasks, events: LOOKING }) as RoleStep;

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
  assert.equal(nextAfter(walk).answers[0].answer, 'Nothing is built.');
});
