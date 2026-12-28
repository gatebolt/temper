import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { markText } from '../lib/team/core/pull-request/reply-mark.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { CODE, GATE, GOOD_WORK, HANG, cleanReview, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { cleanCheckOf, fix, session } from './helpers/fix-sessions.mjs';
import {
  answersComments, commentedCard, comments, failsAt, idsOn, momentsOn, ONE_CHANGE, POSTING, readsOfFirstPullRequest, repliesOn,
} from './helpers/pr-conversation.mjs';
import { kill, now, pullRequests, rolesThatRan, TEAM } from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, git, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const BUTTON = 'The button should say "Download"';
const READY_TO_MERGE = 'the pull request is ready to merge';
const PLANS = session(...GOOD_WORK['tech-lead card']);
const CHECKS = session(...GOOD_WORK['check card']);
const NO_CHANGE = answersComments('no change — the design asks for it');
const TECH_LEAD_HANGS = { 'tech-lead card': [PLANS, [HANG]] };
const ANSWERS_ONCE = { 'tech-lead card': [PLANS, NO_CHANGE, [HANG]] };

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, { tries: 400 });
const heldOf = (t, key = 's') => memoOf(t.opts).finishedCards.get(t.tasks[key].id);
const recordOf = (t, key = 's') => prStore(join(t.state, 'prs.json')).get(t.tasks[key].id);
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const progressOf = (t) => t.comment('s', 'PROGRESS');
const rolesOf = (t, ticket = 'KAN-1') => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === ticket);
const techLeadsOf = (t, ticket) => rolesOf(t, ticket).filter((role) => role === 'tech-lead card').length;
const hasReply = (t, moment) => () => momentsOn(t).includes(moment);
const saysOnCard = (t, line) => count(progressOf(t), line);

// Built by its team up to In Review, as only then its branch and its PROGRESS prove what was done.
async function finishedCard({ work = {}, more = {}, ...options } = {}) {
  const t = await setup({ cards: [story()], gates: GATE, script: { ...teamScript('KAN-1', { work }), ...more }, ...options });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
  await pollUntil(t, () => now(t) === READY_TO_MERGE, 'the card to be ready to merge');
  return t;
}

function refuse(t, isRefused) {
  t.fetch = async (url, init) => (isRefused(init?.method ?? 'GET', String(url))
    ? new Response('{"message":"down"}', { status: 503 }) : globalThis.fetch(url, init));
}
const isMove = (method, url) => method === 'PUT' && url.includes('/task/status/');

// So that temper can't open it.
function putOnAnotherBranch(t) {
  git(['-C', worktreeOf(t), 'checkout', '-q', '-b', 'another']);
  return () => git(['-C', worktreeOf(t), 'checkout', '-q', '-']);
}

describe('after a restart on the same machine', () => {
  test('CI turns red: the packages are installed again, and the team fixes it', async () => {
    const installs = join(tempDir('temper-installs-'), 'installs');
    const t = await finishedCard({
      work: {
        'engineer card': fix(2), 'reviewer card': session(...cleanReview), 'check card': [CHECKS, cleanCheckOf(GATE)],
      },
      files: { '.claude/temper.md': `- Install: echo ran >> '${installs}'\n- Gates: ${GATE}\n` },
    });
    assert.equal(readFileSync(installs, 'utf8'), 'ran\n');
    await kill(t);
    writePause(t.home, 'update');
    setPullRequest(t, { checks: ['fail'] });
    await poll(t);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), rolesOf(t)], ['In Progress', [], TEAM]);
    assert.equal(saysOnCard(t, '- temper: CI failed on'), 1, progressOf(t));
    assert.match(progressOf(t), /\nnow: done at/);
    assert.equal(now(t), 'CI failed on the pull request, and temper will fix it');
    clearPause(t.home);
    await pollUntil(t, () => rolesOf(t).includes('engineer card'), 'the Engineer to start');
    assert.equal(readFileSync(installs, 'utf8'), 'ran\nran\n');
    setPullRequest(t, { checks: ['pass'] });
    await pollUntil(t, () => now(t) === READY_TO_MERGE, 'the fix to be ready');
    assert.deepEqual(rolesOf(t), [...TEAM, 'engineer card', 'reviewer card', 'qa card', 'check card']);
    assert.equal(saysOnCard(t, '- temper: the pull request is ready to merge'), 2, progressOf(t));
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('old comments start nothing, edited or not, and a new one starts one round', async () => {
    const t = await finishedCard({ work: TECH_LEAD_HANGS });
    const old = Array.from({ length: 20 }, (_, i) => i + 1);
    for (const id of old) comments(t, id, `comment number ${id}`);
    for (const [id, moment] of [[21, 'read'], [22, 'ready']]) {
      const mark = markText({ moment, ids: old.map((n) => `comment-${n}`), unclear: [] });
      comments(t, id, `🔧 temper: words.\n\n${mark}`, { login: 'owner' });
    }
    await kill(t);
    rmSync(worktreeOf(t), { recursive: true });
    const readsOfCard = () => fake.requests.filter(({ method, path }) => method === 'GET' && path === `/api/comment/${t.tasks.s.id}`).length;
    const before = readsOfCard();
    await polls(t, 3);
    const edited = pullRequests(t)[0].comments.map((said) => (said.id === 3 ? { ...said, body: 'edited' } : said));
    setPullRequest(t, { comments: edited, updatedAt: 'edited' });
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), heldOf(t), existsSync(worktreeOf(t)), readsOfCard() - before], ['In Review', undefined, false, 0]);
    comments(t, 23, BUTTON);
    await pollUntil(t, () => techLeadsOf(t) === 2, 'the Tech lead to start');
    assert.equal(saysOnCard(t, '- you: commented on the pull request, comment-23\n'), 1, progressOf(t));
    assert.equal(count(t.comment('s', 'NOTES'), 'comment number'), 0);
    assert.equal(count(t.comment('s', 'NOTES'), BUTTON), 1);
    assert.deepEqual(rolesOf(t), [...TEAM, 'tech-lead card']);
  });

  test('a question stays open, and the answer reaches the Tech lead with the comment that it is about', async () => {
    const t = await finishedCard({ work: { 'tech-lead card': [PLANS, answersComments('unclear — which of the two?'), [HANG]] } });
    comments(t, 1, 'Move the button up');
    await pollUntil(t, hasReply(t, 'ready'), 'the round to be over');
    await kill(t);
    await polls(t, 3);
    assert.deepEqual([techLeadsOf(t), repliesOn(t).length], [2, 2], 'an open question starts nothing');
    comments(t, 2, 'the top one');
    await pollUntil(t, () => techLeadsOf(t) === 3, 'the Tech lead to start');
    const [, , note] = t.comment('s', 'NOTES').split('Move the button up');
    assert.match(note, /P2[^]*the top one/);
  });

  describe('a reply that was owed is posted once', () => {
    // Until the round is over and the pull request waits for its checks.
    async function answeredOnce(atLast = async () => {}) {
      const t = await finishedCard({ work: ANSWERS_ONCE });
      setPullRequest(t, { checks: ['pending'] });
      failsAt(t, POSTING);
      comments(t, 1, BUTTON);
      await pollUntil(t, () => techLeadsOf(t) === 2, 'the Tech lead to start');
      await pollUntil(t, () => heldOf(t) !== undefined && recordOf(t).phase === 'ci', 'the checks to be waited for');
      await atLast(t);
      assert.equal(memoOf(t.opts).prReplies.get(t.tasks.s.id)?.length, 1, 'the reply waits');
      await kill(t);
      return t;
    }
    async function assertRepliedOnce(t) {
      setPullRequest(t, { checks: ['pass'] });
      await pollUntil(t, hasReply(t, 'ready'), 'the last reply');
      await polls(t, 3);
      assert.deepEqual([momentsOn(t), idsOn(t)], [['read', 'ready'], [['comment-1'], ['comment-1']]]);
      assert.deepEqual([techLeadsOf(t), t.needsYou('s')], [2, []]);
    }

    test('when it never got there', async () => {
      const t = await answeredOnce();
      assert.deepEqual(momentsOn(t), []);
      failsAt(t);
      await assertRepliedOnce(t);
    });

    test('when GitHub took it and its answer was lost', async () => {
      const t = await answeredOnce(async (one) => {
        one.setGh({ fail: {}, postAnswerLost: true });
        await poll(one);
      });
      assert.deepEqual(momentsOn(t), ['read']);
      t.setGh({ postAnswerLost: false });
      await assertRepliedOnce(t);
    });

    test('and it is the one about a change, before the last reply', async () => {
      const t = await finishedCard({ work: {
        ...ONE_CHANGE, 'tech-lead card': [PLANS, ONE_CHANGE['tech-lead card']], 'check card': [CHECKS, cleanCheckOf(GATE)],
      } });
      comments(t, 1, BUTTON);
      await pollUntil(t, hasReply(t, 'read'), 'the first reply');
      failsAt(t, POSTING);
      await pollUntil(t, () => t.labelsNow('s').includes('ready-to-land'), 'the card to wait for landing');
      await kill(t);
      failsAt(t);
      await pollUntil(t, hasReply(t, 'ready'), 'the last reply');
      assert.deepEqual(momentsOn(t).map((moment) => moment.split('-')[0]), ['read', 'changed', 'ready']);
      assert.ok(repliesOn(t)[2].includes('the Reviewer, QA and the Check have passed the change. Ready to merge.'), repliesOn(t)[2]);
    });
  });

  test('replies that the user deleted come once more, and start no role', async () => {
    const t = await finishedCard({ work: ANSWERS_ONCE });
    comments(t, 1, BUTTON);
    await pollUntil(t, hasReply(t, 'ready'), 'the round to be over');
    const said = pullRequests(t)[0].comments.filter(({ body }) => body === BUTTON);
    setPullRequest(t, { comments: said, updatedAt: 'replies deleted' });
    await kill(t);
    await pollUntil(t, hasReply(t, 'ready'), 'the last reply');
    await polls(t, 3);
    assert.deepEqual([momentsOn(t), techLeadsOf(t), t.needsYou('s')], [['read', 'ready'], 2, []]);
  });

  describe('a comment that was taken during a pause for an update is not lost', () => {
    for (const [what, cutShort] of [
      ['once the card was sent to the team', () => {}],
      ['as temper was killed before it moved the card', (t) => refuse(t, isMove)],
      ['as temper was killed before the record of the pull request said so', (t) => {
        refuse(t, isMove);
        return () => t.move('s', 'In Progress');
      }],
    ]) {
      test(what, async () => {
        const t = await finishedCard({ work: TECH_LEAD_HANGS });
        writePause(t.home, 'update');
        const lastly = cutShort(t);
        comments(t, 1, BUTTON);
        await poll(t);
        assert.equal(saysOnCard(t, '- you: commented on the pull request, comment-1\n'), 1, progressOf(t));
        await kill(t);
        await lastly?.();
        refuse(t, () => false);
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), t.needsYou('s'), techLeadsOf(t)], ['In Progress', [], 1]);
        assert.equal(heldOf(t).isToFix, true);
        clearPause(t.home);
        await pollUntil(t, () => techLeadsOf(t) === 2, 'the Tech lead to start');
        assert.equal(saysOnCard(t, '- you: commented on the pull request'), 1, progressOf(t));
        assert.equal(count(t.comment('s', 'NOTES'), BUTTON), 1);
      });
    }
  });

  test('a card that was done, but not yet with landing, lands with no other role', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
    t.fetch = globalThis.fetch;
    t.opts.fetch = (...request) => t.fetch(...request);
    refuse(t, (method) => method !== 'GET' && progressOf(t).includes('\nnow: done at'));
    await waitFor(async () => (await poll(t).catch(() => {}), progressOf(t).includes('\nnow: done at')), 'PROGRESS to say done', { tries: 200 });
    assert.equal(t.labelsNow('s').includes('ready-to-land'), false);
    await kill(t);
    refuse(t, () => false);
    await pollUntil(t, () => now(t) === READY_TO_MERGE, 'the card to land');
    assert.deepEqual([rolesOf(t), t.needsYou('s')], [TEAM, []]);
  });

  test('a gate that is red at landing goes to the team too', async () => {
    const gate = `node -e "if (process.cwd().includes('/land/') && require('fs').existsSync('${CODE}')) throw new Error('red at the land')"`;
    const t = await setup({ cards: [story()], gates: gate, script: teamScript('KAN-1', { gate, work: { 'engineer card': [HANG] } }) });
    await pollUntil(t, () => t.labelsNow('s').includes('ready-to-land'), 'the card to wait for landing');
    await kill(t);
    await pollUntil(t, () => rolesOf(t).includes('engineer card'), 'the Engineer to start');
    assert.match(t.comment('s', 'NOTES'), /red at the land/);
    assert.deepEqual([rolesOf(t), t.needsYou('s')], [[...TEAM, 'engineer card'], []]);
  });

  // No team built it, so its first role is the Architect. temper itself wrote its PROGRESS.
  async function readyCard() {
    const { t, pollUntil: until } = await commentedCard({ phase: 'ci', work: { 'architect card': [HANG] } });
    heldOf(t).progress = { plan: null, events: [] };
    await until(() => recordOf(t).phase === 'review', 'the card to be ready to merge');
    assert.equal(saysOnCard(t, '- temper: the pull request is ready to merge\n'), 1, progressOf(t));
    return t;
  }

  test('what somebody else committed since the team was done is told from its work', async () => {
    const t = await readyCard();
    const [, done] = /\nnow: done at (\w+)/.exec(progressOf(t));
    commitFiles(worktreeOf(t), { 'lib/theirs.ts': 'export {};\n' });
    const theirs = git(['-C', worktreeOf(t), 'rev-parse', 'HEAD']).trim();
    await kill(t);
    comments(t, 1, BUTTON);
    await pollUntil(t, () => rolesOf(t).length === 1, 'the Architect to start');
    assert.equal(saysOnCard(t, `- others: committed ${done}..${theirs.slice(0, 12)}\n`), 1, progressOf(t));
  });

  for (const { what, cardOf, spoil, why, before, next } of [
    {
      what: 'cannot be read', cardOf: () => finishedCard({ work: TECH_LEAD_HANGS }),
      spoil: (comment) => { comment.content = comment.content.replace('card: KAN-1', 'card: KAN-2'); },
      why: "temper can't read its PROGRESS comment.", before: TEAM, next: 'tech-lead card',
    },
    {
      what: 'is gone', cardOf: readyCard,
      spoil: (comment) => fake.state.comments.splice(fake.state.comments.indexOf(comment), 1),
      why: "temper can't find all of its PROGRESS comment.", before: [], next: 'architect card',
    },
  ]) {
    test(`a card whose PROGRESS ${what} is Blocked once for a new comment, and Ready brings its team to work`, async () => {
      const t = await cardOf();
      await kill(t);
      spoil(fake.state.comments.find(({ content }) => content.includes('**PROGRESS**')));
      comments(t, 1, BUTTON);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, rolesOf(t)], ['Blocked', 1, before]);
      assert.ok(t.needsYou('s')[0].includes(`temper could not give them to the team.\n${why}`), t.needsYou('s')[0]);
      await t.move('s', 'Ready');
      await pollUntil(t, () => rolesOf(t).length > before.length, 'the team to start');
      assert.deepEqual([rolesOf(t), t.needsYou('s').length], [[...before, next], 1]);
      assert.equal(saysOnCard(t, '- you: commented on the pull request, comment-1\n'), 1, progressOf(t));
    });
  }

  test("a card that can't be read back is Blocked with the reason, and the other one goes on", async () => {
    // The files that a role writes are in the folder of its card.
    const otherTeam = JSON.stringify(teamScript('KAN-2', { work: { 'tech-lead card': [PLANS, NO_CHANGE] } })).replaceAll('kan-1-', 'kan-2-');
    const t = await finishedCard({ cards: [story(), story({ key: 'b' })], work: TECH_LEAD_HANGS, more: JSON.parse(otherTeam) });
    await pollUntil(t, () => now(t, 'b') === READY_TO_MERGE, 'the other card to be ready');
    const putBack = putOnAnotherBranch(t);
    await kill(t);
    comments(t, 1, BUTTON);
    await pollUntil(t, () => techLeadsOf(t, 'KAN-2') === 2, 'the Tech lead of the other card');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, recordOf(t).phase], ['Blocked', 1, 'blocked']);
    assert.match(t.needsYou('s')[0], /There are new comments on the pull request, and temper could not give them to the team\./);
    assert.equal(count(t.needsYou('s')[0], 'could not go on with the card'), 1);
    assert.match(t.needsYou('s')[0], /worktrees\/kan-1-export-csv is not a worktree of temper's clone on feat\/KAN-1-export-csv/);
    assert.match(t.needsYou('s')[0], /move the card to Ready: temper follows the pull request again/);
    assert.deepEqual([momentsOn(t), idsOn(t)], [['stopped'], [['comment-1']]]);
    const reads = readsOfFirstPullRequest(t);
    await polls(t, 3);
    assert.deepEqual([readsOfFirstPullRequest(t), techLeadsOf(t)], [reads, 1]);
    putBack();
    await t.move('s', 'Ready');
    await pollUntil(t, () => techLeadsOf(t) === 2, 'the Tech lead to start');
    assert.equal(t.needsYou('s').length, 1);
  });

  test("a card that can't be read back is not Blocked for its last reply, which is posted", async () => {
    const t = await finishedCard({ work: ANSWERS_ONCE });
    setPullRequest(t, { checks: ['pending'] });
    comments(t, 1, BUTTON);
    await pollUntil(t, hasReply(t, 'read'), 'the first reply');
    await pollUntil(t, () => heldOf(t) !== undefined && recordOf(t).phase === 'ci', 'the checks to be waited for');
    await kill(t);
    putOnAnotherBranch(t);
    await polls(t, 2);
    setPullRequest(t, { checks: ['pass'] });
    await pollUntil(t, hasReply(t, 'ready'), 'the last reply');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), momentsOn(t)], ['In Review', [], ['read', 'ready']]);
    assert.equal(count(t.events(), 'could not go on with the card'), 1, t.events());
  });
});
