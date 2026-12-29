import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { PULL_REQUEST_OPEN } from '../lib/team/core/ticket/built-so-far.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { CODE, GATE, HANG, cleanReview, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { cleanCheckOf, fix, session } from './helpers/fix-sessions.mjs';
import { commentedCard, comments, idsOn, momentsOn, readsOfFirstPullRequest } from './helpers/pr-conversation.mjs';
import {
  BUTTON, READY_TO_MERGE, PLANS, CHECKS, NO_CHANGE, TECH_LEAD_HANGS, poll, polls, pollUntil, heldOf, recordOf,
  worktreeOf, progressOf, rolesOf, techLeadsOf, saysOnCard, finishedCard, putOnAnotherBranch,
} from './helpers/team-built-card.mjs';
import { kill, now, TEAM } from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, git, setup, story } from './helpers/watch-setup.mjs';

function refuse(t, isRefused) {
  t.fetch = async (url, init) => (isRefused(init?.method ?? 'GET', String(url))
    ? new Response('{"message":"down"}', { status: 503 }) : globalThis.fetch(url, init));
}
const isMove = (method, url) => method === 'PUT' && url.includes('/task/status/');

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

  test('a card whose label for landing is on, though its answer was lost, lands with no other role', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
    const isLabelled = () => t.labelsNow('s').includes('ready-to-land');
    t.opts.fetch = async (url, init) => {
      const answer = isLabelled() ? null : await globalThis.fetch(url, init);
      if (isLabelled()) throw new TypeError('ECONNRESET');
      return answer;
    };
    await waitFor(async () => (await poll(t).catch(() => {}), isLabelled()), 'the label for landing', { tries: 400 });
    await kill(t);
    t.opts.fetch = globalThis.fetch;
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
    assert.match(t.needsYou('s')[0], /Move the card to Ready\n\nThen: temper follows the pull request again\./);
    assert.ok(t.needsYou('s')[0].includes(`\n**Built so far:** ${PULL_REQUEST_OPEN}\n`), t.needsYou('s')[0]);
    assert.deepEqual([momentsOn(t), idsOn(t)], [['stopped'], [['comment-1']]]);
    const reads = readsOfFirstPullRequest(t);
    await polls(t, 3);
    assert.deepEqual([readsOfFirstPullRequest(t), techLeadsOf(t)], [reads, 1]);
    putBack();
    await t.move('s', 'Ready');
    await pollUntil(t, () => techLeadsOf(t) === 2, 'the Tech lead to start');
    assert.equal(t.needsYou('s').length, 1);
  });
});
