import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, FailedWork, LandingFailure } from '../lib/team/core/decisions/history.ts';
import { LOOPS, whatNow, type Judge } from '../lib/team/core/decisions/loops.ts';
import type { DoneHandoff, Finding, PreviousAnswer, Role, TaskRef } from '../lib/team/core/types.ts';

type Outcome = Partial<Pick<DoneHandoff, 'fields' | 'findings' | 'previous'>>;
type Answer = ReturnType<typeof whatNow>;

function roundBy(role: Role, outcome: Outcome = {}, task: TaskRef = 'card'): FailedWork {
  const report = { sessionId: 's1', summary: 'Did the job.', fields: {}, proof: [], findings: [], previous: [] };
  const handoff: DoneHandoff = { ...report, kind: 'done', role, task, round: 1, ...outcome };
  return { kind: 'round', handoff, startCommit: 'a', endCommit: 'b' };
}

const blocking = (id: string): Finding => ({ id, severity: 'blocking', location: 'lib/a.ts:3', text: 'it is wrong' });
const minor = (id: string): Finding => ({ id, severity: 'minor', location: null, text: 'it could be better' });
const still = (id: string): PreviousAnswer => ({ id, status: 'still', text: 'it is wrong' });
const fixed = (id: string): PreviousAnswer => ({ id, status: 'fixed', text: '' });
const landing = (failure: LandingFailure): FailedWork => ({ kind: 'landing-failed', failure });

const GATE = landing({ reason: 'land-failed', detail: 'pnpm test failed' });
const RED_CI = landing({ reason: 'ci-failed', commit: 'c1', checks: ['CI / test'], log: 'not ok 1' });
const CONFLICT = landing({ reason: 'conflict', files: ['lib/a.ts'] });
const READY: CardEvent = { kind: 'ready-to-merge' };
const FIX = roundBy('engineer');
const DECISION = roundBy('tech-lead', { fields: { answer: 'Do it another way.' } });

const reviewed = (outcome: Outcome, task: TaskRef = 1) => roundBy('reviewer', outcome, task);
const described = (outcome: Outcome) => roundBy('tech-writer', outcome);
const tested = (criteria: string, docs: string) =>
  roundBy('qa', { fields: { result: 'fail', criteria: [criteria], docs } });
const checked = (ask: string) => (outcome: Outcome) => roundBy('check', { ...outcome, fields: { ask } });

const PRODUCT_FAILS = tested('C1 fail — it is empty', 'pass — they are right');
const DOCS_FAIL = tested('C1 pass — it exports', 'fail — no flag');
const BOTH_FAIL = tested('C1 fail — it is empty', 'fail — no flag');

// Each failure brings a new finding, so that only the count decides.
function newFindings(report: (outcome: Outcome) => FailedWork, prefix: string): [FailedWork, FailedWork, FailedWork] {
  return [
    report({ findings: [blocking(`${prefix}1`)] }),
    report({ findings: [blocking(`${prefix}2`)], previous: [fixed(`${prefix}1`)] }),
    report({ findings: [blocking(`${prefix}3`)], previous: [fixed(`${prefix}2`)] }),
  ];
}

for (const [what, judge, task, [first, second, third], decider] of [
  ['the Reviewer blocks', 'reviewer', 1, newFindings(reviewed, 'R'), 'tech-lead'],
  ['the Tech writer finds a code problem', 'tech-writer', 'card', newFindings(described, 'W'), 'tech-lead'],
] satisfies [string, Judge, TaskRef, [FailedWork, FailedWork, FailedWork], Role][]) {
  test(`${what}, the 1st time: fix`, () => {
    assert.equal(whatNow([first], judge, task), 'fix');
  });

  test(`${what}, the 2nd time in a row with a new finding: fix`, () => {
    assert.equal(whatNow([first, FIX, second], judge, task), 'fix');
  });

  test(`${what}, the 3rd time in a row: the ${decider} decides`, () => {
    assert.equal(whatNow([first, FIX, second, FIX, third], judge, task), 'decide');
    assert.equal(LOOPS[judge].decider(third), decider);
  });
}

for (const [what, judge, task, report, id] of [
  ['the Reviewer blocks', 'reviewer', 1, reviewed, 'R1'],
  ['the Tech writer finds a code problem', 'tech-writer', 'card', described, 'W1'],
] satisfies [string, Judge, TaskRef, (outcome: Outcome) => FailedWork, string][]) {
  test(`${what}, the 2nd time in a row with the same finding: somebody decides`, () => {
    const again = report({ findings: [blocking(id)], previous: [still(id)] });
    assert.equal(whatNow([report({ findings: [blocking(id)] }), FIX, again], judge, task), 'decide');
  });
}

for (const [what, judge, [first, second, third], decider] of [
  ['the product fails QA', 'qa', [PRODUCT_FAILS, PRODUCT_FAILS, PRODUCT_FAILS], 'tech-lead'],
  ['only the docs fail QA', 'qa', [DOCS_FAIL, DOCS_FAIL, DOCS_FAIL], 'tech-lead'],
  ['both fail QA', 'qa', [BOTH_FAIL, BOTH_FAIL, BOTH_FAIL], 'tech-lead'],
  ['the Check blocks and asks the Architect', 'check', newFindings(checked('architect'), 'K'), 'architect'],
  ['the Check blocks and asks the Tech lead', 'check', newFindings(checked('tech-lead'), 'K'), 'tech-lead'],
  ['a gate, then CI, then a conflict fails the landing', 'landing', [GATE, RED_CI, CONFLICT], 'tech-lead'],
] satisfies [string, Judge, [FailedWork, FailedWork, FailedWork], Role][]) {
  test(`${what}, the 1st time: fix`, () => {
    assert.equal(whatNow([first], judge, 'card'), 'fix');
  });

  test(`${what}, the 2nd time in a row: the ${decider} decides`, () => {
    assert.equal(whatNow([first, FIX, second], judge, 'card'), 'decide');
    assert.equal(LOOPS[judge].decider(second), decider);
  });

  test(`${what}, the 3rd time in a row: the user is asked`, () => {
    assert.equal(whatNow([first, FIX, second, DECISION, FIX, third], judge, 'card'), 'ask-user');
  });
}

test('the last Check names who decides, not the one before', () => {
  const findings = [blocking('K1')];
  const events = [checked('architect')({ findings }), FIX, checked('tech-lead')({ findings })];
  assert.equal(whatNow(events, 'check', 'card'), 'decide');
  assert.equal(LOOPS.check.decider(events[2]), 'tech-lead');
});

test('a blocking Check that names nobody is a mistake in temper', () => {
  assert.throws(() => LOOPS.check.decider(roundBy('check', { findings: [blocking('K1')] })), {
    message: 'the Check blocked, but its report does not say who decides',
  });
});

const R1_BLOCKS = reviewed({ findings: [blocking('R1')] });
const R1_AGAIN = reviewed({ findings: [blocking('R1')], previous: [still('R1')] });
const R2_BLOCKS = reviewed({ findings: [blocking('R2')], previous: [fixed('R1')] });

for (const [what, before, now, answer] of [
  [
    'blocking before, and still open but minor now',
    R1_BLOCKS,
    reviewed({ findings: [minor('R1'), blocking('R2')], previous: [still('R1')] }),
    'fix',
  ],
  [
    'minor before, and still open and blocking now',
    reviewed({ findings: [minor('R1'), blocking('R2')] }),
    reviewed({ findings: [blocking('R1')], previous: [still('R1'), fixed('R2')] }),
    'fix',
  ],
  [
    'fixed, with its id used again for something else',
    R1_BLOCKS,
    reviewed({ findings: [blocking('R1')], previous: [fixed('R1')] }),
    'fix',
  ],
  ['blocking in both rounds and still open', R1_BLOCKS, R1_AGAIN, 'decide'],
] satisfies [string, FailedWork, FailedWork, Answer][]) {
  test(`a finding that is ${what}: ${answer}`, () => {
    assert.equal(whatNow([before, FIX, now], 'reviewer', 1), answer);
  });
}

for (const [what, events, judge, task] of [
  ['a clean review', [R1_BLOCKS, FIX, R2_BLOCKS, FIX, reviewed({}), R1_BLOCKS], 'reviewer', 1],
  ['a pull request that was ready to merge', [GATE, FIX, READY, RED_CI], 'landing', 'card'],
  ['a QA that passed', [PRODUCT_FAILS, FIX, roundBy('qa'), DOCS_FAIL], 'qa', 'card'],
  ['a pass after a decision', [GATE, FIX, GATE, DECISION, FIX, READY, CONFLICT], 'landing', 'card'],
] satisfies [string, CardEvent[], Judge, TaskRef][]) {
  test(`the count starts again after ${what}`, () => {
    assert.equal(whatNow(events, judge, task), 'fix');
  });
}

test('product and docs failures share the count of QA', () => {
  assert.equal(whatNow([PRODUCT_FAILS, FIX, DOCS_FAIL], 'qa', 'card'), 'decide');
});

test('the failures of one task do not count for another, nor for the whole card', () => {
  const blocks = (task: TaskRef) => reviewed({ findings: [blocking('R1')], previous: [still('R1')] }, task);
  assert.equal(whatNow([blocks(1), FIX, blocks(1), blocks(2)], 'reviewer', 2), 'fix');
  assert.equal(whatNow([blocks(1), FIX, blocks(1), blocks('card')], 'reviewer', 'card'), 'fix');
});

test('a decision that was made gives one fix, and nobody decides twice', () => {
  assert.equal(whatNow([GATE, FIX, GATE, DECISION], 'landing', 'card'), 'fix');
  assert.equal(whatNow([GATE, FIX, GATE, DECISION, FIX], 'landing', 'card'), 'fix');
});

test('a failure after a decision asks the user, also with a new finding in a loop that allows two fixes', () => {
  assert.equal(whatNow([R1_BLOCKS, FIX, R1_AGAIN, DECISION, FIX, R2_BLOCKS], 'reviewer', 1), 'ask-user');
});

test("a review that blocks the fix the Check's decision asked for starts a count of its own", () => {
  const check = checked('tech-lead')({ findings: [blocking('K1')] });
  const review = reviewed({ findings: [blocking('R1')] }, 'card');
  const events = [check, FIX, check, DECISION, FIX, review];
  assert.equal(whatNow(events, 'reviewer', 'card'), 'fix');
  assert.equal(whatNow([...events, FIX, reviewed({}, 'card'), check], 'check', 'card'), 'ask-user');
});

test("a decision about a review inside the Check's fix is not one about the Check", () => {
  const check = checked('tech-lead')({ findings: [blocking('K1')] });
  const review = reviewed({ findings: [blocking('R1')], previous: [still('R1')] }, 'card');
  const events = [check, FIX, review, FIX, review, DECISION, FIX, reviewed({}, 'card'), check];
  assert.equal(whatNow(events, 'check', 'card'), 'decide');
});

test('the design and the plan are no decisions', () => {
  const plan = roundBy('tech-lead', { fields: { points: '3' } });
  assert.equal(whatNow([GATE, plan, FIX, GATE], 'landing', 'card'), 'decide');
});

const ANSWERED: CardEvent = { kind: 'user-answered', answer: 'Quote every field.', comments: ['m1'] };
const RETRIED: CardEvent = { kind: 'retried' };
const SENT_UP = roundBy('engineer', { fields: { 'outside-design': ['README.md — a line is gone'] } });
const FAILED_DECISION: CardEvent[] = [GATE, FIX, GATE, DECISION, FIX, GATE];
const SENT_UP_AGAIN: CardEvent[] = [GATE, SENT_UP, DECISION, SENT_UP];

for (const [what, stopped, trouble] of [
  ['a fix that failed after the decision', FAILED_DECISION, [FIX, GATE]],
  ['a file that was sent up again after the decision', SENT_UP_AGAIN, [SENT_UP]],
] satisfies [string, CardEvent[], CardEvent[]][]) {
  const landing = (...later: CardEvent[]) => whatNow([...stopped, ...later], 'landing', 'card');

  test(`${what} asks the user, and a move to Ready gives one more fix`, () => {
    assert.equal(landing(), 'ask-user');
    assert.equal(landing(RETRIED), 'fix');
    assert.equal(landing(RETRIED, ...trouble), 'ask-user');
    assert.equal(landing(RETRIED, ...trouble, RETRIED), 'fix');
  });

  test(`the user's answer to ${what} gives a fix, also when the role that fixes stops and is retried`, () => {
    assert.equal(landing(ANSWERED), 'fix');
    assert.equal(landing(ANSWERED, { kind: 'stopped', soFar: null }, RETRIED), 'fix');
  });
}

test("the counts start at 0 after the user's answer, and a decision comes before the user is asked again", () => {
  const answered = [...FAILED_DECISION, ANSWERED, FIX, GATE];
  assert.equal(whatNow(answered, 'landing', 'card'), 'fix');
  assert.equal(whatNow([...answered, FIX, GATE], 'landing', 'card'), 'decide');
  assert.equal(whatNow([...answered, FIX, GATE, DECISION, FIX, GATE], 'landing', 'card'), 'ask-user');
});

test("a file that is sent up after the user's answer goes to the Architect, and then to the user", () => {
  const sentUp = [...SENT_UP_AGAIN, ANSWERED, SENT_UP];
  assert.equal(whatNow(sentUp, 'landing', 'card'), 'decide');
  assert.equal(whatNow([...sentUp, DECISION], 'landing', 'card'), 'fix');
  assert.equal(whatNow([...sentUp, DECISION, SENT_UP], 'landing', 'card'), 'ask-user');
});

test('a file that is sent up in the one more fix asks the user at once, and the Architect only after an answer', () => {
  const sentUp = [...FAILED_DECISION, RETRIED, SENT_UP];
  assert.equal(whatNow(sentUp, 'landing', 'card'), 'ask-user');
  assert.equal(whatNow([...sentUp, RETRIED], 'landing', 'card'), 'fix');
  const answered = [...sentUp, ANSWERED];
  assert.equal(whatNow(answered, 'landing', 'card'), 'fix');
  assert.equal(whatNow([...answered, SENT_UP], 'landing', 'card'), 'decide');
  assert.equal(whatNow([...answered, SENT_UP, DECISION], 'landing', 'card'), 'fix');
  assert.equal(whatNow([...answered, SENT_UP, DECISION, SENT_UP], 'landing', 'card'), 'ask-user');
});

for (const [what, before, trouble] of [
  ['a fix that fails', [GATE, FIX, GATE], [FIX, GATE]],
  ['a file that is sent up again', [GATE, SENT_UP], [SENT_UP]],
] satisfies [string, CardEvent[], CardEvent[]][]) {
  test(`${what} after a decision that the user helped with asks the user`, () => {
    assert.equal(whatNow([...before, ANSWERED, DECISION, ...trouble], 'landing', 'card'), 'ask-user');
  });
}

for (const said of [ANSWERED, RETRIED]) {
  test(`${said.kind} while the senior role decides leaves the decision to that role`, () => {
    assert.equal(whatNow([GATE, FIX, GATE, { kind: 'stopped', soFar: null }, said], 'landing', 'card'), 'decide');
  });
}

test('a judge that has not failed is a mistake in temper', () => {
  assert.throws(() => whatNow([reviewed({})], 'reviewer', 1), {
    message: 'the Reviewer has not failed on task 1, so nothing is to be fixed',
  });
});
