import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  notStarted, pullRequestStopped, stopped, stoppedUntilMainIsRight,
} from '../lib/team/core/decisions/stops.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { commit, FAILS, HANG, teamScript, writeFile } from './helpers/build-rig.mjs';
import { write } from './helpers/card-repo.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { now, rolesThatRan } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, MIN, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const ANSWER = 'Answer: Name and price.';
const WITH_ANSWER = '🔀 temper: Moved to In Progress\n\nGoing on with your answer';
const WITHOUT_ANSWER = '🔀 temper: Moved to In Progress\n\nGoing on where it stopped';
const CANNOT_HELP = "🔧 temper: An answer can't bring this card on. Do what its last NEEDS YOU comment says.";
const ASKS = session(asksUser('architect'));

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what);
const isHeld = (t) => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);
const timesSaid = (t, text, key = 's') => t.comments(key).filter((comment) => comment === text).length;
const statusLine = (t) => /\*\*Now:\*\* [^\n]*/.exec(t.comment('s', 'STATUS'))[0];

// The Architect of the first card ends its first session with `ending`. The pause keeps every card from starting.
async function heldCard(ending = ASKS, { cards = [], work = {} } = {}) {
  const t = await setup({ cards: [story(), ...cards] });
  write(t.base, { 'script.json': JSON.stringify({ ...teamScript('KAN-1', { work: { 'architect card': [ending, [HANG]] } }), ...work }) });
  await pollUntil(t, () => t.columnNow('s') === 'Blocked', 'the card to stop');
  assert.equal(isHeld(t), true);
  writePause(t.home, 'user');
  return t;
}

const startsAgain = async (t) => {
  clearPause(t.home);
  await pollUntil(t, () => t.calls().length === 2, 'the Architect to start again');
};

describe('a held card in Blocked', () => {
  test('goes to In Progress once when the user answers, and STATUS says so', async () => {
    const t = await heldCard();
    const before = t.comments('s').length;
    await polls(t, 2);
    assert.equal(t.comments('s').length, before, 'nothing without an answer');
    await t.say('s', 'Answer:');
    await t.say('s', 'My answer: x');
    await poll(t);
    assert.equal(t.columnNow('s'), 'Blocked');
    await t.say('s', ANSWER);
    await polls(t, 3);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.equal(timesSaid(t, WITH_ANSWER), 1);
    assert.equal(statusLine(t), '**Now:** temper has your answer, and goes on with this card. **Next:** temper goes on where it stopped.');
    assert.equal(isHeld(t), true);
    await startsAgain(t);
    assert.equal(isHeld(t), false);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('waits for the card being built, says so, and goes before the next one in Ready', async () => {
    const t = await heldCard(ASKS, { cards: [story({ key: 'b' }), story({ key: 'c' })] });
    const { closed, open } = gate(t);
    write(t.base, { 'script.json': JSON.stringify({
      ...teamScript('KAN-1', { work: { 'architect card': [ASKS, [HANG]] } }),
      ...teamScript('KAN-2', { work: { 'architect card': [closed, FAILS] } }),
    }) });
    clearPause(t.home);
    await pollUntil(t, () => sessionTickets(t).includes('KAN-2'), 'the second card to be built');
    await t.say('s', ANSWER);
    await poll(t);
    assert.equal(now(t), 'temper has your answer, and goes on with this card after KAN-2, which is being built');
    await polls(t, 2);
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-2']);
    open();
    await pollUntil(t, () => t.calls().length === 3, 'the next session');
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-2', 'KAN-1']);
    assert.equal(t.columnNow('c'), 'Ready');
  });

  test('goes on once when Kaneo fails at STATUS, and once when it fails at the move', async () => {
    const t = await heldCard();
    await t.say('s', ANSWER);
    for (const request of ['PUT comment', 'PUT task']) {
      fake.state.failOnce.push(request);
      await assert.rejects(poll(t), { status: 503 });
      assert.equal(t.columnNow('s'), 'Blocked');
    }
    await polls(t, 2);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.equal(timesSaid(t, WITH_ANSWER), 1);
    assert.equal(t.comments('s').filter((text) => text.includes('**STATUS**')).length, 1);
  });

  test('goes on once when the reply to the move is lost', async () => {
    const t = await heldCard();
    await t.say('s', ANSWER);
    fake.state.failOnce.push('POST comment');
    await assert.rejects(poll(t), { status: 503 });
    assert.equal(t.columnNow('s'), 'In Progress');
    await startsAgain(t);
    assert.equal(timesSaid(t, WITH_ANSWER), 0);
    assert.match(t.comment('s', 'NOTES'), /Name and price\./);
    assert.deepEqual(rolesThatRan(t), ['architect card', 'architect card']);
  });

  test('that an answer cannot bring on gets one plain reply for each', async () => {
    const t = await heldCard([FAILS]);
    await polls(t, 2);
    assert.equal(timesSaid(t, CANNOT_HELP), 0);
    for (const times of [1, 2]) {
      await t.say('s', ANSWER);
      await polls(t, 3);
      assert.equal(timesSaid(t, CANNOT_HELP), times);
    }
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  test('that lost its type label is not moved to where nothing would pick it', async () => {
    const t = await heldCard();
    const { taskLabels } = fake.state;
    taskLabels.splice(taskLabels.findIndex(({ taskId }) => taskId === t.tasks.s.id), 1);
    await t.move('s', 'Ready');
    await poll(t);
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.match(t.needsYou('s').at(-1), /This card has no type label/);
  });
});

describe('a held card that the user moves', () => {
  test('to Ready with an answer goes on once, with the answer', async () => {
    const t = await heldCard();
    await t.say('s', ANSWER);
    await t.move('s', 'Ready');
    await poll(t);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.equal(timesSaid(t, WITH_ANSWER), 1);
    await startsAgain(t);
    await polls(t, 2);
    assert.equal(t.calls().length, 2);
    assert.match(t.comment('s', 'NOTES'), /Name and price\./);
  });

  for (const [what, ending] of [['a question', ASKS], ['a role that died', [FAILS]]]) {
    test(`to Ready without an answer goes on, after ${what}`, async () => {
      const t = await heldCard(ending);
      await t.move('s', 'Ready');
      await poll(t);
      assert.equal(t.columnNow('s'), 'In Progress');
      assert.equal(timesSaid(t, WITHOUT_ANSWER), 1);
      assert.equal(statusLine(t), '**Now:** temper goes on with this card. **Next:** temper goes on where it stopped.');
      await startsAgain(t);
      assert.equal(t.needsYou('s').length, 1);
    });
  }

  test('to Backlog waits there, also with an answer, and Ready brings it on with that answer', async () => {
    const t = await heldCard();
    await t.move('s', 'Backlog');
    await t.say('s', ANSWER);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('s'), isHeld(t)], ['Backlog', true]);
    await t.move('s', 'Ready');
    await poll(t);
    assert.equal(timesSaid(t, WITH_ANSWER), 1);
  });

  test('back to Blocked before it starts still goes on with the answer', async () => {
    const t = await heldCard();
    await t.say('s', ANSWER);
    await poll(t);
    await t.move('s', 'Blocked');
    await poll(t);
    assert.equal(t.columnNow('s'), 'In Progress');
  });
});

test('an answered card that waits is not Blocked when GitHub is out of reach for half an hour', async () => {
  const work = [writeFile('.scratch/x.md', 'x'), commit('.scratch/x.md')];
  const t = await heldCard([...ASKS.slice(0, -2), ...work, ...ASKS.slice(-2)]);
  assert.equal(t.ghState().prs.length, 1);
  await t.say('s', ANSWER);
  await poll(t);
  t.setGh({ fail: { 'pr view': 'HTTP 502' } });
  const began = Date.now();
  for (let minute = 5; minute <= 30; minute += 5) {
    t.opts.now = () => began + minute * MIN;
    await poll(t);
  }
  assert.equal(count(t.events(), 'pull/1 failed: HTTP 502'), 6);
  assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['In Progress', 1]);
});

describe('after a restart', () => {
  const LOST = /temper has restarted since it asked, and lost its place in this card\./;
  const ASKED = {
    happened: 'The Engineer asks you.', wayOn: 'answer', options: ['comment `Answer: ...` on this card with your answer.'],
  };
  const saysAsBot = (t, key, content) => fake.state.comments.push({
    id: `bot-${key}-${fake.state.comments.length}`, taskId: t.tasks[key].id, userId: 'u_bot', content, createdAt: new Date().toISOString(),
  });
  const blockedBy = (needs) => `🔀 temper: Moved to Blocked\n\n${needsYouText(needs)}`;
  const blockedCard = async (...comments) => {
    const t = await setup({ cards: [story({ column: 'Blocked' })] });
    for (const comment of comments) saysAsBot(t, 's', comment);
    return t;
  };
  const restart = (t) => { t.opts = { ...t.opts }; };
  const readsOf = (t, key) => fake.requests.filter(({ method, path }) => method === 'GET' && path.endsWith(`/comment/${t.tasks[key].id}`)).length;

  for (const [what, needs] of [
    ['asked the user', ASKED],
    ['waits for Ready', stopped('It failed.', 'feat/x')],
    ['stopped at landing', stoppedUntilMainIsRight('It failed.', 'feat/x')],
  ]) {
    test(`a card that ${what} is told once that temper lost its place`, async () => {
      const t = await blockedCard(blockedBy(needs));
      await polls(t, 3);
      restart(t);
      await polls(t, 2);
      assert.equal(t.needsYou('s').length, 2);
      assert.match(t.needsYou('s')[1], LOST);
      assert.match(t.needsYou('s')[1], /start again: make a new card/);
      assert.equal(t.columnNow('s'), 'Blocked');
    });
  }

  test('a card that this temper held is told so too', async () => {
    const t = await heldCard();
    restart(t);
    await polls(t, 2);
    assert.equal(t.needsYou('s').length, 2);
    assert.match(t.needsYou('s')[1], LOST);
  });

  test('the user is told once, also when the reply of Kaneo is lost', async () => {
    const t = await blockedCard(blockedBy(ASKED));
    fake.state.loseCommentAnswerTo = 'POST';
    await poll(t).catch(() => {});
    await polls(t, 2);
    assert.equal(t.needsYou('s').length, 2);
  });

  for (const [what, ...comments] of [
    ['that never could go on', blockedBy(notStarted('It failed.'))],
    ['whose pull request stopped', blockedBy(pullRequestStopped('It failed.', 'feat/x'))],
    ['that the user put in Blocked'],
    ['that the bot has moved since', blockedBy(ASKED), WITH_ANSWER],
  ]) {
    test(`a card ${what} is told nothing`, async () => {
      const t = await blockedCard(...comments);
      await polls(t, 2);
      assert.deepEqual(t.comments('s'), comments);
    });
  }

  test('an answer gets the plain reply once, and so does the next one', async () => {
    const t = await blockedCard(blockedBy(ASKED));
    await poll(t);
    for (const times of [1, 2]) {
      await t.say('s', ANSWER);
      await polls(t, 3);
      assert.equal(timesSaid(t, CANNOT_HELP), times);
    }
    assert.equal(t.needsYou('s').length, 2);
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  test('held cards are read at every poll, and the other Blocked cards one for each poll', async () => {
    const others = ['b', 'c', 'd'];
    const initiative = { key: 'i', type: 'initiative', column: 'Blocked' };
    const t = await heldCard(ASKS, { cards: [...others.map((key) => story({ key, column: 'Blocked' })), initiative] });
    fake.requests.length = 0;
    await polls(t, 3);
    assert.deepEqual(['s', ...others, 'i'].map((key) => readsOf(t, key)), [3, 1, 1, 1, 0]);
  });
});
