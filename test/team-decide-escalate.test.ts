import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { CardFacts } from '../lib/team/core/decisions/types.ts';
import type { BlockingFinding, DoneHandoff, Finding } from '../lib/team/core/types.ts';
import {
  BUILT,
  C1,
  DOCUMENTED,
  done,
  failedQa,
  fixed,
  PLANNED,
  R1,
  still,
  TASK_3,
  TESTED,
  W1,
} from './helpers/team-cards.ts';
import { answered, assertBlocks, CLAIMED, kinds, MOVED_TO_READY, PARKED, textOf } from './helpers/team-decision.ts';
import {
  answers,
  asks,
  change,
  failsQa,
  finds,
  finish,
  getsStuck,
  openScene,
  play,
  readBy,
  reports,
  workerIn,
  writes,
  type Scene,
} from './helpers/team-scene.ts';

const DECISION = 'keep the expiry in src/token.ts';
const R1_LINE = '- blocking: R1 lib/export/csv.ts:12 no quotes';
const R2: BlockingFinding = { ...R1, id: 'R2', text: 'no header' };
const R3: BlockingFinding = { ...R1, id: 'R3', text: 'no footer' };
const R1_MINOR: Finding = { id: 'R1', severity: 'minor', location: null, text: 'no quotes' };

const firstReview = (): Scene => openScene({ handoffs: [...PLANNED, done('engineer', 1, 1)] });
const secondReview = (): Scene => finish(finish(firstReview(), finds([R1])), writes());
const stillOpen = (): Scene => finish(secondReview(), finds([R1], [still(R1)]));
const decided = (): Scene => finish(stillOpen(), answers(DECISION));
const blockedAfterDecision = (): Scene => finish(finish(decided(), writes()), finds([R2], [fixed(R1)]));

test('a finding still open after 2 rounds goes to the Tech lead, with the note as agreed', () => {
  const raised = stillOpen();
  assert.equal(workerIn(raised), 'tech-lead card r2');
  assert.deepEqual(readBy(raised), [
    'Decision needed:',
    'from: watcher',
    'to: tech-lead',
    'about: engineer, task 1, round 3',
    'why: the same finding is still open after 2 rounds',
    'findings:',
    R1_LINE,
  ]);
  assert.match(
    JSON.stringify(raised.last.actions),
    /Watcher asked the Tech lead to decide: the same finding is still open after 2 rounds/,
  );
});

test('a decision reaches the Engineer above the findings that are open', () => {
  const back = decided();
  assert.equal(workerIn(back), 'engineer 1 r3');
  assert.deepEqual(readBy(back), [
    'Answer:',
    'from: tech-lead',
    'to: engineer',
    'about: task 1, round 3',
    'question: the same finding is still open after 2 rounds',
    `answer: ${DECISION}`,
    '',
    'Review blocking on task 1, round 2:',
    'from: reviewer',
    'to: engineer',
    'about: engineer, task 1, round 3',
    'findings:',
    R1_LINE,
  ]);
  assert.match(JSON.stringify(back.last.actions), /Tech lead answered the Engineer: keep the expiry/);
});

test('a blocking review with new findings each round stops at 3', () => {
  const second = finish(secondReview(), finds([R2], [fixed(R1)]));
  assert.equal(workerIn(second), 'engineer 1 r3');
  const third = finish(finish(second, writes()), finds([R3], [fixed(R2)]));
  assert.equal(workerIn(third), 'tech-lead card r2');
  assert.match(readBy(third).join('\n'), /^why: the review was blocking 3 times in a row$/m);
});

test('a finding that is still there but only minor now does not need a decision', () => {
  const second = finish(secondReview(), finds([R1_MINOR, R2], [still(R1)]));
  assert.equal(workerIn(second), 'engineer 1 r3');
});

test('the next blocking review after a decision goes to the user, with the findings and the choices', () => {
  const blocked = blockedAfterDecision();
  assert.equal(
    textOf(blocked.last, 'block'),
    [
      'from: watcher',
      'to: user',
      'about: engineer, task 1, round 4',
      'You need to decide, because the review was blocking again after a decision.',
      'findings:',
      '- blocking: R2 lib/export/csv.ts:12 no header',
      'What you can do:',
      '  A: comment "Answer: ..." to tell the Engineer how to settle it (recommended)',
      '  B: move the card to Ready to give the Engineer one more round',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
  for (const event of [answered('quote all fields'), MOVED_TO_READY]) {
    const on = play(blocked, event);
    assert.equal(workerIn(on), 'engineer 1 r4');
    assert.equal(readBy(on).at(-1), '- blocking: R2 lib/export/csv.ts:12 no header');
  }
});

test('one more round without an answer goes back to the user when it fails', () => {
  const blocked = blockedAfterDecision();
  const again = finish(finish(play(blocked, MOVED_TO_READY), writes()), finds([R3], [fixed(R2)]));
  assertBlocks(again.last, /^You need to decide/m);
});

test('only reviews since the last answer count', () => {
  const blocked = finish(finish(decided(), writes()), finds([R1], [still(R1)]));
  const afterAnswer = finish(play(blocked, answered('quote it')), writes());
  const first = finish(afterAnswer, finds([R1], [still(R1)]));
  assert.equal(workerIn(first), 'engineer 1 r5');
  assert.equal(workerIn(finish(finish(first, writes()), finds([R1], [still(R1)]))), 'tech-lead card r2');
});

test('a clean review ends the loop, and only that one', () => {
  const back = decided();
  assert.deepEqual(back.last.counters.decidedLoops, ['review:1']);
  const clean = finish(finish(back, writes()), finds([], [fixed(R1)]));
  assert.deepEqual(clean.last.counters.decidedLoops, []);
  const other = finish(finish(openScene({ handoffs: [...PLANNED, done('engineer', 1, 1)] }), finds([])), writes());
  const kept = {
    ...other,
    last: { ...other.last, counters: { ...other.last.counters, decidedLoops: ['qa'] as const } },
  };
  assert.deepEqual(finish(kept, finds([])).last.counters.decidedLoops, ['qa']);
});

test('a docs finding still open after 2 rounds goes to the Tech lead', () => {
  const handoffs = [
    ...BUILT,
    done('tech-writer', 'card', 1, undefined, [W1]),
    done('engineer', 'card', 1),
    done('reviewer', 'card', 1),
  ];
  const raised = finish(openScene({ handoffs }), finds([W1], [still(W1)]));
  assert.equal(workerIn(raised), 'tech-lead card r2');
  assert.match(readBy(raised).join('\n'), /^about: engineer, the whole card, round 2$/m);
});

const QA_FAILED_ONCE: readonly DoneHandoff[] = [
  ...DOCUMENTED,
  failedQa(1, { product: true, docs: true }),
  done('engineer', 'card', 1),
  done('reviewer', 'card', 1),
  done('tech-writer', 'card', 2),
];
const secondQa = (): Scene => play(openScene({ handoffs: QA_FAILED_ONCE }), { kind: 'base-merged' });

test('a second failed QA in a row goes to the Tech lead, which reads what failed', () => {
  const raised = finish(secondQa(), failsQa({ product: true, docs: true }));
  assert.equal(workerIn(raised), 'tech-lead card r2');
  assert.equal(
    readBy(raised).at(-1),
    'why: QA failed 2 times in a row: C2 fail — a comma splits a field; docs fail — the README names no flag',
  );
});

test('one failed QA is raised once, though both the Engineer and the Tech writer fix it', () => {
  const back = finish(finish(secondQa(), failsQa({ product: true, docs: true })), answers(DECISION));
  assert.equal(workerIn(back), 'engineer card r2');
  const docs = finish(finish(back, writes()), finds([]));
  assert.equal(workerIn(docs), 'tech-writer card r3');
  assert.ok(readBy(docs).includes('QA level 1 failed:'));
});

const CHECK_FAILED_ONCE: readonly DoneHandoff[] = [
  ...TESTED,
  done('check', 'card', 1, undefined, [C1]),
  done('engineer', 'card', 1),
  done('reviewer', 'card', 1),
  done('qa', 'card', 2),
];
for (const [asked, worker] of [
  ['architect', 'architect card r2'],
  ['tech-lead', 'tech-lead card r2'],
] as const) {
  test(`a second blocking Check in a row goes to the ${asked} it names`, () => {
    const fields = { gates: ['pnpm test — 42 pass'] };
    const raised = finish(openScene({ handoffs: CHECK_FAILED_ONCE }), (session) => {
      const check = finds([C1], [still(C1)])(session);
      assert.ok(check?.kind === 'done');
      return { ...check, fields: { ...check.fields, ...fields, ask: asked } };
    });
    assert.equal(workerIn(raised), worker);
  });
}

test('a second blocking Check on a docs-only Chore goes to the user', () => {
  const chore: Partial<CardFacts> = {
    type: 'chore',
    labels: [DOCS_ONLY],
    plan: null,
    handoffs: [
      done('tech-writer', 'card', 1),
      done('check', 'card', 1, undefined, [C1]),
      done('tech-writer', 'card', 2),
    ],
  };
  const blocked = finish(openScene(chore), finds([C1], [still(C1)]));
  assertBlocks(blocked.last, /^about: tech-writer, the whole card, round 3$/m);
  assert.equal(workerIn(play(blocked, answered('split it'))), 'tech-writer card r3');
});

test('a decision waits behind one more question, and a second one goes to the user', () => {
  const asked = finish(stillOpen(), asks('architect', 'Which file owns it?'));
  assert.equal(workerIn(asked), 'architect card r2');
  assert.match(readBy(asked).join('\n'), /^about: engineer, task 1, round 3$/m);
  assertBlocks(finish(asked, asks('researcher', 'Is it safe?')).last, /2 roles are already waiting/);
  assert.equal(workerIn(finish(finish(asked, answers('token.ts')), answers(DECISION))), 'engineer 1 r3');
});

test('a decision that adds a task goes to the fix first, and the new task is built after it', () => {
  const plan = [...(stillOpen().facts.plan ?? []).slice(0, 1), TASK_3];
  const back = finish(change(stillOpen(), { plan }), writes({ ...PLANNED[1].fields, answer: DECISION }));
  assert.equal(workerIn(back), 'engineer 1 r3');
  assert.equal(workerIn(finish(finish(back, writes()), finds([], [fixed(R1)]))), 'engineer 3 r1');
});

test('a blocking review that needs a decision on a parked card is decided once the card is Ready', () => {
  const reviewing = secondReview();
  const parked = play(reviewing, PARKED);
  const review = finish(
    { ...parked, last: { ...parked.last, actions: reviewing.last.actions } },
    finds([R1], [still(R1)]),
  );
  assert.equal(kinds(review.last).at(-1), 'wait');
  assert.equal(workerIn(play(review, MOVED_TO_READY)), 'tech-lead card r2');
});

test('a decision needed at a usage limit is asked for once the card is claimed again', () => {
  const paused = finish(secondReview(), finds([R1], [still(R1)]), { end: { kind: 'outage' } });
  assert.equal(kinds(paused.last).at(-1), 'pause');
  assert.equal(workerIn(play(paused, CLAIMED)), 'tech-lead card r2');
});

for (const [what, fields] of [
  ['a look', { look: 'working', progress: 'yes' }],
  ['an investigation', { path: 'A', affects: 'this card' }],
] as const) {
  test(`${what} written after a blocking review does not hide that it needs a decision`, () => {
    const { facts } = finish(secondReview(), finds([R1], [still(R1)]), { end: { kind: 'outage' } });
    const seen = done('investigator', 'card', 1, { ...fields, cause: 'slow tests', evidence: ['ps — 98% CPU'] });
    const claimed = openScene({ handoffs: [...facts.handoffs, seen] });
    assert.equal(workerIn(claimed), 'tech-lead card r2');
  });
}

test('one blocking review is put to the user only once, even when the session that fixes it gets stuck', () => {
  const blocked = blockedAfterDecision();
  const stuck = finish(play(blocked, MOVED_TO_READY), getsStuck);
  const broken = finish(stuck, reports('A', 'no database'));
  assert.equal(workerIn(play(broken, MOVED_TO_READY)), 'engineer 1 r4');
});

test('a second blocking Check starts a task that was just added to the plan, and needs no decision yet', () => {
  const asked = finish(openScene({ handoffs: CHECK_FAILED_ONCE }), asks('tech-lead', 'Who owns the rule?'));
  const plan = [...(asked.facts.plan ?? []), TASK_3];
  const back = finish(change(asked, { plan }), writes({ ...PLANNED[1].fields, answer: 'task 3 settles it' }));
  assert.equal(workerIn(finish(back, finds([C1], [still(C1)]))), 'engineer 3 r1');
});

test('the answer to an escalation repeats the reason and the options, and leaves the findings to the note below', () => {
  assert.deepEqual(readBy(play(blockedAfterDecision(), answered('A'))), [
    'Answer:',
    'from: user',
    'to: engineer',
    'about: task 1, round 4',
    'question:',
    '- You need to decide, because the review was blocking again after a decision.',
    '- A: comment "Answer: ..." to tell the Engineer how to settle it (recommended)',
    '- B: move the card to Ready to give the Engineer one more round',
    '- C: move the card to Backlog to leave it for later',
    'answer: A',
    '',
    'Review blocking on task 1, round 3:',
    'from: reviewer',
    'to: engineer',
    'about: engineer, task 1, round 4',
    'findings:',
    '- blocking: R2 lib/export/csv.ts:12 no header',
  ]);
});
