import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EventOf } from '../lib/team/core/decisions/types.ts';
import { COUNTERS, PLANNED } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  CLOSED,
  kinds,
  MOVED_TO_READY,
  PARKED,
  textOf,
  UNKNOWN_EVENT,
} from './helpers/team-decision.ts';
import {
  asks,
  change,
  finish,
  finishRunning,
  getsStuck,
  openScene,
  play,
  readBy,
  reports,
  workerIn,
  writesNothing,
  type Scene,
} from './helpers/team-scene.ts';

const STOPPED: Partial<EventOf<'session-ended'>> = { end: { kind: 'stopped' } };
const CAUSE = 'the port is never read';
const BROKEN_TOOL = reports('A', CAUSE);

const investigating = (scene = openScene({ handoffs: PLANNED })): Scene => finish(scene, getsStuck);
const afterTwoFaults = (): Scene => openScene({ handoffs: PLANNED }, { ...COUNTERS, faults: 2 });
const askedArchitect = (): Scene => finish(openScene({ handoffs: PLANNED }), asks('architect', 'Own file?'));
const parkedWith = (scene: Scene, report: typeof BROKEN_TOOL): Scene =>
  finishRunning(play(scene, PARKED), report, STOPPED);

const forTheUser: [string, () => Scene, typeof BROKEN_TOOL, RegExp, string][] = [
  ['a broken tool', investigating, BROKEN_TOOL, /^A tool is broken: the port is never read$/m, 'engineer 1 r1'],
  [
    'a tool broken for every card',
    investigating,
    reports('A', CAUSE, { affects: 'every card' }),
    /^A tool is broken for every card: the port is never read$/m,
    'engineer 1 r1',
  ],
  [
    'a fault no Engineer can fix',
    () => investigating(openScene({ plan: null })),
    reports('B', CAUSE),
    /^The product is at fault: the port is never read$/m,
    'architect card r1',
  ],
  [
    'a third fault',
    () => investigating(afterTwoFaults()),
    reports('B', CAUSE),
    /at fault again after a decision: the port is never read\.$/m,
    'engineer 1 r1',
  ],
  [
    'a decision that only a waiting role could make',
    () => investigating(askedArchitect()),
    reports('C', CAUSE, { ask: 'architect' }),
    /^A decision is needed: the port is never read$/m,
    'architect card r2',
  ],
];
for (const [what, open, report, note, worker] of forTheUser) {
  test(`${what} reported on a parked card leaves it parked, and is told once the card is Ready`, () => {
    const parked = parkedWith(open(), report);
    assert.equal(kinds(parked.last).at(-1), 'wait');
    assert.ok(!kinds(parked.last).includes('block'));
    const told = play(parked, MOVED_TO_READY);
    assertBlocks(told.last, note);
    assert.equal(workerIn(play(told, MOVED_TO_READY)), worker);
  });

  test(`${what} reported on a parked card is told after an answer too, which its session still gets`, () => {
    const told = play(parkedWith(open(), report), answered('use port 80', '2026-12-22T11:00:00Z'));
    assertBlocks(told.last, note);
    const again = play(told, MOVED_TO_READY);
    assert.equal(workerIn(again), worker);
    assert.ok(readBy(again).includes('answer: use port 80'));
  });
}

test('the Engineer of a third fault reported on a parked card still has the fault to fix', () => {
  const told = play(parkedWith(investigating(afterTwoFaults()), reports('B', CAUSE)), MOVED_TO_READY);
  assert.ok(readBy(play(told, MOVED_TO_READY)).includes(`cause: ${CAUSE}`));
});

test('a tool broken for every card pauses the watcher at once, even when the card is parked', () => {
  const parked = parkedWith(investigating(), reports('A', CAUSE, { affects: 'every card' }));
  assert.ok(kinds(parked.last).includes('pause'));
  assert.ok(!kinds(play(parked, MOVED_TO_READY).last).includes('pause'));
});

test('a report on a card Blocked at the cost limit keeps the first note, and comes after it', () => {
  const costly = change(investigating(), { costUsd: 5, costLimitUsd: 5 });
  const blocked = play(costly, { kind: 'quiet', minutes: 15, runningNow: null, log: 'a.jsonl' });
  assertBlocks(blocked.last, /its limit is/);
  const reported = finishRunning(blocked, BROKEN_TOOL, STOPPED);
  assert.equal(textOf(reported.last, 'block'), '');
  assert.deepEqual(reported.last.counters.askedUser, blocked.last.counters.askedUser);
  const told = play(change(reported, { costLimitUsd: null }), MOVED_TO_READY);
  assertBlocks(told.last, /^A tool is broken/m);
  assert.equal(workerIn(play(told, MOVED_TO_READY)), 'engineer 1 r1');
});

test('two things to tell on a parked card are told one after the other', () => {
  const reported = parkedWith(investigating(), BROKEN_TOOL);
  const both = play(reported, { kind: 'conflict', files: ['a.ts'] });
  assert.deepEqual(kinds(both.last), ['wait']);
  const first = play(both, MOVED_TO_READY);
  assertBlocks(first.last, /^A tool is broken/m);
  const second = play(first, MOVED_TO_READY);
  assertBlocks(second.last, /no rule for conflict/);
  assert.equal(workerIn(play(second, MOVED_TO_READY)), 'engineer 1 r1');
});

test('the same thing to tell on a parked card is told once, however often it happens', () => {
  const again = play(play(play(openScene({ handoffs: PLANNED }), PARKED), UNKNOWN_EVENT), UNKNOWN_EVENT);
  const told = play(finishRunning(again, writesNothing, STOPPED), MOVED_TO_READY);
  assertBlocks(told.last, /no rule for exploded/);
  assert.equal(workerIn(play(told, MOVED_TO_READY)), 'engineer 1 r1');
});

test('a login problem on a parked card is told once the card is Ready', () => {
  const end = { kind: 'no-access', error: 'the login expired' } as const;
  const parked = finishRunning(play(openScene({ handoffs: PLANNED }), PARKED), writesNothing, { end });
  assert.deepEqual(kinds(parked.last), ['comment', 'pause', 'wait']);
  const told = play(parked, MOVED_TO_READY);
  assertBlocks(told.last, /lost access to Claude: the login expired/);
  assert.equal(workerIn(play(told, MOVED_TO_READY)), 'engineer 1 r1');
});

test('a closed card is told nothing', () => {
  const closed = finishRunning(play(investigating(), CLOSED), BROKEN_TOOL, STOPPED);
  const closedLater = play(parkedWith(investigating(), BROKEN_TOOL), CLOSED);
  for (const scene of [closed, closedLater]) {
    assert.ok(!kinds(scene.last).includes('block'));
    assert.deepEqual(kinds(play(scene, MOVED_TO_READY).last), ['wait']);
  }
});
