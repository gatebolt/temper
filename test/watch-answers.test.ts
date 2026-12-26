import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comment } from '../lib/board.ts';
import { withoutKnownType } from '../lib/team/core/decisions/stops.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { ANSWER_CANNOT_HELP, answersIn, isAnswerIgnored, standingNeedsYou } from '../lib/watch/answers.ts';

const BOT = 'u_bot';
const USER = 'u_owner';
const askedFor = (what: string) =>
  needsYouText({ happened: `The Engineer asks for ${what}.`, wayOn: 'answer', options: OFFER });
const OFFER: [string, ...string[]] = [
  'comment `Answer: ...` on this card with your answer. The Engineer goes on with it.',
];
const NEEDS_YOU = askedFor('columns');
const NO_TYPE = `🔀 temper: Moved to Blocked\n\n${needsYouText(withoutKnownType(null))}`;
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

for (const [what, content, answer] of [
  ['in one line', 'Answer: 30 days', '30 days'],
  ['on the lines after the word, in small letters', 'answer:\n30 days\nand a refresh', '30 days\nand a refresh'],
  ['in capitals, with space around it', '\n  ANSWER:30 days \n', '30 days'],
]) {
  test(`an answer ${what} counts`, () => {
    assert.deepEqual(answersIn(commentsOf(bot(BLOCKED, 1), user(content, 2)), BOT), [answer]);
  });
}

for (const [what, ...said] of [
  ['with nothing after the word', bot(BLOCKED, 1), user('Answer: \n ', 2)],
  ['in the middle of a sentence', bot(BLOCKED, 1), user('My answer: x', 2)],
  ['by the bot', bot(BLOCKED, 1), bot('Answer: x', 2)],
  ['before the last NEEDS YOU', bot(BLOCKED, 1), user('Answer: x', 2), bot(BLOCKED, 3)],
  ['on a card whose NEEDS YOU offers none', bot(NO_TYPE, 1), user('Answer: x', 2)],
  ['before another stop in Blocked', bot(BLOCKED, 1), user('Answer: x', 2), bot(`🔧 temper: ${askedFor('rows')}`, 3)],
  ['on a card with no NEEDS YOU', user('Answer: x', 1)],
  ['on a card where only a person pasted a NEEDS YOU', user(BLOCKED, 1), user('Answer: x', 2)],
  [
    'on a card where the bot only quotes a NEEDS YOU',
    bot(`🔧 temper: It said:\n\n${NEEDS_YOU}`, 1),
    user('Answer: x', 2),
  ],
] as [string, ...Said[]][]) {
  test(`an answer ${what} does not count`, () => {
    assert.deepEqual(answersIn(commentsOf(...said), BOT), []);
  });
}

test('all answers since the last NEEDS YOU count, oldest first, whoever wrote them', () => {
  const comments = commentsOf(
    user('Answer: second', 4),
    bot(BLOCKED, 2),
    user('Answer: first', 3, 'u_alice'),
    user('Answer: before', 1),
  );
  assert.deepEqual(answersIn(comments, BOT), ['first', 'second']);
});

test('a quote or a pasted copy of a NEEDS YOU does not make an earlier answer old', () => {
  const comments = commentsOf(
    bot(BLOCKED, 1),
    user('Answer: x', 2),
    user(BLOCKED, 3),
    bot(`🔧 temper: It said:\n\n${NEEDS_YOU}`, 4),
  );
  assert.deepEqual(answersIn(comments, BOT), ['x']);
});

test('an answer still counts after a NEEDS YOU that offers none', () => {
  const comments = commentsOf(bot(BLOCKED, 1), user('Answer: x', 2), bot(NO_TYPE, 3), user('Answer: y', 4));
  assert.deepEqual(answersIn(comments, BOT), ['x', 'y']);
});

test('answers count from the first time that a stop is told, when Kaneo lost the reply to it', () => {
  const comments = commentsOf(
    bot(BLOCKED, 1),
    user('Answer: used', 2),
    bot(GOES_ON, 3),
    bot(BLOCKED, 4),
    user('Answer: x', 5),
    bot(BLOCKED_ALREADY, 6),
    user('Answer: y', 7),
    bot(BLOCKED_ALREADY, 8),
  );
  assert.deepEqual(answersIn(comments, BOT), ['x', 'y']);
});

test('an answer from the same moment as the NEEDS YOU counts as later', () => {
  const comments = commentsOf(user('Answer: x', 1), bot(BLOCKED, 1));
  assert.deepEqual(answersIn(comments, BOT), ['x']);
  assert.equal(isAnswerIgnored(comments, BOT), true);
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
