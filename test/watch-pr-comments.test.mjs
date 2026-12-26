import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { markText } from '../lib/team/core/pull-request/reply-mark.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { memoOf } from '../lib/watch/options.ts';
import { HANG, teamScript } from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import {
  answersComments, commentedCard, comments, commentsOnLine, failsAt, idsOn, momentsOn, ONE_CHANGE, POSTING, READING, readsOfComments,
  readsOfUpdatedAt, repliesOn, userPushes,
} from './helpers/pr-conversation.mjs';
import { gate } from './helpers/role-rig.mjs';
import { now, pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, fake } from './helpers/watch-setup.mjs';

const BUTTON = 'The button should say "Download"';
const WHY_NOT_JSON = 'Why not JSON?';
const NEW_COMMENTS = 'there are new comments on the pull request, and the team will read them';
const READY_TO_MERGE = 'the pull request is ready to merge';

const polls = async (poll, times) => { for (let i = 0; i < times; i += 1) await poll(); };
const heldOf = (t) => memoOf(t.opts).finishedCards.get(t.tasks.s.id);
const recordOf = (t) => prStore(join(t.state, 'prs.json')).get(t.tasks.s.id);
const newEventsOf = (t) => heldOf(t).progress.events.slice(7);
const commentsIn = (events) => events.flatMap((event) => (event.kind === 'commented' ? [event.comments.map(({ id }) => id)] : []));
const takenOf = (t) => commentsIn(newEventsOf(t));
const noteOf = (t) => t.comment('s', 'NOTES');
const count = (text, part) => text.split(part).length - 1;
const techLeadsOf = (t) => rolesThatRan(t).filter((role) => role === 'tech-lead card').length;
const techLeadStarts = (t, times = 1) => () => techLeadsOf(t) === times;

// Nothing starts, so what a poll did to the card stands still.
async function pausedCard(options) {
  const held = await commentedCard(options);
  writePause(held.t.home, 'update');
  return held;
}
// Kaneo refuses the move of the card until the function given back is called.
function refuseMoves(t) {
  const { fetch } = t;
  t.fetch = async (url, init) => (init?.method === 'PUT' && String(url).includes('/task/status/')
    ? new Response('{"message":"down"}', { status: 503 }) : fetch(url, init));
  return () => { t.fetch = fetch; };
}
function moveNow(t, column) {
  const card = fake.state.tasks.find(({ id }) => id === t.tasks.s.id);
  card.status = fake.state.columns.find(({ name, projectId }) => name === column && projectId === t.tasks.s.projectId).slug;
}

describe('a new comment on a finished pull request', () => {
  for (const phase of ['review', 'ci']) {
    test(`sends the card back to the team from the phase ${phase}, and STATUS says why`, async () => {
      const { t, poll } = await pausedCard({ phase });
      comments(t, 1, BUTTON);
      await poll();
      assert.deepEqual([t.columnNow('s'), recordOf(t).phase, heldOf(t).isToFix], ['In Progress', 'building', true]);
      assert.deepEqual(newEventsOf(t),
        [{ kind: 'commented', comments: [{ id: 'comment-1', author: 'ana', text: BUTTON, place: null }] }]);
      assert.equal(now(t), NEW_COMMENTS);
      assert.match(t.comment('s', 'STATUS'), /\*\*Next:\*\* the Tech lead/);
      assert.match(t.comments('s').join('\n'), /Back to the team: there are new comments on the pull request/);
      assert.match(t.events(), /KAN-1 watch: back to the team — there are new comments on the pull request/);
      assert.deepEqual(t.needsYou('s'), []);
    });
  }

  test('makes the pull request a draft and brings the Tech lead to work, with the comment in its note', async () => {
    const { t, pollUntil } = await commentedCard();
    comments(t, 1, BUTTON);
    commentsOnLine(t, 2, WHY_NOT_JSON, { file: 'lib/export/csv.ts', line: 12 });
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    assert.deepEqual([t.columnNow('s'), pullRequests(t)[0].draft], ['In Progress', true]);
    assert.match(noteOf(t), /The button should say "Download"/);
    assert.match(noteOf(t), /lib\/export\/csv\.ts:12/);
    assert.match(noteOf(t), /Why not JSON\?/);
    assert.deepEqual(rolesThatRan(t), ['tech-lead card']);
  });

  test('that comes with another within one poll gives one round for both', async () => {
    const { t, poll } = await pausedCard();
    comments(t, 1, BUTTON);
    comments(t, 2, WHY_NOT_JSON);
    await polls(poll, 3);
    assert.deepEqual(takenOf(t), [['comment-1', 'comment-2']]);
  });

  test("on a project's pull request is not asked for", async () => {
    const { t, poll } = await pausedCard();
    prStore(join(t.state, 'prs.json')).update(t.tasks.s.id, { kind: 'project' });
    comments(t, 1, BUTTON);
    await polls(poll, 2);
    assert.deepEqual([readsOfUpdatedAt(t), newEventsOf(t)], [0, []]);
  });

  test('by temper itself starts no round', async () => {
    const { t, poll } = await pausedCard();
    comments(t, 1, '🔧 temper: nothing was changed. Ready to merge.', { login: 'owner' });
    await polls(poll, 2);
    assert.deepEqual([t.columnNow('s'), newEventsOf(t)], ['In Review', []]);
  });

  test('that is written while the team works is not read, and starts the next round once the card is finished again', async () => {
    const { t, poll, pollUntil } = await commentedCard();
    const { closed, open } = gate(t);
    const work = { 'tech-lead card': [[closed, ...answersComments('no change — the design asks for it')], [HANG]] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
    comments(t, 1, BUTTON);
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    comments(t, 2, WHY_NOT_JSON);
    const before = readsOfComments(t);
    await polls(poll, 3);
    assert.equal(readsOfComments(t), before);
    assert.equal(techLeadsOf(t), 1);
    open();
    await pollUntil(techLeadStarts(t, 2), 'the second round');
    const [, secondNote] = noteOf(t).split(BUTTON);
    assert.equal(count(secondNote, WHY_NOT_JSON), 1);
    assert.equal(count(noteOf(t), BUTTON), 1);
  });

  test('is looked for with updated_at alone from the third poll without a change on', async () => {
    const { t, poll } = await commentedCard();
    const readsOf = async () => {
      const before = [readsOfUpdatedAt(t), readsOfComments(t)];
      await poll();
      return [readsOfUpdatedAt(t) - before[0], readsOfComments(t) > before[1]];
    };
    assert.deepEqual([await readsOf(), await readsOf(), await readsOf(), await readsOf()],
      [[1, true], [1, true], [1, false], [1, false]]);
    setPullRequest(t, { updatedAt: 'something happened' });
    assert.deepEqual([await readsOf(), await readsOf(), await readsOf()], [[1, true], [1, true], [1, false]]);
  });

  test('is sent at the next poll when Kaneo fails while the card is sent, with the same comments once', async () => {
    const { t, poll } = await pausedCard();
    const letMovesThrough = refuseMoves(t);
    comments(t, 1, BUTTON);
    await poll();
    assert.deepEqual([t.columnNow('s'), takenOf(t)], ['In Review', [['comment-1']]]);
    letMovesThrough();
    await poll();
    assert.deepEqual([t.columnNow('s'), recordOf(t).phase, takenOf(t)], ['In Progress', 'building', [['comment-1']]]);
  });

  test('is read at the next poll when GitHub fails while the comments are read', async () => {
    const { t, poll } = await pausedCard();
    await polls(poll, 2);
    comments(t, 1, BUTTON);
    failsAt(t, READING);
    await polls(poll, 3);
    assert.deepEqual([t.columnNow('s'), newEventsOf(t)], ['In Review', []]);
    assert.equal(recordOf(t).failure.count, 3, 'as any other call of upkeep');
    failsAt(t);
    await poll();
    assert.deepEqual([t.columnNow('s'), takenOf(t)], ['In Progress', [['comment-1']]]);
  });

  for (const [state, column] of [['MERGED', 'Done'], ['CLOSED', 'Backlog']]) {
    test(`changes nothing for a pull request that is ${state} meanwhile, and no reply is posted`, async () => {
      const { t, poll } = await pausedCard();
      comments(t, 1, BUTTON);
      await poll();
      setPullRequest(t, { state });
      await polls(poll, 2);
      assert.deepEqual([t.columnNow('s'), recordOf(t), heldOf(t)], [column, null, undefined]);
      assert.deepEqual([repliesOn(t), t.needsYou('s'), rolesThatRan(t)], [[], [], []]);
      assert.equal(memoOf(t.opts).conversationsRead.size, 0);
    });
  }

  for (const column of ['Done', 'Backlog']) {
    test(`is not read while the card is in ${column}`, async () => {
      const { t, poll } = await pausedCard({ card: { column } });
      comments(t, 1, BUTTON);
      await polls(poll, 3);
      assert.deepEqual([readsOfUpdatedAt(t), readsOfComments(t)], [0, 0]);
      assert.deepEqual([t.columnNow('s'), newEventsOf(t)], [column, []]);
      if (column === 'Done') return;
      await t.move('s', 'In Review');
      await polls(poll, 2);
      assert.deepEqual([t.columnNow('s'), takenOf(t)], ['In Progress', [['comment-1']]]);
    });
  }

  test('on a card in Testing is not asked for, and is taken up once the card is back', async () => {
    const { t, poll } = await pausedCard({ card: { column: 'Testing' } });
    comments(t, 1, BUTTON);
    await polls(poll, 3);
    assert.deepEqual([readsOfUpdatedAt(t), t.columnNow('s'), newEventsOf(t)], [0, 'Testing', []]);
    await t.move('s', 'In Review');
    await poll();
    assert.deepEqual([t.columnNow('s'), takenOf(t)], ['In Progress', [['comment-1']]]);
  });

  test('on a card that the user moves to Testing just before it is sent waits until the card is back', async () => {
    const { t, poll } = await pausedCard();
    comments(t, 1, BUTTON);
    const { conversation } = t.hosts['o/app'];
    const readAll = conversation.comments;
    conversation.comments = (number) => {
      moveNow(t, 'Testing');
      return readAll(number);
    };
    await polls(poll, 3);
    assert.deepEqual([t.columnNow('s'), newEventsOf(t), repliesOn(t)], ['Testing', [], []]);
    conversation.comments = readAll;
    await t.move('s', 'In Review');
    await poll();
    assert.deepEqual([t.columnNow('s'), takenOf(t)], ['In Progress', [['comment-1']]]);
  });

  test('has the commits that the user pushed in the branch before the Tech lead starts', async () => {
    const { t, pollUntil } = await commentedCard();
    const pushed = userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    comments(t, 1, BUTTON);
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    const worktree = join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
    assert.equal(git(worktree, 'merge-base', 'HEAD', pushed), pushed);
  });
});

describe('a card whose comments were taken, but not sent', () => {
  // As the move failed and the user then moved the card to Testing.
  async function droppedSend(options) {
    const held = await pausedCard({ phase: 'ci', ...options });
    const { t, poll } = held;
    const letMovesThrough = refuseMoves(t);
    comments(t, 1, BUTTON);
    await poll();
    letMovesThrough();
    await t.move('s', 'Testing');
    await poll();
    assert.deepEqual([t.columnNow('s'), now(t), recordOf(t).phase], ['In Review', READY_TO_MERGE, 'review']);
    assert.equal(heldOf(t).isToFix, false);
    assert.deepEqual(newEventsOf(t).map(({ kind }) => kind), ['commented'], 'it is not ready to merge');
    clearPause(t.home);
    return held;
  }

  test('is sent at the next poll, though nothing changed on GitHub', async () => {
    const { t, pollUntil } = await droppedSend();
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    assert.equal(count(noteOf(t), BUTTON), 1);
  });

  test('has the reply of the Tech lead posted', async () => {
    const { t, pollUntil } = await droppedSend({ work: { ...ONE_CHANGE, 'engineer card': [HANG] } });
    await pollUntil(() => repliesOn(t).length > 0, 'the reply');
    assert.deepEqual([momentsOn(t), idsOn(t)], [['read'], [['comment-1']]]);
  });

  test('is sent with a newer comment too, in one note that has each once', async () => {
    const { t, pollUntil } = await droppedSend();
    comments(t, 2, WHY_NOT_JSON);
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    assert.deepEqual([count(noteOf(t), BUTTON), count(noteOf(t), WHY_NOT_JSON)], [1, 1]);
  });
});

describe('after a restart', () => {
  const restart = (t) => { t.opts = { ...t.opts }; };
  const mark = (moment, ...ids) => `🔧 temper: words.\n\n${markText({ moment, ids })}`;
  const CANNOT_ACT = "🔧 temper: temper has restarted, so it can't act on this. "
    + 'Make the change on the branch yourself, or make a new card for it.';
  const PLACE_LOST = /^🔧 temper: temper has restarted and lost its place in this change\. The card says what you can do\. Don't merge yet\./;

  // Two polls each, as the reply itself changes updated_at.
  async function staysAsItIs({ t, poll }, moments) {
    await polls(poll, 2);
    assert.deepEqual(momentsOn(t), moments);
    restart(t);
    await polls(poll, 3);
    assert.deepEqual(momentsOn(t), moments, 'also after a second restart');
  }

  test('a new comment on a pull request in review gets one reply', async () => {
    const held = await commentedCard();
    const { t, poll } = held;
    restart(t);
    comments(t, 1, BUTTON);
    await poll();
    assert.deepEqual(repliesOn(t), [`> ${BUTTON}\n\n${CANNOT_ACT}\n\n${markText({ moment: 'restarted', ids: ['comment-1'] })}`]);
    await staysAsItIs(held, ['restarted']);
    assert.deepEqual([t.columnNow('s'), rolesThatRan(t)], ['In Review', []]);
  });

  async function engineerAtWork() {
    const held = await commentedCard({ work: { ...ONE_CHANGE, 'engineer card': [HANG] } });
    comments(held.t, 1, BUTTON);
    await held.pollUntil(() => rolesThatRan(held.t).includes('engineer card') && momentsOn(held.t).length === 1, 'the Engineer');
    return held;
  }

  test('a round that was half done is closed once', async () => {
    const held = await engineerAtWork();
    restart(held.t);
    await staysAsItIs(held, ['read', 'restarted']);
    assert.match(repliesOn(held.t)[1], PLACE_LOST);
    assert.equal(held.t.columnNow('s'), 'Blocked');
  });

  test('a comment that the Tech lead was still reading gets one reply', async () => {
    const held = await commentedCard();
    const { t, pollUntil } = held;
    comments(t, 1, BUTTON);
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    restart(t);
    await staysAsItIs(held, ['restarted']);
    assert.ok(repliesOn(t)[0].startsWith(`> ${BUTTON}\n\n${CANNOT_ACT}`));
  });

  test('a comment that came while the Engineer worked gets its own reply, and nothing is read after that', async () => {
    const held = await engineerAtWork();
    const { t, poll } = held;
    comments(t, 2, WHY_NOT_JSON);
    restart(t);
    await polls(poll, 3);
    assert.deepEqual([momentsOn(t), idsOn(t).slice(1)], [['read', 'restarted', 'restarted'], [['comment-1'], ['comment-2']]]);
    assert.match(repliesOn(t)[1], PLACE_LOST);
    const before = [readsOfUpdatedAt(t), readsOfComments(t)];
    await polls(poll, 2);
    assert.deepEqual([readsOfUpdatedAt(t) - before[0], readsOfComments(t) - before[1]], [2, 0]);
    await staysAsItIs(held, ['read', 'restarted', 'restarted']);
  });

  test('a card that waits to land is not lost: it lands, and is ready to merge', async () => {
    const held = await commentedCard({ card: { column: 'In Progress', labels: ['ready-to-land'] }, phase: 'building' });
    const { t, pollUntil } = held;
    comments(t, 1, BUTTON);
    comments(t, 2, mark('read', 'comment-1'), { login: 'owner' });
    restart(t);
    await pollUntil(() => momentsOn(t).length === 2, 'the last reply');
    await staysAsItIs(held, ['read', 'ready']);
    assert.equal(t.columnNow('s'), 'In Review');
  });

  test('a comment that only a stop has named gets one reply', async () => {
    const held = await commentedCard();
    const { t, poll } = held;
    comments(t, 1, BUTTON);
    comments(t, 2, mark('stopped-1766750400000', 'comment-1'), { login: 'owner' });
    restart(t);
    await poll();
    await staysAsItIs(held, ['stopped', 'restarted']);
  });

  test('each comment is quoted once when the first reply cannot be posted before a second comment comes', async () => {
    const held = await commentedCard();
    const { t, poll } = held;
    restart(t);
    comments(t, 1, BUTTON);
    failsAt(t, POSTING);
    await polls(poll, 2);
    comments(t, 2, WHY_NOT_JSON);
    await poll();
    failsAt(t);
    await poll();
    assert.deepEqual(idsOn(t), [['comment-1'], ['comment-2']]);
    assert.deepEqual([count(repliesOn(t).join(''), BUTTON), count(repliesOn(t).join(''), WHY_NOT_JSON)], [1, 1]);
    await staysAsItIs(held, ['restarted', 'restarted']);
  });

  test('a place that was lost while GitHub fails is said once, at the next poll that works', async () => {
    const held = await engineerAtWork();
    const { t, poll } = held;
    restart(t);
    failsAt(t, READING);
    await polls(poll, 2);
    assert.deepEqual(momentsOn(t), ['read']);
    failsAt(t);
    await poll();
    await staysAsItIs(held, ['read', 'restarted']);
  });
});

test("a secret in a comment's text and in its file's name is in none of what temper keeps or writes", async () => {
  const { t, poll, pollUntil } = await commentedCard({ work: { 'tech-lead card': [
    answersComments('no change — it is so', 'no change — it is so'), [HANG]] } });
  comments(t, 1, `The password is ${BOT_PASSWORD}`);
  commentsOnLine(t, 2, 'and here', { file: `lib/${BOT_PASSWORD}.ts`, line: 3 });
  await pollUntil(() => t.columnNow('s') === 'In Progress', 'the card to be sent');
  await pollUntil(() => heldOf(t) !== undefined && recordOf(t).phase === 'review', 'the card to be finished again');
  await polls(poll, 3);
  assert.equal(techLeadsOf(t), 1, 'the comments are not new again');
  assert.deepEqual(takenOf(t), [['comment-1', 'line-2']]);
  assert.match(noteOf(t), /The password is \*\*\*[^]*lib\/\*\*\*\.ts:3/);
  assert.deepEqual(momentsOn(t), ['read', 'ready']);
  assert.match(repliesOn(t)[0], /> The password is \\\*\\\*\\\*[^]*> lib\/\\\*\\\*\\\*\.ts:3: and here/);
  for (const text of [JSON.stringify(newEventsOf(t)), ...t.comments('s'), ...repliesOn(t), t.events()]) {
    assert.ok(!text.includes(BOT_PASSWORD), text);
  }
});

test('a secret that is part of an id does not change the id', async () => {
  const { t, poll } = await pausedCard();
  await poll();
  memoOf(t.opts).secrets.push('comment-77');
  comments(t, 77, 'see comment-77');
  await poll();
  assert.deepEqual(newEventsOf(t)[0].comments, [{ id: 'comment-77', author: 'ana', text: 'see ***', place: null }]);
});
