import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { BlockingFinding } from '../lib/team/core/types.ts';
import { C1, DOCUMENTED, done, failedQa, fixed, PLANNED, R1, still, TESTED } from './helpers/team-cards.ts';
import { answered, assertBlocks, kinds, MOVED_TO_READY, sessionOf } from './helpers/team-decision.ts';
import {
  answers,
  asks,
  change,
  crash,
  failsQa,
  finds,
  finish,
  openScene,
  play,
  readBy,
  workerIn,
  writes,
  type Scene,
} from './helpers/team-scene.ts';

const DECISION = 'split on commas outside quotes';
const RULING = 'quote every field';
const R2: BlockingFinding = { ...R1, id: 'R2', text: 'no header' };
const BOTH_FAIL = { product: true, docs: true };
const BASE_MERGED = { kind: 'base-merged' } as const;

function timesRead(scene: Scene, answer: string): number {
  return readBy(scene).filter((line) => line === `answer: ${answer}`).length;
}

const secondQaFailed = (): Scene => {
  const handoffs = [
    ...DOCUMENTED,
    failedQa(1, BOTH_FAIL),
    done('engineer', 'card', 1),
    done('reviewer', 'card', 1),
    done('tech-writer', 'card', 2),
  ];
  return finish(play(openScene({ handoffs }), BASE_MERGED), failsQa(BOTH_FAIL));
};
const fixedByEngineer = (scene: Scene): Scene => finish(finish(scene, writes()), finds([]));
const testedAgain = (scene: Scene): Scene => play(finish(scene, writes()), BASE_MERGED);

test('a decision on a QA that failed twice reaches the Engineer, the Tech writer and QA, once each', () => {
  const engineer = finish(secondQaFailed(), answers(DECISION));
  assert.deepEqual([workerIn(engineer), timesRead(engineer, DECISION)], ['engineer card r2', 1]);
  const writer = fixedByEngineer(engineer);
  assert.equal(workerIn(writer), 'tech-writer card r3');
  assert.deepEqual(readBy(writer), [
    'Answer:',
    'from: tech-lead',
    'to: tech-writer',
    'about: the whole card, round 3',
    'question: QA failed 2 times in a row: C2 fail — a comma splits a field; docs fail — the README names no flag',
    `answer: ${DECISION}`,
    '',
    'QA level 1 failed:',
    'from: qa',
    'to: tech-writer',
    'about: the whole card, round 3',
    'failures:',
    '- docs fail — the README names no flag',
  ]);
  const qa = testedAgain(writer);
  assert.deepEqual([workerIn(qa), timesRead(qa, DECISION)], ['qa card r3', 1]);
});

test('the answer of the user replaces the decision for every role of the loop, and names them in the options', () => {
  const qa = testedAgain(fixedByEngineer(finish(secondQaFailed(), answers(DECISION))));
  const blocked = finish(qa, failsQa(BOTH_FAIL));
  assertBlocks(blocked.last, /A: comment "Answer: \.\.\." to tell the Engineer and the Tech writer how to settle it/);
  assertBlocks(blocked.last, /B: move the card to Ready to give the Engineer and the Tech writer one more round/);
  assertBlocks(
    blocked.last,
    /^failures:\n- C2 fail — a comma splits a field\n- docs fail — the README names no flag$/m,
  );
  const engineer = play(blocked, answered(RULING));
  const writer = fixedByEngineer(engineer);
  const again = testedAgain(writer);
  assert.deepEqual([engineer, writer, again].map(workerIn), ['engineer card r3', 'tech-writer card r4', 'qa card r4']);
  for (const scene of [engineer, writer, again])
    assert.deepEqual([timesRead(scene, RULING), timesRead(scene, DECISION)], [1, 0]);
});

test('a QA that failed only on the product asks the user about the Engineer alone', () => {
  const qa = testedAgain(fixedByEngineer(finish(secondQaFailed(), answers(DECISION))));
  assertBlocks(finish(qa, failsQa({ product: true, docs: false })).last, /to tell the Engineer how to settle it/);
});

const secondReview = (): Scene => {
  const handoffs = [
    ...PLANNED,
    done('engineer', 1, 1),
    done('reviewer', 1, 1, undefined, [R1]),
    done('engineer', 1, 2),
  ];
  return openScene({ handoffs });
};
const decided = (): Scene => finish(finish(secondReview(), finds([R1], [still(R1)])), answers(DECISION));

test('the Reviewer of the fix reads the decision above its own findings', () => {
  const review = finish(decided(), writes());
  assert.equal(workerIn(review), 'reviewer 1 r3');
  assert.deepEqual(readBy(review).slice(0, 8), [
    'Answer:',
    'from: tech-lead',
    'to: reviewer',
    'about: task 1, round 3',
    'question: the same finding is still open after 2 rounds',
    `answer: ${DECISION}`,
    '',
    'Review blocking on task 1, round 2:',
  ]);
});

test('a clean review ends the decision, so the next task starts without it', () => {
  const next = finish(finish(decided(), writes()), finds([], [fixed(R1)]));
  assert.equal(workerIn(next), 'engineer 2 r1');
  assert.deepEqual(readBy(next), ['']);
  assert.deepEqual(next.last.counters.loopDecisions, []);
});

test('a session of a decided loop that crashes or asks still reads the decision once', () => {
  const asked = finish(crash(decided()), asks('architect', 'Which file?'));
  assert.equal(timesRead(asked, DECISION), 0);
  const back = finish(asked, answers('csv.ts'));
  assert.deepEqual([workerIn(back), timesRead(back, DECISION), timesRead(back, 'csv.ts')], ['engineer 1 r3', 1, 1]);
});

test('one more round without an answer still has the last decision', () => {
  const blocked = finish(finish(decided(), writes()), finds([R2], [fixed(R1)]));
  const again = play(blocked, MOVED_TO_READY);
  assert.equal(timesRead(again, DECISION), 1);
  assert.ok(readBy(again).includes('Retry:'));
});

test('an answer to another block is no decision for the loop', () => {
  const twice = crash(crash(decided()));
  assertBlocks(twice.last, /tries of the Engineer failed/);
  const engineer = play(twice, answered('I freed the disk'));
  const review = finish(engineer, writes());
  assert.deepEqual([timesRead(review, DECISION), timesRead(review, 'I freed the disk')], [1, 0]);
});

test('the answer of the user on a docs-only Chore reaches the Tech writer and the Check', () => {
  const chore = openScene({
    type: 'chore',
    labels: [DOCS_ONLY],
    plan: null,
    handoffs: [
      done('tech-writer', 'card', 1),
      done('check', 'card', 1, undefined, [C1]),
      done('tech-writer', 'card', 2),
    ],
  });
  const writer = play(finish(chore, finds([C1], [still(C1)])), answered(RULING));
  const check = finish(writer, writes());
  assert.deepEqual([writer, check].map(workerIn), ['tech-writer card r3', 'check card r3']);
  assert.deepEqual([timesRead(writer, RULING), timesRead(check, RULING)], [1, 1]);
  assert.equal(sessionOf(check.last).restarts.length, 1);
});

test('a decision on a second blocking Check is read by every role on the card until the Check is clean', () => {
  const handoffs = [
    ...TESTED,
    done('check', 'card', 1, undefined, [C1]),
    done('engineer', 'card', 1),
    done('reviewer', 'card', 1),
    done('qa', 'card', 2),
  ];
  const engineer = finish(finish(openScene({ handoffs }), finds([C1], [still(C1)])), answers(DECISION));
  const reviewer = finish(engineer, writes());
  const engineerAgain = finish(reviewer, finds([R1]));
  const reviewerAgain = finish(engineerAgain, writes());
  const qa = play(finish(reviewerAgain, finds([], [fixed(R1)])), BASE_MERGED);
  const check = finish(qa, writes());
  const readers = [engineer, reviewer, engineerAgain, reviewerAgain, qa, check];
  assert.deepEqual(readers.map(workerIn), [
    'engineer card r2',
    'reviewer card r2',
    'engineer card r3',
    'reviewer card r3',
    'qa card r3',
    'check card r3',
  ]);
  assert.deepEqual(
    readers.map((scene) => timesRead(scene, DECISION)),
    readers.map(() => 1),
  );
  assert.deepEqual(readBy(reviewer), [
    'Answer:',
    'from: architect',
    'to: reviewer',
    'about: the whole card, round 2',
    'question: the same finding is still open after 2 rounds',
    `answer: ${DECISION}`,
  ]);
  const clean = finish(check, finds([], [fixed(C1)]));
  assert.equal(kinds(clean.last).at(-1), 'ready-to-land');
  assert.deepEqual(clean.last.counters.loopDecisions, []);
});

test('a decision about the review of a task is not read by anyone on the whole card', () => {
  const asked = finish(decided(), asks('architect', 'Which file?'));
  assert.equal(workerIn(asked), 'architect card r2');
  assert.equal(timesRead(asked, DECISION), 0);
});

test('a decision is read once by an expert whose asker was dropped with the docs-only label', () => {
  const handoffs = [
    done('tech-writer', 'card', 1),
    done('check', 'card', 1, undefined, [C1]),
    done('tech-writer', 'card', 2),
  ];
  const chore = openScene({ type: 'chore', labels: [DOCS_ONLY], plan: null, handoffs });
  const writer = play(finish(chore, finds([C1], [still(C1)])), answered(RULING));
  const architect = finish(writer, asks('architect', 'Which file?'));
  assert.deepEqual([workerIn(architect), timesRead(architect, RULING)], ['architect card r1', 1]);
  const again = crash(change(architect, { labels: [] }));
  assert.deepEqual([workerIn(again), timesRead(again, RULING)], ['architect card r1', 1]);
});

test('an answer that comes after the loop has ended is no decision for it', () => {
  const blocked = finish(finish(decided(), writes()), finds([R2], [fixed(R1)]));
  const review = finish(play(blocked, answered(RULING)), writes());
  const next = finish(review, finds([], [fixed(R2)]));
  const late = play(next, answered('and trim it', '2026-12-22T12:00:00Z'));
  assert.deepEqual(late.last.counters.loopDecisions, []);
});
