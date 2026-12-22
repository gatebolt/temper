import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Decision, Event, EventOf, SessionEnd } from '../lib/team/core/decisions/types.ts';
import { PLANNED } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  assertWaits,
  CLAIMED,
  CLOSED,
  decided,
  ENGINEER_RUNNING,
  kinds,
  MOVED_TO_READY,
  PARKED,
  textOf,
} from './helpers/team-decision.ts';
import {
  asks,
  change,
  crash,
  finish,
  finishRunning,
  getsStuck,
  looks,
  openScene,
  play,
  readBy,
  workerIn,
  writes,
  writesNothing,
  type Scene,
} from './helpers/team-scene.ts';

const QUIET: Event = { kind: 'quiet', minutes: 15, runningNow: 'node --test, for 14 minutes', log: '3f2a.jsonl' };
const CONFLICT: Event = { kind: 'conflict', files: ['a.ts'] };
const NO_DATABASE = 'the test was waiting for a database that never started';
const AT_TEST_140 = 'still on test 140';
const STOPPED: Partial<EventOf<'session-ended'>> = { end: { kind: 'stopped' } };
const LOOKED = 'Investigator looked at the Engineer (task 1): ';

const building = (): Scene => openScene({ handoffs: PLANNED });
const lookedAt = (scene = building()): Scene => play(scene, QUIET);
const stopping = (scene = building()): Scene => finish(lookedAt(scene), looks('stuck', NO_DATABASE));
const hangs = (scene: Scene): Scene => finishRunning(stopping(scene), writesNothing, STOPPED);

function lookedAtWithoutProgress(times: number, scene = building()): Scene {
  return times === 0 ? scene : finish(lookedAt(lookedAtWithoutProgress(times - 1, scene)), looks('no', AT_TEST_140));
}

function stopsIn({ actions }: Decision): string[] {
  return actions.flatMap((action) => (action.kind === 'stop' ? [action.sessionId] : []));
}

test('a quiet role is looked at by the Investigator, with the note as agreed, and works on', () => {
  const working = openScene({ handoffs: PLANNED, labels: ['role:engineer'] });
  const looking = lookedAt(working);
  assert.deepEqual(kinds(looking.last), ['start']);
  assert.equal(workerIn(looking), 'investigator card r1');
  assert.deepEqual(looking.last.counters.running, working.last.counters.running);
  assert.deepEqual(readBy(looking), [
    'Quiet session:',
    'from: watcher',
    'to: investigator',
    'about: engineer, task 1, round 1',
    'quiet for: 15 minutes',
    'running now: node --test, for 14 minutes',
    'log: 3f2a.jsonl',
    'last look: none',
  ]);
});

const nothingToLookAt: [string, () => Scene, Event, RegExp][] = [
  ['has been quiet for less than the limit', building, { ...QUIET, minutes: 14 }, /14 minutes/],
  ['is already being looked at', lookedAt, QUIET, /already looking/],
  ['is already being stopped', stopping, QUIET, /already being stopped/],
  ['does not exist', () => openScene({ handoffs: PLANNED, dependsOnBlocked: true }), QUIET, /No session is running/],
];
for (const [what, open, event, reason] of nothingToLookAt) {
  test(`no look starts at a session that ${what}`, () => {
    const scene = open();
    assertWaits(play(scene, event).last, scene.last.counters, reason);
  });
}

test('a session with progress is left alone however often it is looked at', () => {
  let scene = lookedAtWithoutProgress(3);
  for (let look = 1; look <= 8; look++) {
    scene = finish(lookedAt(scene), looks('yes', `on test ${look * 100}`));
    assert.deepEqual(kinds(scene.last), ['comment', 'wait']);
    assert.equal(scene.last.counters.looksWithoutProgress, 0);
  }
  assert.match(textOf(scene.last, 'comment'), /still running, with progress: on test 800/);
});

test('three looks in a row with no progress are the limit, and the next one counts as stuck', () => {
  for (const times of [1, 2, 3]) {
    const { last } = lookedAtWithoutProgress(times);
    const [firstLine] = textOf(last, 'comment').split('\n');
    assert.equal(firstLine, `${LOOKED}still running, no progress (${times} of 3): ${AT_TEST_140}`);
    assert.deepEqual(stopsIn(last), []);
  }
  const fourth = lookedAtWithoutProgress(4);
  assert.deepEqual(stopsIn(fourth.last), [fourth.last.counters.running?.sessionId]);
  assert.match(textOf(fourth.last, 'comment'), /no progress in 4 looks in a row, so it is stopped: still on test 140/);
  const why = `stopped, because it made no progress in 4 looks in a row: ${AT_TEST_140}`;
  assert.ok(readBy(finishRunning(fourth, writesNothing, STOPPED)).includes(`why: ${why}`));
});

test('the comment on a look gives its model and its cost', () => {
  const looked = finish(change(lookedAt(), { costUsd: 1.2 }), looks('yes', 'on test 210'));
  assert.equal(
    textOf(looked.last, 'comment'),
    [
      `${LOOKED}still running, with progress: on test 210`,
      'Model: Sonnet. Reason: The Engineer has been quiet for 15 minutes.',
      'Cost: $0.50. Card total: $1.20.',
    ].join('\n'),
  );
});

test('a stuck session is stopped without a hold, and tried once more with the cause', () => {
  const stopped = stopping();
  assert.deepEqual(kinds(stopped.last), ['comment', 'stop', 'wait']);
  assert.equal(textOf(stopped.last, 'comment').split('\n')[0], `${LOOKED}stuck, so it is stopped: ${NO_DATABASE}`);
  assert.equal(stopped.last.counters.onHold, false);
  assert.deepEqual(readBy(finishRunning(stopped, writesNothing, STOPPED)), [
    'Retry:',
    'from: watcher',
    'to: engineer',
    'about: engineer, task 1, round 1',
    'attempt: 2 of 2',
    `why: stopped, because ${NO_DATABASE}`,
  ]);
});

test('a session that hangs every time blocks after two tries', () => {
  const blocked = hangs(hangs(building()));
  assertBlocks(blocked.last, /^The last 2 tries of the Engineer failed\.$/m);
  assertBlocks(blocked.last, new RegExp(`^Try 1: stopped, because ${NO_DATABASE}\nTry 2: the same$`, 'm'));
  for (const event of [MOVED_TO_READY, answered('go on')])
    assert.equal(workerIn(play(blocked, event)), 'engineer 1 r1');
});

test('looks never change the tries, so a crash and a hang make two', () => {
  const looked = finish(lookedAt(crash(building())), looks('yes', 'on test 210'));
  assert.deepEqual(looked.last.counters.failures, ['crashed: killed']);
  assertBlocks(hangs(looked).last, /^Try 1: crashed: killed\nTry 2: stopped, because/m);
});

const failedLooks: [string, (scene: Scene) => Scene, string][] = [
  ['crashed', crash, 'the look failed: crashed: killed'],
  ['asked', (scene) => finish(scene, asks('researcher', 'Is it slow?')), 'the look failed: asked a question'],
  ['got stuck', (scene) => finish(scene, getsStuck), 'the look failed: got stuck'],
  ['was stopped', (scene) => finish(scene, writesNothing, STOPPED), 'the look failed: stopped by the watcher'],
  ['wrote nothing', (scene) => finish(scene, writesNothing), 'the look failed: wrote no handoff'],
  [
    'was refused',
    (scene) => finish(scene, writesNothing, { result: { refused: 'cause is missing' } }),
    'the look failed: wrote a handoff that was refused: cause is missing',
  ],
];
for (const [what, end, cause] of failedLooks) {
  test(`a look that ${what} counts as one without progress`, () => {
    const looked = end(lookedAt());
    assert.deepEqual(kinds(looked.last), ['comment', 'wait']);
    assert.ok(textOf(looked.last, 'comment').includes(`still running, no progress (1 of 3): ${cause}\n`));
    assert.ok(readBy(lookedAt(looked)).includes(`last look: ${cause}`));
    assert.deepEqual(stopsIn(end(lookedAt(lookedAtWithoutProgress(3))).last).length, 1);
  });
}

const cutOffs: SessionEnd[] = [
  { kind: 'usage-limit', resetsAt: 1766400000 },
  { kind: 'outage' },
  { kind: 'no-access', error: 'the login expired' },
];
for (const end of cutOffs) {
  test(`a look cut off by ${end.kind} pauses the watcher and does not count`, () => {
    const before = lookedAtWithoutProgress(2);
    const paused = finish(lookedAt(before), writesNothing, { end });
    assert.deepEqual(kinds(paused.last), ['comment', 'pause', 'wait']);
    const { looksWithoutProgress, lastLook, running, looking } = paused.last.counters;
    assert.deepEqual([looksWithoutProgress, lastLook, looking], [2, AT_TEST_140, null]);
    assert.deepEqual(running, before.last.counters.running);
    const second = finish(lookedAt(paused), writesNothing, { end });
    assert.deepEqual(kinds(second.last), ['pause', 'wait']);
  });
}

test('a look that finished before a usage limit counts, and still pauses the watcher', () => {
  const stopped = finish(lookedAt(), looks('stuck', NO_DATABASE), { end: { kind: 'outage' } });
  assert.deepEqual(kinds(stopped.last), ['comment', 'pause', 'stop', 'wait']);
});

test('over the cost limit no look starts, and the card is Blocked and its session stopped', () => {
  const broke = lookedAt(change(building(), { costUsd: 5, costLimitUsd: 5 }));
  assert.deepEqual(kinds(broke.last), ['stop', 'block']);
  assertBlocks(broke.last, /^about: engineer, task 1, round 1\nThe card has cost \$5\.00/m);
  const ended = finishRunning(broke, writesNothing, STOPPED);
  assert.deepEqual(ended.last.counters.failures, []);
  assert.equal(workerIn(play(change(ended, { costLimitUsd: null }), MOVED_TO_READY)), 'engineer 1 r1');
});

test('the next look is told what the last one saw, and a session started again is looked at afresh', () => {
  const looked = lookedAtWithoutProgress(2);
  assert.ok(readBy(lookedAt(looked)).includes(`last look: ${AT_TEST_140}`));
  const again = finishRunning(looked, writesNothing, { end: { kind: 'died', error: 'killed' } });
  assert.equal(again.last.counters.looksWithoutProgress, 0);
  assert.ok(readBy(lookedAt(again)).includes('last look: none'));
});

test('a session that ends while it is looked at stops the look, whose end then changes nothing', () => {
  const looking = lookedAt();
  const look = looking.last.counters.looking?.sessionId;
  const ended = finishRunning(looking, writes());
  assert.deepEqual(stopsIn(ended.last), [look]);
  assert.equal(workerIn(ended), 'reviewer 1 r1');
  const late = finish(
    { ...ended, last: { ...ended.last, actions: looking.last.actions } },
    looks('stuck', NO_DATABASE),
  );
  assertWaits(late.last, ended.last.counters, /not at work on this card/);
});

const unfinished: [string, Parameters<typeof finishRunning>[1], Partial<EventOf<'session-ended'>>, string][] = [
  ['a question', asks('architect', 'Own file?'), STOPPED, ', after it asked a question'],
  ['a stuck handoff', getsStuck, STOPPED, ', after it reported being stuck'],
  ['a refused handoff', writesNothing, { ...STOPPED, result: { refused: 'commit is missing' } }, ''],
  ['a crash', writesNothing, { end: { kind: 'died', error: 'killed' } }, ''],
];
for (const [what, written, end, after] of unfinished) {
  test(`a session stopped for being stuck that ends with ${what} has failed a try, for the cause of the stop`, () => {
    const cause = `stopped, because ${NO_DATABASE}${after}`;
    const again = finishRunning(stopping(crash(building())), written, end);
    assertBlocks(again.last, new RegExp(`^Try 1: crashed: killed\nTry 2: ${cause}$`, 'm'));
    const first = finishRunning(stopping(), written, end);
    assert.deepEqual(first.last.counters.failures, [cause]);
    assert.deepEqual([readBy(first)[0], readBy(first)[5]], ['Retry:', `why: ${cause}`]);
  });
}

test('a session stopped for being stuck that finished all the same has finished', () => {
  const ended = finishRunning(stopping(), writes(), STOPPED);
  assert.equal(workerIn(ended), 'reviewer 1 r1');
  assert.deepEqual(ended.last.counters.failures, []);
});

for (const written of [writesNothing, getsStuck]) {
  test(`a usage limit that ends a session stopped for being stuck uses no try (${written.name})`, () => {
    const second = stopping(crash(building()));
    const paused = finishRunning(second, written, { end: { kind: 'usage-limit', resetsAt: null } });
    assert.equal(kinds(paused.last).at(-1), 'pause');
    assert.deepEqual(paused.last.counters.failures, ['crashed: killed']);
    assert.equal(workerIn(play(paused, CLAIMED)), 'engineer 1 r1');
  });
}

for (const event of [PARKED, CONFLICT]) {
  test(`a card ${event.kind} while its stuck session is being stopped uses no try`, () => {
    const parked = play(stopping(), event);
    assert.deepEqual(stopsIn(parked.last), []);
    const ended = finishRunning(parked, writesNothing, STOPPED);
    assert.equal(kinds(ended.last).at(-1), 'wait');
    assert.deepEqual(ended.last.counters.failures, []);
    assert.equal(workerIn(play(ended, MOVED_TO_READY)), 'engineer 1 r1');
  });
}

for (const event of [PARKED, CLOSED, CONFLICT]) {
  test(`a card ${event.kind} during a look stops both the session and the look`, () => {
    const looking = lookedAt();
    const { running, looking: look } = looking.last.counters;
    const stopped = play(looking, event);
    assert.deepEqual(stopsIn(stopped.last), [running?.sessionId, look?.sessionId]);
    assert.equal(stopped.last.counters.looking, null);
  });
}

test('a quiet event on a card with nothing at work changes nothing', () => {
  assert.deepEqual(kinds(decided(QUIET)), ['wait']);
  assert.equal(
    decided(QUIET, {}, { ...ENGINEER_RUNNING, stopping: { because: 'x', isStuck: false } }).counters.looking,
    null,
  );
});
