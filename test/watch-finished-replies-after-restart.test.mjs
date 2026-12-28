import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { describe, test } from 'node:test';
import { markText } from '../lib/team/core/pull-request/reply-mark.ts';
import { memoOf } from '../lib/watch/options.ts';
import { GATE, HANG } from './helpers/build-rig.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { cleanCheckOf } from './helpers/fix-sessions.mjs';
import {
  answersComments, comments, failsAt, idsOn, momentsOn, ONE_CHANGE, POSTING, repliesOn,
} from './helpers/pr-conversation.mjs';
import {
  BUTTON, PLANS, CHECKS, NO_CHANGE, TECH_LEAD_HANGS, poll, polls, pollUntil, heldOf, recordOf, worktreeOf, progressOf,
  rolesOf, techLeadsOf, saysOnCard, finishedCard, putOnAnotherBranch,
} from './helpers/team-built-card.mjs';
import { kill, pullRequests, TEAM } from './helpers/team-watcher.mjs';
import { count, fake } from './helpers/watch-setup.mjs';

const ANSWERS_ONCE = { 'tech-lead card': [PLANS, NO_CHANGE, [HANG]] };
const hasReply = (t, moment) => () => momentsOn(t).includes(moment);

describe('after a restart on the same machine', () => {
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
