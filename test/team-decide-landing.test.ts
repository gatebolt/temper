import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { CardFacts, ChangeRequest, Counters, Event } from '../lib/team/core/decisions/types.ts';
import { BUILT, COUNTERS, done, TASKS_STARTED, TESTED } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  ENGINEER,
  kinds,
  MOVED_TO_READY,
  PARKED,
  sessionOf,
  textOf,
} from './helpers/team-decision.ts';
import {
  answers,
  change,
  crash,
  finish,
  openScene,
  play,
  readBy,
  workerIn,
  writes,
  type Scene,
} from './helpers/team-scene.ts';
import { ENGINEER_WAITING } from './helpers/team-walk.ts';

const READY_TO_LAND = 'ready-to-land';
const UNLABEL = { kind: 'unlabel', name: READY_TO_LAND };
const CONFLICT: Event = { kind: 'conflict', files: ['a.ts', 'b.ts'] };
const LAND_FAILED: Event = { kind: 'land-failed', detail: 'the lint gate is red' };
const CI_FAILED: Event = { kind: 'ci-failed', log: 'not ok 1' };
const RENAME: ChangeRequest = { id: 'r1', text: 'rename "Export" to "Download"' };
const SORT: ChangeRequest = { id: 'r2', text: 'sort the columns' };
const CHANGES: Event = { kind: 'changes-requested', requests: [RENAME, SORT] };
const TO_ENGINEER = ['from: watcher', 'to: engineer', 'about: the whole card, round 1'];
const BEFORE_LANDING: Counters = { ...COUNTERS, taskStarts: TASKS_STARTED };
const CHECKED = [...TESTED, done('check', 'card', 1)];
const DOCS_CHORE: Partial<CardFacts> = {
  type: 'chore',
  plan: null,
  handoffs: [done('tech-writer', 'card', 1), done('check', 'card', 1)],
};

function landing(changes: Partial<CardFacts> = {}, counters: Counters = BEFORE_LANDING): Scene {
  const ready = openScene({ handoffs: CHECKED, ...changes }, counters);
  return change(ready, { labels: [...ready.facts.labels, READY_TO_LAND] });
}

function checkedAgain(fixing: Scene): Scene {
  const reviewing = finish(fixing, writes());
  assert.equal(workerIn(reviewing).split(' ').slice(0, 2).join(' '), 'reviewer card');
  const merging = finish(reviewing, writes());
  assert.equal(kinds(merging.last).at(-1), 'merge-base');
  const testing = play(merging, { kind: 'base-merged' });
  assert.equal(sessionOf(testing.last).role, 'qa');
  const checking = finish(testing, writes());
  assert.equal(sessionOf(checking.last).role, 'check');
  const ready = finish(checking, writes());
  assert.equal(kinds(ready.last).at(-1), 'ready-to-land');
  return ready;
}

const secondFailure = (): Scene => play(checkedAgain(play(landing(), LAND_FAILED)), CI_FAILED);
const thirdFailure = (): Scene => play(checkedAgain(finish(secondFailure(), answers('pin the version'))), CONFLICT);

const failures: [Event, string[]][] = [
  [CONFLICT, ['Conflict:', ...TO_ENGINEER, 'files:', '- a.ts', '- b.ts']],
  [LAND_FAILED, ['Land failed:', ...TO_ENGINEER, 'detail: the lint gate is red']],
  [CI_FAILED, ['CI failed:', ...TO_ENGINEER, 'log: not ok 1']],
];

for (const [event, note] of failures) {
  test(`${event.kind} takes ready-to-land off and starts the Engineer on the card with what failed`, () => {
    const fixing = play(landing(), event);
    assert.deepEqual(kinds(fixing.last), ['unlabel', 'label', 'start']);
    assert.deepEqual(fixing.last.actions[0], UNLABEL);
    assert.equal(workerIn(fixing), 'engineer card r1');
    assert.deepEqual(readBy(fixing), note);
    assert.deepEqual(fixing.last.counters.taskStarts.at(-1), { task: 'card', commit: 'head999' });
  });
}

test("each landing failure's note has its own first line", () => {
  const firstLines = failures.map(([event]) => readBy(play(landing(), event))[0]);
  assert.equal(new Set(firstLines).size, failures.length);
});

test('a conflict found when the base is merged in before QA gets an Engineer round too', () => {
  const merging = openScene({ handoffs: [...BUILT, done('tech-writer', 'card', 1)] }, BEFORE_LANDING);
  assert.equal(kinds(merging.last).at(-1), 'merge-base');
  assert.equal(workerIn(play(merging, CONFLICT)), 'engineer card r1');
});

for (const event of [CONFLICT, LAND_FAILED, CI_FAILED, CHANGES]) {
  test(`after a round for ${event.kind}, the Reviewer, QA and Check run again before the card lands`, () => {
    checkedAgain(play(landing(), event));
  });

  const notNow: [string, Partial<CardFacts>, Partial<Counters>][] = [
    ['a session runs', {}, { running: ENGINEER }],
    ['the card is on hold', {}, { onHold: true }],
    ['someone is waiting', {}, { waiting: [ENGINEER_WAITING] }],
    ['a card it depends on is Blocked', { dependsOnBlocked: true }, {}],
  ];
  for (const [when, changes, counters] of notNow) {
    test(`${event.kind} waits while ${when}, with nothing counted or kept, and ready-to-land comes off`, () => {
      const facts = { handoffs: CHECKED, labels: [READY_TO_LAND], ...changes };
      const before = { ...BEFORE_LANDING, ...counters };
      const { last } = openScene(facts, before, event);
      assert.deepEqual(kinds(last), ['unlabel', 'wait']);
      assert.deepEqual(last.actions[0], UNLABEL);
      assert.deepEqual(last.counters, before);
    });
  }

  test(`${event.kind} at the cost limit blocks the card for the cost alone, and starts once it is sent again`, () => {
    const costly = change(landing(), { costUsd: 5, costLimitUsd: 5 });
    const blocked = play(costly, event);
    assertBlocks(blocked.last, /its limit is/);
    const { landingFailures, handledChangeRequests, waiting } = blocked.last.counters;
    assert.deepEqual([landingFailures, handledChangeRequests, waiting], [0, [], []]);
    const ready = play(change(blocked, { costLimitUsd: null }), MOVED_TO_READY);
    assert.equal(workerIn(play(ready, event)), 'engineer card r1');
  });
}

test('a second failure of any kind goes to the Tech lead, with the Engineer waiting', () => {
  const asked = secondFailure();
  assert.equal(workerIn(asked), 'tech-lead card r2');
  const why = 'the card failed to land again after a fix: CI failed: not ok 1';
  assert.deepEqual(readBy(asked), [
    'Decision needed:',
    'from: watcher',
    'to: tech-lead',
    'about: engineer, the whole card, round 2',
    `why: ${why}`,
  ]);
  assert.equal(textOf(asked.last, 'comment'), `Watcher asked the Tech lead to decide: ${why}`);
  const fixing = finish(asked, answers('pin the version'));
  assert.equal(workerIn(fixing), 'engineer card r2');
  assert.deepEqual(readBy(fixing), [
    'Answer:',
    'from: tech-lead',
    'to: engineer',
    'about: the whole card, round 2',
    `question: ${why}`,
    'answer: pin the version',
    '',
    'CI failed:',
    'from: watcher',
    'to: engineer',
    'about: the whole card, round 2',
    'log: not ok 1',
  ]);
});

test('the decision about a failed landing is read by the later sessions on the card', () => {
  const reviewing = finish(finish(secondFailure(), answers('pin the version')), writes());
  const testing = play(finish(reviewing, writes()), { kind: 'base-merged' });
  const checking = finish(testing, writes());
  for (const scene of [reviewing, testing, checking])
    assert.equal(readBy(scene).filter((line) => line === 'answer: pin the version').length, 1);
});

test('a second failure at the cost limit is not put to the Tech lead yet', () => {
  const ready = checkedAgain(play(landing(), LAND_FAILED));
  const blocked = play(change(ready, { costUsd: 5, costLimitUsd: 5 }), CI_FAILED);
  assertBlocks(blocked.last, /its limit is/);
  assert.deepEqual(blocked.last.counters.waiting, []);
  assert.equal(blocked.last.counters.landingFailures, 1);
});

test('a third failure goes to the user, and both a move and an answer start the Engineer', () => {
  const blocked = thirdFailure();
  assert.equal(
    textOf(blocked.last, 'block'),
    [
      'from: watcher',
      'to: user',
      'about: engineer, the whole card, round 3',
      'You need to decide, because the card failed to land again after a decision: the branch conflicts with main: a.ts, b.ts.',
      'What you can do:',
      '  A: comment "Answer: ..." to tell the Engineer how to settle it (recommended)',
      '  B: move the card to Ready to give the Engineer one more round',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
  for (const event of [MOVED_TO_READY, answered('take ours')]) {
    const again = play(blocked, event);
    assert.equal(workerIn(again), 'engineer card r3');
    assert.ok(readBy(again).includes('Conflict:'));
  }
});

test('landing failures are counted since the last answer of the user, and a move alone does not start over', () => {
  const answeredThird = checkedAgain(play(thirdFailure(), answered('take ours')));
  assert.equal(workerIn(play(answeredThird, CONFLICT)), 'engineer card r4');
  const moved = checkedAgain(play(thirdFailure(), MOVED_TO_READY));
  assertBlocks(play(moved, CONFLICT).last, /^You need to decide/m);
});

test('a landing failure that is sent again while its round runs is not counted twice', () => {
  const fixing = play(landing(), LAND_FAILED);
  assert.deepEqual(play(play(fixing, LAND_FAILED), LAND_FAILED).last.counters, fixing.last.counters);
});

const docsOnlyEvents: [Event, string, string][] = [
  [CONFLICT, 'The branch conflicts with main: a.ts, b.ts', 'Conflict:'],
  [LAND_FAILED, 'Landing failed: the lint gate is red', 'Land failed:'],
  [CI_FAILED, 'CI failed: not ok 1', 'CI failed:'],
  [CHANGES, 'The user asked for changes: rename "Export" to "Download"; sort the columns', 'Changes requested:'],
];
for (const [event, problem, firstLine] of docsOnlyEvents) {
  test(`${event.kind} on a docs-only Chore goes to the user, and then to the Tech writer`, () => {
    const blocked = play(landing({ ...DOCS_CHORE, labels: [DOCS_ONLY] }), event);
    assert.deepEqual(kinds(blocked.last), ['unlabel', 'block']);
    assert.equal(
      textOf(blocked.last, 'block'),
      [
        'from: watcher',
        'to: user',
        'about: the whole card',
        `${problem}, but this Chore is docs-only, so no one changes its code.`,
        'What you can do:',
        '  A: take the docs-only label off, so the whole team builds it, and move the card to Ready (recommended)',
        '  B: comment "Answer: ..." to say what the Tech writer should do instead',
        '  C: move the card to Backlog to leave it for later',
      ].join('\n'),
    );
    for (const next of [MOVED_TO_READY, answered('fix the link')]) {
      const writing = play(blocked, next);
      assert.equal(workerIn(writing), 'tech-writer card r2');
      assert.equal(readBy(writing)[0], next === MOVED_TO_READY ? 'Retry:' : 'Answer:');
      assert.ok(readBy(writing).includes(firstLine));
      assert.ok(readBy(crash(writing)).includes(firstLine));
      assert.equal(sessionOf(finish(writing, writes()).last).role, 'check');
    }
  });
}

test('a landing failure on a docs-only Chore starts the whole team once the label is off', () => {
  const blocked = play(landing({ ...DOCS_CHORE, labels: [DOCS_ONLY] }), CHANGES);
  const again = play(change(blocked, { labels: [] }), MOVED_TO_READY);
  assert.equal(workerIn(again), 'architect card r1');
  assert.deepEqual(again.last.counters.handledChangeRequests, []);
});

test('all the change requests that are new go into one Engineer round, and are handled', () => {
  const fixing = play(landing(), CHANGES);
  assert.deepEqual(kinds(fixing.last), ['unlabel', 'label', 'start']);
  assert.deepEqual(readBy(fixing), [
    'Changes requested:',
    'from: user',
    'to: engineer',
    'about: the whole card, round 1',
    'changes:',
    `- ${RENAME.text}`,
    `- ${SORT.text}`,
  ]);
  assert.deepEqual(fixing.last.counters.handledChangeRequests, ['r1', 'r2']);
  assert.equal(fixing.last.counters.landingFailures, 0);
});

test('only the change requests that are not handled yet are in the next round', () => {
  const ready = checkedAgain(play(landing(), { kind: 'changes-requested', requests: [RENAME] }));
  const fixing = play(ready, CHANGES);
  assert.deepEqual(readBy(fixing).slice(-2), ['changes:', `- ${SORT.text}`]);
  assert.deepEqual(fixing.last.counters.handledChangeRequests, ['r1', 'r2']);
});

test('change requests that are all handled change nothing, and the card stays ready to land', () => {
  const ready = checkedAgain(play(landing(), CHANGES));
  const again = play(change(ready, { labels: [READY_TO_LAND] }), CHANGES);
  assert.deepEqual(kinds(again.last), ['wait']);
  assert.deepEqual(again.last.counters, ready.last.counters);
});

test('a change request during a round is not handled, and starts a round later', () => {
  const fixing = play(landing(), LAND_FAILED);
  const asked = play(fixing, CHANGES);
  assert.deepEqual(asked.last.counters.handledChangeRequests, []);
  const ready = checkedAgain({ ...asked, last: { ...fixing.last, counters: asked.last.counters } });
  assert.deepEqual(readBy(play(ready, CHANGES)).slice(-2), [`- ${RENAME.text}`, `- ${SORT.text}`]);
});

test('the change requests of a docs-only Chore are handled when the Tech writer starts on them, and not before', () => {
  const blocked = play(landing({ ...DOCS_CHORE, labels: [DOCS_ONLY] }), CHANGES);
  assert.deepEqual(blocked.last.counters.handledChangeRequests, []);
  const writing = play(blocked, answered('fix the link'));
  assert.deepEqual(writing.last.counters.handledChangeRequests, ['r1', 'r2']);
  const ready = finish(finish(writing, writes()), writes());
  assert.equal(kinds(ready.last).at(-1), 'ready-to-land');
  assert.deepEqual(kinds(play(ready, CHANGES).last), ['wait']);
});

test('a card parked before a landing failure starts its round once it is Ready and the failure is sent again', () => {
  const parked = play(play(landing(), PARKED), LAND_FAILED);
  assert.deepEqual(parked.last.counters.owedToUser, []);
  assert.equal(workerIn(play(play(parked, MOVED_TO_READY), LAND_FAILED)), 'engineer card r1');
});

test('a card that is not planned yet has its landing failure fixed and still gets its design', () => {
  const fixing = openScene({ handoffs: [], plan: null }, BEFORE_LANDING, CONFLICT);
  assert.equal(workerIn(fixing), 'engineer card r1');
  assert.equal(workerIn(finish(fixing, writes())), 'architect card r1');
});
