import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { githubHost } from '../lib/githost/github.ts';
import { HostError } from '../lib/githost/host-error.ts';
import { prStore } from '../lib/prs.ts';
import { backup } from '../lib/team/backup.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { cardRepo, commitFiles, git } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const CARD = { id: 'card-1', ticket: 'KAN-12', title: 'Export the list as CSV', type: 'story', description: '' };
const { branch: BRANCH } = cardNames(CARD);
const URL = 'https://github.com/o/r/pull/1';
const SECRET = 'ghp-"quoted"-secret';
const SENT = { prUrl: URL, isPushed: true, waiting: null, refused: null, othersPushed: false };
const NO_PR = { prUrl: null, isPushed: true, waiting: null, refused: null, othersPushed: false };

before(sealProcessEnv);

function cardOnGithub() {
  const repo = cardRepo();
  const { base } = repo;
  const { remote, mirror } = repo.host;
  const stateFile = join(base, 'gh-state.json');
  const gh = fakeGh(join(base, 'bin'), stateFile);
  const host = githubHost({ repo: 'o/r', remote, mirror, gh, env: fakeGhEnv(stateFile) });
  const ctx = { ...repo.ctx, host, projectId: 'project-1' };
  const worktree = makeWorktree(ctx, cardNames(CARD));
  const prs = prStore(join(base, 'state', 'prs.json'));
  const github = () => JSON.parse(readFileSync(stateFile, 'utf8'));
  const callsFile = `${stateFile}.calls`;
  return {
    ...repo,
    ctx,
    worktree,
    prs,
    newBackup: (wasOnGithub) => backup(ctx, CARD, worktree, prs, () => [SECRET], wasOnGithub),
    commit: (name) => commitFiles(worktree.path, { [name]: `${name}\n` }),
    onGithub: () => git(remote, 'for-each-ref', '--format=%(objectname)', `refs/heads/${BRANCH}`),
    github,
    setGithub: (changes) => writeFileSync(stateFile, JSON.stringify({ ...github(), ...changes })),
    ghCalls: () =>
      existsSync(callsFile)
        ? readFileSync(callsFile, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line).slice(0, 2).join(' '))
        : [],
    takeGithubDown: () => renameSync(remote, `${remote}.down`),
    bringGithubBack: () => renameSync(`${remote}.down`, remote),
  };
}

const pullRequest = (changes) => ({
  number: 1,
  head: BRANCH,
  base: 'main',
  url: URL,
  state: 'OPEN',
  draft: true,
  checks: [],
  ...changes,
});

test('nothing is sent before the first commit, also once main has moved on', () => {
  const { ctx, newBackup, onGithub, ghCalls, pushFiles } = cardOnGithub();
  const cardBackup = newBackup();
  assert.deepEqual(cardBackup.run(), NO_PR);
  pushFiles({ 'new.txt': 'new\n' });
  ctx.host.fetch();
  assert.deepEqual(cardBackup.run(), NO_PR);
  assert.equal(onGithub(), '');
  assert.deepEqual(ghCalls(), []);
});

test('a branch that was on GitHub without a pull request, and is gone, is not made again by a later backup', () => {
  const { newBackup, commit, onGithub, host, setGithub } = cardOnGithub();
  setGithub({ fail: { 'pr create': 'API call failed: non-200 OK status code: 502 Bad Gateway' } });
  const first = newBackup();
  assert.equal(first.wasOnGithub(), false);
  commit('a.txt');
  first.run();
  assert.equal(first.wasOnGithub(), true);
  git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
  const later = newBackup(first.wasOnGithub());
  assert.equal(later.wasOnGithub(), true);
  assert.match(later.run().refused, /is no longer on GitHub/);
  assert.equal(onGithub(), '');
});

test('the first commit is pushed and opens one draft, tracked as being built', () => {
  const { newBackup, commit, onGithub, github, prs } = cardOnGithub();
  const first = commit('a.txt');
  assert.deepEqual(newBackup().run(), SENT);
  assert.equal(onGithub(), first);
  const [draft, ...others] = github().prs;
  assert.deepEqual(others, []);
  assert.equal(draft.draft, true);
  assert.equal(draft.head, BRANCH);
  assert.equal(draft.base, 'main');
  assert.equal(draft.title, 'feat(KAN-12): export the list as CSV');
  assert.equal(draft.body, "temper's work on KAN-12, which may not be finished: the card says how far it is. "
    + 'temper marks this draft ready once its own checks have passed.');
  assert.deepEqual(prs.all(), [
    {
      cardId: 'card-1',
      projectId: 'project-1',
      repo: 'o/r',
      number: 1,
      url: URL,
      branch: BRANCH,
      kind: 'ticket',
      phase: 'building',
    },
  ]);
});

test('later commits are only pushed', () => {
  const { newBackup, commit, onGithub, ghCalls } = cardOnGithub();
  const cardBackup = newBackup();
  commit('a.txt');
  cardBackup.run();
  const callsForTheDraft = ghCalls();
  commit('b.txt');
  const newest = commit('c.txt');
  assert.deepEqual(cardBackup.run(), SENT);
  assert.equal(onGithub(), newest);
  assert.deepEqual(ghCalls(), callsForTheDraft);
});

test('with nothing new, GitHub is not asked anything', () => {
  const { newBackup, commit, ghCalls, takeGithubDown } = cardOnGithub();
  const cardBackup = newBackup();
  commit('a.txt');
  cardBackup.run();
  const callsForTheDraft = ghCalls();
  takeGithubDown();
  assert.deepEqual(cardBackup.run(), SENT);
  assert.deepEqual(ghCalls(), callsForTheDraft);
});

test('the worktree is not needed, so a role can be at work in it', () => {
  const { newBackup, commit, onGithub, worktree } = cardOnGithub();
  const first = commit('a.txt');
  rmSync(worktree.path, { recursive: true });
  assert.deepEqual(newBackup().run(), SENT);
  assert.equal(onGithub(), first);
});

test('while GitHub is down the commits wait, and the next run pushes them all', () => {
  const { newBackup, commit, onGithub, takeGithubDown, bringGithubBack, ghCalls } = cardOnGithub();
  const cardBackup = newBackup();
  commit('a.txt');
  takeGithubDown();
  const { waiting, ...rest } = cardBackup.run();
  assert.match(waiting, /remote\.git/);
  assert.deepEqual(rest, { prUrl: null, isPushed: false, refused: null, othersPushed: false });
  assert.deepEqual(ghCalls(), []);
  const newest = commit('b.txt');
  bringGithubBack();
  assert.deepEqual(cardBackup.run(), SENT);
  assert.equal(onGithub(), newest);
});

test('a mirror that only a person can repair is a refusal', () => {
  const { ctx, newBackup, commit } = cardOnGithub();
  commit('a.txt');
  git(ctx.host.mirror, 'config', 'http.proxy', 'http://elsewhere');
  const { waiting, refused } = newBackup().run();
  assert.equal(waiting, null);
  assert.match(refused, /remove the mirror/);
});

test('a branch rewritten on GitHub is refused, and never pushed over', () => {
  const { ctx, newBackup, commit, onGithub } = cardOnGithub();
  const cardBackup = newBackup();
  commit('a.txt');
  cardBackup.run();
  const rewritten = git(ctx.host.remote, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'rewritten');
  git(ctx.host.remote, 'update-ref', `refs/heads/${BRANCH}`, rewritten);
  commit('b.txt');
  const { prUrl, waiting, refused, othersPushed } = cardBackup.run();
  assert.equal(prUrl, URL);
  assert.equal(waiting, null);
  assert.match(refused, /rejected/);
  assert.equal(othersPushed, true);
  assert.equal(onGithub(), rewritten);
});

test("commits that are on GitHub's branch already are not pushed, though the user has added one there", () => {
  const { ctx, newBackup, commit, onGithub, base, host } = cardOnGithub();
  commit('one.txt');
  newBackup().run();
  const theirs = join(base, 'the-users-clone');
  git(base, 'clone', '-q', '-b', BRANCH, host.remote, theirs);
  const sha = commitFiles(theirs, { 'user.txt': 'theirs\n' });
  git(theirs, 'push', '-q');
  ctx.host.fetch();
  assert.deepEqual(newBackup().run(), SENT);
  assert.equal(onGithub(), sha);
});

test('a branch that was deleted on GitHub is not made again, also by a build that starts later', () => {
  const { newBackup, commit, onGithub, host } = cardOnGithub();
  const cardBackup = newBackup();
  commit('one.txt');
  cardBackup.run();
  git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
  commit('two.txt');
  for (const { run } of [cardBackup, newBackup()]) {
    const { isPushed, refused } = run();
    assert.deepEqual([isPushed, refused], [false, `The branch ${BRANCH} is no longer on GitHub.`]);
    assert.equal(onGithub(), '');
  }
});

test('an outage while temper looks whether the branch was deleted waits, and the branch is not made again after it', () => {
  const { ctx, newBackup, commit, onGithub, host } = cardOnGithub();
  const cardBackup = newBackup();
  commit('one.txt');
  cardBackup.run();
  git(host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
  commit('two.txt');
  // Only the fetch fails, so that a push would make the branch again.
  const { fetch } = ctx.host;
  ctx.host.fetch = () => { throw new HostError(new Error('HTTP 502')); };
  const { isPushed, waiting, refused } = cardBackup.run();
  assert.deepEqual([isPushed, waiting, refused], [false, 'HTTP 502', null]);
  assert.equal(onGithub(), '');
  ctx.host.fetch = fetch;
  assert.equal(cardBackup.run().refused, `The branch ${BRANCH} is no longer on GitHub.`);
  assert.equal(onGithub(), '');
});

test('a push that a rule on GitHub declines is refused with what GitHub said, redacted', () => {
  const { ctx, newBackup, commit, onGithub } = cardOnGithub();
  commit('a.txt');
  fakeBin(join(ctx.host.remote, 'hooks'), 'pre-receive', `#!/bin/sh
cat >&2 <<'END'
error: GH013: a secret in README.md:4
${`found ${SECRET}\n`.repeat(200)}END
exit 1
`);
  const { waiting, refused, othersPushed } = newBackup().run();
  assert.equal(othersPushed, false);
  assert.equal(waiting, null);
  assert.match(refused, /declined\): error: GH013: a secret in README\.md:4 found \*\*\* found/);
  assert.doesNotMatch(refused, /ghp/);
  assert.equal(onGithub(), '');
});

test('without drafts every commit is still pushed, and GitHub is asked for a draft once', () => {
  const { newBackup, commit, onGithub, setGithub, github, ghCalls, prs } = cardOnGithub();
  setGithub({ draftsUnavailable: true });
  const cardBackup = newBackup();
  commit('a.txt');
  assert.deepEqual(cardBackup.run(), NO_PR);
  const newest = commit('b.txt');
  assert.deepEqual(cardBackup.run(), NO_PR);
  assert.equal(onGithub(), newest);
  assert.equal(ghCalls().filter((call) => call === 'pr create').length, 1);
  assert.deepEqual(github().prs, []);
  assert.deepEqual(prs.all(), []);
});

test('any other failure to open the draft is tried again, with nothing new to push', () => {
  const { newBackup, commit, onGithub, setGithub, github } = cardOnGithub();
  setGithub({ fail: { 'pr create': `HTTP 502 for ${SECRET}` } });
  const cardBackup = newBackup();
  const first = commit('a.txt');
  assert.deepEqual(cardBackup.run(), { prUrl: null, isPushed: true, waiting: 'HTTP 502 for ***', refused: null, othersPushed: false });
  assert.equal(onGithub(), first);
  setGithub({ fail: {} });
  assert.deepEqual(cardBackup.run(), SENT);
  assert.equal(github().prs.length, 1);
});

test('an open pull request that was made but not tracked is adopted', () => {
  const { newBackup, commit, setGithub, github, prs } = cardOnGithub();
  setGithub({ prs: [pullRequest()] });
  commit('a.txt');
  assert.deepEqual(newBackup().run(), SENT);
  assert.equal(github().prs.length, 1);
  assert.equal(prs.get('card-1').phase, 'building');
});

test('a pull request that GitHub made without saying so is found by the next run', () => {
  const { newBackup, commit, setGithub, github } = cardOnGithub();
  setGithub({ answerLost: true });
  const cardBackup = newBackup();
  commit('a.txt');
  assert.match(cardBackup.run().waiting, /no pull request url/);
  assert.deepEqual(cardBackup.run(), SENT);
  assert.equal(github().prs.length, 1);
});

test('a tracked pull request in another phase is being built again, with its old failure forgotten', () => {
  const { newBackup, commit, prs } = cardOnGithub();
  commit('a.txt');
  newBackup().run();
  prs.update('card-1', { phase: 'ci', failure: { message: 'HTTP 502', count: 5, since: 0, blocked: true } });
  assert.deepEqual(newBackup().run(), SENT);
  assert.equal(prs.get('card-1').phase, 'building');
  assert.equal(prs.get('card-1').failure, undefined);
});

test('after a restart the pull request is known before GitHub is reached', () => {
  const { newBackup, commit, takeGithubDown, prs } = cardOnGithub();
  commit('a.txt');
  newBackup().run();
  takeGithubDown();
  const { prUrl, waiting } = newBackup().run();
  assert.equal(prUrl, URL);
  assert.ok(waiting);
  prs.update('card-1', { branch: 'feat/KAN-12-an-earlier-one' });
  assert.equal(newBackup().run().prUrl, null);
});

test('after a restart the tracked pull request is still the one', () => {
  const { newBackup, commit, onGithub, ghCalls } = cardOnGithub();
  commit('a.txt');
  newBackup().run();
  const callsForTheDraft = ghCalls();
  const newest = commit('b.txt');
  assert.deepEqual(newBackup().run(), SENT);
  assert.equal(onGithub(), newest);
  assert.deepEqual(ghCalls(), callsForTheDraft);
});

for (const state of ['CLOSED', 'MERGED']) {
  test(`where the pull request of this build is ${state}, none is opened and commits are still pushed`, () => {
    const { newBackup, commit, onGithub, setGithub, github, ghCalls, prs } = cardOnGithub();
    setGithub({ answerLost: true });
    const cardBackup = newBackup();
    commit('a.txt');
    assert.match(cardBackup.run().waiting, /no pull request url/);
    setGithub({ prs: github().prs.map((pr) => ({ ...pr, state })) });
    assert.deepEqual(cardBackup.run(), NO_PR);
    const newest = commit('b.txt');
    assert.deepEqual(cardBackup.run(), NO_PR);
    assert.equal(onGithub(), newest);
    assert.equal(github().prs.length, 1);
    assert.deepEqual(ghCalls(), ['pr list', 'pr create', 'pr list']);
    assert.deepEqual(prs.all(), []);
  });

  test(`a pull request of the branch that was ${state} before this build is not this build's: a draft is opened`, () => {
    const { newBackup, commit, setGithub, github, prs } = cardOnGithub();
    setGithub({ prs: [pullRequest({ state })] });
    const cardBackup = newBackup();
    commit('a.txt');
    const { prUrl } = cardBackup.run();
    assert.equal(prUrl, 'https://github.com/o/r/pull/2');
    assert.equal(prs.get('card-1').number, 2);
    commit('b.txt');
    cardBackup.run();
    assert.equal(github().prs.length, 2);
  });

  test(`a pull request that was ${state} before this build is still an older one after a failed look and a failed draft`, () => {
    const { newBackup, commit, setGithub, prs } = cardOnGithub();
    setGithub({ prs: [pullRequest({ state })], fail: { 'pr list': 'HTTP 502' } });
    const cardBackup = newBackup();
    commit('a.txt');
    assert.equal(cardBackup.run().waiting, 'HTTP 502');
    setGithub({ fail: { 'pr create': 'HTTP 503' } });
    assert.equal(cardBackup.run().waiting, 'HTTP 503');
    setGithub({ fail: {} });
    assert.equal(cardBackup.run().prUrl, 'https://github.com/o/r/pull/2');
    assert.equal(prs.get('card-1').number, 2);
  });
}

test('a clone whose config names a program is not read', () => {
  const { clone, newBackup, commit, onGithub } = cardOnGithub();
  commit('a.txt');
  git(clone, 'config', 'filter.x.clean', 'a-program');
  assert.throws(() => newBackup().run(), /filter\.x\.clean/);
  assert.equal(onGithub(), '');
});
