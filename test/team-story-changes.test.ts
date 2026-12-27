import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, LandingFailure, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { becauseOf } from '../lib/team/core/ticket/story-changes.ts';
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
  'claude-back': [[{ kind: 'claude-back' }, 'Claude answers again']],
  'others-committed': [[{ kind: 'others-committed', from: 'a', to: 'b' }, 'others committed to the branch']],
  'base-merged': [[{ kind: 'base-merged' }, 'temper merged the base branch']],
  'scratch-cleared': [[{ kind: 'scratch-cleared' }, 'temper took .scratch/ out of the branch']],
  'ready-to-merge': [[{ kind: 'ready-to-merge' }, 'the pull request is ready to merge']],
  'place-unclear': [[{ kind: 'place-unclear', what: BY_A_ROLE }, 'temper could not tell where the card was']],
  stopped: [[{ kind: 'stopped', soFar: SO_FAR }, 'temper stopped']],
} satisfies Record<CardEvent['kind'], [CardEvent, string][]>;

test('why it is the turn of this step comes from the last event, and is never what somebody wrote', () => {
  for (const [event, because] of Object.values(BECAUSE).flat() as [CardEvent, string][]) {
    assert.equal(becauseOf([{ kind: 'retried' }, event]), because);
    assert.ok(!because.includes(BY_A_ROLE));
  }
});

test('before the first event, it is that temper has claimed the card', () => {
  assert.equal(becauseOf([]), 'temper has claimed the card');
});
