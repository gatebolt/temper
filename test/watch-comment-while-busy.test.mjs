import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { DONE, FAILS, GATE, GOOD_WORK, HANG, teamScript } from './helpers/build-rig.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { noteFileOf, session } from './helpers/fix-sessions.mjs';
import {
  answersComments, commentedCard, comments, DOWN, draftsMade, failsAt, idsOn, momentsOn, POSTING, repliesOn, seenOn, TECH_LEAD_HANGS,
} from './helpers/pr-conversation.mjs';
import { kill, now, pullRequests, rolesThatRan } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, sessionIdOf, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const BUTTON = 'The button should say "Download"';
const LOGGED_OUT = [{ apiError: 'authentication_failed', resultEvent: { ...DONE.resultEvent, is_error: true, result: 'API Error' } }];
const WHY_NOT_JSON = 'Why not JSON?';
const AFTER_KAN_2 = "I have read this. I finish KAN-2 first, then the team starts on it. Don't merge yet.";
const STARTS_NOW = "I have read this, and the team starts on it now. Don't merge yet.";
const AS_SOON_AS_IT_CAN = "I have read this, and the team starts on it as soon as it can. Don't merge yet.";
const NOT_SAID = 'does not say yet that temper read the new comments';

const seen = (text, when, id) => `> ${text}\n\n🔧 temper: ${when}\n\n<!-- temper:pr-reply seen comment-${id} -->`;
const SEEN_BOTH = `> ${BUTTON}\n\n> ${WHY_NOT_JSON}\n\n🔧 temper: ${AS_SOON_AS_IT_CAN}\n\n`
  + '<!-- temper:pr-reply seen comment-1 comment-2 -->';
const polls = async (poll, times) => { for (let i = 0; i < times; i += 1) await poll(); };
const rolesOf = (t, ticket) => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === ticket);
const recordOf = (t) => prStore(join(t.state, 'prs.json')).get(t.tasks.s.id);
const isDraft = (t) => pullRequests(t)[0].draft;
const newestNoteOf = (t) => noteFileOf({ worktree: join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv') }, sessionIdOf(t.calls().at(-1)));

function setWork(t, works) {
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(
    Object.assign({}, ...Object.entries(works).map(([ticket, work]) => teamScript(ticket, { work })))));
}

// KAN-1 is finished, and temper builds KAN-2, whose Architect goes on until the card is moved away.
async function busyCard() {
  const held = await commentedCard({ others: [story({ key: 'b' })] });
  setWork(held.t, { 'KAN-1': TECH_LEAD_HANGS, 'KAN-2': { 'architect card': [HANG] } });
  await held.pollUntil(() => rolesOf(held.t, 'KAN-2').length === 1, 'KAN-2 to be built');
  return held;
}

async function pausedCard() {
  const held = await commentedCard();
  writePause(held.t.home, 'update');
  return held;
}

function refuseMoves(t) {
  t.fetch = async (url, init) => (init?.method === 'PUT' && String(url).includes('/task/status/')
    ? new Response('{"message":"down"}', { status: 503 }) : globalThis.fetch(url, init));
  return () => { t.fetch = globalThis.fetch; };
}

describe('a comment on a finished pull request while temper builds another card', () => {
  test('makes a draft and is answered in the same poll, and only then the other card is finished', async () => {
    const { t, poll, pollUntil } = await busyCard();
    comments(t, 1, BUTTON);
    await poll();
    assert.deepEqual([isDraft(t), seenOn(t), repliesOn(t)], [true, [seen(BUTTON, AFTER_KAN_2, 1)], []]);
    assert.deepEqual([t.columnNow('s'), rolesOf(t, 'KAN-1')], ['In Progress', []]);
    await polls(poll, 3);
    assert.deepEqual([draftsMade(t), seenOn(t).length], [1, 1]);
    await t.move('b', 'Backlog');
    await pollUntil(() => rolesOf(t, 'KAN-1').length === 1, 'the Tech lead of KAN-1');
    assert.match(newestNoteOf(t), /The button should say "Download"/);
    assert.equal(seenOn(t).length, 1);
  });

  test('is answered alone where the repo has no drafts', async () => {
    const { t, poll } = await busyCard();
    t.setGh({ draftsUnavailable: true });
    comments(t, 1, BUTTON);
    await polls(poll, 3);
    assert.deepEqual([isDraft(t), seenOn(t)], [false, [seen(BUTTON, AFTER_KAN_2, 1)]]);
    assert.equal(count(t.events(), 'watch: note'), 0, t.events());
  });

  test('is answered, and the card is sent, when GitHub refuses the draft for good', async () => {
    const { t, poll } = await busyCard();
    t.setGh({ fail: { 'pr ready': 'GraphQL: something is not allowed' } });
    comments(t, 1, BUTTON);
    await polls(poll, 3);
    assert.deepEqual([seenOn(t), t.columnNow('s')], [[seen(BUTTON, AFTER_KAN_2, 1)], 'In Progress']);
    assert.equal(count(t.events(), 'something is not allowed'), 1, t.events());
    assert.deepEqual([draftsMade(t), t.needsYou('s')], [1, []]);
  });

  test('waits for its draft while GitHub is down, and the card does not', async () => {
    const { t, poll } = await busyCard();
    failsAt(t, 'pr ready');
    comments(t, 1, BUTTON);
    await polls(poll, 2);
    assert.deepEqual([seenOn(t), isDraft(t), t.columnNow('s'), recordOf(t).failure], [[], false, 'In Progress', undefined]);
    assert.equal(count(t.events(), `${NOT_SAID}: ${DOWN}`), 1, t.events());
    failsAt(t);
    await polls(poll, 3);
    assert.deepEqual([seenOn(t).length, isDraft(t)], [1, true]);
  });

  test('is answered once when the answer of GitHub to the reply is lost, also when another one comes then', async () => {
    const { t, poll } = await busyCard();
    t.setGh({ postAnswerLost: true });
    comments(t, 1, BUTTON);
    await poll();
    t.setGh({ postAnswerLost: false });
    comments(t, 2, WHY_NOT_JSON);
    await polls(poll, 3);
    assert.deepEqual(seenOn(t), [seen(BUTTON, AFTER_KAN_2, 1), seen(WHY_NOT_JSON, AFTER_KAN_2, 2)]);
    assert.equal(draftsMade(t), 2);
  });

  test('is not told of a card that is over by the time that GitHub takes the reply', async () => {
    const { t, poll, pollUntil } = await busyCard();
    failsAt(t, POSTING);
    comments(t, 1, BUTTON);
    await poll();
    writePause(t.home, 'update');
    await t.move('b', 'Backlog');
    await pollUntil(() => memoOf(t.opts).build === null, 'the build of KAN-2 to end');
    failsAt(t);
    await poll();
    assert.deepEqual(seenOn(t), [seen(BUTTON, AS_SOON_AS_IT_CAN, 1)]);
  });

  test('makes one draft: what the user makes ready by hand stays ready until a newer comment', async () => {
    const { t, poll } = await busyCard();
    comments(t, 1, BUTTON);
    await poll();
    setPullRequest(t, { draft: false });
    await polls(poll, 3);
    assert.deepEqual([isDraft(t), draftsMade(t)], [false, 1]);
    comments(t, 2, WHY_NOT_JSON);
    await polls(poll, 3);
    assert.deepEqual([isDraft(t), draftsMade(t)], [true, 2]);
  });

  test('is answered on its own when another one waits already, and the Tech lead reads both in one round', async () => {
    const { t, poll, pollUntil } = await busyCard();
    comments(t, 1, BUTTON);
    await poll();
    comments(t, 2, WHY_NOT_JSON);
    await poll();
    assert.deepEqual(seenOn(t), [seen(BUTTON, AFTER_KAN_2, 1), seen(WHY_NOT_JSON, AFTER_KAN_2, 2)]);
    assert.match(t.comment('s', 'PROGRESS'), /comment-2/);
    await t.move('b', 'Backlog');
    await pollUntil(() => rolesOf(t, 'KAN-1').length === 1, 'the Tech lead of KAN-1');
    const note = newestNoteOf(t);
    assert.ok(note.includes(BUTTON) && note.includes(WHY_NOT_JSON), note);
  });

  test('joins the fix of red CI that waits already, and the Tech lead goes first', async () => {
    const { t, poll, pollUntil } = await busyCard();
    setPullRequest(t, { checks: ['fail'] });
    await pollUntil(() => recordOf(t).phase === 'building', 'the card to wait for its fix');
    comments(t, 1, BUTTON);
    await poll();
    assert.deepEqual([seenOn(t), isDraft(t)], [[seen(BUTTON, AFTER_KAN_2, 1)], true]);
    await t.move('b', 'Backlog');
    await pollUntil(() => rolesOf(t, 'KAN-1').length === 1, 'a role of KAN-1');
    assert.deepEqual(rolesOf(t, 'KAN-1'), ['tech-lead card']);
    assert.ok(newestNoteOf(t).includes(BUTTON));
  });

  test('is read at the next poll when GitHub fails while the card waits, and the card can still be claimed', async () => {
    const { t, poll } = await busyCard();
    comments(t, 1, BUTTON);
    await poll();
    comments(t, 2, WHY_NOT_JSON);
    failsAt(t, 'api repos/o/app/pulls/1');
    await poll();
    assert.deepEqual([seenOn(t).length, recordOf(t).failure], [1, undefined]);
    failsAt(t);
    await poll();
    assert.equal(seenOn(t).length, 2);
  });

  test('is answered once though Kaneo refuses the move of the card', async () => {
    const { t, poll } = await busyCard();
    const takeMoves = refuseMoves(t);
    comments(t, 1, BUTTON);
    await polls(poll, 3);
    assert.deepEqual([t.columnNow('s'), isDraft(t), seenOn(t).length], ['In Review', true, 1]);
    takeMoves();
    await polls(poll, 3);
    assert.deepEqual([t.columnNow('s'), seenOn(t).length, draftsMade(t)], ['In Progress', 1, 1]);
  });

  test('is told that the team has stopped when the user moves its card away', async () => {
    const { t, poll } = await busyCard();
    comments(t, 1, BUTTON);
    await poll();
    await t.move('s', 'Backlog');
    await polls(poll, 3);
    assert.deepEqual([momentsOn(t), idsOn(t), seenOn(t).length], [['stopped'], [['comment-1']], 1]);
    assert.match(repliesOn(t)[0], /^🔧 temper: the team has stopped: the card was moved to Backlog\. What is needed, on the card KAN-1: move it to Ready/);
  });
});

describe('a comment on a finished pull request while no card is built', () => {
  test('says that the team starts now, and it does', async () => {
    const { t, poll, pollUntil } = await commentedCard();
    comments(t, 1, BUTTON);
    await poll();
    assert.deepEqual([seenOn(t), isDraft(t)], [[seen(BUTTON, STARTS_NOW, 1)], true]);
    await pollUntil(() => rolesThatRan(t).length === 1, 'the Tech lead to start');
  });

  test('says "as soon as it can" during a pause', async () => {
    const { t, poll } = await pausedCard();
    comments(t, 1, BUTTON);
    await polls(poll, 2);
    assert.deepEqual([seenOn(t), isDraft(t)], [[seen(BUTTON, AS_SOON_AS_IT_CAN, 1)], true]);
  });

  test('is not lost when another one comes before GitHub takes the reply', async () => {
    const { t, poll } = await pausedCard();
    failsAt(t, POSTING);
    comments(t, 1, BUTTON);
    await poll();
    comments(t, 2, WHY_NOT_JSON);
    await poll();
    failsAt(t);
    await polls(poll, 2);
    assert.deepEqual(seenOn(t), [SEEN_BOTH]);
  });

  test('says "as soon as it can" when Kaneo refuses the move of the card', async () => {
    const { t, poll } = await commentedCard();
    refuseMoves(t);
    comments(t, 1, BUTTON);
    await polls(poll, 2);
    assert.deepEqual([t.columnNow('s'), seenOn(t)], ['In Review', [seen(BUTTON, AS_SOON_AS_IT_CAN, 1)]]);
  });

  test('is not answered when the user has moved the waiting card to In Review', async () => {
    const { t, poll } = await pausedCard();
    comments(t, 1, BUTTON);
    await poll();
    await t.move('s', 'In Review');
    await poll();
    comments(t, 2, WHY_NOT_JSON);
    await polls(poll, 2);
    assert.deepEqual([seenOn(t).length, momentsOn(t), draftsMade(t)], [1, ['stopped'], 1]);
    assert.match(now(t), /^temper has stopped/);
    await t.move('s', 'In Progress');
    await polls(poll, 2);
    assert.equal(seenOn(t).at(-1), seen(WHY_NOT_JSON, AS_SOON_AS_IT_CAN, 2));
  });

  test('is not answered after the stop when GitHub refused the draft until the user moved the card to In Review', async () => {
    const { t, poll } = await pausedCard();
    failsAt(t, 'pr ready');
    comments(t, 1, BUTTON);
    await poll();
    await t.move('s', 'In Review');
    await poll();
    failsAt(t);
    await polls(poll, 2);
    assert.deepEqual([seenOn(t), momentsOn(t), isDraft(t)], [[], ['stopped'], false]);
  });

  test('says "as soon as it can" when another card is to go on too', async () => {
    const { t, poll, pollUntil } = await commentedCard({ others: [story({ key: 'b' })] });
    setWork(t, { 'KAN-1': TECH_LEAD_HANGS, 'KAN-2': { 'architect card': [FAILS] } });
    await pollUntil(() => t.columnNow('b') === 'Blocked' && memoOf(t.opts).build === null, 'KAN-2 to stop');
    await t.move('b', 'Ready');
    comments(t, 1, BUTTON);
    await poll();
    assert.deepEqual(seenOn(t), [seen(BUTTON, AS_SOON_AS_IT_CAN, 1)]);
  });
});

test('a comment while Claude has no login says "as soon as it can", and STATUS goes on to name the card to look at', async () => {
  const { t, poll, pollUntil } = await commentedCard({ others: [story({ key: 'b' })] });
  setWork(t, { 'KAN-1': TECH_LEAD_HANGS, 'KAN-2': { 'architect card': LOGGED_OUT } });
  await pollUntil(() => t.columnNow('b') === 'Blocked' && memoOf(t.opts).build === null, 'KAN-2 to be Blocked');
  for (const [times, text] of [[1, BUTTON], [2, WHY_NOT_JSON]]) {
    comments(t, times, text);
    await polls(poll, 2);
    assert.equal(seenOn(t).at(-1), seen(text, AS_SOON_AS_IT_CAN, times));
    assert.equal(now(t), 'temper goes on with this card once Claude can be used again: see KAN-2');
  }
});

test('250 comments make three rounds, each comment is in one note, and GitHub takes every reply', async () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ id: i + 1, body: `n${i + 1}n ${'*'.repeat(400)}`,
    created_at: '2026-12-20T10:00:00Z', user: { login: 'ana', type: 'User' } }));
  const noChange = (times) => answersComments(...Array(times).fill('no change — the design asks for it'));
  const { t, pollUntil } = await commentedCard({ work: { 'tech-lead card': [noChange(100), noChange(100), noChange(50)] } });
  setPullRequest(t, { comments: many, updatedAt: 'with many comments' });
  await pollUntil(() => momentsOn(t).filter((moment) => moment === 'read').length === 3 && momentsOn(t).at(-1) === 'ready', 'three rounds');
  const { worktree } = memoOf(t.opts).finishedCards.get(t.tasks.s.id);
  const notes = t.calls().map((call) => noteFileOf({ worktree: worktree.path }, sessionIdOf(call)));
  assert.deepEqual(notes.map((note) => many.filter(({ id }) => note.includes(`n${id}n `)).length), [100, 100, 50]);
  assert.deepEqual(new Set(idsOn(t).flat()).size, 250);
  assert.ok(!t.events().includes('not posted yet') && !t.events().includes(NOT_SAID), t.events());
});

test('temper is killed before and after the reply to two comments: it comes once, with one draft', async () => {
  const t = await setup({ cards: [story()], gates: GATE,
    script: teamScript('KAN-1', { work: { 'tech-lead card': [session(...GOOD_WORK['tech-lead card']), [HANG]] } }) });
  t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
  const poll = () => runCycle(t.opts);
  await waitFor(async () => (await poll(), now(t) === 'the pull request is ready to merge'), 'the card to be ready', { tries: 400 });
  writePause(t.home, 'update');
  failsAt(t, POSTING);
  comments(t, 1, BUTTON);
  await poll();
  comments(t, 2, WHY_NOT_JSON);
  await poll();
  assert.deepEqual([t.columnNow('s'), seenOn(t)], ['In Progress', []]);
  await kill(t);
  failsAt(t);
  const before = draftsMade(t);
  await polls(poll, 3);
  assert.deepEqual([seenOn(t), draftsMade(t) - before], [[SEEN_BOTH], 1]);
  await kill(t);
  await polls(poll, 3);
  assert.deepEqual([seenOn(t).length, draftsMade(t) - before], [1, 1]);
  clearPause(t.home);
  await waitFor(async () => (await poll(), rolesThatRan(t).filter((role) => role === 'tech-lead card').length === 2), 'the Tech lead');
});
