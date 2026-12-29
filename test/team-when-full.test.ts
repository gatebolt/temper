import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, RoundSoFar, Worker } from '../lib/team/core/decisions/history.ts';
import {
  isFromSplit,
  lastFull,
  tasksFromSplits,
  whenFull,
  type Filled,
  type WhenFull,
} from '../lib/team/core/decisions/when-full.ts';
import type { Fields, HandoffName, Role } from '../lib/team/core/types.ts';

const soFar: RoundSoFar = {
  startCommit: 'c1',
  sessions: ['s1'],
  failedTries: [],
  model: 'Sonnet',
  reason: 'as planned',
};

const engineerOn = (task: Worker['task'], round = 1): Worker => ({ role: 'engineer', task, round });
const REVIEWER: Worker = { role: 'reviewer', task: 2, round: 1 };
const WHOLE_CARD = engineerOn('card');

const NOTHING_REPORTED = { fields: {}, proof: [], findings: [], previous: [] };

function full(worker: Worker, next: 'split' | 'fresh', tip = 'c2'): CardEvent {
  return { kind: 'memory-full', worker, soFar, tip, tokens: 210_000, next };
}

function answered(role: Role, fields: Fields): CardEvent {
  const name: HandoffName = { role, task: 'card', round: 2, sessionId: 's2' };
  const report = { summary: 'Answered.', proof: [], findings: [], previous: [] };
  return {
    kind: 'answered',
    handoff: { ...name, ...report, kind: 'done', fields: { answer: 'Do this.', ...fields } },
    startCommit: 'c2',
    endCommit: 'c3',
  };
}

const splitInto = (into: number) => answered('tech-lead', { 'split-into': String(into) });
const split = (task: number, into: number) => [full(engineerOn(task), 'split'), splitInto(into)];

const cardSplit = answered('tech-lead', {
  plan: 'plan.md',
  split: ['3 points — Export — C2', '2 points — Import — C3'],
});
const builtTask3: CardEvent = {
  kind: 'round',
  handoff: { ...engineerOn(3), kind: 'done', sessionId: 's3', summary: 'Built.', ...NOTHING_REPORTED },
  startCommit: 'c3',
  endCommit: 'c4',
};

const FIRST_TIME = { hasNewCommit: false, hasNewFiles: false, timesInSession: 1 };
const LATER = { ...FIRST_TIME, timesInSession: 2 };
const SPLIT = split(2, 2);
const FRESH = [full(REVIEWER, 'fresh')];
const STOPPED: CardEvent = { kind: 'stopped', soFar };
const ANSWER_OF_USER: CardEvent = { kind: 'user-answered', answer: 'Go on as it is.', comments: ['comment-1'] };
const AFTER_ANSWER = [...SPLIT, STOPPED, ANSWER_OF_USER];
const AFTER_READY = [...SPLIT, STOPPED, { kind: 'retried' } satisfies CardEvent];
// The Tech lead asked the user, who let the task go on as it is.
const LEFT_WHOLE = [full(engineerOn(2), 'split'), ANSWER_OF_USER, splitInto(1)];
const onSplitTask = (what: string) => `an Engineer on a split task after ${what}`;

for (const [what, events, worker, found, expected] of [
  ['an Engineer on a task', [], engineerOn(2), FIRST_TIME, 'split'],
  ['an Engineer on a split task, with a new commit', SPLIT, engineerOn(2), { ...LATER, hasNewCommit: true }, 'split'],
  ['an Engineer on a split task, without one', SPLIT, engineerOn(2), FIRST_TIME, 'ask-user'],
  [
    'an Engineer on a split task, with changed files only',
    SPLIT,
    engineerOn(2),
    { ...FIRST_TIME, hasNewFiles: true },
    'ask-user',
  ],
  ['an Engineer on a new task of a split', SPLIT, engineerOn(3), FIRST_TIME, 'ask-user'],
  ['an Engineer on the task after a split', SPLIT, engineerOn(4), FIRST_TIME, 'split'],
  [onSplitTask("the user's answer"), AFTER_ANSWER, engineerOn(2), FIRST_TIME, 'carry-on'],
  [onSplitTask('a move to Ready'), AFTER_READY, engineerOn(2), FIRST_TIME, 'carry-on'],
  [onSplitTask("the user's answer, later, with nothing new"), AFTER_ANSWER, engineerOn(2), LATER, 'ask-user'],
  [
    onSplitTask("the user's answer, later, with new files"),
    AFTER_ANSWER,
    engineerOn(2),
    { ...LATER, hasNewFiles: true },
    'carry-on',
  ],
  [
    onSplitTask("the user's answer, with a new commit"),
    AFTER_ANSWER,
    engineerOn(2),
    { ...FIRST_TIME, hasNewCommit: true },
    'split',
  ],
  [
    onSplitTask("the user's answer and then a report"),
    [...AFTER_ANSWER, answered('architect', {})],
    engineerOn(2),
    FIRST_TIME,
    'ask-user',
  ],
  [
    onSplitTask("the user's answer and then a full memory"),
    [...AFTER_ANSWER, full(REVIEWER, 'fresh')],
    engineerOn(2),
    FIRST_TIME,
    'ask-user',
  ],
  [onSplitTask("the user's answer and then a stop"), [...AFTER_ANSWER, STOPPED], engineerOn(2), FIRST_TIME, 'carry-on'],
  [onSplitTask('the user left it whole'), LEFT_WHOLE, engineerOn(2), FIRST_TIME, 'carry-on'],
  [onSplitTask('the user left it whole, later, with nothing new'), LEFT_WHOLE, engineerOn(2), LATER, 'ask-user'],
  [
    onSplitTask("the user's answer and then a split"),
    [full(engineerOn(2), 'split'), ANSWER_OF_USER, splitInto(2)],
    engineerOn(2),
    FIRST_TIME,
    'ask-user',
  ],
  ['an Engineer on the whole card', SPLIT, WHOLE_CARD, FIRST_TIME, 'fresh'],
  ['a Reviewer on a task', [], REVIEWER, FIRST_TIME, 'fresh'],
  ['a Reviewer on a split task', SPLIT, REVIEWER, FIRST_TIME, 'fresh'],
  ['the fresh session, the first time', FRESH, REVIEWER, FIRST_TIME, 'carry-on'],
  ['the fresh session, later, with a new commit', FRESH, REVIEWER, { ...LATER, hasNewCommit: true }, 'carry-on'],
  ['the fresh session, later, with new files', FRESH, REVIEWER, { ...LATER, hasNewFiles: true }, 'carry-on'],
  ['the fresh session, later, with nothing new', FRESH, REVIEWER, LATER, 'ask-user'],
  ['the same role in its next round', FRESH, { ...REVIEWER, round: 2 }, FIRST_TIME, 'fresh'],
  ['the same role on another task', FRESH, { ...REVIEWER, task: 3 }, FIRST_TIME, 'fresh'],
  ['another role on that task', FRESH, engineerOn(2), FIRST_TIME, 'split'],
] satisfies [string, CardEvent[], Worker, Omit<Filled, 'worker'>, WhenFull][]) {
  test(`a full memory of ${what}: ${expected}`, () => {
    assert.equal(whenFull(events, { worker, ...found }), expected);
  });
}

test('the last full memory of a round is the newest one of that role in that round', () => {
  const events = [full(REVIEWER, 'fresh', 'older'), full(REVIEWER, 'fresh', 'newer'), full(engineerOn(3), 'split')];
  assert.equal(lastFull(events, REVIEWER)?.tip, 'newer');
  assert.equal(lastFull(events, { ...REVIEWER, round: 2 }), null);
});

for (const [what, events, tasks] of [
  ['no split', [full(REVIEWER, 'fresh')], []],
  ['one split', split(2, 3), [2, 3, 4]],
  ['a task that is split again', [...split(2, 2), ...split(2, 2)], [2, 3, 4]],
  ['the second task of a split that is split again', [...split(2, 2), ...split(3, 2)], [2, 3, 4]],
  ['a task that the user let go on as it is', [...split(4, 2), ...split(2, 1)], [2, 4, 5]],
  ['a later split before earlier numbers', [...split(4, 2), ...split(2, 3)], [2, 3, 4, 6, 7]],
  [
    "an answer of the Architect before the Tech lead's",
    [full(engineerOn(2), 'split'), answered('architect', {}), splitInto(2)],
    [2, 3],
  ],
  ['a split that is not answered yet', [...split(1, 2), full(engineerOn(3), 'split')], [1, 2]],
  ['a split of the card, when a later task has not started', [...split(2, 3), cardSplit], [2]],
  ['a split of the card, when a later task has started', [...split(2, 3), builtTask3, cardSplit], [2, 3]],
  ['a split of the card and then of a task', [cardSplit, ...split(2, 2)], [2, 3]],
  ['an answer of the Tech lead to a question', [answered('tech-lead', {})], []],
] satisfies [string, CardEvent[], number[]][]) {
  test(`the tasks from splits after ${what}`, () => {
    assert.deepEqual([...tasksFromSplits(events)].sort(), tasks);
  });
}

test('the whole card is never from a split', () => {
  assert.deepEqual([isFromSplit(SPLIT, 3), isFromSplit(SPLIT, 'card')], [true, false]);
});
