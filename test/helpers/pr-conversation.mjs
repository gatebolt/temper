import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isByTemper, markIn } from '../../lib/team/core/pull-request/reply-mark.ts';
import { bash, BRANCH, cleanReview, CODE, commit, HANG, report, TEST, writeFile } from './build-rig.mjs';
import { commitFiles, git } from './card-repo.mjs';
import { heldCard, setPullRequest } from './finished-card.mjs';
import { codeOf, edit, RUN_TEST, session, testOf } from './fix-sessions.mjs';
import { pullRequests } from './team-watcher.mjs';

const COMMENTS_REPORT = 5;
const CHANGED_REPORT = 6;
const CONVERSATION = /^repos\/o\/app\/(?:issues|pulls)\/1\/(?:comments|reviews)|^repos\/o\/app\/collaborators/;

export const READING = 'api repos/o/app/issues/1/comments?per_page=100';
export const POSTING = 'api repos/o/app/issues/1/comments';
export const DOWN = 'HTTP 502: Bad Gateway';

// The Tech lead's session that answers the comments of its note, one line for each: 'change — the button is blue'.
export const answersComments = (...answers) => session(report(COMMENTS_REPORT, edit('tech-lead', /(?<=\ncomments:\n)[^]*(?=\ndone\n$)/,
  answers.map((answer, index) => `- P${index + 1} — ${answer}`).join('\n'), COMMENTS_REPORT)));
export const makesChange = (version, ...edits) => session(
  writeFile(TEST, testOf(version)), bash(RUN_TEST), writeFile(CODE, codeOf(version)), bash(RUN_TEST), commit(CODE, TEST),
  report(CHANGED_REPORT, ...edits),
);
export const TECH_LEAD_HANGS = { 'tech-lead card': [HANG] };
export const NOTHING_TO_CHANGE = { 'tech-lead card': answersComments('no change — the design asks for it') };
export const ONE_CHANGE = {
  'tech-lead card': answersComments('change — the button says "Download"'),
  'engineer card': makesChange(2),
  'reviewer card': session(...cleanReview),
};

// A finished card whose pull request takes comments from the owner, who is also temper's account, and from ana.
export async function commentedCard(options) {
  const held = await heldCard({ work: TECH_LEAD_HANGS, ...options });
  held.t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
  setPullRequest(held.t, { updatedAt: 'before any comment' });
  return held;
}

const inSeconds = () => new Date().toISOString().replace(/\.\d+/, '');

export function comments(t, id, body, { login = 'ana' } = {}) {
  const [pullRequest] = pullRequests(t);
  const written = { id, body, created_at: inSeconds(), user: { login, type: 'User' } };
  setPullRequest(t, { comments: [...(pullRequest.comments ?? []), written], updatedAt: `with comment ${id}` });
}

export function commentsOnLine(t, id, body, place) {
  const written = { id, body, created_at: inSeconds(), user: { login: 'ana', type: 'User' }, pull_request_review_id: null,
    subject_type: 'line', line: place.line, original_line: place.line, path: place.file };
  setPullRequest(t, { lineComments: [...(pullRequests(t)[0].lineComments ?? []), written], updatedAt: `with line ${id}` });
}

const saidOn = (t) => (pullRequests(t)[0].comments ?? []).map(({ body }) => body).filter(isByTemper);
const isSeen = (text) => markIn(text)?.moment === 'seen';
// Those that say that temper has read a comment are in seenOn.
export const repliesOn = (t) => saidOn(t).filter((text) => !isSeen(text));
export const seenOn = (t) => saidOn(t).filter(isSeen);
export const momentsOn = (t) => repliesOn(t).map((text) => markIn(text).moment.replace(/^stopped-\d+$/, 'stopped'));
export const idsOn = (t) => repliesOn(t).map((text) => markIn(text).ids);
export const failsAt = (t, ...calls) => t.setGh({ fail: Object.fromEntries(calls.map((call) => [call, DOWN])) });

function ghCalls(t) {
  const log = `${t.repos['o/app'].stateFile}.calls`;
  return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
}
export const readsOfComments = (t) => ghCalls(t).filter(([, route, ...rest]) => CONVERSATION.test(route) && !rest.includes('POST')).length;
// Of the first pull request alone, when there are two.
export const readsOfFirstPullRequest = (t) => ghCalls(t).filter((argv) => argv.join(' ').startsWith(READING)).length;
export const readsOfUpdatedAt = (t) => ghCalls(t).filter((argv) => argv.includes('.updated_at')).length;

export function userPushes(t, files) {
  const theirs = join(t.base, 'the-users-clone');
  git(t.base, 'clone', '-q', '-b', BRANCH, t.repos['o/app'].remote, theirs);
  const sha = commitFiles(theirs, files, 'fix: the user helps');
  git(theirs, 'push', '-q');
  return sha;
}
export const draftsMade = (t) => ghCalls(t).filter((argv) => argv.includes('--undo')).length;
