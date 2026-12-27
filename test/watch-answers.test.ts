import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment } from '../lib/board.ts';
import { ANSWER_CANNOT_HELP, answersIn, answersNow, isAnswerIgnored, standingNeedsYou } from '../lib/watch/answers.ts';

const BOT = 'u_bot';
const USER = 'u_owner';
const NEEDS_YOU = '✋ **NEEDS YOU**\n**What happened:** The Engineer asks you.';
const BLOCKED = `🔀 temper: Moved to Blocked\n\n${NEEDS_YOU}`;
const BLOCKED_ALREADY = `🔧 temper: ${NEEDS_YOU}`;
const REPLY = `🔧 temper: ${ANSWER_CANNOT_HELP}`;
const GOES_ON = '🔀 temper: Moved to In Progress\n\nGoing on with your answer';

type Said = { by: string; content: string; at: number };
const bot = (content: string, at: number): Said => ({ by: BOT, content, at });
const user = (content: string, at: number, by = USER): Said => ({ by, content, at });
const commentsOf = (...said: Said[]): Comment[] =>
  said.map(({ by, content, at }, index) => ({
    id: `m${index}`,
    userId: by,
    content,
    createdAt: new Date(at * 1000).toISOString(),
  }));
const NONE_BEFORE = answersNow([], BOT);
const textsIn = (...of: Parameters<typeof answersIn>) => answersIn(...of).map(({ text }) => text);

for (const [what, content, answer] of [
  ['in one line', 'Answer: 30 days', '30 days'],
  ['on the lines after the word, in small letters', 'answer:\n30 days\nand a refresh', '30 days\nand a refresh'],
  ['in capitals, with space around it', '\n  ANSWER:30 days \n', '30 days'],
]) {
  test(`an answer ${what} counts`, () => {
    assert.deepEqual(textsIn(commentsOf(user(content, 1)), BOT, NONE_BEFORE), [answer]);
  });
}

for (const [what, said] of [
  ['with nothing after the word', user('Answer: \n ', 1)],
  ['in the middle of a sentence', user('My answer: x', 1)],
  ['by the bot', bot('Answer: x', 1)],
] as [string, Said][]) {
  test(`an answer ${what} does not count`, () => {
    assert.deepEqual(textsIn(commentsOf(said), BOT, NONE_BEFORE), []);
  });
}

test('all answers that were not there before temper asked count, oldest first, whoever wrote them', () => {
  const before = commentsOf(user('Answer: before', 1));
  const comments = commentsOf(
    user('Answer: before', 1),
    user('Answer: second', 4),
    bot(BLOCKED, 2),
    user('Answer: first', 3, 'u_alice'),
  );
  assert.deepEqual(answersIn(comments, BOT, answersNow(before, BOT)), [
    { id: 'm3', text: 'first' },
    { id: 'm1', text: 'second' },
  ]);
});

test('an answer from before counts again once its text is changed', () => {
  const before = answersNow(commentsOf(user('Answer: x', 1)), BOT);
  assert.deepEqual(textsIn(commentsOf(user('Answer: x', 1)), BOT, before), []);
  assert.deepEqual(textsIn(commentsOf(user('Answer: y', 1)), BOT, before), ['y']);
});

test('a comment that becomes an answer after temper asked counts', () => {
  const before = answersNow(commentsOf(user('Hello', 1)), BOT);
  assert.deepEqual(textsIn(commentsOf(user('Answer: x', 1)), BOT, before), ['x']);
});

test('no time, text or move of the bot changes which answers count', () => {
  const said = [user('Answer: used', 5), user('Answer: x', 1)];
  const before = answersNow(commentsOf(user('Answer: used', 5)), BOT);
  for (const more of [[], [bot(BLOCKED, 9)], [bot(BLOCKED, 0), bot(GOES_ON, 8), bot(BLOCKED_ALREADY, 9)]]) {
    assert.deepEqual(textsIn(commentsOf(...said, ...more), BOT, before), ['x']);
  }
});

test('an answer from the same moment as the NEEDS YOU is later than it', () => {
  assert.equal(isAnswerIgnored(commentsOf(user('Answer: x', 1), bot(BLOCKED, 1)), BOT), true);
});

test('a quote or a pasted copy of a NEEDS YOU is none', () => {
  const comments = commentsOf(user(BLOCKED, 1), bot(`🔧 temper: It said:\n\n${NEEDS_YOU}`, 2), user('Answer: x', 3));
  assert.equal(standingNeedsYou(comments, BOT), null);
  assert.equal(isAnswerIgnored(comments, BOT), false);
});

test('a NEEDS YOU stands until the bot moves the card', () => {
  assert.equal(standingNeedsYou(commentsOf(bot(BLOCKED, 1), user('Hello', 2)), BOT), BLOCKED);
  assert.equal(standingNeedsYou(commentsOf(bot(BLOCKED, 1), bot(BLOCKED_ALREADY, 2)), BOT), BLOCKED_ALREADY);
  assert.equal(standingNeedsYou(commentsOf(bot(BLOCKED, 1), user(GOES_ON, 2)), BOT), BLOCKED, 'a person pasted it');
  assert.equal(standingNeedsYou(commentsOf(bot(BLOCKED, 1), bot(GOES_ON, 2)), BOT), null);
  assert.equal(standingNeedsYou(commentsOf(user('Hello', 1)), BOT), null);
});

test('an answer is ignored until the bot has replied to it, and so is the next one', () => {
  const said = [bot(BLOCKED, 1)];
  const isIgnored = (...more: Said[]) => {
    said.push(...more);
    return isAnswerIgnored(commentsOf(...said), BOT);
  };
  assert.equal(isIgnored(), false);
  assert.equal(isIgnored(user('Answer: x', 2)), true);
  assert.equal(isIgnored(user(REPLY, 3)), true, 'a person pasted the reply');
  assert.equal(isIgnored(bot(REPLY, 4)), false);
  assert.equal(isIgnored(user('Answer: y', 5)), true);
  assert.equal(isIgnored(bot(REPLY, 6)), false);
});

test('an answer that was used is not ignored when the card is in Blocked again', () => {
  assert.equal(isAnswerIgnored(commentsOf(bot(BLOCKED, 1), user('Answer: x', 2), bot(GOES_ON, 3)), BOT), false);
});
