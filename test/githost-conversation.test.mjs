import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubHost } from '../lib/githost/github.ts';
import { promisedComments } from '../lib/team/core/pull-request/new-comments.ts';
import { markText } from '../lib/team/core/pull-request/reply-mark.ts';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

sealProcessEnv();

let tmp;
beforeEach(() => { tmp = realpathSync(mkdtempSync(join(tmpdir(), 'temper-conversation-'))); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const ANA = { login: 'ana', type: 'User' };
const at = (second) => `2026-12-26T10:00:${String(second).padStart(2, '0')}Z`;
const comment = (id, second, over = {}) => ({ id, user: ANA, body: `comment ${id}`, created_at: at(second), ...over });
const review = (id, second, over = {}) => (
  { id, user: ANA, body: `review ${id}`, state: 'COMMENTED', submitted_at: at(second), ...over });
const lineComment = (id, second, over = {}) => (
  { id, user: ANA, body: `line ${id}`, created_at: at(second), path: 'lib/export/csv.ts', subject_type: 'line',
    line: 12, original_line: 10, pull_request_review_id: null, ...over });

function conversationWith(pullRequest, state = {}) {
  const stateFile = join(tmp, 'gh-state.json');
  const gh = fakeGh(join(tmp, 'bin'), stateFile,
    { prs: [{ number: 7, ...pullRequest }], permissions: { ana: 'admin' }, ...state });
  const { conversation } = githubHost({ repo: 'o/r', gh, mirror: join(tmp, 'mirror.git'), env: fakeGhEnv(stateFile) });
  const calls = () => readFileSync(`${stateFile}.calls`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const posted = () => JSON.parse(readFileSync(stateFile, 'utf8')).prs[0].comments.map(({ body }) => body);
  return { conversation, calls, posted };
}
const idsIn = (conversation) => conversation.comments(7).map(({ id }) => id);

test('conversation: a comment, a review\'s text and a comment on a line come oldest first, each with its own kind of id', () => {
  const { conversation } = conversationWith({
    comments: [comment(12, 3)],
    reviews: [review(12, 2)],
    lineComments: [lineComment(12, 1)],
  });
  assert.deepEqual(conversation.comments(7), [
    { id: 'line-12', author: 'ana', text: 'line 12', place: { file: 'lib/export/csv.ts', line: 12 } },
    { id: 'review-12', author: 'ana', text: 'review 12', place: null },
    { id: 'comment-12', author: 'ana', text: 'comment 12', place: null },
  ]);
});

test('conversation: a review without text gives nothing itself, but its line comments count', () => {
  const { conversation } = conversationWith({
    reviews: [review(1, 1, { body: '' }), review(2, 2, { body: null })],
    lineComments: [lineComment(3, 1, { pull_request_review_id: 1 }), lineComment(4, 2, { pull_request_review_id: 2 })],
  });
  assert.deepEqual(idsIn(conversation), ['line-3', 'line-4']);
});

test('conversation: a review not sent yet gives nothing, and neither do its line comments', () => {
  const { conversation } = conversationWith({
    reviews: [review(1, 1, { state: 'PENDING', submitted_at: undefined }), review(2, 2)],
    lineComments: [lineComment(3, 1, { pull_request_review_id: 1 }), lineComment(4, 3, { pull_request_review_id: 2 })],
  });
  assert.deepEqual(idsIn(conversation), ['review-2', 'line-4']);
});

test('conversation: a line comment of a review that is not in the list just read is left for the next read', () => {
  const { conversation } = conversationWith({
    comments: [comment(1, 1)],
    lineComments: [lineComment(3, 2, { pull_request_review_id: 99 })],
  });
  assert.deepEqual(idsIn(conversation), ['comment-1']);
});

test('conversation: comments of the same second keep GitHub\'s order', () => {
  const { conversation } = conversationWith({ comments: [comment(10, 5), comment(9, 5), comment(11, 5), comment(8, 4)] });
  assert.deepEqual(idsIn(conversation), ['comment-8', 'comment-10', 'comment-9', 'comment-11']);
});

test('conversation: an outdated line comment has its original line, and one on a whole file has none', () => {
  const { conversation } = conversationWith({
    lineComments: [lineComment(1, 1, { line: null }), lineComment(2, 2, { subject_type: 'file' })],
  });
  assert.deepEqual(conversation.comments(7).map(({ place }) => place), [
    { file: 'lib/export/csv.ts', line: 10 },
    { file: 'lib/export/csv.ts', line: null },
  ]);
});

for (const [list, made, kind] of [
  ['comments', comment, 'comment'], ['reviews', review, 'review'], ['lineComments', lineComment, 'line'],
]) {
  test(`conversation: all of 101 are read from the ${list}`, () => {
    const { conversation } = conversationWith({ [list]: Array.from({ length: 101 }, (_, i) => made(i + 1, 1)) });
    assert.deepEqual(idsIn(conversation), Array.from({ length: 101 }, (_, i) => `${kind}-${i + 1}`));
  });
}

test('conversation: only people with write access count, never a bot or a deleted account', () => {
  const by = (login, type = 'User') => ({ user: { login, type } });
  const { conversation, calls } = conversationWith({
    comments: [
      comment(1, 1), comment(2, 2, by('writer')), comment(3, 3, by('reader')), comment(4, 4, by('stranger')),
      comment(5, 5, by('coverage[bot]', 'Bot')), comment(6, 6, { user: null }),
    ],
  }, { permissions: { ana: 'admin', writer: 'write', reader: 'read', 'coverage[bot]': 'write' } });
  assert.deepEqual(idsIn(conversation), ['comment-1', 'comment-2']);
  assert.ok(!calls().some(([, route]) => route.includes('coverage')));
});

test('conversation: the rights are asked once for each author in a read', () => {
  const ben = { user: { login: 'ben', type: 'User' } };
  const { conversation, calls } = conversationWith({
    comments: [comment(1, 1), comment(2, 2), comment(3, 3, ben)],
    reviews: [review(4, 4)],
    lineComments: [lineComment(5, 5), lineComment(6, 6, ben)],
  }, { permissions: { ana: 'admin', ben: 'read' } });
  assert.deepEqual(idsIn(conversation), ['comment-1', 'comment-2', 'review-4', 'line-5']);
  const asked = calls().map(([, route]) => route).filter((route) => route.includes('collaborators'));
  assert.deepEqual(asked.sort(), ['repos/o/r/collaborators/ana/permission', 'repos/o/r/collaborators/ben/permission']);
});

test('conversation: any other failure to read an author\'s rights is thrown, not taken for no rights', () => {
  const { conversation } = conversationWith({ comments: [comment(1, 1)] },
    { fail: { 'api repos/o/r/collaborators/ana/permission': 'gh: Must have push access (HTTP 403)' } });
  assert.throws(() => conversation.comments(7), { name: 'HostError', stderr: /HTTP 403/ });
});

test('conversation: updatedAt makes one request', () => {
  const { conversation, calls } = conversationWith({ updatedAt: at(9) });
  assert.equal(conversation.updatedAt(7), at(9));
  assert.equal(calls().length, 1);
});

test('conversation: a post sends the text on stdin, and is among the comments afterwards', () => {
  const { conversation, calls, posted } = conversationWith({}, { login: 'ana' });
  const text = '@file "quoted"\n\n🔧 temper: done.';
  conversation.post(7, text);
  assert.deepEqual(posted(), [text]);
  assert.ok(!JSON.stringify(calls()).includes('temper:'));
  assert.deepEqual(conversation.comments(7).map((c) => c.text), [text]);
});

test('conversation: a post that gets no answer can be tried again, though GitHub may have it', () => {
  const { conversation, posted } = conversationWith({}, { postAnswerLost: true });
  assert.throws(() => conversation.post(7, 'hello'), { name: 'HostError', kind: 'transient' });
  assert.deepEqual(posted(), ['hello']);
});

test('conversation: a post that the token may not make is refused', () => {
  const { conversation } = conversationWith({},
    { fail: { 'api repos/o/r/issues/7/comments': 'gh: Resource not accessible by personal access token (HTTP 403)' } });
  assert.throws(() => conversation.post(7, 'hello'), { name: 'HostError', kind: 'refused' });
});

test('conversation: a reply posted in the same second as the one before it is read after it', () => {
  const read = markText({ moment: 'read', ids: ['comment-1'], unclear: [] });
  const ready = markText({ moment: 'ready', ids: ['comment-1'], unclear: [] });
  const { conversation } = conversationWith({
    comments: [comment(1, 1), comment(2, 2, { body: `🔧 temper: a.\n\n${read}` }), comment(3, 2, { body: `🔧 temper: b.\n\n${ready}` })],
  });
  assert.equal(promisedComments(conversation.comments(7)), null);
});

test('conversation: of the pull requests into a branch, those that were merged come with the time of their last change', () => {
  const into = (number, over) => ({ number, base: 'project/KAN-1-ship-it', state: 'MERGED', updatedAt: at(1), ...over });
  const merged = Array.from({ length: 101 }, (_, i) => into(i + 1));
  const { conversation, calls } = conversationWith({}, { prs: [
    ...merged, into(102, { state: 'CLOSED' }), into(103, { state: 'OPEN' }), into(104, { base: 'main' }), into(105, { updatedAt: at(9) }),
  ] });
  const found = conversation.mergedInto('project/KAN-1-ship-it');
  assert.deepEqual([...found.keys()], [...merged.map(({ number }) => number), 105]);
  assert.deepEqual([found.get(101), found.get(105)], [at(1), at(9)]);
  assert.equal(calls().length, 1);
});
