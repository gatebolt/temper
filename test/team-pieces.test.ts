import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { pieceOfAsker, pieceOfWork } from '../lib/team/core/decisions/piece-of-work.ts';
import {
  cardSplitIn,
  criteriaThatCount,
  docsCriteriaThatCount,
  pieceOfTask,
  piecesOf,
  pieceToPlan,
  splitIn,
  splitToMake,
  withSplitMade,
} from '../lib/team/core/decisions/pieces.ts';
import { talkIn } from '../lib/team/core/decisions/questions.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import type { StoppedCard } from '../lib/team/card-types.ts';
import { goOnWith } from '../lib/team/stopped-cards.ts';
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
  planWith,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';
import { IMPORT_PLANNED, IN_THREE, moved, stoppedAtWork, upTo } from './helpers/moved-pieces.ts';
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
  plan: planWith(plan),
  events: eventsBefore(name, walk),
});
const LANDED: Progress = { plan: planWith(BOTH_PIECES), events: WALK.events };

test('each piece waits, is built and is done, from the first plan to landing', () => {
  const plannedAgainAt = WALK.order.indexOf('tech-lead card r2');
  const states = WALK.order.map((name, at) => {
    const plan = planWith(at > plannedAgainAt ? BOTH_PIECES : FIRST_PIECE);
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
  assert.equal(
    pieceOfTask({ plan: planWith(oneTask), events: follow(oneTask).events }, 1),
    null,
    'on a card that is not split',
  );
});

test('a task that was finished before the split is in no piece', () => {
  assert.deepEqual(pieceNames(SPLIT_IN_ANSWER, [1, 2]), [null, 'Quoting']);
  const sameCriterion = [taskFor(1, 'C2'), taskFor(2, 'C2')];
  assert.deepEqual(pieceNames({ ...SPLIT_IN_ANSWER, plan: planWith(sameCriterion) }, [1, 2]), [null, 'Quoting']);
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
  assert.equal(statesIn({ plan: planWith(BOTH_PIECES), events })?.[0], 'being-built');
});

test('on a card that is split after its docs were written, the first piece is being built', () => {
  assertGoesOnTheSame(SPLIT_AFTER_DOCS);
  assert.deepEqual(statesIn(SPLIT_AFTER_DOCS), ['being-built', 'waiting']);
  assert.deepEqual(pieceNames(SPLIT_AFTER_DOCS, [1, 2]), [null, 'Export']);
});

test('the last piece of a card ends at the first work on the whole card, and the docs are written again', () => {
  const { plan, events: split } = SPLIT_AFTER_DOCS;
  const both = [...plan.tasks, taskFor(3, 'C2')];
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
      plan: isAfter('tech-lead card r4') ? planWith(newest) : plan,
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
    ['tech-writer card r2', ALL_DONE],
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
  const asked = [...events, asks(roleAfter({ plan: planWith(FIRST_PIECE), events }), 'tech-lead')];
  const answered = answers(roleAfter({ plan: planWith(FIRST_PIECE), events: asked }), { plan: 'plan.md' });
  const progress = { plan: planWith(WIDER_FIRST_PIECE), events: [...asked, answered] };
  assertGoesOnTheSame(progress);
  assert.deepEqual(statesIn(progress), ['being-built', 'waiting']);
});

test('the next piece is planned only once the one before it is done', () => {
  const nextOf = (progress: Progress) => pieceToPlan(progress)?.name ?? null;
  assert.equal(nextOf(before('reviewer 2 r1', FIRST_PIECE)), null);
  assert.equal(nextOf(before('tech-lead card r2', FIRST_PIECE)), 'Import');
  assert.equal(nextOf(before('engineer 3 r1')), null);
  assert.equal(nextOf(before('tech-writer card r1')), null);
  assert.equal(nextOf({ plan: planWith(oneTask), events: follow(oneTask).events }), null);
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
  assert.deepEqual(criteriaThatCount({ plan: planWith(plan), events }, []), ['C1', 'C2', 'C3']);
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
  assert.deepEqual(criteriaThatCount({ plan: planWith(oneTask), events: [] }, ['C4', 'C1']), ['C4', 'C1']);
});

test('the new tasks of a task that is split after the card are in its piece', () => {
  const { events } = before('engineer 2 r1');
  const { model, reason } = roleAfter({ plan: planWith(FIRST_PIECE), events });
  const full: CardEvent = {
    kind: 'memory-full',
    worker: { role: 'engineer', task: 2, round: 1 },
    soFar: { startCommit: 'c1', sessions: ['s1'], failedTries: [], model, reason },
    tip: 'c2',
    tokens: null,
    next: 'split',
  };
  const techLead = roleAfter({ plan: planWith(FIRST_PIECE), events: [...events, full] });
  const answered = answers(techLead, { plan: 'plan.md', tasks: '3', 'split-into': '2' });
  const progress = { plan: planWith(WIDER_FIRST_PIECE), events: [...events, full, answered] };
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
  assert.equal(piecesOf({ plan: planWith(FIRST_PIECE), events: [design, unreadable] }), null);
  assert.equal(splitIn([byArchitect]), null);
  assert.deepEqual(splitIn([design, plan]), { at: 1, pieces: [EXPORT, IMPORT] });
});

const TICKETS = ['KAN-41', 'KAN-42'];
const MADE: CardEvent = { kind: 'split-made', tickets: TICKETS };
const JUST_SPLIT = before('engineer 1 r1', FIRST_PIECE);
const withTickets = ({ plan, events }: Progress): Progress => ({ plan, events: withSplitMade(events, TICKETS) });
const kindsOf = ({ events }: Progress) => events.map(({ kind }) => kind);

test('the sub-tickets are to be made from the split until they are made', () => {
  assert.equal(splitToMake(before('tech-lead card r1').events), null);
  assert.equal(splitToMake(follow(oneTask).events), null);
  const toMake = { session: 'tech-lead card r1', points: '8', pieces: [EXPORT, IMPORT] };
  assert.deepEqual(splitToMake(JUST_SPLIT.events), toMake);
  assert.deepEqual(splitToMake(LANDED.events), toMake);
  assert.equal(splitToMake(withTickets(LANDED).events), null);
});

test('the sub-tickets of a split in an answer are to be made too', () => {
  const { session, points, pieces } = splitToMake(SPLIT_IN_ANSWER.events) ?? {};
  assert.deepEqual(
    [session, points, pieces?.map(({ name }) => name)],
    ['tech-lead card r2', '8', ['Quoting', 'Import']],
  );
  assert.equal(splitToMake(withTickets(SPLIT_IN_ANSWER).events), null);
});

test('that they were made stands right after the split, whatever has happened since', () => {
  const { events } = JUST_SPLIT;
  const later: CardEvent[] = [
    { kind: 'stopped', soFar: null },
    { kind: 'place-unclear', what: 'its report is gone' },
  ];
  assert.deepEqual(withSplitMade([...events, ...later], TICKETS), [...events, MADE, ...later]);
  assert.throws(() => withSplitMade(follow(oneTask).events, TICKETS), /the card is not split/);
});

test('an answer of the user goes to the role that stopped, though the sub-tickets were made after that', () => {
  const lost: CardEvent[] = [
    { kind: 'stopped', soFar: null },
    { kind: 'place-unclear', what: 'its report is gone' },
  ];
  const { plan, events } = SPLIT_IN_ANSWER;
  const progress = withTickets({ plan, events: [...events, ...lost] });
  const stopped = { wayOn: 'answer', progress } as StoppedCard;
  const goesOn = goOnWith(stopped, [{ id: 'm1', text: 'Use a semicolon.' }]).progress;
  assert.deepEqual(kindsOf(goesOn).slice(-5), ['answered', 'split-made', 'stopped', 'user-answered', 'place-unclear']);
  const { asker, replies } = talkIn(goesOn.events.slice(0, -1));
  assert.deepEqual([asker?.role, replies.length], ['engineer', 2]);
});

test('once they are made, the pieces and the notes name the sub-tickets', () => {
  const landed = withTickets(LANDED);
  const pieces = [
    { ...EXPORT, ticket: 'KAN-41', state: 'done' },
    { ...IMPORT, ticket: 'KAN-42', state: 'done' },
  ];
  assert.deepEqual(piecesOf(landed), pieces);
  assert.deepEqual(cardSplitIn(landed)?.pieces, [
    { name: 'Export', criteria: ['C1', 'C2'], ticket: 'KAN-41', isLeftOut: false },
    { name: 'Import', criteria: ['C3'], ticket: 'KAN-42', isLeftOut: false },
  ]);
  const secondToPlan = withTickets(before('tech-lead card r2', FIRST_PIECE));
  assert.equal(pieceToPlan(secondToPlan)?.ticket, 'KAN-42');
  const { note } = roleAfter(secondToPlan);
  assert.ok(note?.reason === 'plan-piece');
  assert.equal(note.ticket, 'KAN-42');
});

test('that they were made changes nothing in what comes next, at any step of the card', () => {
  const withoutTickets = (progress: Progress) =>
    JSON.parse(JSON.stringify(nextStep(progress), (key, value: unknown) => (key === 'ticket' ? null : value)));
  const splitAt = WALK.order.indexOf('engineer 1 r1');
  const steps = WALK.order.map((_, at) => WALK.events.slice(0, at)).slice(splitAt);
  const plannedAgainAt = WALK.order.indexOf('tech-lead card r2');
  for (const events of steps) {
    const progress = { plan: planWith(events.length > plannedAgainAt ? BOTH_PIECES : FIRST_PIECE), events };
    assertGoesOnTheSame(withTickets(progress));
    assert.deepEqual(withoutTickets(withTickets(progress)), withoutTickets(progress));
  }
});

test('the role that asked goes on in its round after an answer that split the card', () => {
  const made = withTickets(SPLIT_IN_ANSWER);
  assertGoesOnTheSame(made);
  const [step, unmade] = [roleAfter(made), roleAfter(SPLIT_IN_ANSWER)];
  assert.deepEqual([step.role, step.task, step.round], ['engineer', 2, 1]);
  assert.deepEqual([step.answers, step.soFar], [unmade.answers, unmade.soFar]);
});

const ticketOf = (progress: Progress) => pieceOfWork(progress, roleAfter(progress))?.ticket ?? null;
const ticketBefore = (name: string, plan: PlanTask[], walk: Walk = WALK) =>
  ticketOf(withTickets(before(name, plan, walk)));

for (const [name, plan, ticket] of [
  ['engineer 1 r1', FIRST_PIECE, 'KAN-41'],
  ['reviewer 2 r1', FIRST_PIECE, 'KAN-41'],
  ['tech-lead card r2', FIRST_PIECE, 'KAN-42'],
  ['engineer 3 r1', BOTH_PIECES, 'KAN-42'],
  ['tech-writer card r1', BOTH_PIECES, null],
  ['qa card r1', BOTH_PIECES, null],
  ['check card r1', BOTH_PIECES, null],
] as const) {
  test(`${name} works on ${ticket ?? 'the card itself'}`, () => {
    assert.equal(ticketBefore(name, [...plan]), ticket);
  });
}

const TASK_FAILED_TWICE = followSplit({
  rounds: { ...reviewFailsTwice(2), 'tech-lead card r2': { fields: { answer: ANSWER } } },
  newPlans: { 'tech-lead card r3': BOTH_PIECES },
});

test('who decides, answers or splits something about a task works on the sub-ticket of that task', () => {
  assert.equal(ticketBefore('tech-lead card r2', FIRST_PIECE, TASK_FAILED_TWICE), 'KAN-41');
  const { events } = withTickets(before('engineer 3 r1'));
  const engineer = roleAfter({ plan: planWith(BOTH_PIECES), events });
  const asked = { plan: planWith(BOTH_PIECES), events: [...events, asks(engineer, 'tech-lead')] };
  assert.equal(ticketOf(asked), 'KAN-42');
  const { role, task, round, model, reason } = engineer;
  const full: CardEvent = {
    kind: 'memory-full',
    worker: { role, task, round },
    soFar: { startCommit: 'c1', sessions: ['s1'], failedTries: [], model, reason },
    tip: 'c2',
    tokens: null,
    next: 'split',
  };
  assert.equal(ticketOf({ plan: planWith(BOTH_PIECES), events: [...events, full] }), 'KAN-42');
});

test('work on a card that is not split, or before its sub-tickets are made, is on the card itself', () => {
  assert.equal(ticketOf(before('architect card r1', FIRST_PIECE)), null);
  assert.equal(ticketOf({ plan: planWith(oneTask), events: follow(oneTask).events.slice(0, 2) }), null);
  assert.equal(ticketOf(JUST_SPLIT), null);
});

test('a fix of the whole card, and a task that is added after the pieces, are on the card itself', () => {
  const walk = followSplit({
    rounds: {
      'check card r1': asksFor('tech-lead', 'K1'),
      'check card r2': asksFor('tech-lead', 'K1'),
      'tech-lead card r3': { fields: { answer: ANSWER, plan: 'plan.md' } },
    },
    newPlans: { 'tech-lead card r2': BOTH_PIECES, 'tech-lead card r3': FOR_FIRST_PIECE },
  });
  assert.equal(ticketBefore('engineer 4 r1', FOR_FIRST_PIECE, walk), null);
  const fix = walk.order.find((name) => /^(engineer|tech-writer) card/.test(name) && name !== 'tech-writer card r1');
  assert.ok(fix !== undefined, walk.order.join(', '));
  assert.equal(ticketBefore(fix, BOTH_PIECES, walk), null);
});

type Asked = 'architect' | 'tech-lead' | 'researcher' | 'user';
const afterQuestion = ({ plan, events }: Progress, to: Asked): Progress => ({
  plan,
  events: [...events, asks(roleAfter({ plan, events }), to)],
});

function askerOfUser(progress: Progress) {
  const step = nextStep(progress);
  assert.ok(step.kind === 'ask-question', step.kind);
  return step.question.handoff;
}

for (const [name, plan, walk, passedOnTo, ticket] of [
  ['engineer 3 r1', BOTH_PIECES, WALK, [], 'KAN-42'],
  ['tech-lead card r2', FIRST_PIECE, WALK, [], 'KAN-42'],
  ['engineer 1 r1', FIRST_PIECE, WALK, ['architect'], 'KAN-41'],
  ['engineer 1 r1', FIRST_PIECE, WALK, ['tech-lead', 'architect'], 'KAN-41'],
  ['engineer 1 r1', FIRST_PIECE, WALK, ['tech-lead', 'researcher'], 'KAN-41'],
  ['tech-lead card r2', FIRST_PIECE, WALK, ['architect'], 'KAN-42'],
  ['tech-lead card r2', FIRST_PIECE, WALK, ['architect', 'researcher'], 'KAN-42'],
  ['tech-lead card r2', FIRST_PIECE, TASK_FAILED_TWICE, ['architect'], 'KAN-41'],
  ['qa card r1', BOTH_PIECES, WALK, [], null],
  ['qa card r1', BOTH_PIECES, WALK, ['architect', 'researcher'], null],
  ['check card r1', BOTH_PIECES, WALK, ['tech-lead', 'architect'], null],
] as const) {
  const asker = walk === TASK_FAILED_TWICE ? `${name}, who decides about task 2,` : name;
  const route = [asker, ...passedOnTo].join(' to ');
  test(`a question from ${route} is about ${ticket ?? 'the whole card'}, and so is the work on it`, () => {
    const working = passedOnTo.reduce(afterQuestion, withTickets(before(name, [...plan], walk)));
    assert.equal(ticketOf(working), ticket);
    const asked = afterQuestion(working, 'user');
    assert.equal(pieceOfAsker(asked, askerOfUser(asked))?.ticket ?? null, ticket);
  });
}

test('a role that asks again after an answer is still on the piece of whoever asked it first', () => {
  const engineer = withTickets(before('engineer 1 r1', FIRST_PIECE));
  const techLead = afterQuestion(engineer, 'tech-lead');
  const architect = afterQuestion(techLead, 'architect');
  const answered = { ...architect, events: [...architect.events, answers(roleAfter(architect))] };
  assert.equal(ticketOf(afterQuestion(answered, 'architect')), 'KAN-41');
});

test('a question names its piece after a stop too, and none on a card that is not split', () => {
  const { plan, events } = afterQuestion(withTickets(before('engineer 3 r1')), 'user');
  const stopped: Progress = { plan, events: [...events, { kind: 'stopped', soFar: null }] };
  assert.equal(pieceOfAsker(stopped, askerOfUser(stopped))?.name, 'Import');
  const unsplit = { plan: planWith(oneTask), events: eventsBefore('engineer 1 r1', follow(oneTask)) };
  const asked = afterQuestion(unsplit, 'user');
  assert.equal(pieceOfAsker(asked, askerOfUser(asked)), null);
});

test('going back along the questions ends, whatever the events say', () => {
  const techLead = roleAfter(withTickets(before('tech-lead card r2', FIRST_PIECE)));
  const question = asks(techLead, 'architect');
  const { role, task, round } = techLead;
  const passedOn: RoleStep = {
    ...techLead,
    role: 'architect',
    note: {
      from: role,
      to: 'architect',
      about: { role, task, round },
      reason: 'question',
      questions: ['Which?'],
    },
  };
  for (const events of [[], [question], [question, question, question]]) {
    assert.equal(pieceOfWork({ plan: null, events }, passedOn), null);
  }
});

const docsFor = (...ids: string[]) => ids.map((id) => ({ id, file: 'README.md', what: 'explain it' }));
const docsIdsIn = (progress: Progress) => docsCriteriaThatCount(progress).map(({ id }) => id);

test('the Tech writer has the criteria that the plan gives them, and none before there is a plan', () => {
  const plan = planWith([taskFor(1, 'C1')], docsFor('C2', 'C3'));
  assert.deepEqual(docsCriteriaThatCount({ plan, events: [] }), plan.docsCriteria);
  assert.deepEqual(docsCriteriaThatCount({ plan: null, events: [] }), []);
});

test('a criterion that a task names is not for the Tech writer', () => {
  assert.deepEqual(docsIdsIn({ plan: planWith([taskFor(1, 'C1', 'C2')], docsFor('C2', 'C3')), events: [] }), ['C3']);
});

test('the Tech writer has nothing of a piece that was left out, until it is back', () => {
  const plan = planWith([taskFor(1, 'C1')], docsFor('C2', 'C4'));
  const left = moved({ ...IN_THREE, plan }, 'KAN-3', 'left-out');
  assert.deepEqual(docsIdsIn(left), ['C4']);
  assert.deepEqual(docsIdsIn(moved(left, 'KAN-3', 'back')), ['C2', 'C4']);
});

test('a criterion of a dropped task can be for the Tech writer once its piece is back', () => {
  const halfBuilt = stoppedAtWork(upTo('engineer 3 r1', IN_THREE, IMPORT_PLANNED));
  const back = moved(upTo('tech-lead card r3', moved(halfBuilt, 'KAN-3', 'left-out')), 'KAN-3', 'back');
  const tasks = back.plan?.tasks ?? [];
  assert.deepEqual(docsIdsIn({ ...back, plan: planWith(tasks, docsFor('C3')) }), ['C3']);
});

test('a later piece that is all docs is done once it is planned, and the card goes on to the Tech writer', () => {
  const plan = planWith(FIRST_PIECE, docsFor('C3'));
  const walk = followSplit({ newPlans: { 'tech-lead card r2': plan } });
  assert.deepEqual(walk.order.slice(-7), [
    'tech-lead card r2',
    'tech-writer card r1',
    'merge-base',
    'qa card r1',
    'clear-scratch',
    'check card r1',
    'land',
  ]);
  assert.deepEqual(statesIn({ plan, events: eventsBefore('tech-writer card r1', walk) }), ['done', 'done']);
});

test('the Tech writer has what a planned piece still had open, though a task from before the split names it', () => {
  const shared = [taskFor(1, 'C1', 'C2'), taskFor(2, 'C3'), taskFor(3, 'C2')];
  const events = eventsBefore('engineer 2 r1', follow(shared));
  const split = splitInto('3 points — Import — C3', '2 points — Quoting — C2');
  const plan = planWith(shared.slice(0, 2), docsFor('C1', 'C2'));
  const asked = [...events, asks(roleAfter({ plan: planWith(shared), events }), 'tech-lead')];
  const answered = [...asked, answers(roleAfter({ plan: planWith(shared), events: asked }), split)];
  assert.deepEqual(docsIdsIn({ plan, events: answered }), [], 'Quoting is not planned yet');
  const walk = follow(plan, {}, answered);
  const planned = walk.events.slice(0, answered.length + walk.order.indexOf('tech-writer card r1'));
  assert.deepEqual(docsIdsIn({ plan, events: planned }), ['C2']);
});
