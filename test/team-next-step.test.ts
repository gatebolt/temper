import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AcceptedRound, CardEvent, LandingFailure, Progress } from '../lib/team/core/decisions/history.ts';
import { nextStep, turnAfter, type RoleStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { findingIdsOf } from '../lib/team/core/note.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { reviewRecord } from '../lib/team/core/ticket/review-record.ts';
import type { DoneHandoff, Finding, Model, Role, TaskRef } from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

type Outcome = Partial<Pick<DoneHandoff, 'fields' | 'findings' | 'previous'>>;
type Script = { rounds?: Record<string, Outcome>; landings?: LandingFailure[] };
type Walk = { order: string[]; roleSteps: RoleStep[]; events: CardEvent[] };

const NOTHING_DONE: Progress = { plan: null, events: [] };

function planned(n: number, model: Model): PlanTask {
  const file = `lib/part-${n}.ts`;
  return { n, name: `Part ${n}`, model, reason: `why task ${n} gets ${model}`, files: [file], tests: [], criteria: [] };
}

const oneTask = [planned(1, 'Sonnet')];
const twoTasks = [planned(1, 'Haiku'), planned(2, 'Opus')];

function blockingFinding(id: string): Finding {
  return { id, severity: 'blocking', location: 'lib/a.ts:3', text: `${id} is wrong` };
}

function minorFinding(id: string): Finding {
  return { id, severity: 'minor', location: null, text: `${id} could be better` };
}

const found = (...findings: Finding[]): Outcome => ({ findings });
const testedAs = (c2: 'pass' | 'fail', docs: 'pass' | 'fail'): Outcome => ({
  fields: {
    level: '1',
    result: 'fail',
    criteria: ['C1 pass — it exports', `C2 ${c2} — a comma splits a field`],
    docs: `${docs} — the README on the flag`,
  },
});
const NOTHING_TO_FIX: Outcome = { fields: { 'nothing-to-fix': 'the runner had no disk space' } };
const CI_FAILED: LandingFailure = { reason: 'ci-failed', commit: 'c1', log: 'no space left' };
const GATE_FAILED: LandingFailure = { reason: 'land-failed', detail: 'pnpm test failed' };
const CONFLICT: LandingFailure = { reason: 'conflict', files: ['lib/a.ts'] };

const nameOf = (step: Step) => (step.kind === 'run' ? `${step.role} ${step.task} r${step.round}` : step.kind);

function accepted(step: RoleStep, outcome: Outcome = {}): AcceptedRound {
  const { role, task, round } = step;
  return {
    handoff: {
      kind: 'done',
      role,
      task,
      round,
      sessionId: nameOf(step),
      summary: 'Did the job.',
      fields: {},
      proof: [],
      findings: [],
      previous: [],
      ...outcome,
    },
    startCommit: `before ${nameOf(step)}`,
    endCommit: `after ${nameOf(step)}`,
  };
}

function eventAfter(step: Step, { rounds = {} }: Script, failure: LandingFailure | undefined): CardEvent {
  switch (step.kind) {
    case 'run':
      return { kind: 'round', ...accepted(step, rounds[nameOf(step)]) };
    case 'merge-base':
      return { kind: 'base-merged' };
    case 'clear-scratch':
      return { kind: 'scratch-cleared' };
    case 'land':
      return failure === undefined ? { kind: 'ready-to-merge' } : { kind: 'landing-failed', failure };
  }
}

// Works on the card until it is ready to merge. The script says what a round or a landing came to, if it did not pass.
function follow(plan: PlanTask[], script: Script = {}): Walk {
  const landings = [...(script.landings ?? [])];
  const walk: Walk = { order: [], roleSteps: [], events: [] };
  while (walk.events.at(-1)?.kind !== 'ready-to-merge') {
    assert.ok(walk.order.length < 50, `the card never lands: ${walk.order.join(', ')}`);
    const isPlanned = walk.events.some((event) => event.kind === 'round' && event.handoff.role === 'tech-lead');
    const step = nextStep({ plan: isPlanned ? plan : null, events: walk.events });
    walk.order.push(nameOf(step));
    if (step.kind === 'run') walk.roleSteps.push(step);
    walk.events.push(eventAfter(step, script, step.kind === 'land' ? landings.shift() : undefined));
  }
  return walk;
}

function orderAfter(name: string, { order }: Walk): string[] {
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return order.slice(order.indexOf(name) + 1);
}

function stepNamed(name: string, { roleSteps, order }: Walk): RoleStep {
  const step = roleSteps.find((candidate) => nameOf(candidate) === name);
  assert.ok(step, `${name} is not in ${order.join(', ')}`);
  return step;
}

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
  ['the log of red CI', { landings: [CI_FAILED] }, { from: 'watcher', reason: 'ci-failed', log: 'no space left' }],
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
    const record = reviewRecord(follow(twoTasks, { rounds }).events).split('\n');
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
  const during = (name: string): Progress => ({ plan: twoTasks, events: events.slice(0, order.indexOf(name)) });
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
  const progress = { plan: twoTasks, events: events.slice(0, order.indexOf('reviewer card r1')) };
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
  assert.throws(() => nextStep({ plan: oneTask, events }), {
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
      message: `the Engineer had nothing to fix on ${work}, but only red CI may need no fix`,
    });
  });
}
