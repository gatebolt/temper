import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SessionEnd } from '../lib/team/core/decisions/types.ts';
import type { BlockingFinding } from '../lib/team/core/types.ts';
import { DOCUMENTED, done, failedQa, fixed, PLANNED, R1 } from './helpers/team-cards.ts';
import { answered, assertBlocks, CLAIMED, MOVED_TO_READY } from './helpers/team-decision.ts';
import {
  answers,
  asks,
  crash,
  finds,
  finish,
  getsStuck,
  openScene,
  play,
  readBy,
  reports,
  workerIn,
  writes,
  writesNothing,
  type Scene,
} from './helpers/team-scene.ts';

const CAUSE = 'the port is never read';
const R1_LINE = '- blocking: R1 lib/export/csv.ts:12 no quotes';

const R2: BlockingFinding = { ...R1, id: 'R2', text: 'no header' };

const fixingReview = (): Scene =>
  openScene({ handoffs: [...PLANNED, done('engineer', 1, 1), done('reviewer', 1, 1, undefined, [R1])] });
const fixingQa = (): Scene => openScene({ handoffs: [...DOCUMENTED, failedQa(1, { product: true, docs: false })] });
const atFault = (scene: Scene, cause = CAUSE): Scene => finish(finish(scene, getsStuck), reports('B', cause));

function faultLines(about: string, cause = CAUSE): string[] {
  return [
    'Fault found:',
    'from: investigator',
    'to: engineer',
    `about: ${about}`,
    `cause: ${cause}`,
    'evidence:',
    '- src/token.ts:12 — it is there',
  ];
}

function reviewLines(to: 'engineer' | 'reviewer'): string[] {
  return [
    'Review blocking on task 1, round 1:',
    'from: reviewer',
    `to: ${to}`,
    'about: engineer, task 1, round 2',
    'findings:',
    R1_LINE,
  ];
}

const FAULT_ON_REVIEW = [...faultLines('task 1, round 2'), '', ...reviewLines('engineer')];

test('an Engineer stuck on a blocking review reads the fault and then its findings, which the Reviewer checks', () => {
  const stuckOn = fixingReview();
  const fixing = atFault(stuckOn);
  assert.equal(workerIn(fixing), workerIn(stuckOn));
  assert.deepEqual(readBy(fixing), FAULT_ON_REVIEW);
  const reviewing = finish(fixing, writes());
  assert.equal(workerIn(reviewing), 'reviewer 1 r2');
  assert.deepEqual(readBy(reviewing), reviewLines('reviewer'));
  assert.equal(workerIn(finish(reviewing, finds([], [fixed(R1)]))), 'engineer 2 r1');
});

test('an Engineer stuck on a failed QA reads the fault and then the failures', () => {
  const fixing = atFault(fixingQa());
  assert.equal(workerIn(fixing), 'engineer card r1');
  assert.deepEqual(readBy(fixing), [
    ...faultLines('the whole card, round 1'),
    '',
    'QA level 1 failed:',
    'from: qa',
    'to: engineer',
    'about: the whole card, round 1',
    'failures:',
    '- C2 fail — a comma splits a field',
  ]);
});

test('an Engineer stuck on its first build reads the fault and which commit has its work', () => {
  const stuck = finish(openScene({ handoffs: PLANNED }), getsStuck, { savedCommit: 'saved1' });
  const fixing = finish(stuck, reports('B', CAUSE));
  assert.equal(workerIn(fixing), 'engineer 1 r1');
  assert.deepEqual(readBy(fixing), [...faultLines('task 1, round 1'), 'saved work: saved1']);
});

const DIED: SessionEnd = { kind: 'died', error: 'killed' };
const crashedWithWork = (scene: Scene, savedCommit: string): Scene =>
  finish(scene, writesNothing, { end: DIED, savedCommit });

test('work saved before an earlier try is still named after a later one gets stuck with none', () => {
  const stuck = finish(crashedWithWork(openScene({ handoffs: PLANNED }), 'saved1'), getsStuck);
  assert.ok(readBy(finish(stuck, reports('B', CAUSE))).includes('saved work: saved1'));
  const broken = finish(stuck, reports('A', CAUSE));
  assert.ok(readBy(play(broken, MOVED_TO_READY)).includes('saved work: saved1'));
});

test('work a stuck Engineer names itself comes before what was saved at an earlier try', () => {
  const crashed = crashedWithWork(openScene({ handoffs: PLANNED }), 'saved1');
  const stuck = finish(crashed, (session) => ({ ...getsStuck(session), commit: 'saved2' }));
  assert.ok(readBy(finish(stuck, reports('B', CAUSE))).includes('saved work: saved2'));
});

test('the newest saved work is named, not that of the fault before it', () => {
  const stuck = finish(openScene({ handoffs: PLANNED }), getsStuck, { savedCommit: 'saved1' });
  const crashed = crashedWithWork(finish(stuck, reports('B', CAUSE)), 'saved2');
  const again = readBy(play(finish(crashed, getsStuck), MOVED_TO_READY));
  assert.ok(again.indexOf('saved work: saved2') < again.indexOf('Fault found:'));
  assert.ok(again.includes('saved work: saved2'));
});

test('work saved before a first crash is still named after a second one saved none', () => {
  const blocked = crash(crashedWithWork(openScene({ handoffs: PLANNED }), 'saved1'));
  assert.ok(readBy(play(blocked, MOVED_TO_READY)).includes('saved work: saved1'));
});

test('work saved before a crash is named again when the role that asked has its answer', () => {
  const asked = finish(crashedWithWork(openScene({ handoffs: PLANNED }), 'saved1'), asks('architect', 'Own file?'));
  assert.deepEqual(readBy(finish(asked, answers('yes'))), [
    'Retry:',
    'from: watcher',
    'to: engineer',
    'about: engineer, task 1, round 1',
    'attempt: 1 of 2',
    'why: it asked a question, which is answered below',
    'saved work: saved1',
    '',
    'Answer:',
    'from: architect',
    'to: engineer',
    'about: task 1, round 1',
    'question: Own file?',
    'answer: yes',
  ]);
});

test('work saved before a crash is named when the question that followed got no answer', () => {
  const crashed = crashedWithWork(openScene({ handoffs: PLANNED }), 'saved1');
  const again = readBy(play(finish(crashed, asks('user', 'Own file?')), MOVED_TO_READY));
  assert.deepEqual(again.slice(-2), ['why: it got no answer to: Own file?', 'saved work: saved1']);
});

test('a fault round that crashes is tried again with the fault and the findings', () => {
  assert.deepEqual(readBy(crash(atFault(fixingReview()))), [
    'Retry:',
    'from: watcher',
    'to: engineer',
    'about: engineer, task 1, round 2',
    'attempt: 2 of 2',
    'why: crashed: killed',
    '',
    ...FAULT_ON_REVIEW,
  ]);
});

const OUTAGE: SessionEnd = { kind: 'outage' };
test('a fault round cut off by an outage keeps the fault and the findings', () => {
  const paused = finish(atFault(fixingReview()), writesNothing, { end: OUTAGE });
  assert.deepEqual(readBy(play(paused, CLAIMED)).slice(-FAULT_ON_REVIEW.length), FAULT_ON_REVIEW);
});

test('a fault round that asks gets the answer above the fault and the findings', () => {
  const asked = finish(atFault(fixingReview()), asks('architect', 'Own file?'));
  const back = readBy(finish(asked, answers('yes')));
  assert.equal(back[0], 'Answer:');
  assert.deepEqual(back.slice(back.indexOf('') + 1), FAULT_ON_REVIEW);
});

const secondFault = (): Scene => {
  const reviewing = finish(atFault(openScene({ handoffs: PLANNED })), writes());
  return atFault(finish(reviewing, finds([R1])), 'the port is taken');
};
const SECOND_FAULT_ON_REVIEW = [...faultLines('task 1, round 2', 'the port is taken'), '', ...reviewLines('engineer')];

test('the decision on a second fault is above the fault and the findings of the Engineer that got stuck', () => {
  const asked = secondFault();
  assert.equal(workerIn(asked), 'tech-lead card r2');
  assert.deepEqual(readBy(finish(asked, answers('take port 0'))), [
    'Answer:',
    'from: tech-lead',
    'to: engineer',
    'about: task 1, round 2',
    'question: the product is at fault again after a fix: the port is taken',
    'answer: take port 0',
    '',
    ...SECOND_FAULT_ON_REVIEW,
  ]);
});

test('after a third fault, a move and an answer both start the Engineer with the fault and the findings', () => {
  const reviewing = finish(finish(secondFault(), answers('take port 0')), writes());
  const blocked = atFault(finish(reviewing, finds([R2], [fixed(R1)])), 'the port is closed');
  assertBlocks(blocked.last, /at fault again after a decision: the port is closed/);
  for (const event of [MOVED_TO_READY, answered('go on')]) {
    const again = play(blocked, event);
    assert.equal(workerIn(again), 'engineer 1 r3');
    const job = readBy(again).slice(readBy(again).indexOf('Fault found:'));
    assert.deepEqual(job.slice(0, 8), [...faultLines('task 1, round 3', 'the port is closed'), '']);
    assert.equal(job[8], 'Review blocking on task 1, round 2:');
    assert.equal(job.at(-1), '- blocking: R2 lib/export/csv.ts:12 no header');
  }
});
