import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { prStore } from '../lib/prs.ts';
import { backup } from '../lib/team/backup.ts';
import { cardTicket } from '../lib/team/card-ticket.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { stopped } from '../lib/team/core/decisions/stops.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { markReadyToMerge } from '../lib/team/finished-cards.ts';
import { goOnWith } from '../lib/team/stopped-cards.ts';
import { claimed, count, refuseEdits, WHY } from './helpers/build-checks.mjs';
import {
  bash, BRANCH, buildRig, cleanReview, closeBuildRigs, CODE, GATE, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, TEST,
} from './helpers/build-rig.mjs';
import { commitFiles, git } from './helpers/card-repo.mjs';
import { keepPullHeads } from './helpers/git-fixture.mjs';
import { assertReadyToLand, decides, fix, noteFileOf, session, sessionsBy } from './helpers/fix-sessions.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const LOG = 'not ok 1 - a comma splits the field\n\n  expected: 2\n- actual: 3';
const CI_FAILED = { reason: 'ci-failed', commit: 'c'.repeat(40), checks: ['CI / test'], log: LOG };
const PULL_HEAD = 'pull/1/head';
const NOTHING_TO_FIX = session(report(4));
const TEAM = ['architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];
const DOWN = 'API call failed: non-200 OK status code: 502 Bad Gateway body: "<html>Bad Gateway</html>"';
const UNKNOWN_REFUSAL = 'GraphQL: Pull request cannot be converted (convertPullRequestToDraft)';

const gatesRan = (passed) =>
  [`- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — ${passed} pass`, `- ${GATE} — it runs`];
// The second report answers the minor finding of the first.
const CHECKS = [session(bash(GATE), report(0, gatesRan(42))), session(bash(GATE), report(1, gatesRan(44)))];

const noLongerDraft = (t) => t.github.setState({ prs: t.github.state().prs.map((pr) => ({ ...pr, draft: false })) });

// A card that waits for its user to merge.
async function finished({ work, ...options } = {}) {
  const t = await claimed({ work: { 'reviewer card': session(...cleanReview), 'check card': CHECKS, ...work }, ...options });
  await assertReadyToLand(t);
  noLongerDraft(t);
  return t;
}

const PLAN = [{ n: 1, name: 'One', model: 'Sonnet', reason: 'an ordinary change', files: [CODE, TEST], tests: [TEST], criteria: ['C1', 'C2'] }];
const EVENTS = TEAM.map((worker) => {
  const [role, task] = worker.split(' ');
  const handoff = { kind: 'done', role, task: task === 'card' ? task : Number(task), round: 1, sessionId: worker,
    summary: 'Did the job.', fields: {}, proof: [], findings: [], previous: [] };
  return { kind: 'round', handoff, startCommit: '', endCommit: '' };
});

// What temper holds of a card that its team has finished, and what is on GitHub and on the board, with no session run.
async function brokenCardWithNoSessions({ work, failure, files, gate = GATE } = {}) {
  const t = await buildRig({ card: { column: 'In Progress' }, work, files });
  const { o, m, ctx, task } = t;
  const card = await ctx.board.getCard(task.id);
  const names = cardNames(card);
  t.ctx.host.fetch();
  const worktree = makeWorktree(ctx, names);
  commitFiles(t.worktree, { [CODE]: 'export const done = 1;\n' }, 'feat: work');
  const { prUrl } = backup(ctx, card, worktree, prStore(o.paths.prs), o.secrets).run();
  await cardTicket(o, ctx.board, card, newStory(o.now())).write({ prUrl });
  const onTeam = { ticket: names.ticket, slug: names.slug, base: 'main', criteria: ['C1', 'C2'], gates: [gate], designFiles: [CODE, TEST] };
  m.finishedCards.set(task.id, { onTeam, names, worktree, progress: { plan: PLAN, events: EVENTS }, isToFix: false });
  noLongerDraft(t);
  await breaks(t, failure);
  return t;
}

const held = (t) => t.m.finishedCards.get(t.task.id);
const assertHeldOnce = (t) =>
  assert.deepEqual([held(t), t.m.stoppedCards.get(t.task.id)?.wayOn], [undefined, 'ready'], 'as a stopped card only');
async function breaks(t, failure = CI_FAILED) {
  const card = await t.ctx.board.getCard(t.task.id);
  assert.equal(await cardSpeaker(t.o, t.m, t.ctx).sendToFix(card, failure), true);
}
async function brokenCard(options) {
  const t = await finished(options);
  await breaks(t);
  return t;
}
const fixRoles = (t) => rolesThatRan(t).slice(TEAM.length);
const isDraft = (t) => t.github.state().prs[0].draft;
const fails = (t, command, message) => t.github.setState({ fail: message === null ? {} : { [command]: message } });

function userPushes(t, files) {
  const theirs = join(t.base, 'the-users-clone');
  git(t.base, 'clone', '-q', '-b', BRANCH, t.host.remote, theirs);
  const sha = commitFiles(theirs, files, 'fix: the user helps');
  git(theirs, 'push', '-q');
  return sha;
}
// As GitHub leaves them when the branch is deleted: the pull request keeps its commits.
function branchIsDeleted(t) {
  keepPullHeads(t.host.remote, t.github.state().prs);
  git(t.host.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`);
}
const isInWorktree = (t, sha) => git(t.worktree, 'merge-base', 'HEAD', sha) === sha;

test('landing knows whether temper still holds the card', async () => {
  const t = await brokenCardWithNoSessions();
  const isHeld = () => cardSpeaker(t.o, t.m, t.ctx).isHeld(t.task);
  assert.equal(isHeld(), true);
  const card = await t.ctx.board.getCard(t.task.id);
  await cardSpeaker(t.o, t.m, t.ctx).block(card, stopped('The gates failed.', BRANCH));
  assert.equal(isHeld(), true, 'also when it stopped at landing');
  t.m.finishedCards.clear();
  assert.equal(isHeld(), false, 'as after a restart');
});

test('a fix that could not start goes on once that is put right', async () => {
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
  t.writeInWorktree({ 'lib/left.ts': 'left over' });
  await t.claim();
  await assertNeverStarted(t, /temper did not start the fix/);
  rmSync(join(t.worktree, 'lib', 'left.ts'));
  t.m.stoppedCards.set(t.task.id, goOnWith(t.m.stoppedCards.get(t.task.id), 'ready'));
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  await t.claim();
  await t.untilRunning('engineer card');
  assert.equal(isDraft(t), true);
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /checks:\n- CI \/ test/);
});

const PUT_IT_RIGHT = /- A \(recommended\): put the cause right[^\n]*, then move the card to Ready: temper goes on where it stopped/;
const RESTORE_FIRST = new RegExp(`- A \\(recommended\\): restore the branch ${BRANCH} on GitHub first, with the button on its pull request, then move the card to Ready`);

async function assertNeverStarted(t, reason, whatToDo = PUT_IT_RIGHT) {
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.equal(t.needsYou().length, 1);
  assert.match(t.needsYou()[0], reason);
  assert.match(t.needsYou()[0], whatToDo);
  assertHeldOnce(t);
  assert.deepEqual(rolesThatRan(t), []);
}

describe('a finished pull request with red CI', { concurrency: 3 }, () => {
  test('is a draft again, and is fixed, reviewed, tested and checked before it lands', async () => {
    const t = await brokenCard({ work: { 'engineer card': fix(2) } });
    assert.notEqual(await t.claim(), null);
    await t.poll();
    assert.equal(isDraft(t), true);
    assert.equal(held(t).isToFix, false);
    assert.equal((await t.usersBoard.getCard(t.task.id)).assigneeId, 'u_bot');
    assert.match(t.comment('STATUS'), /a draft again/);
    await assertReadyToLand(t);
    assert.deepEqual(fixRoles(t), ['engineer card', 'reviewer card', 'qa card', 'check card']);
    assert.ok(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]).endsWith(`\nchecks:\n- CI / test\nlog: ${LOG}`));
    assert.equal(t.comments().filter((text) => text.includes('**STATUS**')).length, 1, 'the story of the card goes on');
    assert.doesNotMatch(t.comment('STATUS'), /don't merge yet/);
  });

  test('with nothing to fix only lands again, and counts from 0 once it was ready to merge', async () => {
    const t = await brokenCard({ work: { 'engineer card': [NOTHING_TO_FIX, [HANG]] } });
    await t.claim();
    await assertReadyToLand(t);
    assert.deepEqual(fixRoles(t), ['engineer card']);
    markReadyToMerge(held(t));
    await breaks(t);
    await t.claim();
    await t.pollUntil(() => fixRoles(t).length === 2, 'the next fix');
    assert.deepEqual(fixRoles(t), ['engineer card', 'engineer card']);
  });

  test('twice in a row goes to the Tech lead with the whole log, and three times to the user', async () => {
    const t = await brokenCard({ work: {
      'engineer card': [NOTHING_TO_FIX, NOTHING_TO_FIX],
      'tech-lead card': [session(...GOOD_WORK['tech-lead card']), decides('Run it once more.')],
    } });
    await t.claim();
    await assertReadyToLand(t);
    await breaks(t);
    await t.claim();
    await assertReadyToLand(t);
    assert.deepEqual(fixRoles(t), ['engineer card', 'tech-lead card', 'engineer card']);
    const note = noteFileOf(t, sessionsBy(t, 'tech-lead', 'card')[1]);
    assert.ok(note.endsWith(`\nopen:\n- CI failed on commit ${CI_FAILED.commit}: CI / test\n  ${LOG.replaceAll('\n', '\n  ')}`), note);
    await breaks(t);
    await t.claim();
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /Landing has failed 3 times in a row on the whole card, the last time after a decision/);
    assert.equal(fixRoles(t).length, 3);
  });
});

test('a Check inside a fix with a gate that fails on main too Blocks the card, with no second fix and no mark left', async () => {
  const gate = 'node red.mjs';
  const t = await brokenCardWithNoSessions({
    gate,
    files: { '.claude/temper.md': `- Install: none\n- Gates: ${gate}\n`, 'red.mjs': "throw new Error('main is broken');\n" },
    work: {
      'engineer card': fix(2), 'reviewer card': session(...cleanReview),
      'check card': session(bash(gate), report(0, [gatesRan(42)[0], `- ${gate} — 1 fail`],
        ['verdict: clean', 'verdict: blocking\nask: architect'], ['- minor: K1', `- blocking: K1 ${CODE}:1`])),
    },
  });
  await t.claim();
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /this gate fails on main too, so temper starts no fix: node red\.mjs/);
  assert.deepEqual(rolesThatRan(t), ['engineer card', 'reviewer card', 'qa card', 'check card']);
  assertHeldOnce(t);
});

test('the files of a conflict are redacted in the note', async () => {
  const failure = { reason: 'conflict', files: [`lib/${SECRET}.ts`] };
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] }, failure });
  await t.claim();
  await t.untilRunning('engineer card');
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /\nfiles:\n- lib\/\*\*\*\.ts$/);
});

describe('a fix that cannot start goes to Blocked, with no role', { concurrency: 3 }, () => {
  test('as files in the worktree are not committed', async () => {
    const t = await brokenCardWithNoSessions();
    t.writeInWorktree({ [`lib/${SECRET}.ts`]: 'left over' });
    await t.claim();
    await assertNeverStarted(t, /temper did not start the fix\. These files .* changed but not committed:\n```text\nlib\/\*\*\*\.ts\n/);
    assert.equal(isDraft(t), false);
  });

  test("as GitHub and temper's clone each have commits of their own: it says how to keep both", async () => {
    const t = await brokenCardWithNoSessions();
    userPushes(t, { 'user.txt': 'theirs\n' });
    commitFiles(t.worktree, { 'mine.txt': 'mine\n' });
    await t.claim();
    await assertNeverStarted(t, /each have commits that the other lacks[^]*keep both: .* pull --no-rebase/, /- A \(recommended\): keep both: /);
    assert.match(t.needsYou()[0], /The newest commits are only in temper's clone, not on GitHub/);
  });

  test('as its branch is no longer on GitHub, where it stays gone', async () => {
    const t = await brokenCardWithNoSessions();
    branchIsDeleted(t);
    await t.claim();
    await assertNeverStarted(t, /temper did not start the fix\. The branch \S+ is no longer on GitHub\./, RESTORE_FIRST);
    assert.deepEqual(t.branches(), ['main', PULL_HEAD]);
    assert.doesNotMatch(t.needsYou()[0], /only in temper's clone/);
  });

  test('as its branch is no longer on GitHub, and says that the clone has a commit GitHub never had', async () => {
    const t = await brokenCardWithNoSessions();
    branchIsDeleted(t);
    commitFiles(t.worktree, { 'mine.txt': 'mine\n' });
    await t.claim();
    await assertNeverStarted(t, /no longer on GitHub\.[^]*The newest commits are only in temper's clone, not on GitHub/, RESTORE_FIRST);
    assert.deepEqual(t.branches(), ['main', PULL_HEAD]);
  });

  test("as a leftover file is in the way of the user's commit, with all that git said", async () => {
    const t = await brokenCardWithNoSessions();
    userPushes(t, { '.scratch/plan.md': 'theirs\n' });
    t.writeInWorktree({ '.scratch/plan.md': 'left over\n' });
    await t.claim();
    await assertNeverStarted(t, /temper could not start the fix:[^]*overwritten by merge[^]*\.scratch\/plan\.md/);
    assert.doesNotMatch(t.needsYou()[0], /not on GitHub/);
  });

  test('as GitHub refuses the draft in words that temper does not know, and it is not asked again', async () => {
    const t = await brokenCardWithNoSessions();
    fails(t, 'pr ready', `${UNKNOWN_REFUSAL}\nask ${SECRET} about it`);
    await t.claim();
    await assertNeverStarted(t, /temper could not start the fix:\n```text\nGraphQL: Pull request cannot be converted \(convertPullRequestToDraft\)\nask \*\*\* about it\n```/);
    const asked = () => count(t.ghCalls(), '"--undo"');
    assert.equal(asked(), 1);
    fails(t, 'pr ready', null);
    assert.equal(await t.poll(), 'finished');
    assert.equal(asked(), 1);
  });

  test('as the watcher stops first', async () => {
    const t = await brokenCardWithNoSessions();
    await t.claim();
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.equal(held(t).isToFix, false);
  });

  test('as the user put the card in Ready', async () => {
    const t = await brokenCardWithNoSessions();
    await t.usersBoard.moveCard(t.task.id, 'Ready');
    assert.equal(await t.claim(), null);
    assert.match(t.needsYou()[0], /already has the branch/);
    assert.equal(held(t).isToFix, false);
  });
});

describe('a fix waits for the next poll', { concurrency: 3 }, () => {
  async function assertWaitsThenStarts(t, letItGoOn) {
    for (let polls = 0; polls < 2; polls++) {
      await assert.rejects(t.poll());
      assert.equal(held(t).isToFix, true);
    }
    assert.deepEqual(t.needsYou(), []);
    letItGoOn();
    await t.untilRunning('engineer card');
    assert.equal(held(t).isToFix, false);
    assert.equal(isDraft(t), true);
  }

  test('while GitHub is down', async () => {
    const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
    await t.claim();
    const back = t.takeGithubDown();
    await assertWaitsThenStarts(t, back);
  });

  test("while GitHub cannot be reached for the draft, with the user's commit kept", async () => {
    const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
    const theirs = userPushes(t, { 'user.txt': 'theirs\n' });
    fails(t, 'pr ready', DOWN);
    await t.claim();
    await assert.rejects(t.poll(), { name: 'HostError' });
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper waits for GitHub/);
    await assertWaitsThenStarts(t, () => fails(t, 'pr ready', null));
    assert.ok(isInWorktree(t, theirs));
  });

  test("before it takes the user's commit, and does not take that for a clash", async () => {
    const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
    const theirs = userPushes(t, { 'user.txt': 'theirs\n' });
    fails(t, 'pr view', DOWN);
    await t.claim();
    await assertWaitsThenStarts(t, () => fails(t, 'pr view', null));
    assert.ok(isInWorktree(t, theirs));
  });

  test('while Kaneo is down, and STATUS then has the start once', async () => {
    const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
    await t.claim();
    const down = new KaneoError({ status: 503, code: undefined, message: 'Kaneo is down' });
    await assertWaitsThenStarts(t, refuseEdits(t, down));
    assert.equal(count(t.comment('STATUS'), 'a draft again'), 1);
  });

  test('when its pull request has just ended, which upkeep settles', async () => {
    const t = await brokenCardWithNoSessions();
    t.github.setState({ prs: t.github.state().prs.map((pr) => ({ ...pr, state: 'MERGED' })) });
    await t.claim();
    assert.equal(await t.poll(), 'working');
    assert.equal(isDraft(t), false);
    await t.build.letGo(t.ctx, 'its pull request was merged');
    assert.deepEqual(t.needsYou(), []);
    assert.deepEqual(rolesThatRan(t), []);
  });

  test('when its pull request was merged and its branch deleted, and the branch stays gone', async () => {
    const t = await brokenCardWithNoSessions();
    t.github.setState({ prs: t.github.state().prs.map((pr) => ({ ...pr, state: 'MERGED' })) });
    branchIsDeleted(t);
    await t.claim();
    assert.equal(await t.poll(), 'working');
    t.ctx.host.fetch();
    await t.build.letGo(t.ctx, 'its pull request was merged');
    assert.deepEqual(t.branches(), ['main', PULL_HEAD]);
    assert.doesNotMatch(t.comment('STATUS'), /only in temper's clone/);
  });
});

test('a fix says that it runs since its own start', async () => {
  const t = await brokenCardWithNoSessions();
  t.clock.ahead = 3_600_000;
  const claimedAt = t.o.now();
  await t.claim();
  assert.ok(Date.parse(t.build.current().startedAt) >= claimedAt);
});

test('a card that the user moves to Backlog while its fix waits for GitHub is left there, and still waits for a fix', async () => {
  const t = await brokenCardWithNoSessions();
  fails(t, 'pr view', DOWN);
  await t.claim();
  await assert.rejects(t.poll());
  await t.usersBoard.moveCard(t.task.id, 'Backlog');
  await t.finish();
  assert.equal(await t.column(), 'Backlog');
  assert.equal(held(t).isToFix, true);
  assert.deepEqual(t.needsYou(), []);
  assert.deepEqual(rolesThatRan(t), []);
});

test('without drafts STATUS says not to merge for as long as the fix runs', async () => {
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
  t.github.setState({ draftsUnavailable: true });
  await t.claim();
  await t.untilRunning('engineer card');
  await t.pollUntil(() => /the Engineer .*is at work/.test(t.comment('STATUS')), 'STATUS to name the Engineer');
  assert.match(t.comment('STATUS'), /\*\*Pull request:\*\* https:\/\/github\.com\/o\/r\/pull\/1 — don't merge yet/);
  assert.equal(isDraft(t), false);
});
