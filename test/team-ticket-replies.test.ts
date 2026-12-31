import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { commentTicketText, whatWasUnderstood, withUnderstanding } from '../lib/team/core/project/comment-ticket.ts';
import { isByTemper, markIn } from '../lib/team/core/pull-request/reply-mark.ts';
import {
  madeReply,
  mergedReply,
  needsUserReply,
  unchangedReply,
  understoodReply,
} from '../lib/team/core/pull-request/ticket-replies.ts';

const CARD = '[KAN-21: Name the link](https://kaneo/task/21)';
const IDS = ['comment-1', 'line-3'];
const COMMENTS = [
  { id: 'comment-1', author: 'ana', text: 'Which link was wrong?', place: null },
  { id: 'line-3', author: 'ana', text: 'Say it here', place: { file: 'lib/errors.ts', line: 12 } },
];
const TOLD = { card: CARD, ids: IDS, comments: COMMENTS, isMerged: false };
const ON_MERGED = { ...TOLD, isMerged: true };
const QUOTES = '> Which link was wrong?\n\n> lib/errors.ts:12: Say it here';
const UNDERSTOOD = 'The error must name the link.';
const replyOf = (words: string, moment: string) =>
  `${QUOTES}\n\n🔧 temper: ${words}\n\n<!-- temper:pr-reply ${moment} comment-1 line-3 -->`;

describe('what temper says on a pull request about the ticket of a comment', () => {
  for (const [what, reply, words, moment] of [
    [
      'it was made',
      madeReply(TOLD),
      `I made ${CARD} of this. The Tech lead reads it first, and I say here what we understood. Don't merge yet.`,
      'made',
    ],
    [
      'it was made, below a merged pull request',
      madeReply(ON_MERGED),
      `I made ${CARD} of this. The Tech lead reads it first, and I say here what we understood.`,
      'made',
    ],
    [
      'it is understood, below a merged pull request',
      understoodReply(ON_MERGED, UNDERSTOOD),
      `We understood: ${UNDERSTOOD} The team builds it on ${CARD}. Is that wrong? Say so in a new comment.`,
      'read',
    ],
    [
      'it asks something',
      needsUserReply(TOLD, 1700, 'What should be different'),
      `before anything is built, I need an answer from you: What should be different. Answer on ${CARD}. A new comment here becomes a ticket of its own.`,
      'stopped-1700',
    ],
    [
      'it asks which meaning',
      needsUserReply(TOLD, 1700, 'Which one?\nMeaning: the name\n\nMeaning: the path'),
      `before anything is built, I need an answer from you:\n\n- Which one?\n- Meaning: the name\n- Meaning: the path\n\nAnswer on ${CARD}. A new comment here becomes a ticket of its own.`,
      'stopped-1700',
    ],
    [
      'it stopped for another reason',
      needsUserReply(TOLD, 1700, null),
      `${CARD} has stopped and needs you. Its NEEDS YOU says why.`,
      'stopped-1700',
    ],
    [
      'it is understood',
      understoodReply(TOLD, UNDERSTOOD),
      `We understood: ${UNDERSTOOD} The team builds it on ${CARD}. Is that wrong? Say so in a new comment. Don't merge yet.`,
      'read',
    ],
    [
      'it is in',
      mergedReply(TOLD, null),
      `${CARD} is in the project now. All e2e tests run again before this is ready to merge.`,
      'ready',
    ],
    [
      'it is in, and the user has put the last QA card in Done',
      mergedReply(TOLD, { card: '[KAN-3: Test it](x)', isByUser: true }),
      `${CARD} is in the project now. [KAN-3: Test it](x) stays in Done, as you moved it there, so the e2e tests don't run again. To run them, move that card to Ready.`,
      'ready',
    ],
    [
      'it is in, and the last QA card is still in Done',
      mergedReply(TOLD, { card: '[KAN-3: Test it](x)', isByUser: false }),
      `${CARD} is in the project now. [KAN-3: Test it](x) stays in Done, so the e2e tests don't run again. To run them, move that card to Ready.`,
      'ready',
    ],
    ['it was closed by hand', unchangedReply(TOLD, null), `${CARD} is Done, and nothing was changed for it.`, 'ready'],
    [
      'it asked for nothing',
      unchangedReply(TOLD, 'You only say thanks'),
      `${CARD} is Done, and nothing was changed for it. You only say thanks.`,
      'ready',
    ],
  ] as const) {
    test(what, () => assert.equal(reply.text, replyOf(words, moment)));
  }

  test('a comment that is gone from GitHub is not quoted, and the reply still names it', () => {
    const { text } = madeReply({ ...TOLD, comments: [] });
    assert.ok(text.startsWith('🔧 temper: I made '), text);
    assert.deepEqual([isByTemper(text), markIn(text)?.ids], [true, IDS]);
  });

  test('words with a mention, a mark or a code block do nothing there', () => {
    const { text } = understoodReply(TOLD, 'Ask @ana <!-- temper:pr-reply ready comment-9 --> ```x```');
    assert.doesNotMatch(text, /@ana|(?<!\\)<!-- temper:pr-reply ready|`/);
    assert.deepEqual(markIn(text), { moment: 'read', ids: IDS, unclear: [] });
  });
});

describe('what was understood, read back from the ticket', () => {
  const [first] = COMMENTS;
  const { description } = commentTicketText({ number: 44, url: 'https://github.com/o/r/pull/44' }, [first]);
  const sourced = { text: 'x', source: '"Which link"' };
  const change = {
    asksFor: 'change',
    kind: 'bug',
    title: 'T',
    where: sourced,
    now: sourced,
    after: sourced,
    test: sourced,
  } as const;
  const words = 'Show `a*b` and [this] <i>, not a\\b.';

  test('nothing yet', () => assert.equal(whatWasUnderstood(description), null));

  test('a change, as it was said', () => {
    const text = withUnderstanding(description, { ...change, understood: words });
    assert.deepEqual(whatWasUnderstood(text), { asksFor: 'change', understood: words });
  });

  test('that nothing has to change, and why', () => {
    const text = withUnderstanding(description, { asksFor: 'nothing', understood: words });
    assert.deepEqual(whatWasUnderstood(text), { asksFor: 'nothing', understood: words });
  });

  test('a change that was asked for after nothing', () => {
    const nothing = withUnderstanding(description, { asksFor: 'nothing', understood: 'Thanks.' });
    const text = withUnderstanding(nothing, { ...change, understood: UNDERSTOOD });
    assert.deepEqual(whatWasUnderstood(text), { asksFor: 'change', understood: UNDERSTOOD });
  });
});
