import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { CardEvent, LandingFailure, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { withInvestigation } from '../lib/team/core/ticket/investigations.ts';
import {
  becauseOf,
  couldNotLookAt,
  lookEnded,
  roleEnded,
  type LookOnCard,
} from '../lib/team/core/ticket/story-changes.ts';
import { newStory, type CardStory, type StepCost } from '../lib/team/core/ticket/story.ts';
import type { SessionTestRuns } from '../lib/team/core/ticket/test-runs.ts';
import type { DoneHandoff, Finding, HandoffName, QuestionHandoff } from '../lib/team/core/types.ts';

const BY_A_ROLE = 'Written by a role or a person.';
const REVIEWER: HandoffName = { role: 'reviewer', task: 1, round: 1, sessionId: 'a-session' };
const ARCHITECT: HandoffName = { role: 'architect', task: 'card', round: 1, sessionId: 'a-session' };
const COMMITS = { startCommit: 'a', endCommit: 'b' };
const SO_FAR: RoundSoFar = { startCommit: 'a', sessions: [], failedTries: [], model: 'Opus', reason: BY_A_ROLE };

const blocking = (id: string): Finding => ({ id, severity: 'blocking', location: BY_A_ROLE, text: BY_A_ROLE });
const minor = (id: string): Finding => ({ id, severity: 'minor', location: null, text: BY_A_ROLE });
const done = (name: HandoffName, more: Partial<DoneHandoff> = {}): DoneHandoff => ({
  ...name,
  kind: 'done',
  summary: BY_A_ROLE,
  fields: { answer: BY_A_ROLE },
  proof: [],
  findings: [],
  previous: [],
  ...more,
});
const asking = (to: QuestionHandoff['to']): QuestionHandoff => ({
  ...REVIEWER,
  kind: 'question',
  summary: BY_A_ROLE,
  to,
  questions: [BY_A_ROLE],
});
const round = (handoff: DoneHandoff) => ({ kind: 'round', handoff, ...COMMITS }) as const;
const asked = (to: QuestionHandoff['to']) =>
  ({ kind: 'asked', handoff: asking(to), soFar: SO_FAR, endCommit: 'b' }) as const;
const landingFailed = (failure: LandingFailure) => ({ kind: 'landing-failed', failure }) as const;

const FOUND = [blocking('R1'), minor('R2'), blocking('R3')];

const BECAUSE = {
  'built-as': [[{ kind: 'built-as', type: 'chore', docsOnly: false }, 'you took the label docs-only off']],
  round: [
    [round(done(ARCHITECT)), 'the Architect has finished'],
    [round(done(REVIEWER, { findings: [minor('R2')] })), 'the Reviewer (task 1) has finished'],
    [round(done(REVIEWER, { findings: FOUND })), 'the Reviewer (task 1) found R1, R3'],
    [round(done({ ...ARCHITECT, role: 'qa' }, { fields: { result: 'fail' } })), 'QA found something that fails'],
  ],
  asked: [
    [asked('architect'), 'the Reviewer (task 1) has a question for the Architect'],
    [asked('user'), 'the Reviewer (task 1) has a question for you'],
  ],
  answered: [[{ kind: 'answered', handoff: done(ARCHITECT), ...COMMITS }, 'the Architect has answered']],
  'gate-in-doubt': [
    [
      { kind: 'gate-in-doubt', handoff: done({ ...ARCHITECT, role: 'check' }), ...COMMITS },
      'a gate failed in the Check',
    ],
  ],
  'landing-failed': [
    [landingFailed({ reason: 'land-failed', detail: BY_A_ROLE }), 'the gates failed'],
    [
      landingFailed({ reason: 'ci-failed', commit: 'a', checks: [BY_A_ROLE], log: BY_A_ROLE }),
      'CI failed on the pull request',
    ],
    [landingFailed({ reason: 'conflict', files: [BY_A_ROLE] }), 'the pull request conflicts with the base branch'],
  ],
  commented: [
    [
      { kind: 'commented', comments: [{ id: 'c1', author: 'ana', text: BY_A_ROLE, place: null }] },
      'there are new comments on the pull request',
    ],
  ],
  'user-answered': [[{ kind: 'user-answered', answer: BY_A_ROLE, comments: ['c1'] }, 'you answered']],
  retried: [[{ kind: 'retried' }, 'you moved the card to Ready']],
  'fix-did-not-help': [[{ kind: 'fix-did-not-help' }, 'the first fix did not help']],
  'claude-back': [[{ kind: 'claude-back' }, 'Claude answers again']],
  'others-committed': [[{ kind: 'others-committed', from: 'a', to: 'b' }, 'others committed to the branch']],
  'base-merged': [[{ kind: 'base-merged' }, 'temper merged the base branch']],
  'scratch-cleared': [[{ kind: 'scratch-cleared' }, 'temper took .scratch/ out of the branch']],
  'ready-to-merge': [[{ kind: 'ready-to-merge' }, 'the pull request is ready to merge']],
  'place-unclear': [[{ kind: 'place-unclear', what: BY_A_ROLE }, 'temper could not tell where the card was']],
  'memory-full': [
    [
      {
        kind: 'memory-full',
        worker: { role: 'engineer', task: 1, round: 1 },
        soFar: SO_FAR,
        tip: 'b',
        tokens: null,
        next: 'split',
      },
      'the memory of a role was full',
    ],
  ],
  'split-made': [[{ kind: 'split-made', tickets: ['KAN-41', 'KAN-42'] }, 'temper made the sub-tickets']],
  'piece-moved': [
    [{ kind: 'piece-moved', ticket: 'KAN-42', to: 'held', wasBeingPlanned: false }, 'you moved a sub-ticket'],
  ],
  'piece-dropped': [
    [
      { kind: 'piece-dropped', ticket: 'KAN-42', tasks: [2], undone: null },
      'temper dropped what was not finished of a sub-ticket',
    ],
  ],
  stopped: [[{ kind: 'stopped', soFar: SO_FAR }, 'temper stopped']],
} satisfies Record<CardEvent['kind'], [CardEvent, string][]>;

test('why it is the turn of this step comes from the last event, and is never what somebody wrote', () => {
  for (const [event, because] of Object.values(BECAUSE).flat() as [CardEvent, string][]) {
    assert.equal(becauseOf([{ kind: 'retried' }, event]), because);
    assert.ok(!because.includes(BY_A_ROLE));
  }
});

test('on a card that has only begun, it is that temper has claimed the card', () => {
  assert.equal(becauseOf([{ kind: 'built-as', type: 'chore', docsOnly: true }]), 'temper has claimed the card');
});

test('before the first event, it is that temper has claimed the card', () => {
  assert.equal(becauseOf([]), 'temper has claimed the card');
});

const LOOK: LookOnCard = {
  at: 1_000,
  worker: 'the Engineer (task 2)',
  ticket: 'KAN-1',
  about: { role: 'engineer', task: 2 },
  quietMinutes: 15,
  running: null,
  verdict: { result: 'working', cause: 'the test reads `a.csv`', evidence: [] },
  stopBecause: null,
  temperDid: 'left-alone',
  metOutage: false,
  session: null,
};
const testRunsOf = (sessionId: string, from: string): SessionTestRuns => ({
  at: 2_000,
  from,
  sessionId,
  runs: [{ at: 1_500, command: 'npm test', result: 'passed', isHidden: false }],
  problem: null,
});
const LOOKED = 'The Investigator looked at the Engineer (task 2), quiet for 15 minutes';

test('a look goes on the card with its cost, note and report, and leaves what is now and next to the role', () => {
  const story = { ...newStory(0), now: 'the Engineer (task 2) is at work', next: 'the Reviewer (task 2)' };
  const to = 'the Investigator, about the Engineer (task 2)';
  const [note, log] = ['start-message.md', 'log.md'].map((name) => ({ name, url: `https://k/${name}` }));
  const session = {
    sessionId: 'a-session',
    endedAt: 2_000,
    cost: 0.25,
    note: 'Quiet session:',
    noteLinks: [note],
    report: 'look: working',
    ending: ['exit: code 0'],
    links: [log],
    missing: [{ name: 'a.jsonl', reason: 'it is empty', keptAt: null }],
    testRuns: testRunsOf('a-session', to),
  };
  const { investigations, ...others } = lookEnded(story, { ...LOOK, session });
  assert.deepEqual(investigations, withInvestigation('KAN-1', [], LOOK));
  assert.deepEqual(others, {
    steps: [
      { at: 2_000, text: `${LOOKED}: working, the test reads \\\`a.csv\\\``, cost: 0.25 },
      { at: 2_000, text: 'a.jsonl is not attached: it is empty. There is no copy of it', cost: 'none' },
    ],
    notes: [{ at: 1_000, to, text: 'Quiet session:', links: [note] }],
    reports: [
      { at: 2_000, from: to, sessionId: 'a-session', text: 'look: working', ending: ['exit: code 0'], links: [log] },
    ],
    testRuns: [session.testRuns],
  });
});

test('a role that ended brings its test runs in the same change as its report, once for each session', () => {
  const testRuns = testRunsOf('a-session', 'the Engineer (task 2)');
  const end = {
    at: 2_000,
    worker: 'the Engineer (task 2)',
    sessionId: 'a-session',
    end: 'The Engineer (task 2): done',
    cost: 0.25,
    report: 'done',
    ending: [],
    links: [],
    missing: [],
    next: null,
    testRuns,
  };
  const story = { ...newStory(0), testRuns: [testRuns, testRunsOf('b', 'the Check')] };
  const changed = roleEnded(story, end);
  assert.deepEqual([changed.reports?.length, changed.testRuns], [1, story.testRuns]);
});

test('a look that could not start is one step without a cost, and a very long cause is cut', () => {
  const verdict = { result: 'failed', cause: 'x'.repeat(9_000), evidence: [] } as const;
  const { steps, notes, reports } = lookEnded(newStory(0), { ...LOOK, verdict });
  assert.deepEqual(steps, [{ at: 1_000, text: `${LOOKED}: failed, ${'x'.repeat(500)} … cut to fit`, cost: 'none' }]);
  assert.deepEqual([notes, reports], [[], []]);
});

test('the step of a look after one minute says 1 minute', () => {
  const { steps } = lookEnded(newStory(0), { ...LOOK, quietMinutes: 1 });
  assert.match(steps[0].text, /^The Investigator looked at the Engineer \(task 2\), quiet for 1 minute: working/);
});

describe('looks that meet an outage', () => {
  const meets = (story: CardStory, more: Partial<LookOnCard>): CardStory => ({
    ...story,
    ...lookEnded(story, {
      ...LOOK,
      verdict: { result: 'failed', cause: 'no', evidence: [] },
      metOutage: true,
      ...more,
    }),
  });
  const costing = (cost: StepCost): Partial<LookOnCard> => ({
    session: {
      sessionId: 'a',
      endedAt: 2_000,
      cost,
      note: null,
      noteLinks: [],
      report: null,
      ending: [],
      links: [],
      missing: [],
      testRuns: { ...testRunsOf('a', 'the Investigator'), runs: [] },
    },
  });
  const first = meets(newStory(0), costing(0.25));

  test('one after another they share a step, with the cost of all, and each has its report', () => {
    const { steps, reports } = meets(meets(first, costing(0.5)), costing('none'));
    assert.deepEqual(
      steps.map(({ text, cost }) => [text, cost]),
      [[`${LOOKED}: failed, no. 3 looks in a row met this outage`, 0.75]],
    );
    assert.equal(reports.length, 3);
  });

  test('a cost that is not known stays on the card beside the known ones', () => {
    const { steps } = meets(first, costing('unknown'));
    assert.deepEqual(
      steps.map(({ cost }) => cost),
      [0.25, 'unknown'],
    );
  });

  test('a look after the role spoke has a step of its own', () => {
    const MINUTE = 60_000;
    const later = (minutes: number, quietMinutes: number) =>
      meets(first, { at: minutes * MINUTE, quietMinutes, ...costing(0.25) }).steps.length;
    assert.deepEqual([later(30, 30), later(30, 15)], [1, 2]);
  });

  test('a look at another role, and one that met something else, has a step of its own', () => {
    assert.equal(meets(first, { worker: 'the Reviewer (task 2)' }).steps.length, 2);
    const other = meets(first, { metOutage: false });
    assert.equal(other.steps.length, 2);
    assert.equal(meets(other, {}).steps.length, 3);
  });
});

test('why a quiet role could not be looked at: without an error nothing is quoted, and markup in one is escaped', () => {
  const said = (error: string) => couldNotLookAt('the Engineer (task 2)', 'billing', error).now;
  const start =
    "the Engineer (task 2) is quiet, and the Investigator could not look at it: Claude can't be used because of a billing problem";
  assert.ok(said('').startsWith(`${start}. To put that right: check the billing of the Claude account. temper looks`));
  assert.ok(said('see `a`\nand more').startsWith(`${start} (see \\\`a\\\` and more). To put that right: `));
});
