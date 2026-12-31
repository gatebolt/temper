import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blamedOnCard, commitsOfOthers, type CardEvent, type RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { whatNow } from '../lib/team/core/decisions/loops.ts';
import { isForUser, nextStep } from '../lib/team/core/decisions/next-step.ts';
import { talkIn } from '../lib/team/core/decisions/questions.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { findingIdsOf } from '../lib/team/core/note.ts';
import type { QuestionHandoff } from '../lib/team/core/types.ts';
import {
  accepted,
  asksFor,
  blockingFinding,
  eventAfter,
  follow,
  found,
  MAKES_CARD,
  nameOf,
  NEEDS_README,
  type Script,
  twoTasks,
  planWith,
} from './helpers/follow-card.ts';

const PLAN = planWith(twoTasks);
const BLOCKS = asksFor('architect', 'K1');
const STOPPED: CardEvent[] = [{ kind: 'stopped', soFar: null }, { kind: 'retried' }];
const MERGED: CardEvent = { kind: 'base-merged' };
const CONFLICTS: CardEvent = { kind: 'landing-failed', failure: { reason: 'conflict', files: ['lib/a.ts'] } };
const FROM_THE_FIX_TO_QA = ['engineer card r1', 'reviewer card r1', 'merge-base', 'qa card r2', 'clear-scratch'];

function eventsBefore(name: string, script: Script = {}): CardEvent[] {
  const { order, events } = follow(twoTasks, script);
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return events.slice(0, order.indexOf(name));
}

const stepAfter = (events: readonly CardEvent[]) => nextStep({ plan: PLAN, events });

function roleAfter(events: readonly CardEvent[]): RoleStep {
  const step = nextStep({ plan: PLAN, events });
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

function orderUntilLanding(before: readonly CardEvent[]): string[] {
  const events = [...before];
  const order: string[] = [];
  while (order.at(-1) !== 'land') {
    assert.ok(order.length < 20, order.join(', '));
    const step = nextStep({ plan: PLAN, events });
    assert.ok(
      step.kind !== 'ask-user' && step.kind !== 'ask-question' && step.kind !== 'wait-for-sub-ticket',
      step.kind,
    );
    order.push(nameOf(step));
    events.push(eventAfter(step, {}, undefined));
  }
  return order;
}

const withDoubt = (before: readonly CardEvent[]): CardEvent[] => [
  ...before,
  { kind: 'gate-in-doubt', ...accepted(roleAfter(before), BLOCKS) },
];

const CHECKED = eventsBefore('land');
const IN_DOUBT = withDoubt(eventsBefore('check card r1'));

test('a Check with a gate in doubt runs again after main is merged, with its own findings and no Engineer', () => {
  assert.deepEqual(orderUntilLanding([...IN_DOUBT, ...STOPPED]), ['merge-base', 'check card r2', 'land']);
  const again = roleAfter([...IN_DOUBT, ...STOPPED, MERGED]);
  assert.deepEqual([findingIdsOf(again.note), again.decision], [['K1'], null]);
});

test('a gate that is in doubt again brings the same steps again', () => {
  const twice = withDoubt([...IN_DOUBT, ...STOPPED, MERGED]);
  assert.deepEqual(orderUntilLanding([...twice, ...STOPPED]), ['merge-base', 'check card r3', 'land']);
});

test('a gate in doubt does not count as a failure of the card', () => {
  const before = [...IN_DOUBT, ...STOPPED, MERGED];
  const failed: CardEvent[] = [...before, { kind: 'round', ...accepted(roleAfter(before), BLOCKS) }];
  assert.equal(whatNow(failed, 'check', 'card'), 'fix');
});

test('a gate in doubt after a Check that failed leaves that failure fixed', () => {
  const doubted = withDoubt(eventsBefore('check card r2', { rounds: { 'check card r1': BLOCKS } }));
  assert.deepEqual(orderUntilLanding([...doubted, ...STOPPED]), ['merge-base', 'check card r3', 'land']);
  assert.equal(roleAfter([...doubted, ...STOPPED, MERGED]).decision, null);
});

test('the Check that found the work of a new card is still told of it after a gate in doubt', () => {
  const rounds = {
    'check card r1': found(blockingFinding('K1')),
    'engineer card r1': NEEDS_README,
    'architect card r2': MAKES_CARD,
  };
  const doubted = withDoubt(eventsBefore('check card r2', { rounds }));
  const { decision } = roleAfter([...doubted, ...STOPPED, MERGED]);
  assert.deepEqual([decision?.to, decision?.newCard], ['check', 'Tidy the readme — it is out of date']);
});

test('main that conflicts when it is merged for a gate in doubt gets a fix, and then the Check runs again', () => {
  const order = orderUntilLanding([...IN_DOUBT, ...STOPPED, CONFLICTS]);
  assert.deepEqual(order, [...FROM_THE_FIX_TO_QA, 'check card r2', 'land']);
});

test('code that others commit during a Check that ends with a gate in doubt is tested and checked once', () => {
  const before = eventsBefore('check card r1');
  const { model, reason } = roleAfter(before);
  const soFar = { startCommit: 'c0', sessions: ['s1'] as const, failedTries: [], model, reason };
  const byOthers: CardEvent = { kind: 'others-committed', from: 'c1', to: 'c2' };
  const doubted = withDoubt([...before, { kind: 'stopped', soFar }, { kind: 'retried' }, byOthers, MERGED]);
  const order = ['merge-base', 'qa card r2', 'clear-scratch', 'check card r2', 'land'];
  assert.deepEqual(orderUntilLanding([...doubted, ...STOPPED]), order);
});

test('a gate that fails on the card only makes the doubted Check a failed one, and the Engineer starts', () => {
  const { plan, events } = blamedOnCard({ plan: PLAN, events: IN_DOUBT });
  assert.equal(plan, PLAN);
  assert.equal(events.length, IN_DOUBT.length);
  const engineer = roleAfter(events);
  assert.deepEqual([nameOf(engineer), findingIdsOf(engineer.note)], ['engineer card r1', ['K1']]);
  assert.throws(() => blamedOnCard({ plan: PLAN, events: CHECKED }), /no gate is in doubt/);
});

test('a card that stopped after its last Check merges main once before it lands', () => {
  assert.deepEqual(orderUntilLanding(CHECKED), ['land']);
  assert.deepEqual(orderUntilLanding([...CHECKED, ...STOPPED]), ['merge-base', 'land']);
});

test('main that conflicts before the landing gets a fix', () => {
  const order = orderUntilLanding([...CHECKED, ...STOPPED, CONFLICTS]);
  assert.deepEqual(order, [...FROM_THE_FIX_TO_QA, 'check card r2', 'land']);
});

const BEFORE_CHECK = eventsBefore('check card r1');

test('a card that stopped at its Check merges main once before the Check goes on', () => {
  assert.deepEqual(orderUntilLanding(BEFORE_CHECK), ['check card r1', 'land']);
  assert.deepEqual(orderUntilLanding([...BEFORE_CHECK, ...STOPPED]), ['merge-base', 'check card r1', 'land']);
  assert.deepEqual(orderUntilLanding([...BEFORE_CHECK, ...STOPPED, MERGED]), ['check card r1', 'land']);
});

test('a card that stopped before QA merges main once, and not again for the Check', () => {
  const before = eventsBefore('qa card r1').slice(0, -1);
  const order = ['merge-base', 'qa card r1', 'clear-scratch', 'check card r1', 'land'];
  assert.deepEqual(orderUntilLanding([...before, ...STOPPED]), order);
});

test('main that conflicts before the Check of a stopped card gets a fix', () => {
  const order = orderUntilLanding([...BEFORE_CHECK, ...STOPPED, CONFLICTS]);
  assert.deepEqual(order, [...FROM_THE_FIX_TO_QA, 'check card r1', 'land']);
});

const SO_FAR: RoundSoFar = { startCommit: 'c1', sessions: ['s1'], failedTries: [], model: 'Opus', reason: 'r' };

test('a wait for Claude is no stop: the Check goes on without a merge', () => {
  const waited: CardEvent[] = [...BEFORE_CHECK, { kind: 'stopped', soFar: SO_FAR }, { kind: 'claude-back' }];
  assert.deepEqual(roleAfter(waited).soFar, SO_FAR);
  assert.equal(nextStep({ plan: PLAN, events: [...waited, ...STOPPED] }).kind, 'merge-base');
});

test('what main brought into an open round is not the work of that round', () => {
  const brought = { from: 'c2', to: 'c3' };
  const events: CardEvent[] = [
    ...BEFORE_CHECK,
    { kind: 'stopped', soFar: SO_FAR },
    { kind: 'base-merged', intoRound: brought },
  ];
  assert.deepEqual(commitsOfOthers(events, 'c1'), [brought]);
  assert.deepEqual(commitsOfOthers([...events.slice(0, -1), MERGED], 'c1'), []);
});

test('an answer that the Check has not heard waits for it while a conflict is put right', () => {
  const answered: CardEvent[] = [
    ...BEFORE_CHECK,
    { kind: 'stopped', soFar: SO_FAR },
    { kind: 'user-answered', answer: 'Leave that gate out.', comments: ['9'] },
  ];
  const events = [...answered, CONFLICTS];
  const heard: Record<string, (string | null)[]> = {};
  for (let step = stepAfter(events); step.kind !== 'land'; step = stepAfter(events)) {
    assert.ok(!isForUser(step), step.kind);
    if (step.kind === 'run') {
      heard[nameOf(step)] = step.answers.map((said) => ('answer' in said ? said.answer : null));
      assert.equal(step.soFar, null);
    }
    events.push(eventAfter(step, {}, undefined));
  }
  assert.deepEqual(heard, {
    'engineer card r1': [],
    'reviewer card r1': [],
    'qa card r2': [],
    'check card r1': ['Leave that gate out.'],
  });
  const again = roleAfter([...events, CONFLICTS]);
  assert.deepEqual(again.answers, []);
});

test('answers that two conflicts held back are all heard, each by the judge that asked', () => {
  const said = (answer: string): CardEvent => ({ kind: 'user-answered', answer, comments: ['9'] });
  const twice = [...BEFORE_CHECK, STOPPED[0], said('A'), CONFLICTS, STOPPED[0], said('B'), CONFLICTS];
  assert.deepEqual(
    talkIn(twice).kept?.answers.map(({ answer }) => answer),
    ['A', 'B'],
  );
  const qa = roleAfter(eventsBefore('qa card r1'));
  const question = { ...accepted(qa).handoff, kind: 'question', to: 'user', questions: ['Which one?'] };
  const asked: CardEvent = { kind: 'asked', handoff: question as QuestionHandoff, soFar: SO_FAR, endCommit: 'c2' };
  assert.equal(talkIn([...eventsBefore('qa card r1'), asked, said('A'), CONFLICTS]).kept?.judge, 'qa');
});
