import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { criteriaThatCount, pieceOfTask, piecesOf, pieceToPlan, splitIn } from '../lib/team/core/decisions/pieces.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import {
  ANSWER,
  asksFor,
  blockingFinding,
  follow,
  found,
  oneTask,
  GATE_FAILED,
  STILL_R1,
  type Walk,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';
import {
  answers,
  asks,
  BOTH_PIECES,
  eventsBefore,
  EXPORT,
  FIRST_PIECE,
  followSplit,
  IMPORT,
  roleAfter,
  SPLIT_AFTER_DOCS,
  SPLIT_IN_ANSWER,
  SPLIT_IN_TWO,
  splitInto,
  taskFor,
} from './helpers/split-card.ts';

const statesIn = (progress: Progress) => piecesOf(progress)?.map(({ state }) => state) ?? null;
const pieceNames = (progress: Progress, tasks: number[]) =>
  tasks.map((task) => pieceOfTask(progress, task)?.name ?? null);

const WALK = followSplit();
const before = (name: string, plan: PlanTask[] = BOTH_PIECES, walk: Walk = WALK): Progress => ({
  plan,
  events: eventsBefore(name, walk),
});
const LANDED: Progress = { plan: BOTH_PIECES, events: WALK.events };

test('each piece waits, is built and is done, from the first plan to landing', () => {
  const plannedAgainAt = WALK.order.indexOf('tech-lead card r2');
  const states = WALK.order.map((name, at) => {
    const plan = at > plannedAgainAt ? BOTH_PIECES : FIRST_PIECE;
    return [name, statesIn({ plan, events: WALK.events.slice(0, at) })];
  });
  const FIRST_BUILT = ['being-built', 'waiting'];
  const SECOND_BUILT = ['done', 'being-built'];
  const ALL_DONE = ['done', 'done'];
  assert.deepEqual(states, [
    ['architect card r1', null],
    ['tech-lead card r1', null],
    ['engineer 1 r1', FIRST_BUILT],
    ['reviewer 1 r1', FIRST_BUILT],
    ['engineer 2 r1', FIRST_BUILT],
    ['reviewer 2 r1', FIRST_BUILT],
    ['tech-lead card r2', ['done', 'waiting']],
    ['engineer 3 r1', SECOND_BUILT],
    ['reviewer 3 r1', SECOND_BUILT],
    ['tech-writer card r1', ALL_DONE],
    ['merge-base', ALL_DONE],
    ['qa card r1', ALL_DONE],
    ['clear-scratch', ALL_DONE],
    ['check card r1', ALL_DONE],
    ['land', ALL_DONE],
  ]);
  assert.deepEqual(statesIn(LANDED), ALL_DONE);
});

test('a piece has the points, the name and the criteria that the split gave it, and no ticket yet', () => {
  assert.deepEqual(piecesOf(LANDED), [
    { ...EXPORT, ticket: null, state: 'done' },
    { ...IMPORT, ticket: null, state: 'done' },
  ]);
});

test('each task is in the piece that has its criteria, and the whole card is in none', () => {
  assert.deepEqual(pieceNames(LANDED, [1, 2, 3]), ['Export', 'Export', 'Import']);
  assert.equal(pieceOfTask(LANDED, 'card'), null);
  assert.equal(pieceOfTask({ plan: oneTask, events: follow(oneTask).events }, 1), null, 'on a card that is not split');
});

test('a task that was finished before the split is in no piece', () => {
  assert.deepEqual(pieceNames(SPLIT_IN_ANSWER, [1, 2]), [null, 'Quoting']);
  const sameCriterion = [taskFor(1, 'C2'), taskFor(2, 'C2')];
  assert.deepEqual(pieceNames({ ...SPLIT_IN_ANSWER, plan: sameCriterion }, [1, 2]), [null, 'Quoting']);
});

const FOR_FIRST_PIECE = [...BOTH_PIECES, taskFor(4, 'C1')];

test('a task that is added after the Check is in no piece, and both pieces stay done', () => {
  const walk = followSplit({
    rounds: {
      'check card r1': asksFor('tech-lead', 'K1'),
      'check card r2': asksFor('tech-lead', 'K1'),
      'tech-lead card r3': { fields: { answer: ANSWER, plan: 'plan.md' } },
    },
    newPlans: { 'tech-lead card r2': BOTH_PIECES, 'tech-lead card r3': FOR_FIRST_PIECE },
  });
  for (const name of ['engineer 4 r1', 'reviewer 4 r1', 'land']) {
    const progress = before(name, FOR_FIRST_PIECE, walk);
    assert.deepEqual(statesIn(progress), ['done', 'done'], name);
    assert.deepEqual(pieceNames(progress, [1, 3, 4]), ['Export', 'Import', null], name);
  }
});

test('a piece whose last review is done again is being built, though the next piece has a plan', () => {
  const events = eventsBefore('engineer 3 r1', WALK).toSpliced(WALK.order.indexOf('reviewer 2 r1'), 1);
  assert.equal(statesIn({ plan: BOTH_PIECES, events })?.[0], 'being-built');
});

test('on a card that is split after its docs were written, the first piece is being built', () => {
  assertGoesOnTheSame(SPLIT_AFTER_DOCS);
  assert.deepEqual(statesIn(SPLIT_AFTER_DOCS), ['being-built', 'waiting']);
  assert.deepEqual(pieceNames(SPLIT_AFTER_DOCS, [1, 2]), [null, 'Export']);
});

test('the last piece of a card ends at the first work on the whole card, when the docs are not written again', () => {
  const { plan, events: split } = SPLIT_AFTER_DOCS;
  const both = [...plan, taskFor(3, 'C2')];
  const fixedLater = [...both, taskFor(4, 'C2')];
  const walk = follow(
    plan,
    {
      rounds: { 'tech-lead card r5': { fields: { answer: ANSWER, plan: 'plan.md' } } },
      landings: [GATE_FAILED, GATE_FAILED],
      newPlans: { 'tech-lead card r4': both, 'tech-lead card r5': fixedLater },
    },
    split,
  );
  const progressAt = (at: number): Progress => {
    const isAfter = (name: string) => at > walk.order.indexOf(name);
    const newest = isAfter('tech-lead card r5') ? fixedLater : both;
    return {
      plan: isAfter('tech-lead card r4') ? newest : plan,
      events: walk.events.slice(0, split.length + at),
    };
  };
  const states = walk.order.map((name, at) => [name, statesIn(progressAt(at))]);
  const ALL_DONE = ['done', 'done'];
  assert.deepEqual(states, [
    ['engineer 2 r1', ['being-built', 'waiting']],
    ['reviewer 2 r1', ['being-built', 'waiting']],
    ['tech-lead card r4', ['done', 'waiting']],
    ['engineer 3 r1', ['done', 'being-built']],
    ['reviewer 3 r1', ['done', 'being-built']],
    ['engineer card r2', ALL_DONE],
    ['reviewer card r2', ALL_DONE],
    ['merge-base', ALL_DONE],
    ['qa card r3', ALL_DONE],
    ['clear-scratch', ALL_DONE],
    ['check card r3', ALL_DONE],
    ['land', ALL_DONE],
    ['engineer card r3', ALL_DONE],
    ['reviewer card r3', ALL_DONE],
    ['merge-base', ALL_DONE],
    ['qa card r4', ALL_DONE],
    ['clear-scratch', ALL_DONE],
    ['check card r4', ALL_DONE],
    ['land', ALL_DONE],
    ['tech-lead card r5', ALL_DONE],
    ['engineer 4 r1', ALL_DONE],
    ['reviewer 4 r1', ALL_DONE],
    ['engineer card r4', ALL_DONE],
    ['reviewer card r4', ALL_DONE],
    ['merge-base', ALL_DONE],
    ['qa card r5', ALL_DONE],
    ['clear-scratch', ALL_DONE],
    ['check card r5', ALL_DONE],
    ['land', ALL_DONE],
  ]);
  const whileFixed = progressAt(walk.order.indexOf('engineer 4 r1'));
  assert.deepEqual(pieceNames(whileFixed, [1, 2, 3, 4]), [null, 'Export', 'Import', null]);
});

const FULL_ROUND = {
  startCommit: 'c1',
  sessions: ['s1'],
  failedTries: [],
  model: 'Sonnet',
  reason: 'it fits',
} as const;

for (const [role, task, name] of [
  ['tech-writer', 'card', null],
  ['engineer', 'card', null],
  ['reviewer', 'card', null],
  ['qa', 'card', null],
  ['check', 'card', null],
  ['reviewer', 3, 'Import'],
  ['architect', 'card', 'Import'],
  ['tech-lead', 'card', 'Import'],
] as const) {
  test(`a full memory of the ${role} on ${task} ${name === null ? 'ends' : 'does not end'} the last piece`, () => {
    const { plan, events } = before('tech-writer card r1', [...BOTH_PIECES, taskFor(4, 'C3')]);
    const full: CardEvent = {
      kind: 'memory-full',
      worker: { role, task, round: 9 },
      soFar: FULL_ROUND,
      tip: 'c2',
      tokens: null,
      next: 'fresh',
    };
    assert.deepEqual(pieceNames({ plan, events: [...events, full] }, [3, 4]), ['Import', name]);
  });
}

const reviewFailsTwice = (task: number) => ({
  [`reviewer ${task} r1`]: found(blockingFinding('R1')),
  [`reviewer ${task} r2`]: STILL_R1,
});

test('a task for the first piece that is added while the second is built is in no piece', () => {
  const walk = followSplit({
    rounds: { ...reviewFailsTwice(3), 'tech-lead card r3': { fields: { answer: ANSWER, plan: 'plan.md' } } },
    newPlans: { 'tech-lead card r2': BOTH_PIECES, 'tech-lead card r3': FOR_FIRST_PIECE },
  });
  const progress = before('engineer 4 r1', FOR_FIRST_PIECE, walk);
  assert.equal(statesIn(progress)?.[0], 'done');
  assert.deepEqual(pieceNames(progress, [1, 2, 3, 4]), ['Export', 'Export', 'Import', null]);
});

const WIDER_FIRST_PIECE = [...FIRST_PIECE, taskFor(3, 'C2')];

test('a decision that changes the plan of a piece does not plan the next one', () => {
  const walk = followSplit({
    rounds: { ...reviewFailsTwice(2), 'tech-lead card r2': { fields: { answer: ANSWER, plan: 'plan.md' } } },
    newPlans: {
      'tech-lead card r2': WIDER_FIRST_PIECE,
      'tech-lead card r3': [...WIDER_FIRST_PIECE, taskFor(4, 'C3')],
    },
  });
  const progress = before('engineer 3 r1', WIDER_FIRST_PIECE, walk);
  assert.deepEqual(statesIn(progress), ['being-built', 'waiting']);
  assert.deepEqual(pieceNames(progress, [3]), ['Export']);
  assert.equal(walk.order.filter((name) => name === 'tech-lead card r3').length, 1);
});

test('an answer that changes the plan of a piece does not plan the next one', () => {
  const { events } = before('engineer 2 r1');
  const asked = [...events, asks(roleAfter({ plan: FIRST_PIECE, events }), 'tech-lead')];
  const answered = answers(roleAfter({ plan: FIRST_PIECE, events: asked }), { plan: 'plan.md' });
  const progress = { plan: WIDER_FIRST_PIECE, events: [...asked, answered] };
  assertGoesOnTheSame(progress);
  assert.deepEqual(statesIn(progress), ['being-built', 'waiting']);
});

test('the next piece is planned only once the one before it is done', () => {
  const nextOf = (progress: Progress) => pieceToPlan(progress)?.name ?? null;
  assert.equal(nextOf(before('reviewer 2 r1', FIRST_PIECE)), null);
  assert.equal(nextOf(before('tech-lead card r2', FIRST_PIECE)), 'Import');
  assert.equal(nextOf(before('engineer 3 r1')), null);
  assert.equal(nextOf(before('tech-writer card r1')), null);
  assert.equal(nextOf({ plan: oneTask, events: follow(oneTask).events }), null);
});

test('the criteria that count are those of the split and of the work before it, whatever is on the card', () => {
  assert.deepEqual(criteriaThatCount(LANDED, ['C1', 'C7']), ['C1', 'C2', 'C3']);
  assert.deepEqual(criteriaThatCount(SPLIT_IN_ANSWER, ['C7']), ['C1', 'C2', 'C3']);
});

test('the criteria of a task that was built before the split and is reviewed again after it count', () => {
  const plan = [taskFor(1, 'C1'), taskFor(2, 'C2')];
  const [design, , built] = WALK.events;
  const [split] = SPLIT_IN_ANSWER.events.slice(-1);
  const events = [design, built, split];
  assert.deepEqual(criteriaThatCount({ plan, events }, []), ['C1', 'C2', 'C3']);
});

test('the criteria that count are in the order of their numbers', () => {
  const split = splitInto('2 points — Export — C10, C2', '3 points — Import — C9');
  const walk = follow([taskFor(1, 'C2', 'C10')], {
    rounds: { 'tech-lead card r1': { fields: split } },
    newPlans: { 'tech-lead card r2': [taskFor(1, 'C2', 'C10'), taskFor(2, 'C9')] },
  });
  assert.deepEqual(criteriaThatCount({ plan: null, events: walk.events }, []), ['C2', 'C9', 'C10']);
});

test('on a card that is not split the criteria on the card count', () => {
  assert.deepEqual(criteriaThatCount({ plan: oneTask, events: [] }, ['C4', 'C1']), ['C4', 'C1']);
});

test('the new tasks of a task that is split after the card are in its piece', () => {
  const { events } = before('engineer 2 r1');
  const { model, reason } = roleAfter({ plan: FIRST_PIECE, events });
  const full: CardEvent = {
    kind: 'memory-full',
    worker: { role: 'engineer', task: 2, round: 1 },
    soFar: { startCommit: 'c1', sessions: ['s1'], failedTries: [], model, reason },
    tip: 'c2',
    tokens: null,
    next: 'split',
  };
  const techLead = roleAfter({ plan: FIRST_PIECE, events: [...events, full] });
  const answered = answers(techLead, { plan: 'plan.md', tasks: '3', 'split-into': '2' });
  const progress = { plan: WIDER_FIRST_PIECE, events: [...events, full, answered] };
  assertGoesOnTheSame(progress);
  assert.deepEqual(pieceNames(progress, [1, 2, 3]), ['Export', 'Export', 'Export']);
  assert.deepEqual(statesIn(progress), ['being-built', 'waiting']);
});

test('only a report of the Tech lead with a split that can be read splits the card', () => {
  const [design, plan] = WALK.events;
  assert.ok(design.kind === 'round' && plan.kind === 'round');
  const unreadable: CardEvent = {
    ...plan,
    handoff: { ...plan.handoff, fields: { split: ['Export, and then Import'] } },
  };
  const byArchitect: CardEvent = { ...design, handoff: { ...design.handoff, fields: SPLIT_IN_TWO } };
  assert.equal(splitIn([design, unreadable]), null);
  assert.equal(piecesOf({ plan: FIRST_PIECE, events: [design, unreadable] }), null);
  assert.equal(splitIn([byArchitect]), null);
  assert.deepEqual(splitIn([design, plan]), { at: 1, pieces: [EXPORT, IMPORT] });
});
