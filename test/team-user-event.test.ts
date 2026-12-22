import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Event } from '../lib/team/core/decisions/types.ts';
import { userEvent, type CardOnBoard } from '../lib/team/core/decisions/user-moves.ts';
import { COLUMN } from '../lib/workflow.ts';
import { PLANNED } from './helpers/team-cards.ts';
import {
  answered,
  assertWaits,
  CLOSED,
  decided,
  ENGINEER,
  MOVED_TO_READY,
  PARKED,
  sessionOf,
} from './helpers/team-decision.ts';
import { startedIn, WAITING } from './helpers/team-walk.ts';

const USER = 'u-owner';
const PLANNED_CARD = { handoffs: PLANNED };

const BLOCKED_CARD: CardOnBoard = {
  column: COLUMN.blocked,
  labels: [],
  blockedAt: '2026-12-22T10:00:00Z',
  comments: [],
};

function comment(text: string, createdAt = '2026-12-22T11:00:00Z', authorId = USER): CardOnBoard['comments'][number] {
  return { authorId, text, createdAt };
}

const moves: [string, Partial<CardOnBoard>, Event | null][] = [
  ['a card left in Blocked', {}, null],
  ['a card moved to Ready', { column: COLUMN.ready }, MOVED_TO_READY],
  ['a card moved to Backlog', { column: COLUMN.backlog }, PARKED],
  ['a card moved to Done', { column: COLUMN.done }, CLOSED],
  ['a card at work', { column: COLUMN.inProgress, blockedAt: null }, null],
  ['a card with an answer', { comments: [comment('Answer: A')] }, answered('A')],
  ['an answered card that is also in Ready', { column: COLUMN.ready, comments: [comment('Answer: A')] }, answered('A')],
  [
    'an answered card that is also in Backlog',
    { column: COLUMN.backlog, comments: [comment('Answer: A')] },
    answered('A'),
  ],
  ['an answered card that is also in Done', { column: COLUMN.done, comments: [comment('Answer: A')] }, CLOSED],
  [
    'the latest of two answers, whatever their order and time zone',
    {
      comments: [comment('Answer: late', '2026-12-22T12:30:00+01:00'), comment('Answer: early')],
    },
    answered('late', '2026-12-22T12:30:00+01:00'),
  ],
  ['an answer over several lines', { comments: [comment(' Answer:\nA\nand B ')] }, answered('A\nand B')],
  ['an answer from before the block', { comments: [comment('Answer: A', '2026-12-22T09:00:00Z')] }, null],
  ['an answer at the moment of the block', { comments: [comment('Answer: A', '2026-12-22T10:00:00Z')] }, null],
  ['an answer from someone else', { comments: [comment('Answer: A', undefined, 'u-bot')] }, null],
  ['an empty answer', { comments: [comment('Answer:  ')] }, null],
  ['a comment that is no answer', { comments: [comment('My Answer: A')] }, null],
  ['an answer on a watchdog card', { labels: ['watchdog'], comments: [comment('Answer: A')] }, null],
  ['a watchdog card moved to Ready', { labels: ['watchdog'], column: COLUMN.ready }, MOVED_TO_READY],
  [
    'an old answer on a card that is not Blocked',
    { column: COLUMN.ready, blockedAt: null, comments: [comment('Answer: A')] },
    MOVED_TO_READY,
  ],
];
for (const [what, changes, event] of moves) {
  test(`userEvent: ${what}`, () => {
    assert.deepEqual(userEvent({ ...BLOCKED_CARD, ...changes }, USER, null), event);
  });
}

test('an answer and a move to Ready together start one session, with the answer', () => {
  const event = userEvent({ ...BLOCKED_CARD, column: COLUMN.ready, comments: [comment('Answer: A')] }, USER, null);
  assert.ok(event !== null);
  const started = decided(event, PLANNED_CARD, WAITING);
  assert.partialDeepStrictEqual(sessionOf(started).restarts, [{ reason: 'answer', from: 'user', answer: 'A' }]);
  assertWaits(decided(MOVED_TO_READY, PLANNED_CARD, started.counters), started.counters, /running/);
});

const TAKEN = comment('Answer: A');
const afterAnAnswer: [string, Partial<CardOnBoard>, Event | null][] = [
  ['leaves a card in Blocked as it is', { comments: [TAKEN] }, null],
  ['lets a move to Backlog be seen', { column: COLUMN.backlog, comments: [TAKEN] }, PARKED],
  ['lets a move to Ready be seen', { column: COLUMN.ready, comments: [TAKEN] }, MOVED_TO_READY],
  [
    'gives way to a newer answer, which wins over a move',
    { column: COLUMN.ready, comments: [comment('Answer: B', '2026-12-22T11:30:00Z'), TAKEN] },
    answered('B', '2026-12-22T11:30:00Z'),
  ],
];
for (const [what, changes, event] of afterAnAnswer) {
  test(`userEvent: an answer already taken ${what}`, () => {
    const takenAt = '2026-12-22T12:00:00+01:00';
    assert.deepEqual(userEvent({ ...BLOCKED_CARD, ...changes }, USER, takenAt), event);
  });
}

test('a card parked after its answer was taken stops the session that the answer started', () => {
  const card = { ...BLOCKED_CARD, comments: [TAKEN] };
  const answer = userEvent(card, USER, WAITING.lastAnswerAt);
  assert.ok(answer !== null);
  const started = decided(answer, PLANNED_CARD, WAITING);
  assert.equal(startedIn(started)?.role, ENGINEER.role);
  const move = userEvent({ ...card, column: COLUMN.backlog }, USER, started.counters.lastAnswerAt);
  assert.ok(move !== null);
  assert.equal(decided(move, PLANNED_CARD, started.counters).actions[0].kind, 'stop');
});
