import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isOwed,
  isPosted,
  isToldOf,
  newComments,
  openQuestions,
  promisedComments,
  withWaiting,
} from '../lib/team/core/pull-request/new-comments.ts';
import { isByTemper, markIn, markText, type Moment } from '../lib/team/core/pull-request/reply-mark.ts';
import type { PrComment } from '../lib/team/core/types.ts';

const comment = (id: string, text = `please change ${id}`): PrComment => ({ id, author: 'ana', text, place: null });
const FIRST = comment('comment-1');
const SECOND = comment('review-1');
const THIRD = comment('line-1');

const reply = (moment: Moment, ...ids: string[]) =>
  comment(`comment-${moment}`, `🔧 temper: words.\n\n${markText({ moment, ids, unclear: [] })}`);
const quotingReply = (moment: Moment, ...ids: string[]) =>
  comment(`comment-${moment}`, `> please change it\n\n🔧 temper: words.\n\n${markText({ moment, ids, unclear: [] })}`);
const readWith = (ids: string[], unclear: string[]) =>
  comment(`comment-read-${ids.join('-')}`, `> words\n\n${markText({ moment: 'read', ids, unclear })}`);

test('the hidden mark is an HTML comment that names the moment and the comments', () => {
  assert.equal(
    markText({ moment: 'changed-abc1234', ids: ['comment-1', 'line-1'], unclear: [] }),
    '<!-- temper:pr-reply changed-abc1234 comment-1 line-1 -->',
  );
});

for (const moment of ['read', 'seen', 'made', 'changed-abc1234', 'ready', 'stopped-2'] as const) {
  test(`the mark of ${moment} is read back as it was written`, () => {
    const mark = { moment, ids: ['comment-1', 'review-22', 'line-3'], unclear: [] };
    assert.deepEqual(markIn(`words\n\n${markText(mark)}`), mark);
  });
}

test('an unclear comment has a question mark after its id, and is read back as unclear', () => {
  const mark = { moment: 'read', ids: ['comment-1', 'review-22', 'line-3'], unclear: ['comment-1', 'line-3'] } as const;
  assert.equal(markText(mark), '<!-- temper:pr-reply read comment-1? review-22 line-3? -->');
  assert.deepEqual(markIn(`words\n\n${markText(mark)}`), mark);
});

const READ_MARK = markText({ moment: 'read', ids: ['comment-1'], unclear: [] });

for (const [what, text] of [
  ['with Windows line ends', `🔧 temper: words.\r\n\r\n${READ_MARK}\r\n`],
  ['with blank lines after it', `🔧 temper: words.\n\n${READ_MARK}\n\n  \n`],
] as const) {
  test(`a mark ${what} is a mark`, () => {
    assert.deepEqual(markIn(text), { moment: 'read', ids: ['comment-1'], unclear: [] });
    assert.deepEqual(newComments([FIRST, comment('comment-2', text)], []), []);
  });
}

for (const [what, text] of [
  ['that is quoted', `> 🔧 temper: words.\n>\n> ${READ_MARK}`],
  ['with words after it on its line', `> words\n\n${READ_MARK} still wrong`],
  ['with words below it', `> words\n\n${READ_MARK}\n\nstill wrong`],
  ['with no comment', '> words\n\n<!-- temper:pr-reply read -->'],
  ['of an unknown moment', '> words\n\n<!-- temper:pr-reply restarted comment-1 -->'],
] as const) {
  test(`a mark ${what} names nothing, and its comment is new`, () => {
    const written = comment('comment-2', text);
    assert.equal(markIn(text), null);
    assert.deepEqual(newComments([FIRST, written], []), [FIRST, written]);
    assert.equal(promisedComments([FIRST, written]), null);
  });
}

test("a reply is temper's by its start alone, or by its mark when a quote stands first", () => {
  assert.equal(isByTemper('🔧 temper: words.'), true);
  assert.equal(isByTemper(`> words\n\n🔧 temper: words.\n\n${READ_MARK}`), true);
  assert.equal(isByTemper('> words\n\n🔧 temper: words.'), false);
  assert.equal(isByTemper(`words\n\n${READ_MARK}`), false);
});

test('a comment is new until a mark or the comments already taken name it', () => {
  assert.deepEqual(newComments([FIRST, SECOND, THIRD], []), [FIRST, SECOND, THIRD]);
  assert.deepEqual(newComments([FIRST, SECOND, reply('read', 'comment-1'), THIRD], ['line-1']), [SECOND]);
});

test("temper's own replies are never new, with a mark or without", () => {
  const all = [comment('comment-5', '🔧 temper: words.'), reply('ready', 'comment-1'), quotingReply('read', 'line-1')];
  assert.deepEqual(newComments(all, []), []);
});

test("words before a pasted reply make it the user's: a new comment whose mark counts for nothing", () => {
  const pasted = comment('comment-9', `still wrong:\n\n${quotingReply('ready', 'comment-1').text}`);
  const all = [FIRST, reply('read', 'comment-1'), pasted];
  assert.deepEqual(newComments(all, []), [pasted]);
  assert.deepEqual(promisedComments(all), { ids: ['comment-1'], isChanged: false });
  const pastedRead = comment('comment-9', `still wrong:\n\n${reply('read', 'line-1').text}`);
  assert.deepEqual(promisedComments([...all, pastedRead]), { ids: ['comment-1'], isChanged: false });
  assert.deepEqual(newComments([THIRD, pastedRead], []), [THIRD, pastedRead]);
});

test('nothing is promised before a reply says that comments were read', () => {
  assert.equal(promisedComments([FIRST, reply('stopped-1', 'comment-1')]), null);
});

test('what is promised is every set of comments read and not closed, and whether a change came after the oldest', () => {
  const first = [reply('read', 'comment-1'), reply('changed-abc1234', 'comment-1')];
  assert.deepEqual(promisedComments(first), { ids: ['comment-1'], isChanged: true });
  const second = [...first, quotingReply('read', 'review-1', 'line-1')];
  assert.deepEqual(promisedComments(second), { ids: ['comment-1', 'review-1', 'line-1'], isChanged: true });
});

test('a set that is closed is promised no more, nor is the change that was made for it', () => {
  const closed = [reply('read', 'comment-1'), reply('changed-abc1234', 'comment-1'), reply('ready', 'comment-1')];
  assert.deepEqual(promisedComments([...closed, reply('read', 'line-1')]), { ids: ['line-1'], isChanged: false });
});

test('one ready that names two promised sets closes both', () => {
  const read = [reply('read', 'comment-1'), reply('read', 'line-1')];
  assert.equal(promisedComments([...read, reply('ready', 'comment-1', 'line-1')]), null);
});

test('a stop answers nothing: its comments are new until another reply names them', () => {
  const stopped = [FIRST, reply('stopped-1766750400000', 'comment-1')];
  assert.deepEqual(newComments(stopped, []), [FIRST]);
  assert.deepEqual(newComments(stopped, ['comment-1']), []);
  assert.deepEqual(newComments([...stopped, reply('read', 'comment-1')], []), []);
});

test('a reply that waits counts as posted already, after all the others', () => {
  const mark = markText({ moment: 'ready', ids: ['comment-1'], unclear: [] });
  const waiting = { mark, text: `> please change it\n\n🔧 temper: words.\n\n${mark}` };
  const all = withWaiting([reply('read', 'comment-1'), FIRST, SECOND], [waiting]);
  assert.equal(all.length, 4);
  assert.equal(all.at(-1)?.text, waiting.text);
  assert.deepEqual(newComments(all, []), [SECOND]);
  assert.equal(promisedComments(all), null);
  assert.equal(isPosted(all, waiting), true);
});

test('a ready that names the promised comments closes the promise, and one for others does not', () => {
  const read = reply('read', 'comment-1', 'line-1');
  assert.equal(promisedComments([read, reply('ready', 'comment-1', 'line-1')]), null);
  assert.deepEqual(promisedComments([read, reply('ready', 'review-1')]), {
    ids: ['comment-1', 'line-1'],
    isChanged: false,
  });
});

for (const [what, posted, expected] of [
  ['that is not posted is owed', [reply('read', 'comment-1', 'line-1')], true],
  ['that is posted is not', [reply('changed-abc1234', 'comment-1', 'line-1')], false],
  [
    'whose comments a ready has closed is not, though it was never posted',
    [reply('ready', 'line-1', 'comment-1')],
    false,
  ],
  ['of whose comments a ready names only some is owed', [reply('ready', 'comment-1')], true],
] satisfies [string, PrComment[], boolean][]) {
  test(`a reply ${what}`, () => {
    const mark = markText({ moment: 'changed-abc1234', ids: ['comment-1', 'line-1'], unclear: [] });
    const changed = { mark, text: `🔧 temper: words.\n\n${mark}` };
    assert.equal(isOwed([FIRST, THIRD, ...posted], changed), expected);
  });
}

test('comments stay promised when the team stops', () => {
  assert.deepEqual(promisedComments([reply('read', 'comment-1'), reply('stopped-1', 'comment-1')]), {
    ids: ['comment-1'],
    isChanged: false,
  });
});

test('a reply is posted when its own mark is there, but not when only the user pasted it', () => {
  const mark = markText({ moment: 'stopped-1', ids: ['comment-1'], unclear: [] });
  const stopped = { mark, text: `🔧 temper: words.\n\n${mark}` };
  assert.equal(isPosted([FIRST, reply('stopped-1', 'comment-1')], stopped), true);
  assert.equal(isPosted([FIRST, reply('stopped-2', 'comment-1')], stopped), false);
  assert.equal(isPosted([FIRST, reply('stopped-1', 'line-1')], stopped), false);
  assert.equal(isPosted([comment('comment-9', `look:\n\n${stopped.text}`)], stopped), false);
});

test('a comment that is asked about is taken, promised and posted like any other', () => {
  const asked = readWith(['comment-1', 'line-1'], ['line-1']);
  assert.deepEqual(newComments([FIRST, THIRD, asked], []), []);
  assert.deepEqual(promisedComments([asked]), { ids: ['comment-1', 'line-1'], isChanged: false });
  assert.equal(promisedComments([asked, reply('ready', 'comment-1', 'line-1')]), null);
  const mark = markText({ moment: 'read', ids: ['comment-1', 'line-1'], unclear: ['line-1'] });
  assert.equal(isPosted([asked], { mark, text: asked.text }), true);
});

test('two promised sets that share a comment name it once', () => {
  const read = [readWith(['comment-1'], ['comment-1']), readWith(['comment-1', 'line-1'], [])];
  assert.deepEqual(promisedComments(read), { ids: ['comment-1', 'line-1'], isChanged: false });
  assert.equal(promisedComments([...read, reply('ready', 'comment-1', 'line-1')]), null);
});

const ASKED = readWith(['comment-1', 'review-1'], ['comment-1']);

for (const [what, after, open] of [
  ['is open once it is asked', [], [FIRST]],
  ['stays open after a last reply', [reply('ready', 'comment-1', 'review-1')], [FIRST]],
  ['stays open when a later reply is about other comments', [readWith(['line-1'], [])], [FIRST]],
  ['is closed once a later answer decides the comment', [readWith(['comment-1', 'line-1'], [])], []],
  ['is open when it is asked again', [readWith(['comment-1', 'line-1'], ['comment-1'])], [FIRST]],
  [
    'is open when it is asked again after it was decided',
    [readWith(['comment-1'], []), readWith(['comment-1', 'line-1'], ['comment-1'])],
    [FIRST],
  ],
] satisfies [string, PrComment[], PrComment[]][]) {
  test(`a question about a comment ${what}`, () => {
    assert.deepEqual(openQuestions([FIRST, SECOND, THIRD, ASKED, ...after]), open);
  });
}

test('a comment that the user deletes takes its question with it', () => {
  assert.deepEqual(openQuestions([SECOND, ASKED]), []);
});

test('a mark without a question mark asks nothing, nor does one that the user pasted', () => {
  assert.deepEqual(openQuestions([FIRST, reply('read', 'comment-1')]), []);
  assert.deepEqual(openQuestions([FIRST, comment('comment-9', `look:\n\n${ASKED.text}`)]), []);
});

test('a comment that temper only said it has read is still new, and promises nothing', () => {
  const all = [FIRST, SECOND, quotingReply('seen', FIRST.id)];
  assert.deepEqual(newComments(all, []), [FIRST, SECOND]);
  assert.equal(promisedComments(all), null);
  assert.deepEqual(openQuestions(all), []);
});

for (const [what, replies, isTold] of [
  ['temper said that it has read both', [quotingReply('seen', FIRST.id, SECOND.id)], true],
  ['each is named by a reply of its own', [quotingReply('seen', FIRST.id), quotingReply('seen', SECOND.id)], true],
  ['the Tech lead answered both', [quotingReply('read', FIRST.id, SECOND.id)], true],
  ['only a stop names them', [reply('stopped-2', FIRST.id, SECOND.id)], false],
  ['one of the two is not named', [quotingReply('seen', FIRST.id)], false],
  ['nothing is said', [], false],
] as const) {
  test(`whether the pull request says that the comments are read: ${what}`, () => {
    assert.equal(isToldOf([FIRST, SECOND, ...replies], [FIRST.id, SECOND.id]), isTold);
  });
}
