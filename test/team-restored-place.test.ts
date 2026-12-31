import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { commitAtStop, eventsToGoOnFrom, newCardToMake, withStop } from '../lib/team/core/decisions/restored-place.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import type { Walk } from '../lib/team/core/decisions/walk-the-chain.ts';
import type { Now } from '../lib/team/core/ticket/progress.ts';
import { accepted, follow, MAKES_CARD, twoTasks, planWith } from './helpers/follow-card.ts';

const STOPPED: Now = { kind: 'stopped', tip: null, answersBefore: null };
const BETWEEN: Now = { kind: 'temper' };
const ALL = follow(twoTasks);
const before = (name: string) => ALL.events.slice(0, ALL.order.indexOf(name));
const TO_ENGINEER = before('engineer 1 r1');
const ENGINEER = stepAfter(TO_ENGINEER);
const soFar: RoundSoFar = {
  startCommit: 'c1',
  sessions: ['s1'],
  failedTries: [],
  model: 'Haiku',
  reason: 'as planned',
};
const atWork = (worker: Pick<RoleStep, 'role' | 'task' | 'round'>): Now => ({ kind: 'role', worker, soFar });

function stepAfter(events: readonly CardEvent[]): RoleStep {
  const step = nextStep({ plan: planWith(twoTasks), events });
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

function walkOf(events: readonly CardEvent[], changed: Partial<Walk> = {}): Walk {
  const texts = { planText: null, designText: null, designFiles: null };
  return {
    progress: { plan: planWith(twoTasks), events },
    provenUpTo: 'proven',
    checked: [],
    unclear: null,
    ...texts,
    ...changed,
  };
}

test('what was at work has stopped, and a card that stopped already does not stop again', () => {
  const place = { ticket: 'KAN-1', branch: 'feat/KAN-1-x', events: [] };
  assert.deepEqual(withStop({ ...place, now: atWork(ENGINEER) }).events, [{ kind: 'stopped', soFar }]);
  assert.deepEqual(withStop({ ...place, now: BETWEEN }).events, [{ kind: 'stopped', soFar: null }]);
  assert.deepEqual(withStop({ ...place, now: STOPPED }).events, []);
});

test('a clear place is as it was', () => {
  const events: CardEvent[] = [...TO_ENGINEER, { kind: 'stopped', soFar }];
  assert.equal(eventsToGoOnFrom(walkOf(events), atWork(ENGINEER)), events);
  assert.equal(eventsToGoOnFrom(walkOf(events), STOPPED), events);
});

test('a Check at work keeps its place, though main is merged first', () => {
  const toCheck = before('check card r1');
  const events: CardEvent[] = [...toCheck, { kind: 'stopped', soFar }];
  assert.equal(eventsToGoOnFrom(walkOf(events), atWork(stepAfter(toCheck))), events);
});

test('an unclear place starts the round of the next role where the proof ends', () => {
  const { model, reason } = ENGINEER;
  const events = eventsToGoOnFrom(walkOf(TO_ENGINEER, { unclear: 'its report is gone' }), BETWEEN);
  assert.deepEqual(events.slice(TO_ENGINEER.length), [
    { kind: 'stopped', soFar: { startCommit: 'proven', sessions: [], failedTries: [], model, reason } },
    { kind: 'place-unclear', what: 'its report is gone' },
  ]);
});

test('an unclear place gives no round to a role that has a start of its own, or when no role is next', () => {
  const ownStart: CardEvent[] = [...TO_ENGINEER, { kind: 'stopped', soFar }];
  for (const events of [ownStart, before('merge-base')]) {
    const added = eventsToGoOnFrom(walkOf(events, { unclear: 'x' }), BETWEEN).slice(events.length);
    assert.deepEqual(added, [
      { kind: 'stopped', soFar: null },
      { kind: 'place-unclear', what: 'x' },
    ]);
  }
});

test('a role at work that is not the next one makes the place unclear', () => {
  const now = atWork({ role: 'qa', task: 'card', round: 1 });
  const events = eventsToGoOnFrom(walkOf([...TO_ENGINEER, { kind: 'stopped', soFar }]), now);
  assert.deepEqual(events.at(-1), {
    kind: 'place-unclear',
    what: 'QA (the whole card, round 1) was at work, but it is not the step that comes next',
  });
  const stop = events.at(-2);
  assert.ok(stop?.kind === 'stopped' && stop.soFar?.startCommit === 'proven');
});

const REVIEWED = before('reviewer 1 r1');
const READY: CardEvent[] = [...before('merge-base'), { kind: 'ready-to-merge' }];
for (const [what, events, tips, since, commit] of [
  ['the commit on the card, when it is in the branch', TO_ENGINEER, ['on-card', 'noted'], ['lib/a.ts'], 'on-card'],
  ["the clone's tip, when the commit on the card is not in the branch", TO_ENGINEER, ['lost', 'noted'], [], 'noted'],
  [
    "the branch's tip, when the Engineer may have made what came since",
    TO_ENGINEER,
    ['lost', null],
    ['lib/a.ts'],
    'tip',
  ],
  ["the branch's tip, when nothing came since", REVIEWED, [null, null], [], 'tip'],
  ['the last proven commit, when the Reviewer cannot have made it', REVIEWED, [null, null], ['lib/a.ts'], 'proven'],
  ["the branch's tip, when the card was ready to merge and nothing came since", READY, ['lost', null], [], 'tip'],
  ['the last proven commit, when the card was ready to merge', READY, ['lost', null], ['lib/a.ts'], 'proven'],
  ['the last proven commit, when no role is next', before('merge-base'), [null, null], ['lib/a.ts'], 'proven'],
] satisfies [string, readonly CardEvent[], [string | null, string | null], string[], string][]) {
  test(`the tip at the stop is ${what}`, () => {
    const [recorded, noted] = tips;
    const reports = {
      tip: 'tip',
      fullCommit: (short: string) => (short === 'lost' ? null : short),
      filesSince: (from: string) => (from === 'proven' ? since : []),
    };
    assert.equal(commitAtStop({ recorded, noted }, walkOf(events), reports), commit);
  });
}

test('the new card is still to be made until a role has started', () => {
  const architect = stepAfter([]);
  const wanted = { title: 'Tidy the readme', work: 'it is out of date' };
  const round: CardEvent = { kind: 'round', ...accepted({ ...architect, role: 'architect' }, MAKES_CARD) };
  const stop: CardEvent = { kind: 'stopped', soFar: null };
  assert.deepEqual(newCardToMake([round, stop], BETWEEN), wanted);
  assert.deepEqual(newCardToMake([round, stop, { kind: 'retried' }, stop], STOPPED), wanted);
  assert.equal(newCardToMake([round, { kind: 'stopped', soFar }], atWork(ENGINEER)), null);
  assert.equal(newCardToMake([round, { kind: 'stopped', soFar }, { kind: 'retried' }, stop], STOPPED), null);
  const full: CardEvent = { kind: 'memory-full', worker: ENGINEER, soFar, tip: 'c2', tokens: null, next: 'split' };
  assert.equal(newCardToMake([round, full, stop], BETWEEN), null, 'the Engineer was full after it was made');
  assert.equal(newCardToMake([round, ...TO_ENGINEER, stop], BETWEEN), null);
  assert.equal(newCardToMake([round, stop, { kind: 'place-unclear', what: 'x' }], BETWEEN), null);
});
