import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitCard, splitProblem } from '../lib/team/core/decisions/split-card.ts';
import type { CardFacts, Counters, Event, SessionEnd } from '../lib/team/core/decisions/types.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import type { SplitPiece } from '../lib/team/core/split.ts';
import type { DoneHandoff } from '../lib/team/core/types.ts';
import { BIG_CARD_CRITERIA, card, COUNTERS, done, PLANNED, R1, TASK_3 } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  assertWaits,
  CLAIMED,
  CLOSED,
  kinds,
  MOVED_TO_READY,
  PARKED,
  textOf,
} from './helpers/team-decision.ts';
import {
  asks,
  change,
  finds,
  finish,
  finishRunning,
  openScene,
  play,
  readBy,
  workerIn,
  writes,
  writesNothing,
  type Scene,
} from './helpers/team-scene.ts';

const EXPORT: SplitPiece = { points: 3, name: 'Export to CSV', criteria: ['C1', 'C2'] };
const IMPORT: SplitPiece = { points: 5, name: 'Import from CSV', criteria: ['C3', 'C4'] };
const HALF_IMPORT: SplitPiece = { ...IMPORT, criteria: ['C3'] };
const PIECES = [EXPORT, IMPORT];
const NO_C4 = 'put each of these in one piece: C4';
const REFUSED = `split: ${NO_C4}`;
const STOPPED: SessionEnd = { kind: 'stopped' };
const USAGE_LIMIT: SessionEnd = { kind: 'usage-limit', resetsAt: 5 };
const DESIGNED: Partial<CardFacts> = { criteria: BIG_CARD_CRITERIA, handoffs: PLANNED.slice(0, 1), plan: null };
const BIG_PLAN: readonly PlanTask[] = [
  { ...TASK_3, n: 1, criteria: ['C1'] },
  { ...TASK_3, n: 2, criteria: ['C1', 'C2'] },
  { ...TASK_3, n: 3, criteria: ['C3', 'C4'] },
];

function splits(...pieces: readonly SplitPiece[]): ReturnType<typeof writes> {
  return writes(splitFields(pieces));
}

function splitFields(pieces: readonly SplitPiece[]): DoneHandoff['fields'] {
  const lines = pieces.map(({ points, name, criteria }) => `${points} points — ${name} — ${criteria.join(', ')}`);
  return { points: '8', split: lines };
}

const planning = (changes: Partial<CardFacts> = {}, counters: Counters = COUNTERS): Scene =>
  openScene({ ...DESIGNED, ...changes }, counters);
const refusedTwice = (): Scene => finish(finish(planning(), splits(EXPORT, HALF_IMPORT)), splits(EXPORT, HALF_IMPORT));

function splitIn({ last }: Scene): unknown {
  return last.actions.find(({ kind }) => kind === 'split');
}

function reviewFrom(taskStarts: Counters['taskStarts']): unknown {
  const { actions } = splitCard(card(), { ...COUNTERS, taskStarts }, PIECES);
  return actions.flatMap((action) => (action.kind === 'split' ? [action.reviewFrom] : []))[0];
}

test('a card over 5 points is split, with the pieces in the order they are built', () => {
  const scene = finish(
    planning({ labels: ['role:tech-lead', 'points:5'] }, { ...COUNTERS, taskStarts: [] }),
    splits(...PIECES),
  );
  assert.deepEqual(kinds(scene.last), ['comment', 'unlabel', 'unlabel', 'label', 'split']);
  assert.deepEqual(scene.last.actions.slice(1), [
    { kind: 'unlabel', name: 'role:tech-lead' },
    { kind: 'unlabel', name: 'points:5' },
    { kind: 'label', name: 'points:8' },
    { kind: 'split', pieces: PIECES, reviewFrom: 'head999', changeRequests: [] },
  ]);
});

const afterwards: Event[] = [
  CLAIMED,
  MOVED_TO_READY,
  answered('go on'),
  PARKED,
  { kind: 'base-merged' },
  { kind: 'conflict', files: ['a.ts'] },
  { kind: 'changes-requested', requests: [{ id: '1', text: 'rename it' }] },
];
for (const event of afterwards) {
  test(`a card is split once: ${event.kind} changes nothing afterwards`, () => {
    const split = finish(planning(), splits(...PIECES));
    assertWaits(play(split, event).last, split.last.counters, /was split/);
  });
}

test('a card that was split can still be closed', () => {
  assert.equal(play(finish(planning(), splits(...PIECES)), CLOSED).last.counters.closed, true);
});

const FINISHED_1 = [...PLANNED, done('engineer', 1, 1), done('reviewer', 1, 1)];
const FINISHED_1_AND_2 = [...FINISHED_1, done('engineer', 2, 1), done('reviewer', 2, 1)];
const problems: [string, readonly DoneHandoff[], readonly SplitPiece[], string | null][] = [
  ['every criterion is in one piece', PLANNED, PIECES, null],
  ['a criterion is in no piece', PLANNED, [EXPORT, HALF_IMPORT], NO_C4],
  ['only one of the tasks of a criterion is finished', FINISHED_1, PIECES, null],
  [
    'finished criteria are left out',
    FINISHED_1_AND_2,
    [
      { ...EXPORT, criteria: ['C3'] },
      { ...IMPORT, criteria: ['C4'] },
    ],
    null,
  ],
  ['finished criteria are in a piece', FINISHED_1_AND_2, PIECES, 'leave out what is finished already: C1, C2'],
  ['both go wrong', FINISHED_1_AND_2, [EXPORT, HALF_IMPORT], `leave out what is finished already: C1, C2; ${NO_C4}`],
];
for (const [when, handoffs, pieces, problem] of problems) {
  test(`the problem of a split when ${when}`, () => {
    assert.equal(splitProblem(pieces, card({ criteria: BIG_CARD_CRITERIA, plan: BIG_PLAN, handoffs })), problem);
  });
}

test('a criterion that no task covers is not finished', () => {
  const facts = card({ criteria: BIG_CARD_CRITERIA, plan: BIG_PLAN.slice(0, 2), handoffs: FINISHED_1_AND_2 });
  assert.equal(
    splitProblem(
      [
        { ...EXPORT, criteria: ['C3'] },
        { ...IMPORT, criteria: ['C4'] },
      ],
      facts,
    ),
    null,
  );
});

test('the review of the first piece starts at the unreviewed work that started first, whatever it is', () => {
  const task2 = { task: 2, commit: 'start2' };
  const dropped = { task: 9, commit: 'start9' };
  const cardFix = { task: 'card', commit: 'startC' } as const;
  assert.equal(reviewFrom([cardFix, task2, dropped]), 'startC');
  assert.equal(reviewFrom([dropped, task2, cardFix]), 'start9');
  assert.equal(reviewFrom([task2, cardFix]), 'start2');
});

test('with everything reviewed, the review of the first piece starts at the current commit', () => {
  assert.equal(reviewFrom([]), 'head999');
});

test('only a clean review takes work out of the review of the first piece', () => {
  const reviewing = finish(openScene({ handoffs: PLANNED }, { ...COUNTERS, taskStarts: [] }), writes());
  const started = [{ task: 1, commit: 'head999' }];
  assert.deepEqual(finish(reviewing, finds([R1])).last.counters.taskStarts, started);
  const next = finish(change(reviewing, { headCommit: 'h2' }), writes());
  assert.deepEqual(next.last.counters.taskStarts, [{ task: 2, commit: 'h2' }]);
});

test('an Engineer that waits for the answer is dropped when the Tech lead splits the card instead', () => {
  const building = openScene({ criteria: BIG_CARD_CRITERIA, handoffs: PLANNED }, { ...COUNTERS, taskStarts: [] });
  const asked = finish(building, asks('tech-lead', 'Is it all one card?'));
  const split = finish(asked, writes({ ...splitFields(PIECES), answer: 'no, two' }));
  assert.deepEqual(splitIn(split), { kind: 'split', pieces: PIECES, reviewFrom: 'head999', changeRequests: [] });
  assert.deepEqual(split.last.counters.waiting, []);
  assert.equal(kinds(split.last).filter((kind) => kind === 'comment').length, 1);
});

test('a split on a card that has a plan sets the points of the split alone', () => {
  const building = openScene({ criteria: BIG_CARD_CRITERIA, handoffs: PLANNED, labels: ['points:3'] });
  const asked = finish(building, asks('tech-lead', 'Is it all one card?'));
  const split = finish(change(asked, { labels: [] }), writes({ ...splitFields(PIECES), answer: 'no, two' }));
  const labels = split.last.actions.filter(({ kind }) => kind === 'label');
  assert.deepEqual(labels, [{ kind: 'label', name: 'points:8' }]);
});

test('a split on a parked card is made once the card is Ready', () => {
  const parked = finishRunning(play(planning(), PARKED), splits(...PIECES), { end: STOPPED });
  assert.equal(splitIn(parked), undefined);
  assert.notEqual(splitIn(play(parked, MOVED_TO_READY)), undefined);
});

test('a split on a parked card says that an answer given meanwhile had no reader', () => {
  const parked = finishRunning(play(planning(), PARKED), splits(...PIECES), { end: STOPPED });
  const split = play(parked, answered('use tabs'));
  assert.equal(textOf(split.last, 'comment'), "No role was waiting for the user's answer: use tabs");
  assert.notEqual(splitIn(split), undefined);
});

test('a split at a usage limit is made once the card is claimed again', () => {
  const paused = finish(planning(), splits(...PIECES), { end: USAGE_LIMIT });
  assert.equal(kinds(paused.last).at(-1), 'pause');
  assert.notEqual(splitIn(play(paused, CLAIMED)), undefined);
});

test('a split that leaves a criterion out goes back to the Tech lead once, with the reason', () => {
  const again = finish(planning(), splits(EXPORT, HALF_IMPORT));
  assert.match(
    textOf(again.last, 'comment'),
    /wrote a handoff that was refused: split: put each of these in one piece: C4/,
  );
  assert.equal(workerIn(again), 'tech-lead card r1');
  assert.deepEqual(readBy(again), [
    'Handoff refused:',
    'from: watcher',
    'to: tech-lead',
    'about: tech-lead, the whole card, round 1',
    'attempt: 2 of 2',
    `why: ${REFUSED}`,
  ]);
  assert.notEqual(splitIn(finish(again, splits(...PIECES))), undefined);
});

test('a second split with a problem goes to the user, with only options that work', () => {
  assert.equal(
    textOf(refusedTwice().last, 'block'),
    [
      'from: watcher',
      'to: user',
      'about: tech-lead, the whole card, round 1',
      'The last 2 tries of the Tech lead failed.',
      `Try 1: wrote a handoff that was refused: ${REFUSED}`,
      'Try 2: the same',
      'What you can do:',
      '  A: make the card smaller, then move it to Ready (recommended)',
      '  B: comment "Answer: ..." to say how to split it',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
});

test('after two refused splits, a move and an answer both start the Tech lead, told why', () => {
  const refused = ['Retry:', 'from: watcher', 'to: tech-lead', 'about: tech-lead, the whole card, round 1'];
  const why = `why: wrote a handoff that was refused: ${REFUSED}`;
  assert.deepEqual(readBy(play(refusedTwice(), MOVED_TO_READY)), [...refused, 'attempt: 2 of 2', why]);
  assert.deepEqual(readBy(play(refusedTwice(), answered('C4 goes with the import'))), [
    ...refused,
    'attempt: 1 of 2',
    why,
    '',
    'Answer:',
    'from: user',
    'to: tech-lead',
    'about: the whole card, round 1',
    'question:',
    '- The last 2 tries of the Tech lead failed.',
    `- Try 1: wrote a handoff that was refused: ${REFUSED}`,
    '- Try 2: the same',
    '- A: make the card smaller, then move it to Ready (recommended)',
    '- B: comment "Answer: ..." to say how to split it',
    '- C: move the card to Backlog to leave it for later',
    'answer: C4 goes with the import',
  ]);
});

test('no refused split comes back after a third one, a claim and a card that an old one fits', () => {
  const answeredOnce = play(refusedTwice(), answered('C4 goes with the import'));
  const third = finish(answeredOnce, splits(EXPORT, HALF_IMPORT));
  assert.equal(workerIn(third), 'tech-lead card r1');
  assert.deepEqual(third.last.counters.waiting, []);
  const claimed = play(play(third, CLAIMED), PARKED);
  const smaller = change(finishRunning(claimed, writesNothing, { end: STOPPED }), {
    criteria: BIG_CARD_CRITERIA.slice(0, 3),
  });
  const again = play(smaller, CLAIMED);
  assert.deepEqual(kinds(again.last), ['label', 'start']);
  assert.equal(workerIn(again), 'tech-lead card r1');
  assert.deepEqual(again.last.counters.waiting, []);
});

test('a split that stopped fitting stays refused, though it fits again when a later one is refused', () => {
  const parked = finishRunning(play(planning(), PARKED), splits(EXPORT, IMPORT), { end: STOPPED });
  const bigger = play(change(parked, { criteria: [...BIG_CARD_CRITERIA, 'C5'] }), MOVED_TO_READY);
  const crashed = finish(bigger, writesNothing, { end: { kind: 'died', error: 'killed' } });
  const asBefore = change(play(crashed, answered('C5 is gone')), { criteria: BIG_CARD_CRITERIA });
  const again = finish(asBefore, splits(EXPORT, HALF_IMPORT));
  assert.equal(splitIn(again), undefined);
  assert.equal(workerIn(again), 'tech-lead card r1');
  assert.deepEqual(again.last.counters.waiting, []);
});

test('a refused split is not made when the card is smaller by then', () => {
  const smaller = change(refusedTwice(), { criteria: BIG_CARD_CRITERIA.slice(0, 3) });
  assert.equal(workerIn(play(smaller, MOVED_TO_READY)), 'tech-lead card r1');
});

test('a split that does not fit the card any more goes back to the Tech lead with the reason', () => {
  const parked = finishRunning(play(planning(), PARKED), splits(EXPORT, IMPORT), { end: STOPPED });
  const bigger = change(parked, { criteria: [...BIG_CARD_CRITERIA, 'C5'] });
  const again = play(bigger, MOVED_TO_READY);
  assert.equal(workerIn(again), 'tech-lead card r1');
  assert.ok(readBy(again).includes('why: split: put each of these in one piece: C5'));
  assertBlocks(finish(again, splits(...PIECES)).last, /in one piece: C5/);
});

for (const [when, end] of [
  ['parked', STOPPED],
  ['at a usage limit', USAGE_LIMIT],
] as const) {
  test(`a split with a problem on a card that is ${when} is tried again later, with the reason`, () => {
    const scene = when === 'parked' ? play(planning(), PARKED) : planning();
    const later = finishRunning(scene, splits(EXPORT, HALF_IMPORT), { end });
    assert.ok(!kinds(later.last).includes('start'));
    assert.ok(readBy(play(later, when === 'parked' ? MOVED_TO_READY : CLAIMED)).includes(`why: ${REFUSED}`));
  });
}

test('a split refused at a usage limit says both on the card, and pauses the watcher even when the user is told', () => {
  const again = finish(planning(), splits(EXPORT, HALF_IMPORT), { end: USAGE_LIMIT });
  assert.match(textOf(again.last, 'comment'), /was refused: split: .*, then hit the usage limit/);
  const blocked = finish(play(again, CLAIMED), splits(EXPORT, HALF_IMPORT), { end: USAGE_LIMIT });
  const piece = finish(planning({ isSplitPiece: true }), splits(...PIECES), { end: USAGE_LIMIT });
  for (const scene of [blocked, piece]) assert.deepEqual(kinds(scene.last).slice(-2), ['pause', 'block']);
});

test('an Engineer still gets its answer after a split with a problem', () => {
  const building = openScene({ criteria: BIG_CARD_CRITERIA, handoffs: PLANNED });
  const asked = finish(building, asks('tech-lead', 'Is it all one card?'));
  const again = finish(asked, writes({ ...splitFields([EXPORT, HALF_IMPORT]), answer: 'no, two' }));
  assert.equal(workerIn(again), 'tech-lead card r2');
  assert.ok(readBy(again).includes('question: Is it all one card?'));
  const engineer = finish(again, writes({ answer: 'yes, one' }));
  assert.equal(workerIn(engineer), 'engineer 1 r1');
  assert.deepEqual(readBy(engineer).slice(-1), ['answer: yes, one']);
});

test('a piece is never split: it goes to the user, whose move and answer both reach the Tech lead', () => {
  const blocked = finish(planning({ isSplitPiece: true }), splits(...PIECES));
  assert.equal(
    textOf(blocked.last, 'block'),
    [
      'from: watcher',
      'to: user',
      'about: tech-lead, the whole card, round 1',
      'This card is already a piece of a bigger card, so it is not split again, but the Tech lead says it is over 5 points.',
      'What you can do:',
      '  A: make the card smaller, then move it to Ready (recommended)',
      '  B: comment "Answer: ..." to tell the Tech lead how to plan it in 5 points or less',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
  for (const event of [MOVED_TO_READY, answered('leave C4 out')]) {
    const again = play(blocked, event);
    assert.equal(workerIn(again), 'tech-lead card r1');
    assert.match(readBy(again).join('\n'), /already a piece of a bigger card/);
  }
});

test('a piece that is split while it is parked is told to the user once it is Ready', () => {
  const parked = finishRunning(play(planning({ isSplitPiece: true }), PARKED), splits(...PIECES), { end: STOPPED });
  assertBlocks(play(parked, MOVED_TO_READY).last, /already a piece of a bigger card/);
});

test('a Tech lead that crashes after a refused split has the usual options', () => {
  const again = finish(planning(), splits(EXPORT, HALF_IMPORT));
  const blocked = finish(again, writesNothing, { end: { kind: 'died', error: 'killed' } });
  assertBlocks(blocked.last, /A: fix what made it fail/);
});

test('after the block of a split piece, each Ready starts the Tech lead, and only a new split blocks again', () => {
  const blocked = finish(planning({ isSplitPiece: true }), splits(...PIECES));
  const again = play(blocked, MOVED_TO_READY);
  assert.equal(workerIn(again), 'tech-lead card r1');
  const blockedAgain = finish(again, splits(...PIECES));
  assertBlocks(blockedAgain.last, /already a piece of a bigger card/);
  const smaller = play(change(blockedAgain, { criteria: ['C1', 'C2'] }), MOVED_TO_READY);
  assert.equal(workerIn(smaller), 'tech-lead card r1');
});

test('a second split of a piece, written while the card is parked, is told at Ready, and the next Ready starts the Tech lead', () => {
  const again = play(finish(planning({ isSplitPiece: true }), splits(...PIECES)), MOVED_TO_READY);
  const parked = finishRunning(play(again, PARKED), splits(...PIECES), { end: STOPPED });
  const told = play(parked, MOVED_TO_READY);
  assertBlocks(told.last, /already a piece of a bigger card/);
  assert.equal(workerIn(play(told, MOVED_TO_READY)), 'tech-lead card r1');
});
