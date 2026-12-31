import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { tellWhoWaits, tellWhoWaitsNoMore } from '../lib/watch/building.ts';
import { cardSpeaker } from '../lib/watch/card-speaker.ts';
import { cardFile, loadCardState } from '../lib/watch/card-state.ts';
import { writeJson } from '../lib/watch/json-file.ts';
import { takeUpStoppedCards } from '../lib/watch/user-moves.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { prStore } from '../lib/prs.ts';
import { backup } from '../lib/team/backup.ts';
import { cardTicket } from '../lib/team/card-ticket.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { stopped, stoppedUntilBaseIsRight } from '../lib/team/core/decisions/stops.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { goesBackToTeam } from '../lib/team/core/ticket/story-changes.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import {
  markReadyToMerge, markToGoOn, placeOfFinished, takenComments, whatStarts, workAtEnd, workToGoOn,
} from '../lib/team/finished-cards.ts';
import { claimed, count, refuseEdits, WHY } from './helpers/build-checks.mjs';
import {
  bash, BRANCH, buildRig, cleanReview, closeBuildRigs, CODE, GATE, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, TEST,
} from './helpers/build-rig.mjs';
import { commitFiles, git } from './helpers/card-repo.mjs';
import { keepPullHeads } from './helpers/git-fixture.mjs';
import { assertReadyToLand, decides, fix, noteFileOf, session, sessionsBy } from './helpers/fix-sessions.mjs';
import { cardOnBranch } from './helpers/going-on.ts';
import { AT_LANDING, moved, moveOf } from './helpers/moved-pieces.ts';
import { goOnText } from './helpers/needs-you-choices.mjs';
import { planWith } from './helpers/follow-card.ts';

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

const PLAN = planWith([{ n: 1, name: 'One', model: 'Sonnet', reason: 'an ordinary change', files: [CODE, TEST], tests: [TEST], proof: `node --test ${TEST}`, criteria: ['C1', 'C2'] }]);
const EVENTS = TEAM.map((worker) => {
  const [role, task] = worker.split(' ');
  const handoff = { kind: 'done', role, task: task === 'card' ? task : Number(task), round: 1, sessionId: worker,
    summary: 'Did the job.', fields: {}, proof: [], findings: [], previous: [] };
  return { kind: 'round', handoff, startCommit: '', endCommit: '' };
});

// What temper holds of a card that its team has finished, and what is on GitHub and on the board, with no session run.
async function finishedWithNoSessions({ work, files, gate = GATE, isPushed = true } = {}) {
  const t = await buildRig({ card: { column: 'In Progress' }, work, files });
  const { o, m, ctx, task } = t;
  const card = await ctx.board.getCard(task.id);
  const names = cardNames(card);
  t.ctx.host.fetch();
  const worktree = makeWorktree(ctx, names);
  commitFiles(t.worktree, { [CODE]: 'export const done = 1;\n' }, 'feat: work');
  const prUrl = isPushed ? backup(ctx, card, worktree, prStore(o.paths.prs), o.secrets).run().prUrl : null;
  await cardTicket(o, ctx.board, card, newStory(o.now())).write({ prUrl });
  const onTeam = { ticket: names.ticket, slug: names.slug, base: 'main', criteria: ['C1', 'C2'], gates: [gate], designFiles: [CODE, TEST], projectDesign: null, said: [] };
  m.finishedCards.set(task.id, { onTeam, names, worktree, progress: { plan: PLAN, events: EVENTS }, isToFix: false,
    tipAtHandOver: { commit: worktree.tip() }, wasOnGithub: isPushed, isInstalled: true, installCommand: null });
  if (isPushed) noLongerDraft(t);
  return t;
}
async function brokenCardWithNoSessions({ failure, ...options } = {}) {
  const t = await finishedWithNoSessions(options);
  await breaks(t, failure);
  return t;
}

const held = (t) => t.m.finishedCards.get(t.task.id);
const assertHeldOnce = (t, wayOn = 'ready') =>
  assert.deepEqual([held(t), t.m.stoppedCards.get(t.task.id)?.wayOn], [undefined, wayOn], 'as a stopped card only');
async function breaks(t, failure = CI_FAILED) {
  const card = await t.ctx.board.getCard(t.task.id);
  assert.deepEqual(await cardSpeaker(t.o, t.m, t.ctx).sendToTeam(card, { kind: 'landing-failed', failure }),
    { isSent: true, whyNot: null });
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

describe('what sends a finished card back to the team', () => {
  const comment = (id) => ({ id, author: 'ana', text: `please change ${id}`, place: null });
  const [FIRST, SECOND, THIRD] = ['comment-1', 'line-2', 'review-3'].map(comment);
  const commented = (...comments) => ({ kind: 'commented', comments });
  const failed = (detail) => ({ kind: 'landing-failed', failure: { reason: 'land-failed', detail } });
  const finishedWith = (...events) => ({ progress: { plan: PLAN, events }, isToFix: false });
  const goesOnWith = (finished, work) => {
    markToGoOn(finished, work);
    assert.equal(finished.isToFix, true);
    return finished.progress.events;
  };

  test('is added to its events, and a failure takes the place of one that nobody worked on', () => {
    const READY = { kind: 'ready-to-merge' };
    assert.deepEqual(goesOnWith(finishedWith(READY), commented(FIRST, SECOND)), [READY, commented(FIRST, SECOND)]);
    assert.deepEqual(goesOnWith(finishedWith(READY, failed('one')), failed('two')), [READY, failed('two')]);
    assert.deepEqual(goesOnWith(finishedWith(commented(FIRST)), failed('two')), [commented(FIRST), failed('two')]);
  });

  test('has only the comments that are in no event yet', () => {
    const finished = finishedWith(commented(FIRST), failed('one'), commented(SECOND));
    assert.deepEqual(goesOnWith(finished, commented(FIRST, SECOND, THIRD)).slice(3), [commented(THIRD)]);
    assert.deepEqual(takenComments(finished.progress.events), ['comment-1', 'line-2', 'review-3']);
  });

  test('adds no event when all the comments are in the events, and the card goes to the team all the same', () => {
    const finished = finishedWith(commented(FIRST, SECOND));
    assert.deepEqual(goesOnWith(finished, commented(SECOND)), [commented(FIRST, SECOND)]);
    assert.deepEqual(workToGoOn(finished), commented(FIRST, SECOND));
  });

  test('is the last event, for as long as the card is on its way', () => {
    const finished = finishedWith(commented(FIRST));
    assert.equal(workToGoOn(finished), null);
    markToGoOn(finished, failed('one'));
    assert.deepEqual(workToGoOn(finished), failed('one'));
    finished.progress.events = [...finished.progress.events, { kind: 'retried' }];
    assert.equal(workToGoOn(finished), null);
  });

  test('is still what the card goes on with when the Architect first looks where the card is', () => {
    const LOOK = [{ kind: 'stopped', soFar: null }, { kind: 'place-unclear', what: 'its report is gone' }];
    const finished = finishedWith(commented(FIRST), ...LOOK);
    assert.deepEqual(goesOnWith(finished, commented(FIRST)), [commented(FIRST), ...LOOK]);
    assert.deepEqual(workToGoOn(finished), commented(FIRST));
  });

  describe('is kept in PROGRESS', () => {
    const linesOf = (finished) => placeOfFinished({ secrets: () => [] }, { ticket: 'KAN-1' },
      { ...finished, names: { branch: BRANCH }, tipAtHandOver: { commit: 'c'.repeat(40) } }).progress;
    const after = (key, lines) => lines.find((line) => line.startsWith(`${key}: `));

    test('with the next step, and the user merges a card that is ready', () => {
      for (const [events, next] of [
        [[...EVENTS, { kind: 'base-merged' }], 'next: temper takes .scratch/ out of the branch'],
        [[...EVENTS, { kind: 'ready-to-merge' }], 'next: you merge the pull request'],
        [[...EVENTS, { kind: 'ready-to-merge' }, commented(FIRST)], 'next: the Tech lead'],
      ]) {
        const lines = linesOf(finishedWith(...events));
        assert.deepEqual([after('now', lines), after('next', lines)], ['now: done at cccccccccccc, handed to landing', next]);
      }
    });

    test('once, for a failure that nobody worked on', () => {
      const finished = finishedWith(...EVENTS);
      for (const detail of ['one', 'two']) markToGoOn(finished, failed(detail));
      assert.deepEqual(linesOf(finished).filter((line) => line.includes('landing failed')), ['- temper: landing failed: "two"']);
    });

    test('and read back from there: a piece that came back is work, once, and one that was taken out is none', () => {
      const BACK = moveOf('KAN-3', 'back');
      const { progress } = cardOnBranch(AT_LANDING);
      const finished = { progress, isToFix: false };
      const eventsRead = () => readProgress(linesOf(finished)).events;
      assert.equal(workAtEnd(eventsRead()), null);
      for (let times = 0; times < 2; times += 1) markToGoOn(finished, BACK);
      assert.deepEqual(finished.progress.events.slice(progress.events.length), [BACK]);
      assert.deepEqual([workAtEnd(eventsRead()), workToGoOn(finished), whatStarts(finished)], [BACK, BACK, 'card']);
      finished.progress = moved(finished.progress, 'KAN-3', 'left-out');
      assert.deepEqual([eventsRead().at(-1), workAtEnd(eventsRead())], [moveOf('KAN-3', 'left-out'), null]);
    });
  });

  test('is said on the card, with what the team does about it', () => {
    const next = { kind: 'land' };
    for (const [work, now] of [
      [moveOf('KAN-3', 'back'), 'you brought KAN-3 back, and temper builds it with this card'],
      [commented(FIRST), 'there are new comments on the pull request, and the team will read them'],
      [failed('one'), 'the gates failed, and temper will fix it'],
    ]) assert.equal(goesBackToTeam(work, next).now, now);
  });

  test('keeps the card from being ready to merge while its comments are unread', () => {
    const finished = finishedWith(...EVENTS);
    markToGoOn(finished, commented(FIRST));
    markReadyToMerge(finished);
    assert.deepEqual([finished.progress.events, finished.isToFix], [[...EVENTS, commented(FIRST)], false]);
  });
});

test('a card that is on its way to its fix says so again, with its next step, once Claude can be used again', async () => {
  const t = await brokenCardWithNoSessions();
  const status = () => /\*\*Now:\*\* .*/.exec(t.comment('STATUS'))[0];
  const before = status();
  assert.match(before, /CI failed on the pull request, and temper will fix it\. \*\*Next:\*\* the Engineer/);
  t.ctx.cards = await t.ctx.board.listCards();
  t.m.claudeHold = { cardId: 'another', projectId: t.ctx.projectId, ticket: 'KAN-9', why: 'login' };
  await tellWhoWaits(t.o, t.m, t.ctx);
  assert.match(status(), /once Claude can be used again: see KAN-9/);
  t.m.claudeHold = null;
  await tellWhoWaitsNoMore(t.o, t.m, t.ctx);
  assert.equal(status(), before);
});

test('landing knows whether temper still holds the card', async () => {
  const t = await brokenCardWithNoSessions();
  const card = await t.ctx.board.getCard(t.task.id);
  const isHeld = () => cardSpeaker(t.o, t.m, t.ctx).isHeld(card);
  assert.equal(isHeld(), true);
  await cardSpeaker(t.o, t.m, t.ctx).block(card, stopped('The gates failed.', BRANCH));
  assert.equal(isHeld(), true, 'also when it stopped at landing');
  t.m.finishedCards.clear();
  assert.equal(isHeld(), true, 'after a restart Ready brings it on too');
  rmSync(t.storyFile);
  assert.equal(isHeld(), false, 'a card that the team never built');
});

describe('a card whose landing stopped as main was red', { concurrency: 3 }, () => {
  const QA_AND_CHECK = ['qa card', 'check card'];

  async function stoppedAtLanding(options) {
    const t = await finishedWithNoSessions(options);
    const card = await t.ctx.board.getCard(t.task.id);
    await cardSpeaker(t.o, t.m, t.ctx).block(card, stoppedUntilBaseIsRight('The gates are red on main.', BRANCH, 'main'));
    return t;
  }
  async function goesOn(t) {
    await t.usersBoard.moveCard(t.task.id, 'In Progress');
    assert.notEqual(await t.claim(), null);
  }
  async function assertLands(t, stops = 1) {
    await t.finish();
    assert.equal(t.needsYou().length, stops);
    assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
  }

  test('merges the main that was put right and lands, with no role', async () => {
    const t = await stoppedAtLanding();
    const newest = t.pushFiles({ 'fixed.txt': 'right\n' });
    await goesOn(t);
    await assertLands(t);
    assert.ok(isInWorktree(t, newest));
    assert.deepEqual(rolesThatRan(t), []);
  });

  test('goes to the Engineer when main conflicts then', async () => {
    const t = await stoppedAtLanding({ work: { 'engineer card': [HANG] } });
    t.pushFiles({ [CODE]: 'something else\n' });
    await goesOn(t);
    await t.untilRunning('engineer card');
    assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), new RegExp(`\\nfiles:\\n- ${CODE}`));
  });

  test('has the code that the user pushed meanwhile tested and checked before it lands', async () => {
    const t = await stoppedAtLanding();
    const theirs = userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    await goesOn(t);
    await assertLands(t);
    assert.ok(isInWorktree(t, theirs));
    assert.deepEqual(rolesThatRan(t), QA_AND_CHECK);
  });

  test("has the user's code tested and checked also when the first start was refused after temper took it", async () => {
    const t = await stoppedAtLanding();
    userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    fails(t, 'pr ready', UNKNOWN_REFUSAL);
    await goesOn(t);
    await t.finish();
    assert.match(t.needsYou()[1], /temper could not go on with the card/);
    fails(t, 'pr ready', null);
    await goesOn(t);
    await assertLands(t, 2);
    assert.deepEqual(rolesThatRan(t), QA_AND_CHECK);
  });

  test('goes on when it stopped before anything was pushed, as nobody deleted a branch', async () => {
    const t = await stoppedAtLanding({ isPushed: false });
    assert.deepEqual(t.branches(), ['main']);
    await goesOn(t);
    await assertLands(t);
    assert.deepEqual(rolesThatRan(t), []);
  });

  test('does not go on when its branch was deleted, though it was first pushed at the landing', async () => {
    const t = await stoppedAtLanding();
    held(t).wasOnGithub = false;
    branchIsDeleted(t);
    await goesOn(t);
    await t.finish();
    assert.match(t.needsYou()[1], /The branch \S+ is no longer on GitHub/);
  });

  test('is taken up from Ready, with a new budget in the same poll', async () => {
    const t = await stoppedAtLanding();
    writeJson(cardFile(t.o, 'KAN-1'), { ...loadCardState(t.o, t.task), costUsd: 9, blocked: true });
    await t.usersBoard.moveCard(t.task.id, 'Ready');
    t.ctx.cards = await t.ctx.board.listCards();
    await takeUpStoppedCards(t.o, t.m, t.ctx);
    assert.match(t.comments().at(-1), /Moved to In Progress\n\nGoing on where it stopped$/);
    assert.notEqual(await t.claim(), null);
    assert.equal(loadCardState(t.o, await t.ctx.board.getCard(t.task.id)).costUsd, 0);
  });

  test('stays where the user moves it while temper claims it, and is still held', async () => {
    const t = await stoppedAtLanding();
    await t.usersBoard.moveCard(t.task.id, 'In Progress');
    const { columnOf } = t.ctx.board;
    t.ctx.board.columnOf = async (id) => {
      await t.usersBoard.moveCard(id, 'Backlog');
      return columnOf(id);
    };
    assert.equal(await t.claim(), null);
    assert.equal(await t.column(), 'Backlog');
    assert.equal(t.needsYou().length, 1);
    assert.notEqual(held(t), undefined);
  });
});

test('code that the user pushed before CI failed is tested and checked, though there was nothing to fix', async () => {
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [NOTHING_TO_FIX] } });
  userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
  await t.claim();
  await assertReadyToLand(t);
  assert.deepEqual(rolesThatRan(t), ['engineer card', 'qa card', 'check card']);
});

test('a fix that the user stopped by moving the card goes on from Ready, in the same round', async () => {
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [[HANG], [HANG]] } });
  await t.claim();
  await t.untilRunning('engineer card');
  await t.usersBoard.moveCard(t.task.id, 'Backlog');
  await t.finish();
  assertHeldOnce(t, 'user-moved');
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
  await t.pollUntil(() => rolesThatRan(t).length === 2, 'the Engineer to go on');
  assert.deepEqual(rolesThatRan(t), ['engineer card', 'engineer card']);
  assert.deepEqual(t.needsYou(), []);
});

test('a fix that could not start goes on once that is put right', async () => {
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
  t.writeInWorktree({ 'lib/left.ts': 'left over' });
  await t.claim();
  await assertNeverStarted(t, /temper did not start the fix/);
  rmSync(join(t.worktree, 'lib', 'left.ts'));
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  await t.claim();
  await t.untilRunning('engineer card');
  assert.equal(isDraft(t), true);
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /checks:\n- CI \/ test/);
});

const PUT_IT_RIGHT = goOnText('temper');
const RESTORE_FIRST = goOnText('temper', [`Restore the branch ${BRANCH} on GitHub, with the button on its pull request`]);
const KEEP_BOTH_FIRST = "**A (recommended): Keep everybody's commits, and go on**\n1. On the watcher's machine, as the watcher's user,";

async function assertNeverStarted(t, reason, whatToDo = PUT_IT_RIGHT) {
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.equal(t.needsYou().length, 1);
  assert.match(t.needsYou()[0], reason);
  assert.ok(t.needsYou()[0].includes(whatToDo), t.needsYou()[0]);
  assertHeldOnce(t);
  assert.deepEqual(rolesThatRan(t), []);
}

describe('a finished pull request with red CI', { concurrency: 3 }, () => {
  test('is a draft again, and is fixed, reviewed, tested and checked before it lands', async () => {
    const t = await brokenCard({ work: { 'engineer card': fix(2) } });
    assert.notEqual(await t.claim(), null);
    await t.poll();
    assert.equal(isDraft(t), true);
    assert.equal(held(t), undefined);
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
    await assertNeverStarted(t, /each have commits that the other lacks[^]*\n2\. Run `[^\n]* pull --no-rebase/, KEEP_BOTH_FIRST);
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

  test('as the watcher stops first, and Ready brings the fix on', async () => {
    const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
    await t.claim();
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assertHeldOnce(t);
    await t.usersBoard.moveCard(t.task.id, 'In Progress');
    assert.notEqual(await t.claim(), null);
    await t.untilRunning('engineer card');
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
    assert.equal(held(t), undefined);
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

test('a card that the user moves to Backlog while its fix waits for GitHub is left there, and the fix starts later', async () => {
  const t = await brokenCardWithNoSessions({ work: { 'engineer card': [HANG] } });
  fails(t, 'pr view', DOWN);
  await t.claim();
  await assert.rejects(t.poll());
  await t.usersBoard.moveCard(t.task.id, 'Backlog');
  await t.finish();
  assert.equal(await t.column(), 'Backlog');
  assertHeldOnce(t, 'user-moved');
  assert.deepEqual(rolesThatRan(t), []);
  fails(t, 'pr view', null);
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
  await t.untilRunning('engineer card');
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /checks:\n- CI \/ test/);
  assert.deepEqual(t.needsYou(), []);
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
