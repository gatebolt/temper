import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { replyAfterBlock, replyAfterMove, replyAfterRole } from '../lib/team/pull-request-replies.ts';
import { memoOf } from '../lib/watch/options.ts';
import { bash, BRANCH, CODE, COST, FAILS, HANG, report, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { answers, asks, asksUser, decides, edit, fix, session } from './helpers/fix-sessions.mjs';
import {
  answersComments, commentedCard, comments, failsAt, idsOn, makesChange, momentsOn, NOTHING_TO_CHANGE, ONE_CHANGE, POSTING, READING,
  repliesOn, TECH_LEAD_HANGS,
} from './helpers/pr-conversation.mjs';
import { gate } from './helpers/role-rig.mjs';
import { now, pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, git } from './helpers/watch-setup.mjs';

const BUTTON = 'The button should say "Download"';
const CHANGE = 'change — the button says "Download"';
const CHANGED_REPORT = 6;
const NO_CHANGE = 'no change — the design asks for it';
const LINK_TOO_EARLY = /\*\*Pull request:\*\* https:\/\/github\.com\/o\/app\/pull\/1 — don't merge yet/;
const TEAM_IS_DONE = '🔧 temper: the team is done. Ready to merge.';
const [CHANGED, FIXED] = ['changed-9c4d7b3', 'changed-7a3c9e2'];

const polls = async (poll, times) => { for (let i = 0; i < times; i += 1) await poll(); };
const recordOf = (t) => prStore(join(t.state, 'prs.json')).get(t.tasks.s.id);
const heldOf = (t) => memoOf(t.opts).finishedCards.get(t.tasks.s.id);
const waitingOf = (t) => memoOf(t.opts).prReplies.get(t.tasks.s.id) ?? [];
const timesRun = (t, role) => rolesThatRan(t).filter((ran) => ran === role).length;
const newKinds = (t) => heldOf(t).progress.events.slice(7).map(({ kind }) => kind);
const isInReview = (t) => () => heldOf(t) !== undefined && recordOf(t).phase === 'review';
const isBlocked = (t, times = 1) => () => t.needsYou('s').length === times && memoOf(t.opts).build === null;
const setScript = (t, work) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
const hasReply = (t, moment, times = 1) => () => momentsOn(t).filter((said) => said === moment).length === times;

function pushToMain(t, files) {
  const { seed } = t.repos['o/app'];
  commitFiles(seed, files);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
}

async function commented(work, options) {
  const held = await commentedCard({ work, ...options });
  comments(held.t, 1, BUTTON);
  return held;
}
// Until the round of the first comment is over and the pull request waits in review, with nothing posted since `read`.
async function backInReview(work = NOTHING_TO_CHANGE) {
  const held = await commented(work);
  await held.pollUntil(() => timesRun(held.t, 'tech-lead card') === 1, 'the Tech lead to start');
  await held.pollUntil(isInReview(held.t), 'the pull request to be in review again');
  assert.deepEqual(momentsOn(held.t), ['read']);
  return held;
}

const FINDING = 'it is wrong';
const BLOCKS = session(report());
const STILL_OPEN = session(report(1, ['verdict: clean', 'verdict: blocking'], ['- R1 fixed', `- R1 still — ${FINDING}`],
  ['findings:', `findings:\n- blocking: R1 ${CODE}:1 ${FINDING}`]));

describe('the pull request says', () => {
  test('what the Tech lead decided, each change with its commit, and that it is ready, in that order', async () => {
    const { t, pollUntil } = await commented({
      ...ONE_CHANGE, 'engineer card': [makesChange(2), fix(3)], 'reviewer card': [BLOCKS, session(report(1))],
    });
    await pollUntil(hasReply(t, 'ready'), 'the last reply');
    assert.deepEqual(momentsOn(t), ['read', CHANGED, FIXED, 'ready']);
    assert.deepEqual(idsOn(t), Array(4).fill(['comment-1']));
    assert.deepEqual(waitingOf(t), []);
  });

  test('that the team stopped, after what the Tech lead decided', async () => {
    const { t, pollUntil } = await commented({ ...ONE_CHANGE, 'engineer card': [FAILS] });
    await pollUntil(hasReply(t, 'stopped'), 'the stop reply');
    assert.deepEqual(momentsOn(t), ['read', 'stopped']);
    assert.match(repliesOn(t)[1], /^🔧 temper: the team has stopped: The Engineer .*What is needed, on the card KAN-1: put right what its NEEDS YOU names, then move it to Ready\. Don't merge yet\./);
  });

  test('that the card has reached its cost limit, and only the card says the amounts', async () => {
    const { t, pollUntil } = await commented(ONE_CHANGE);
    t.opts.limits = { ...t.opts.limits, cardCostLimitUsd: COST };
    await pollUntil(hasReply(t, 'stopped'), 'the stop reply');
    assert.match(repliesOn(t)[1], /^🔧 temper: the team has stopped: The card has reached its cost limit: see the card\. /);
    assert.doesNotMatch(repliesOn(t)[1], /\$/);
    assert.match(t.needsYou('s')[0], /The card has reached its cost limit:\n```text\ncost \$0\.25 of \$0\.25\n```/);
  });

  test('that the team is done, when only red CI was fixed after a comment that needs no change', async () => {
    const { t, poll, pollUntil } = await backInReview({
      ...NOTHING_TO_CHANGE, 'engineer card': fix(3), 'reviewer card': ONE_CHANGE['reviewer card'],
    });
    setPullRequest(t, { checks: ['fail'] });
    await poll();
    assert.deepEqual([momentsOn(t), waitingOf(t)], [['read'], []]);
    await pollUntil(() => timesRun(t, 'engineer card') === 1, 'the Engineer to fix it');
    setPullRequest(t, { checks: ['pass'] });
    await pollUntil(hasReply(t, 'ready'), 'the last reply');
    assert.deepEqual(momentsOn(t), ['read', 'ready']);
    assert.ok(repliesOn(t)[1].startsWith(TEAM_IS_DONE), repliesOn(t)[1]);
  });

  test('nothing about a decision after two failed fixes, and the card goes on', async () => {
    const { t, pollUntil } = await commented({
      ...ONE_CHANGE, 'tech-lead card': [answersComments(CHANGE), decides('Quote every field.')],
      'engineer card': [makesChange(2), fix(3), [HANG]], 'reviewer card': [BLOCKS, STILL_OPEN],
    });
    await pollUntil(() => timesRun(t, 'engineer card') === 3, 'the fix after the decision');
    assert.equal(timesRun(t, 'tech-lead card'), 2);
    assert.deepEqual(momentsOn(t), ['read', CHANGED, FIXED]);
    assert.deepEqual([waitingOf(t), t.needsYou('s')], [[], []]);
  });

  test("nothing about the Tech lead's answer to the Engineer's question", async () => {
    const { t, pollUntil } = await commented({
      'tech-lead card': [answersComments(CHANGE), session(answers('tech-lead'))],
      'engineer card': [session(asks('engineer', 'tech-lead')), [HANG]],
    });
    await pollUntil(() => timesRun(t, 'engineer card') === 2, 'the Engineer to go on');
    assert.equal(timesRun(t, 'tech-lead card'), 2);
    assert.deepEqual([momentsOn(t), waitingOf(t)], [['read'], []]);
  });

  test('that it is ready once, also when main is merged in again later', async () => {
    const { t, poll, pollUntil } = await backInReview();
    await pollUntil(hasReply(t, 'ready'), 'the last reply');
    pushToMain(t, { 'other.txt': 'main\n' });
    await poll();
    assert.equal(recordOf(t).phase, 'ci');
    await polls(poll, 4);
    assert.equal(recordOf(t).phase, 'review');
    assert.deepEqual(momentsOn(t), ['read', 'ready']);
  });

  test('not to merge yet, as STATUS does, in a repo without drafts', async () => {
    const { t, pollUntil } = await commentedCard({ work: { ...ONE_CHANGE, 'engineer card': [HANG] } });
    t.setGh({ draftsUnavailable: true });
    comments(t, 1, BUTTON);
    await pollUntil(() => now(t) === 'the Tech lead is at work', 'the Tech lead to be announced');
    assert.match(t.comment('s', 'STATUS'), LINK_TOO_EARLY);
    await pollUntil(() => /^the Engineer .*is at work$/.test(now(t)) && momentsOn(t).length === 1, 'the Engineer to work');
    assert.equal(pullRequests(t)[0].draft, false);
    assert.match(repliesOn(t)[0], /\n\nDon't merge yet\.\n/);
    assert.match(t.comment('s', 'STATUS'), LINK_TOO_EARLY);
  });
});

describe('while GitHub is down, the build goes on', () => {
  for (const [who, work, hasGoneOn, moments] of [
    ['the Tech lead has reported', { ...ONE_CHANGE, 'engineer card': [HANG] }, (t) => timesRun(t, 'engineer card') === 1, ['read']],
    ['the Engineer has reported', { ...ONE_CHANGE, 'reviewer card': [HANG] }, (t) => timesRun(t, 'reviewer card') === 1,
      ['read', CHANGED]],
    ['the team has stopped', { ...ONE_CHANGE, 'engineer card': [FAILS] }, (t) => isBlocked(t)(), ['read', 'stopped']],
  ]) {
    test(`and once it is back the replies come in order: ${who}`, async () => {
      const { t, poll, pollUntil } = await commented(work);
      await pollUntil(() => timesRun(t, 'tech-lead card') === 1, 'the Tech lead to start');
      failsAt(t, READING, POSTING);
      await pollUntil(() => hasGoneOn(t), 'the build to go on');
      await poll();
      assert.deepEqual(momentsOn(t), []);
      assert.equal(waitingOf(t).length, moments.length);
      assert.equal(t.events().split('\n').filter((line) => line.includes('are not posted yet')).length, 1, 'it is noted once');
      failsAt(t);
      await polls(poll, 2);
      assert.deepEqual(momentsOn(t), moments);
    });
  }

  test('and all the replies come in order when posts fail from the first one until the checks are green', async () => {
    const { t, poll, pollUntil } = await commented(ONE_CHANGE);
    failsAt(t, POSTING);
    await pollUntil(() => timesRun(t, 'check card') === 1, 'the Check');
    await pollUntil(isInReview(t), 'the pull request to be in review again');
    await poll();
    assert.deepEqual(momentsOn(t), []);
    failsAt(t);
    await polls(poll, 2);
    assert.deepEqual(momentsOn(t), ['read', CHANGED, 'ready']);
  });

  test('and a reply that GitHub has, though its answer was lost, is there once', async () => {
    const { t, poll, pollUntil } = await commented({ ...ONE_CHANGE, 'engineer card': [HANG] });
    t.setGh({ postAnswerLost: true });
    await pollUntil(hasReply(t, 'read'), 'the reply');
    assert.equal(waitingOf(t).length, 1);
    await polls(poll, 3);
    assert.deepEqual([momentsOn(t), waitingOf(t)], [['read'], []]);
  });

  test('and a pull request that is merged meanwhile gets nothing any more', async () => {
    const { t, poll, pollUntil } = await commented({ ...ONE_CHANGE, 'engineer card': [HANG] });
    failsAt(t, POSTING);
    await pollUntil(() => waitingOf(t).length === 1, 'a reply that waits');
    failsAt(t);
    setPullRequest(t, { state: 'MERGED' });
    await polls(poll, 2);
    assert.deepEqual([t.columnNow('s'), momentsOn(t), memoOf(t.opts).prReplies.size], ['Done', [], 0]);
  });
});

describe('"Ready to merge"', () => {
  test('comes once when GitHub fails for the comments only at the poll after the checks are green', async () => {
    const { t, poll } = await backInReview();
    failsAt(t, READING);
    await poll();
    assert.deepEqual(momentsOn(t), ['read']);
    failsAt(t);
    await polls(poll, 4);
    assert.deepEqual(momentsOn(t), ['read', 'ready']);
    assert.equal(newKinds(t).filter((kind) => kind === 'ready-to-merge').length, 1);
  });

  test('is not said when its post fails and a new comment comes, until the next round is done: then it names both', async () => {
    const { t, poll, pollUntil } = await backInReview({
      'tech-lead card': [answersComments(NO_CHANGE), [HANG]],
    });
    failsAt(t, POSTING);
    await poll();
    assert.equal(waitingOf(t).length, 1);
    comments(t, 2, 'Why not JSON?');
    await poll();
    failsAt(t);
    await pollUntil(() => timesRun(t, 'tech-lead card') === 2, 'the second round');
    await polls(poll, 2);
    assert.deepEqual([momentsOn(t), waitingOf(t)], [['read'], []]);
    setScript(t, { 'tech-lead card': answersComments(NO_CHANGE) });
    await t.move('s', 'Backlog');
    await pollUntil(() => memoOf(t.opts).build === null, 'the Tech lead to stop');
    await t.move('s', 'Ready');
    await pollUntil(hasReply(t, 'ready'), 'the last reply');
    assert.deepEqual(momentsOn(t), ['read', 'stopped', 'read', 'ready']);
    assert.deepEqual(idsOn(t).at(-1), ['comment-1', 'comment-2']);
  });

  test('is said once, after the checks are green again, when its post fails and main is merged in', async () => {
    const { t, poll } = await backInReview();
    failsAt(t, POSTING);
    await poll();
    assert.equal(waitingOf(t).length, 1);
    pushToMain(t, { 'other.txt': 'main\n' });
    setPullRequest(t, { checks: ['pending'] });
    failsAt(t);
    await polls(poll, 3);
    assert.deepEqual([recordOf(t).phase, momentsOn(t)], ['ci', ['read']]);
    setPullRequest(t, { checks: ['pass'] });
    await polls(poll, 4);
    assert.deepEqual(momentsOn(t), ['read', 'ready']);
  });
});

test('a reply that waits is posted all the same when upkeep throws', async () => {
  const { t, poll, pollUntil } = await commented({ ...ONE_CHANGE, 'engineer card': [HANG] });
  failsAt(t, POSTING);
  await pollUntil(() => waitingOf(t).length === 1, 'a reply that waits');
  failsAt(t, 'pr view');
  await poll();
  assert.match(t.events(), /upkeep of \S+ failed/);
  assert.deepEqual(momentsOn(t), ['read']);
});

test('nothing is posted while the card is in Done, and what waited is posted once it is out of Done again', async () => {
  const { t, poll, pollUntil } = await commented({ ...ONE_CHANGE, 'engineer card': [HANG] });
  failsAt(t, POSTING);
  await pollUntil(() => waitingOf(t).length === 1, 'a reply that waits');
  await t.move('s', 'Done');
  failsAt(t);
  await polls(poll, 3);
  assert.deepEqual([momentsOn(t), waitingOf(t).length], [[], 1]);
  await t.move('s', 'Backlog');
  await poll();
  assert.deepEqual([momentsOn(t), waitingOf(t)], [['read'], []]);
});

describe('a team that stops', () => {
  test('twice in one round says so twice', async () => {
    const { t, poll, pollUntil } = await commented({ 'tech-lead card': [[FAILS], [FAILS]] });
    await pollUntil(isBlocked(t), 'the first stop');
    await t.move('s', 'Ready');
    await pollUntil(isBlocked(t, 2), 'the second stop');
    await poll();
    assert.deepEqual(momentsOn(t), ['stopped', 'stopped']);
  });

  const COMMENT = { id: 'comment-1', author: 'ana', text: BUTTON, place: null };
  const readBy = (at) => ({ kind: 'round', startCommit: '', endCommit: '', handoff: { kind: 'done', role: 'tech-lead', task: 'card',
    round: at, sessionId: 's', summary: 'Read them.', fields: { comments: [`P1 — ${NO_CHANGE}`] }, proof: [], findings: [], previous: [] } });
  // As its round is over, and the pull request waits for its checks.
  async function roundIsOver(options) {
    const held = await commentedCard(options);
    const { progress } = heldOf(held.t);
    heldOf(held.t).progress = { ...progress, events: [...progress.events, { kind: 'commented', comments: [COMMENT] }, readBy(2)] };
    return held;
  }

  test('in upkeep, as CI is red on main too, says so each time', async () => {
    const { t, poll } = await roundIsOver({ phase: 'ci' });
    const main = git(['--git-dir', t.repos['o/app'].remote, 'rev-parse', 'main']);
    t.setGh({ commits: { [main]: { checks: ['fail'] } } });
    setPullRequest(t, { checks: ['fail'] });
    await poll();
    await t.move('s', 'In Progress');
    await polls(poll, 2);
    assert.equal(t.needsYou('s').length, 2);
    assert.deepEqual(momentsOn(t), ['stopped', 'stopped']);
    assert.match(repliesOn(t)[0], /: The check CI 1 failed on the pull request .*, and it fails on main too, so temper starts no fix\. See the card\. What is needed/);
    assert.doesNotMatch(repliesOn(t)[0], /comment above/);
  });

  test('as the user moves the card to Done while it lands says nothing', async () => {
    const { t, poll } = await roundIsOver({ card: { column: 'Done', labels: ['ready-to-land'] }, phase: 'building' });
    await poll();
    assert.equal(now(t), 'temper has stopped, as the card was moved to Done');
    await t.move('s', 'Backlog');
    await polls(poll, 2);
    assert.deepEqual([momentsOn(t), waitingOf(t)], [[], []]);
  });

  for (const column of ['Backlog', 'Blocked']) {
    test(`as the user moves the card to ${column} names that column`, async () => {
      const { t, poll, pollUntil } = await commented(TECH_LEAD_HANGS);
      await pollUntil(() => timesRun(t, 'tech-lead card') === 1, 'the Tech lead to start');
      await t.move('s', column);
      await pollUntil(() => memoOf(t.opts).build === null, 'the Tech lead to stop');
      await poll();
      assert.deepEqual(momentsOn(t), ['stopped']);
      assert.ok(repliesOn(t)[0].startsWith(`🔧 temper: the team has stopped: the card was moved to ${column}. `
        + "What is needed, on the card KAN-1: move it to Ready, and the team goes on. Don't merge yet.\n"), repliesOn(t)[0]);
    });
  }

  for (const column of ['Ready', 'Done']) {
    test(`as the user moves the card to ${column} says nothing`, async () => {
      const { t, poll, pollUntil } = await commented(TECH_LEAD_HANGS);
      await pollUntil(() => timesRun(t, 'tech-lead card') === 1, 'the Tech lead to start');
      await t.move('s', column);
      await pollUntil(() => memoOf(t.opts).stoppedCards.size === 1, 'the Tech lead to stop');
      assert.deepEqual(waitingOf(t), []);
      if (column === 'Done') await t.move('s', 'Backlog');
      await poll();
      assert.deepEqual(momentsOn(t), []);
    });
  }

  test('a stuck role gives neither its command nor a path', async () => {
    const command = 'git -C /home/temper/clones/app commit -m x';
    const { t, poll, pollUntil } = await commented({ ...ONE_CHANGE, 'engineer card': session(bash(command), report(CHANGED_REPORT,
      edit('engineer', /(?<=\n)commit: [^]*(?=\ndone\n$)/, `command: ${command}\nstuck: cannot change to /home/temper/clones/app`, CHANGED_REPORT))) });
    await pollUntil(isBlocked(t), 'the team to stop');
    await poll();
    assert.match(t.needsYou('s')[0], /command: git -C \/home\/temper/);
    assert.deepEqual(momentsOn(t), ['read', 'stopped']);
    const stop = repliesOn(t)[1];
    assert.ok(stop.startsWith('🔧 temper: the team has stopped: The Engineer (the whole card, round 1) got stuck. '
      + 'This is the command that failed, and its error: see the card. What is needed, '), stop);
    assert.doesNotMatch(stop, /git -C|\/home/);
  });

  test('with a question shows it whole, with its options and how to answer, and without a folder or a secret', async () => {
    const options = 'A: a comma (recommended), B: what `/tmp/kan-1/separator.txt` says';
    const { t, poll, pollUntil } = await commented({ ...ONE_CHANGE,
      'engineer card': session(asksUser('engineer', `Which separator does ${CODE} write for ${BOT_PASSWORD}? ${options}`)) });
    await pollUntil(isBlocked(t), 'the team to stop');
    await poll();
    assert.match(t.needsYou('s')[0], /what `\/tmp\/kan-1\/separator\.txt` says/);
    assert.deepEqual(momentsOn(t), ['read', 'stopped']);
    const stop = repliesOn(t)[1];
    assert.ok(stop.startsWith(`🔧 temper: the team has stopped: The Engineer asks you:

- Which separator does ${CODE} write for \\*\\*\\*? A: a comma (recommended), B: what \\<a folder on temper's machine> says

What is needed, on the card KAN-1: a comment there that starts with "Answer:", as its NEEDS YOU says. Don't merge yet.
`), stop);
  });

  for (const [what, breakIt, says] of [
    ['files are left in the worktree', (t) => writeFileSync(join(heldOf(t).worktree.path, 'left.txt'), 'left over'),
      'temper did not start the change. These files '],
    ['GitHub refuses the draft', (t) => t.setGh({ fail: { 'pr ready': 'GraphQL: Pull request cannot be converted' } }),
      'temper could not start the change: see the card. '],
  ]) {
    test(`before it starts on a comment says that the change did not start: ${what}`, async () => {
      const { t, poll, pollUntil } = await commentedCard();
      breakIt(t);
      comments(t, 1, BUTTON);
      await pollUntil(isBlocked(t), 'the team to stop');
      await poll();
      const [stop] = repliesOn(t);
      assert.ok(stop.startsWith(`🔧 temper: the team has stopped: ${says}`), stop);
    });
  }

  test('a role whose history the card refuses gives no path of its log', async () => {
    const { t, poll, pollUntil } = await commented(NOTHING_TO_CHANGE);
    const send = t.fetch;
    t.fetch = async (url, request) => {
      const isRefused = request?.body?.includes?.('**STATUS**') && request.body.includes('The Tech lead: ');
      return isRefused ? new Response(JSON.stringify({ message: 'too large' }), { status: 413 }) : send(url, request);
    };
    await pollUntil(isBlocked(t), 'the team to stop');
    await poll();
    assert.match(t.needsYou('s')[0], /on the card:\n```text\n.*too large.*\nits log is kept at \/.*\n```/);
    assert.deepEqual(momentsOn(t), ['read', 'stopped']);
    const stop = repliesOn(t)[1];
    assert.ok(stop.includes('temper could not put all of the history of the Tech lead on the card: see the card. What is needed, '), stop);
    assert.doesNotMatch(stop, /its log|\/cards\//);
  });

  test("as others have pushed gives neither the worktree's path nor a git command", async () => {
    const { t, poll, pollUntil } = await commentedCard();
    const { closed, open } = gate(t);
    setScript(t, { 'tech-lead card': [closed, ...answersComments(CHANGE)] });
    comments(t, 1, BUTTON);
    await pollUntil(() => timesRun(t, 'tech-lead card') === 1, 'the Tech lead to start');
    const { remote, seed } = t.repos['o/app'];
    commitFiles(seed, { 'other.txt': 'x' });
    git(['-C', seed, 'push', '-q', 'origin', 'HEAD:refs/heads/other']);
    git(['--git-dir', remote, 'update-ref', `refs/heads/${BRANCH}`, 'refs/heads/other']);
    open();
    await pollUntil(isBlocked(t), 'the team to stop');
    await poll();
    assert.match(t.needsYou('s')[0], /worktrees\/kan-1-export-csv/);
    assert.match(t.needsYou('s')[0], /pull --no-rebase/);
    const stop = repliesOn(t).at(-1);
    assert.match(stop, /the team has stopped: .*What is needed, on the card KAN-1: put right what its NEEDS YOU names/);
    assert.doesNotMatch(stop, /worktrees|--no-rebase|git -C/);
  });
});

test('a secret in a comment, a summary and an answer is not on the pull request', async () => {
  const { t, pollUntil } = await commentedCard({ work: {
    ...ONE_CHANGE, 'tech-lead card': answersComments(`change — use ${BOT_PASSWORD}`),
    'engineer card': makesChange(2, ['The button now says "Download"', `It is ${BOT_PASSWORD}`]), 'reviewer card': [HANG],
  } });
  comments(t, 1, `Use ${BOT_PASSWORD}`);
  await pollUntil(hasReply(t, CHANGED), 'the change');
  const [read, changed] = repliesOn(t);
  assert.match(read, /^> Use \\\*\\\*\\\*\n\n🔧 temper: Tech lead: use \\\*\\\*\\\*\./);
  assert.match(changed, /Engineer: It is \\\*\\\*\\\*, with a test/);
  assert.ok(!repliesOn(t).join('').includes(BOT_PASSWORD));
});

describe('which reply is owed', () => {
  const SECRET = 'hunter-2-secret';
  const COMMENT = { id: 'comment-1', author: 'ana', text: `not ${SECRET}`, place: null };
  const COMMENTED = { kind: 'commented', comments: [COMMENT] };
  const round = (role, fields, summary = 'Did it.') => ({ kind: 'round', startCommit: '', endCommit: '',
    handoff: { kind: 'done', role, task: 'card', round: 2, sessionId: 's', summary, fields, proof: [], findings: [], previous: [] } });
  const READ = round('tech-lead', { comments: ['P1 — change — it becomes blue'] });
  function onCard(secrets = [SECRET]) {
    const m = { prReplies: new Map() };
    const on = { o: { home: '/home/temper', secrets: () => secrets, now: () => 1_766_750_400_000 }, m, card: { id: 'c1', ticket: 'KAN-1' } };
    return { on, waiting: () => m.prReplies.get('c1') ?? [] };
  }
  const needs = (wayOn, happened = 'QA failed.') => ({ wayOn, happened, choices: [{ want: 'Push', steps: ['run git -C /home/temper/worktree push'], then: 'done' }] });

  for (const [wayOn, needed] of [
    ['answer', 'a comment there that starts with "Answer:", as its NEEDS YOU says'],
    ['ready', 'put right what its NEEDS YOU names, then move it to Ready'],
    ['none', 'its NEEDS YOU says what you can do'],
  ]) {
    test(`a stop whose way on is ${wayOn} says in fixed words what is needed`, () => {
      const { on, waiting } = onCard();
      replyAfterBlock(on, [COMMENTED], needs(wayOn));
      assert.deepEqual(waiting().map(({ text }) => text), [
        `🔧 temper: the team has stopped: QA failed. What is needed, on the card KAN-1: ${needed}. Don't merge yet.\n\n`
          + '<!-- temper:pr-reply stopped-1766750400000 comment-1 -->']);
    });
  }

  test('a stop gives what happened on one line, without secrets', () => {
    const { on, waiting } = onCard();
    replyAfterBlock(on, [COMMENTED], needs('ready', `QA used ${SECRET}. It failed:\n\`\`\`text\nwith this\nmore\n\`\`\``));
    assert.match(waiting()[0].text, /stopped: QA used \\\*\\\*\\\*\. It failed: see the card\. What is needed/);
  });

  test('a stop gives no folder in what happened', () => {
    const { on, waiting } = onCard();
    const folder = '/home/temper/.local/share/temper-watch/repos/o/app/.claude/worktrees/kan-1-x';
    replyAfterBlock(on, [COMMENTED], needs('none', `temper did not make the worktree, as \`${folder}\` is already there.`));
    assert.ok(waiting()[0].text.startsWith("🔧 temper: the team has stopped: temper did not make the worktree, as \\<a folder on "
      + "temper's machine> is already there. What is needed"), waiting()[0].text);
  });

  test('a secret or a path that the cut would halve is taken out whole', () => {
    const { on, waiting } = onCard();
    const longWords = (end) => `${'a'.repeat(990)} ${end}`;
    replyAfterRole(on, [COMMENTED, READ, round('engineer', { commit: '9c4d7b3' }, longWords(SECRET))]);
    replyAfterRole(on, [COMMENTED, READ, round('engineer', { commit: '1111111' }, longWords('/opt/private/notes'))]);
    assert.doesNotMatch(waiting().map(({ text }) => text).join(''), /hunter|\/opt/);
  });

  test('an answer and a summary name a file by its path in the repo, and no other folder', () => {
    const { on, waiting } = onCard();
    const worktree = '/home/temper/.local/share/temper-watch/repos/o/app/.claude/worktrees/kan-1-x';
    const words = `is ${worktree}/${CODE}:3 meant, or /tmp/notes/csv.ts?`;
    const asked = round('tech-lead', { comments: [`P1 — unclear — ${words}`] });
    replyAfterRole(on, [COMMENTED, asked]);
    replyAfterRole(on, [COMMENTED, READ, round('engineer', { commit: '9c4d7b3' }, words)]);
    const shown = `is ${CODE}:3 meant, or \\<a folder on temper's machine>?`;
    assert.ok(waiting()[0].text.includes(`Tech lead: ${shown} Please answer`), waiting()[0].text);
    assert.ok(waiting()[1].text.includes(`Engineer: ${shown} (9c4d7b3).`), waiting()[1].text);
  });

  for (const [what, happened, told] of [
    ['one line', 'QA failed three times.', 'QA failed three times.'],
    ['a first line with a colon', 'QA failed:\n```text\nno room\n```', 'QA failed: see the card.'],
    ['a first line with a full stop', 'CI failed.\nThe comment above has its log.', 'CI failed. See the card.'],
  ]) {
    test(`what happened is told by its first line, and points to the card when there is more: ${what}`, () => {
      const { on, waiting } = onCard();
      replyAfterBlock(on, [COMMENTED], needs('ready', happened));
      assert.ok(waiting()[0].text.startsWith(`🔧 temper: the team has stopped: ${told} What is needed, `), waiting()[0].text);
    });
  }

  test('nothing is owed when no comment is open', () => {
    const { on, waiting } = onCard();
    for (const events of [[], [COMMENTED, READ, { kind: 'ready-to-merge' }]]) {
      replyAfterRole(on, [...events, round('engineer', { commit: '9c4d7b3' })]);
      replyAfterBlock(on, events, needs('ready'));
      replyAfterMove(on, events, 'Backlog');
    }
    assert.deepEqual(waiting(), []);
  });

  test('only a round of the Tech lead with answers, or of the Engineer with a commit, gives one', () => {
    const { on, waiting } = onCard();
    for (const last of [
      round('tech-lead', { answer: 'Do it.' }), round('engineer', { 'nothing-to-fix': 'it is right' }), round('reviewer', { verdict: 'clean' }),
      round('tech-writer', { commit: '9c4d7b3' }), { ...READ, kind: 'answered' }, { kind: 'base-merged' },
    ]) replyAfterRole(on, [COMMENTED, READ, last]);
    assert.deepEqual(waiting(), []);
  });

  test('a change names the last of its commits, and a secret changes neither an id nor a mark', () => {
    const { on, waiting } = onCard([SECRET, 'comment-1', '9c4d7b3']);
    replyAfterRole(on, [COMMENTED, READ]);
    replyAfterRole(on, [COMMENTED, READ, round('engineer', { commit: ['1111111', '9c4d7b3f00'] }, `It hides ${SECRET}.`)]);
    assert.deepEqual(waiting().map(({ mark }) => mark),
      ['<!-- temper:pr-reply read comment-1 -->', '<!-- temper:pr-reply changed-9c4d7b3 comment-1 -->']);
    assert.match(waiting()[0].text, /^> not \\\*\\\*\\\*\n/);
    assert.match(waiting()[1].text, /Engineer: It hides \\\*\\\*\\\* \(9c4d7b3\)\./);
  });

  test('the same reply does not wait twice', () => {
    const { on, waiting } = onCard();
    replyAfterRole(on, [COMMENTED, READ]);
    replyAfterRole(on, [COMMENTED, READ]);
    assert.equal(waiting().length, 1);
  });
});
