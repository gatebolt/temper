import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { markText } from '../lib/team/core/pull-request/reply-mark.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { memoOf } from '../lib/watch/options.ts';
import { BRANCH, CODE, GATE, GOOD_WORK, HANG, teamScript } from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { cleanCheckOf, session } from './helpers/fix-sessions.mjs';
import {
  answersComments, commentedCard, comments, commentsOnLine, failsAt, idsOn, momentsOn, NOTHING_TO_CHANGE, ONE_CHANGE, POSTING, READING, readsOfComments,
  readsOfUpdatedAt, repliesOn, userPushes,
} from './helpers/pr-conversation.mjs';
import { gate } from './helpers/role-rig.mjs';
import { filesAt, now, pullRequests, rolesThatRan, TEAM, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { BOT_PASSWORD, fake, setup, story } from './helpers/watch-setup.mjs';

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
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const setScript = (t, work) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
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
    comments(t, 1, '🔧 temper: the team is done. Ready to merge.', { login: 'owner' });
    await polls(poll, 2);
    assert.deepEqual([t.columnNow('s'), newEventsOf(t)], ['In Review', []]);
  });

  test('that is written while the team works is not read, and starts the next round once the card is finished again', async () => {
    const { t, poll, pollUntil } = await commentedCard();
    const { closed, open } = gate(t);
    setScript(t, { 'tech-lead card': [[closed, ...NOTHING_TO_CHANGE['tech-lead card']], [HANG]] });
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
    // Three times, as the same updated_at is read twice.
    for (let times = 0; times < 3; times += 1) {
      await polls(poll, 2);
      assert.deepEqual([t.columnNow('s'), newEventsOf(t), repliesOn(t)], ['Testing', [], []]);
      await t.move('s', 'In Review');
    }
    conversation.comments = readAll;
    await poll();
    assert.deepEqual([t.columnNow('s'), takenOf(t)], ['In Progress', [['comment-1']]]);
  });

  test('is not taken again when the user deletes the reply to it', async () => {
    const { t, poll, pollUntil } = await commentedCard({ work: NOTHING_TO_CHANGE });
    comments(t, 1, BUTTON);
    await pollUntil(() => momentsOn(t).includes('ready'), 'the last reply');
    setPullRequest(t, { comments: pullRequests(t)[0].comments.slice(0, 1), updatedAt: 'without the replies' });
    await polls(poll, 3);
    const before = readsOfComments(t);
    await polls(poll, 2);
    assert.equal(readsOfComments(t), before);
    assert.deepEqual([techLeadsOf(t), takenOf(t), repliesOn(t)], [1, [['comment-1']], []]);
  });

  test('has the commits that the user pushed in the branch before the Tech lead starts', async () => {
    const { t, pollUntil } = await commentedCard();
    const pushed = userPushes(t, { 'lib/user.ts': 'export const theirs = 1;\n' });
    comments(t, 1, BUTTON);
    await pollUntil(techLeadStarts(t), 'the Tech lead to start');
    assert.equal(git(worktreeOf(t), 'merge-base', 'HEAD', pushed), pushed);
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
  const mark = (moment, ...ids) => `🔧 temper: words.\n\n${markText({ moment, ids, unclear: [] })}`;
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
    assert.deepEqual(repliesOn(t), [`> ${BUTTON}\n\n${CANNOT_ACT}\n\n${markText({ moment: 'restarted', ids: ['comment-1'], unclear: [] })}`]);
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

  for (const [what, options, changes] of [
    ['a pull request that is left to the user', { card: { column: 'Blocked' }, phase: 'blocked' }, {}],
    ["a project's pull request", { card: { column: 'In Progress' }, phase: 'building' }, { kind: 'project' }],
  ]) {
    test(`nothing is said on ${what}`, async () => {
      const { t, poll } = await pausedCard(options);
      prStore(join(t.state, 'prs.json')).update(t.tasks.s.id, changes);
      comments(t, 1, BUTTON);
      comments(t, 2, mark('read', 'comment-1'), { login: 'owner' });
      comments(t, 3, WHY_NOT_JSON);
      restart(t);
      await polls(poll, 3);
      assert.deepEqual([momentsOn(t), readsOfUpdatedAt(t)], [['read'], 0]);
    });
  }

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

describe('the whole way, from a comment to "Ready to merge"', () => {
  const quoted = (text) => `> ${text}`;
  const marked = (moment, ...ids) => `<!-- temper:pr-reply ${[moment, ...ids].join(' ')} -->`;
  const post = (...paragraphs) => paragraphs.join('\n\n');
  const CHANGE_ANSWER = '🔧 temper: Tech lead: the button says "Download". The Engineer makes this change.';
  const CHANGED = '🔧 temper: Engineer: The button now says "Download", with a test that failed first (9c4d7b3).';
  const PASSED = '🔧 temper: the Reviewer, QA and the Check have passed the change. Ready to merge.';
  const TEAM_IS_DONE = '🔧 temper: the team is done. Ready to merge.';
  const DONT_MERGE = "Don't merge yet.";
  const hasReplies = (t, times) => () => repliesOn(t).length === times;

  test('the watcher builds a card, and then the change that a comment on its pull request asks for', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: {
      ...ONE_CHANGE,
      'tech-lead card': [session(...GOOD_WORK['tech-lead card']), ONE_CHANGE['tech-lead card']],
      'check card': [session(...GOOD_WORK['check card']), cleanCheckOf(GATE)],
    } }) });
    t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
    const watcher = watch(t);
    try {
      await waitFor(() => now(t) === READY_TO_MERGE, 'the card to be built');
      assert.deepEqual(repliesOn(t), []);
      comments(t, 1, BUTTON);
      await waitFor(hasReplies(t, 3), 'the last reply');
      await waitFor(() => now(t) === READY_TO_MERGE, 'STATUS to say so');
    } finally {
      await watcher.stop();
    }
    assert.deepEqual(repliesOn(t), [
      post(quoted(BUTTON), CHANGE_ANSWER, DONT_MERGE, marked('read', 'comment-1')),
      post(CHANGED, marked('changed-9c4d7b3', 'comment-1')),
      post(PASSED, marked('ready', 'comment-1')),
    ]);
    assert.deepEqual(rolesThatRan(t), [...TEAM, 'tech-lead card', 'engineer card', 'reviewer card', 'qa card', 'check card']);
    assert.deepEqual([t.columnNow('s'), pullRequests(t).length, pullRequests(t)[0].draft, t.needsYou('s')], ['In Review', 1, false, []]);
    const { remote } = t.repos['o/app'];
    assert.match(git(t.base, '--git-dir', remote, 'show', `${BRANCH}:${CODE}`), /version = 2/);
    assert.deepEqual(filesAt(t, BRANCH).filter((file) => file.startsWith('.scratch/')), []);
  });

  test('with nothing to change, only the Tech lead works', async () => {
    const { t, poll, pollUntil } = await commentedCard({ work: NOTHING_TO_CHANGE });
    comments(t, 1, WHY_NOT_JSON);
    await pollUntil(hasReplies(t, 2), 'the last reply');
    await polls(poll, 3);
    assert.deepEqual(repliesOn(t), [
      post(quoted(WHY_NOT_JSON), '🔧 temper: Tech lead: no change needed: the design asks for it.', marked('read', 'comment-1')),
      post(TEAM_IS_DONE, marked('ready', 'comment-1')),
    ]);
    assert.deepEqual(rolesThatRan(t), ['tech-lead card']);
    assert.deepEqual([t.columnNow('s'), pullRequests(t)[0].draft], ['In Review', false]);
  });

  test('a change, and a comment during the work that needs none, end with one "Ready to merge" that names both', async () => {
    const { t, poll, pollUntil } = await commentedCard();
    const { closed, open } = gate(t);
    setScript(t, { ...ONE_CHANGE, 'engineer card': [closed, ...ONE_CHANGE['engineer card']],
      'tech-lead card': [ONE_CHANGE['tech-lead card'], NOTHING_TO_CHANGE['tech-lead card']] });
    comments(t, 1, BUTTON);
    await pollUntil(() => rolesThatRan(t).includes('engineer card'), 'the Engineer to start');
    comments(t, 2, WHY_NOT_JSON);
    open();
    await pollUntil(hasReplies(t, 4), 'the last reply');
    await polls(poll, 3);
    assert.deepEqual(momentsOn(t), ['read', 'changed-9c4d7b3', 'read', 'ready']);
    assert.equal(repliesOn(t).at(-1), post(PASSED, marked('ready', 'comment-1', 'comment-2')));
  });

  const MOVE = 'Move the button up';
  const WHICH = 'which of the two buttons do you mean?';
  const ASKED = `🔧 temper: Tech lead: ${WHICH} Please answer in a new comment.`;
  const STILL_OPEN = "The Tech lead's question about the comment above is still open. "
    + 'Answer it in a new comment, or merge without an answer.';
  const DONE_BUT_OPEN = `🔧 temper: the team is done. ${STILL_OPEN}`;

  // Until the round is over that asked what the first comment means. `later` are the Tech lead's next sessions.
  async function askedAboutMove(...later) {
    const held = await commentedCard({ work: { ...ONE_CHANGE, 'tech-lead card': [answersComments(`unclear — ${WHICH}`), ...later] } });
    comments(held.t, 1, MOVE);
    await held.pollUntil(hasReplies(held.t, 2), 'the round to be over');
    return held;
  }

  test('an unclear comment is asked about, and the answer to it makes the change', async () => {
    const { t, poll, pollUntil } = await commentedCard();
    const { closed, open } = gate(t);
    setScript(t, { ...ONE_CHANGE, 'tech-lead card': [
      answersComments(`unclear — ${WHICH}`),
      [closed, ...answersComments('change — the top button moves up', 'no change — it says which button is meant')],
    ] });
    comments(t, 1, MOVE);
    await pollUntil(hasReplies(t, 2), 'the round to be over');
    assert.equal(repliesOn(t)[0], post(quoted(MOVE), ASKED, marked('read', 'comment-1?')));
    assert.equal(repliesOn(t)[1], post(quoted(MOVE), DONE_BUT_OPEN, marked('ready', 'comment-1')));
    assert.deepEqual(t.needsYou('s'), [], 'the card asks nothing');
    await polls(poll, 3);
    assert.deepEqual([techLeadsOf(t), repliesOn(t).length], [1, 2], 'an open question starts nothing');
    comments(t, 2, 'the top one');
    await pollUntil(techLeadStarts(t, 2), 'the second round');
    const startMessage = t.prompts().at(-1);
    for (const folder of ['handoffs', 'notes']) assert.ok(startMessage.includes(`\`.scratch/kan-1-export-csv/${folder}/\``), folder);
    const roundIn = (folder, round) => {
      const path = join(worktreeOf(t), '.scratch', 'kan-1-export-csv', folder);
      return readFileSync(join(path, readdirSync(path).find((file) => file.startsWith(`card.tech-lead.r${round}.`))), 'utf8');
    };
    assert.match(roundIn('handoffs', 2), /- P1 — unclear — which of the two buttons do you mean\?/);
    assert.match(roundIn('notes', 2), /Move the button up/);
    assert.match(roundIn('notes', 3), /P1[^]*Move the button up[^]*P2[^]*the top one/);
    open();
    await pollUntil(hasReplies(t, 5), 'the last reply');
    assert.deepEqual(momentsOn(t).slice(2), ['read', 'changed-9c4d7b3', 'ready']);
    assert.ok(repliesOn(t)[2].startsWith(`${quoted(MOVE)}\n\n🔧 temper: Tech lead: the top button moves up.`), repliesOn(t)[2]);
    assert.equal(repliesOn(t).at(-1), post(PASSED, marked('ready', 'comment-1', 'comment-2')));
  });

  test('a later comment about something else leaves the question open, and the last reply says so', async () => {
    const { t, pollUntil } = await askedAboutMove(answersComments(`unclear — ${WHICH}`, 'change — the button says "Download"'));
    comments(t, 2, BUTTON);
    await pollUntil(hasReplies(t, 5), 'the last reply');
    assert.equal(repliesOn(t)[2],
      post(quoted(MOVE), ASKED, quoted(BUTTON), CHANGE_ANSWER, DONT_MERGE, marked('read', 'comment-1?', 'comment-2')));
    assert.equal(repliesOn(t)[4], post(quoted(MOVE),
      `🔧 temper: the Reviewer, QA and the Check have passed the change. ${STILL_OPEN}`, marked('ready', 'comment-1', 'comment-2')));
  });

  test('a restart before the last reply changes nothing in it', async () => {
    const { t, poll, pollUntil } = await commentedCard({ work: { 'tech-lead card': answersComments(`unclear — ${WHICH}`) } });
    setPullRequest(t, { checks: ['pending'] });
    comments(t, 1, MOVE);
    await pollUntil(() => heldOf(t) !== undefined && recordOf(t).phase === 'ci' && momentsOn(t).length === 1, 'the checks to be waited for');
    t.opts = { ...t.opts };
    await polls(poll, 2);
    assert.deepEqual(momentsOn(t), ['read']);
    setPullRequest(t, { checks: ['pass'] });
    await pollUntil(hasReplies(t, 2), 'the last reply');
    await polls(poll, 3);
    assert.deepEqual(repliesOn(t).slice(1), [post(quoted(MOVE), DONE_BUT_OPEN, marked('ready', 'comment-1'))]);
  });

  test('a question about a comment that the user deletes is not in the last reply', async () => {
    const { t, pollUntil } = await askedAboutMove(answersComments('unclear — which one?', 'no change — it is so'));
    const [, ...others] = pullRequests(t)[0].comments;
    setPullRequest(t, { comments: others });
    comments(t, 2, WHY_NOT_JSON);
    await pollUntil(hasReplies(t, 4), 'the last reply');
    assert.equal(repliesOn(t).at(-1), post(TEAM_IS_DONE, marked('ready', 'comment-1', 'comment-2')));
  });

  test('a secret in a comment whose question is open is not in the last reply', async () => {
    const { t, pollUntil } = await commentedCard({ work: { 'tech-lead card': answersComments(`unclear — ${WHICH}`) } });
    comments(t, 1, `Use ${BOT_PASSWORD} here`);
    await pollUntil(hasReplies(t, 2), 'the last reply');
    assert.equal(repliesOn(t)[1], post(quoted('Use \\*\\*\\* here'), DONE_BUT_OPEN, marked('ready', 'comment-1')));
  });
});
