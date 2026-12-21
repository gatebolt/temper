import assert from 'node:assert/strict';
import { test } from 'node:test';
import { userEvents } from '../lib/team/user-moves.ts';

const BOT = 'bot-1';
const USER = 'user-1';
const SINCE = '2026-12-20T10:00:00.000Z';
const AFTER = '2026-12-20T11:00:00.000Z';
const LATER = '2026-12-20T12:00:00.000Z';

type Facts = Parameters<typeof userEvents>[0];
const card = (over: Partial<Facts> = {}): Facts => ({ column: 'Blocked', labels: [], comments: [], ...over });
const say = (text: string, authorId = USER, createdAt = AFTER) => ({ authorId, text, createdAt });

test('the user Answer: on a Blocked card is an answer', () => {
  const events = userEvents(card({ comments: [say('Answer: use option B')] }), BOT, SINCE);
  assert.deepEqual(events, [{ kind: 'answer', text: 'use option B' }]);
});

test('a bot Answer: is ignored', () => {
  assert.deepEqual(userEvents(card({ comments: [say('Answer: yes', BOT)] }), BOT, SINCE), []);
});

test('Answer: on a card that is not Blocked is ignored', () => {
  assert.deepEqual(userEvents(card({ column: 'In Progress', comments: [say('Answer: yes')] }), BOT, SINCE), []);
});

test('Answer: on a watchdog card is ignored', () => {
  assert.deepEqual(userEvents(card({ labels: ['watchdog'], comments: [say('Answer: yes')] }), BOT, SINCE), []);
});

test('answer is case-sensitive at the start: "answer:" is not an answer', () => {
  const comments = [say('answer: yes'), say('My Answer: yes')];
  assert.deepEqual(userEvents(card({ comments }), BOT, SINCE), []);
});

test('Blocked to Ready with no Answer is a retry', () => {
  const events = userEvents(card({ column: 'Ready', movedTo: { column: 'Ready', byUser: true } }), BOT, SINCE);
  assert.deepEqual(events, [{ kind: 'moved', to: 'ready' }]);
});

test('Backlog parks, Done closes', () => {
  const moved = (column: string) => userEvents(card({ column, movedTo: { column, byUser: true } }), BOT, SINCE);
  assert.deepEqual(moved('Backlog'), [{ kind: 'moved', to: 'backlog' }]);
  assert.deepEqual(moved('Done'), [{ kind: 'moved', to: 'done' }]);
  assert.deepEqual(moved('Testing'), []);
});

test('comments before the block are not answers', () => {
  const comments = [say('Answer: old', USER, '2026-12-20T09:00:00.000Z'), say('Answer: at the block', USER, SINCE)];
  assert.deepEqual(userEvents(card({ comments }), BOT, SINCE), []);
});

test('the latest answer wins, and leading whitespace is fine', () => {
  const comments = [say('Answer: first'), say('  \n Answer:   second  ', USER, LATER)];
  assert.deepEqual(userEvents(card({ comments }), BOT, SINCE), [{ kind: 'answer', text: 'second' }]);
});

test('moved to Ready with an Answer is the answer, not a retry', () => {
  const facts = card({ column: 'Ready', comments: [say('Answer: go')], movedTo: { column: 'Ready', byUser: true } });
  assert.deepEqual(userEvents(facts, BOT, SINCE), [{ kind: 'answer', text: 'go' }]);
});

test('a move by the bot is ignored', () => {
  const facts = card({ column: 'Ready', movedTo: { column: 'Ready', byUser: false } });
  assert.deepEqual(userEvents(facts, BOT, SINCE), []);
});
