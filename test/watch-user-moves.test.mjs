import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import {
  notStarted, pullRequestStopped, stopped, stoppedUntilMainIsRight,
} from '../lib/team/core/decisions/stops.ts';
import { ANSWER_STEP, needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { commit, FAILS, HANG, teamScript, writeFile } from './helpers/build-rig.mjs';
import { write } from './helpers/card-repo.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { now, rolesThatRan } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, MIN, sessionTickets, setup, story, TOKEN } from './helpers/watch-setup.mjs';

const ON_CARD = { card: 'KAN-1: Add name', builtSoFar: 'Nothing yet.' };
const ANSWER = 'Answer: Name and price.';
const WITH_ANSWER = '🔀 temper: Moved to In Progress\n\nGoing on with your answer';
const WITHOUT_ANSWER = '🔀 temper: Moved to In Progress\n\nGoing on where it stopped';
const CANNOT_HELP = "🔧 temper: An answer can't bring this card on. Do what its last NEEDS YOU comment says.";
const ASKS = session(asksUser('architect'));
const ASKED = {
  happened: 'The Engineer asks you.', wayOn: 'answer',
  choices: [{ want: 'Answer', steps: [ANSWER_STEP], then: 'the Engineer goes on with your answer.' }],
};
const NOTHING_LEFT = 'temper has no work of the team to go on from.';

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what);
const isHeld = (t) => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);
const timesSaid = (t, text, key = 's') => t.comments(key).filter((comment) => comment === text).length;
const statusLine = (t) => /\*\*Now:\*\* [^\n]*/.exec(t.comment('s', 'STATUS'))[0];

// `t.kaneoAnswers(method, path, body, ask)` can give another answer than Kaneo's, or do something before it. `ask` asks Kaneo.
async function watched(options) {
  const t = await setup(options);
  t.kaneoAnswers = () => null;
  t.opts.fetch = async (url, init = {}) => {
    const ask = () => globalThis.fetch(url, init);
    return (await t.kaneoAnswers(init.method ?? 'GET', new URL(url).pathname.replace('/api', ''), String(init.body), ask)) ?? ask();
  };
  return t;
}
const fails = (status) => new Response(JSON.stringify({ message: `it is ${status}` }), { status });

// The Architect of the first card ends its first session with `ending`. The pause keeps every card from starting. It
// is that of a command, as STATUS tells the user's own.
async function heldCard(ending = ASKS, { then = [[HANG]], cards = [], other = [], work = {} } = {}) {
  const t = await watched({ cards: [story(), ...cards], other });
  write(t.base, { 'script.json': JSON.stringify({ ...teamScript('KAN-1', { work: { 'architect card': [ending, ...then] } }), ...work }) });
  await pollUntil(t, () => t.columnNow('s') === 'Blocked', 'the card to stop');
  assert.equal(isHeld(t), true);
  writePause(t.home, 'update');
  return t;
}

function takeTypeOff(t) {
  const { taskLabels } = fake.state;
  const [label] = taskLabels.splice(taskLabels.findIndex(({ taskId }) => taskId === t.tasks.s.id), 1);
  return () => taskLabels.push(label);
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
      await poll(t);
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
    await poll(t);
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
    takeTypeOff(t);
    await t.move('s', 'Ready');
    await poll(t);
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.match(t.needsYou('s').at(-1), /This card has no type label/);
  });

  for (const [what, goOn] of [['', () => {}], [' and the card to Ready', (t) => t.move('s', 'Ready')]]) {
    test(`that got its answer without a type label goes on with it once the user puts the label back${what}`, async () => {
      const t = await heldCard();
      const putTypeBack = takeTypeOff(t);
      await t.say('s', ANSWER);
      await poll(t);
      await t.move('s', 'Ready');
      await poll(t);
      assert.match(t.needsYou('s').at(-1), /This card has no type label/);
      putTypeBack();
      await goOn(t);
      await poll(t);
      assert.equal(timesSaid(t, WITH_ANSWER), 1);
      await startsAgain(t);
      assert.match(t.comment('s', 'NOTES'), /Name and price\./);
    });
  }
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

describe('a held card that waits for its turn in In Progress, and that the user moves', () => {
  const statusEdits = () => fake.requests.filter(({ method, path }) => method === 'PUT' && path.includes('/comment/')).length;

  for (const [column, said] of [
    ['Backlog', 'temper has stopped, as the card was moved to Backlog'],
    ['Done', 'temper has stopped, as the card was moved to Done'],
    ['Blocked', 'temper has stopped, and the card waits for you'],
  ]) {
    test(`to ${column} has that on STATUS after one write, also when Kaneo refused the first one`, async () => {
      const t = await heldCard();
      await t.move('s', 'Ready');
      await poll(t);
      assert.equal(now(t), 'temper goes on with this card');
      await t.move('s', column);
      fake.state.failOnce.push('PUT comment');
      await poll(t);
      assert.equal(now(t), 'temper goes on with this card');
      await poll(t);
      assert.equal(now(t), said);
      const before = statusEdits();
      await polls(t, 3);
      assert.equal(statusEdits(), before);
      assert.deepEqual([t.columnNow('s'), isHeld(t)], [column, true]);
    });
  }
});

describe('an answer is used once,', () => {
  const NEW_ANSWER = 'Answer: Only the date.';
  // The watcher polls again after an outage.
  const pollThrough = (t, isTrue, what) => waitFor(async () => (await poll(t).catch(() => {}), isTrue()), what, { tries: 200 });
  const isTelling = (method, path, body) => method === 'POST' && path.startsWith('/comment/') && body.includes('NEEDS YOU');
  const isBlocking = (method, path) => method === 'PUT' && path.startsWith('/task/status/');
  const notes = (t) => t.comment('s', 'NOTES');

  async function waitsForNewAnswer(t) {
    await pollThrough(t, () => t.calls().length === 2 && isHeld(t), 'the card to stop again');
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), isHeld(t), t.calls().length], ['Blocked', true, 2]);
    assert.doesNotMatch(notes(t), /Only the date/);
    await t.say('s', NEW_ANSWER);
    await pollUntil(t, () => t.calls().length === 3, 'the Architect to go on');
    await polls(t, 3);
    assert.equal(t.calls().length, 3);
    assert.match(notes(t), /Only the date\./);
  }

  // The comment of the second NEEDS YOU fails once, so it does not say that the card moved to Blocked.
  for (const [what, goOn] of [
    ['', async (t) => { await t.say('s', ANSWER); }],
    [', when the user dragged the card to In Progress', async (t) => { await t.say('s', ANSWER); await t.move('s', 'In Progress'); }],
    [', when the comment of the move is lost', async (t) => {
      await t.say('s', ANSWER);
      fake.state.failOnce.push('POST comment');
      await poll(t);
      assert.equal(timesSaid(t, WITH_ANSWER), 0);
    }],
  ]) {
    test(`also when the same question comes again and its comment fails at first${what}`, async () => {
      const t = await heldCard(ASKS, { then: [ASKS, [HANG]] });
      await goOn(t);
      let isFailed = false;
      t.kaneoAnswers = (...request) => {
        if (isFailed || !isTelling(...request)) return null;
        isFailed = true;
        return fails(503);
      };
      clearPause(t.home);
      await waitsForNewAnswer(t);
      assert.equal(isFailed, true);
      assert.ok(t.needsYou('s')[1].startsWith('🔧'));
    });
  }

  for (const [where, losesReplyTo, move] of [
    ['at the move', [isBlocking]],
    ['at the comment', [isTelling]],
    ['at both', [isBlocking, isTelling]],
    ['at the comment, and the user drags the card to In Progress', [isTelling], 'In Progress'],
  ]) {
    test(`when it comes after a question whose reply was lost ${where}`, async () => {
      const t = await watched({ cards: [story()], script: teamScript('KAN-1', { work: { 'architect card': [ASKS, [HANG]] } }) });
      const toLose = [...losesReplyTo];
      t.kaneoAnswers = async (method, path, body, ask) => {
        if (t.calls().length === 0 || toLose.length === 0 || !toLose[0](method, path, body)) return null;
        toLose.shift();
        await ask();
        if (toLose.length === 0) {
          await t.say('s', ANSWER);
          if (move !== undefined) await t.move('s', move);
        }
        return fails(503);
      };
      await pollThrough(t, () => t.calls().length === 2, 'the Architect to go on');
      await polls(t, 3);
      assert.equal(t.calls().length, 2);
      assert.equal(timesSaid(t, WITH_ANSWER), 1);
      assert.match(notes(t), /Name and price\./);
    });
  }

  for (const [what, question] of [['the same', undefined], ['another', 'Which order?']]) {
    test(`and one that comes while the role works does not answer ${what} question after it`, async () => {
      const t = await heldCard();
      const { closed, open } = gate(t);
      const next = session(closed, asksUser('architect', question));
      write(t.base, { 'script.json': JSON.stringify(teamScript('KAN-1', { work: { 'architect card': [ASKS, next, [HANG]] } })) });
      await t.say('s', ANSWER);
      await startsAgain(t);
      await t.say('s', 'Answer: Too late.');
      open();
      await waitsForNewAnswer(t);
      assert.doesNotMatch(notes(t), /Too late/);
    });
  }

  test('and one on a stop that it cannot help does not answer the question after it', async () => {
    const t = await heldCard([FAILS], { then: [ASKS, [HANG]] });
    await t.say('s', ANSWER);
    await t.move('s', 'Ready');
    clearPause(t.home);
    await waitsForNewAnswer(t);
    assert.doesNotMatch(notes(t), /Name and price/);
  });

  test('also when the comments cannot be read just before the question', async () => {
    const t = await watched({ cards: [story()], script: teamScript('KAN-1', { work: { 'architect card': [ASKS, [HANG]] } }) });
    let askedAtFailure = null;
    t.kaneoAnswers = (method, path) => {
      const hasRoleEnded = t.events().includes('watch: role ended');
      if (!hasRoleEnded || askedAtFailure !== null || method !== 'GET' || path !== `/comment/${t.tasks.s.id}`) return null;
      askedAtFailure = t.needsYou('s').length;
      return fails(503);
    };
    await pollThrough(t, () => askedAtFailure !== null && isHeld(t), 'the card to stop');
    assert.deepEqual([askedAtFailure, t.needsYou('s').length], [0, 1]);
    t.kaneoAnswers = () => null;
    await t.say('s', ANSWER);
    await startsAgain(t);
    assert.match(notes(t), /Name and price\./);
  });
});

describe('a move that the user makes at the same moment stays', () => {
  // The user moves the card just before Kaneo answers the first request that `isTheMoment` picks.
  function userMovesAt(t, column, isTheMoment) {
    t.kaneoAnswers = async (method, path) => {
      if (!isTheMoment(method, path)) return null;
      t.kaneoAnswers = () => null;
      await t.move('s', column);
      return null;
    };
  }
  const readsComments = (t) => (method, path) => method === 'GET' && path === `/comment/${t.tasks.s.id}`;

  async function goesOnFromReady(t) {
    await t.move('s', 'Ready');
    await startsAgain(t);
    assert.match(t.comment('s', 'NOTES'), /Name and price\./);
  }

  for (const column of ['Backlog', 'Done']) {
    test(`to ${column}, while temper takes up the answer`, async () => {
      const t = await heldCard();
      await t.say('s', ANSWER);
      userMovesAt(t, column, (method, path) => method === 'PUT' && path.startsWith('/comment/'));
      clearPause(t.home);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), isHeld(t), t.calls().length], [column, true, 1]);
      assert.equal(now(t), `temper has stopped, as the card was moved to ${column}`);
      assert.equal(timesSaid(t, WITH_ANSWER), 0);
      await goesOnFromReady(t);
    });

    test(`to ${column}, while temper claims the card`, async () => {
      const t = await heldCard();
      await t.say('s', ANSWER);
      await poll(t);
      assert.equal(t.columnNow('s'), 'In Progress');
      userMovesAt(t, column, readsComments(t));
      clearPause(t.home);
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), isHeld(t), t.calls().length], [column, true, 1]);
      assert.equal(now(t), `temper has stopped, as the card was moved to ${column}`);
      await goesOnFromReady(t);
    });
  }

  test('to Done, while temper looks at a card that it does not hold', async () => {
    const t = await watched({ cards: [story({ column: 'Blocked' })] });
    fake.state.comments.push({
      id: 'asked', taskId: t.tasks.s.id, userId: 'u_bot', createdAt: new Date().toISOString(),
      content: `🔀 temper: Moved to Blocked\n\n${needsYouText(stopped('It failed.', 'feat/x'), ON_CARD)}`,
    });
    userMovesAt(t, 'Done', readsComments(t));
    await polls(t, 2);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Done', 1]);
  });
});

describe('a card that Kaneo keeps failing on is left out', () => {
  const NOTE = 'KAN-1 watch: note — Kaneo fails on this card, so temper goes on with the others: ';
  const OTHER = { other: [story({ key: 'b' })], work: teamScript('APP-1', { work: { 'architect card': [FAILS] } }) };
  const card = (t) => t.tasks.s.id;
  const refusesMove = (t) => (method, path) => (method === 'PUT' && path === `/task/status/${card(t)}` ? fails(400) : null);
  const refusesInProgress = (t) => (method, path, body) => {
    const { slug } = fake.state.columns.find(({ projectId, name }) => projectId === t.tasks.s.projectId && name === 'In Progress');
    return body.includes(slug) ? refusesMove(t)(method, path) : null;
  };
  const failsAtComments = (t, status = 500) => (method, path) =>
    (method === 'GET' && path === `/comment/${card(t)}` ? fails(status) : null);
  const isNotListed = (t) => async (method, path) => {
    if (method === 'GET' && path === `/task/${card(t)}`) return fails(500);
    if (path !== `/task/tasks/${t.kan.project.id}`) return null;
    const list = await (await globalThis.fetch(`${fake.url}/api${path}`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    for (const column of list.data.columns) column.tasks = column.tasks.filter(({ id }) => id !== card(t));
    return new Response(JSON.stringify(list));
  };

  async function answered() {
    const t = await heldCard(ASKS, OTHER);
    await t.say('s', ANSWER);
    return t;
  }
  const goesOn = (t) => pollUntil(t, () => sessionTickets(t).filter((ticket) => ticket === 'KAN-1').length === 2, 'the card to go on');
  const notHeld = async (needs) => {
    const t = await watched({ cards: [story({ column: needs === null ? 'Ready' : 'Blocked' })], other: OTHER.other, script: OTHER.work });
    if (needs === null) takeTypeOff(t);
    else fake.state.comments.push({
      id: 'asked', taskId: card(t), userId: 'u_bot', createdAt: new Date().toISOString(),
      content: `🔀 temper: Moved to Blocked\n\n${needsYouText(needs, ON_CARD)}`,
    });
    return t;
  };
  const isTold = (text) => (t) => pollUntil(t, () => t.needsYou('s').some((said) => said.includes(text)), 'the user to be told');

  for (const [what, begin, failure, isRightAgain] of [
    ['when it moves a held card from Blocked', answered, refusesMove, goesOn],
    ['when it moves a held card from Ready', async () => { const t = await answered(); await t.move('s', 'Ready'); return t; }, refusesInProgress, goesOn],
    ['when it reads the comments of a held card in Blocked', answered, failsAtComments, goesOn],
    ['when it claims a held card', async () => { const t = await answered(); await poll(t); return t; }, failsAtComments, goesOn],
    ['when a held card is not in the list', answered, isNotListed, goesOn],
    ['when it reads the comments of a card that it does not hold', async () => { const t = await notHeld(ASKED); await t.say('s', ANSWER); return t; },
      failsAtComments, isTold(NOTHING_LEFT)],
    ['when it Blocks a card with no type label', () => notHeld(null), refusesMove, isTold('This card has no type label')],
  ]) {
    test(`${what}: a card on another board is built, and this one goes on later`, async () => {
      const t = await begin();
      t.kaneoAnswers = failure(t);
      clearPause(t.home);
      await pollUntil(t, () => t.columnNow('b') === 'Blocked', 'the other card to be built');
      await polls(t, 4);
      assert.equal(await poll(t), 'idle', 'no loop without a pause');
      assert.equal(count(t.events(), NOTE), 1);
      assert.ok(t.needsYou('s').length <= 1, 'nothing more is said on the card');
      t.kaneoAnswers = () => null;
      await isRightAgain(t);
    });
  }

  test('and the boards still take turns while it fails at the claim', async () => {
    const waiting = ['k2', 'a1', 'a2', 'a3'];
    const [k2, ...other] = waiting.map((key) => story({ key, column: 'Backlog' }));
    const work = Object.assign({}, ...['KAN-2', 'APP-1', 'APP-2', 'APP-3'].map((ticket) =>
      teamScript(ticket, { work: { 'architect card': [FAILS] } })));
    const t = await heldCard(ASKS, { cards: [k2], other, work });
    await t.say('s', ANSWER);
    await poll(t);
    for (const key of waiting) await t.move(key, 'Ready');
    t.kaneoAnswers = failsAtComments(t);
    clearPause(t.home);
    await pollUntil(t, () => waiting.every((key) => t.columnNow(key) === 'Blocked'), 'the others to be built');
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'APP-1', 'KAN-2', 'APP-2', 'APP-3']);
  });

  test('but not when its rights, its key or its whole answer are missing, or it gets too many requests', async () => {
    const t = await heldCard();
    t.kaneoAnswers = failsAtComments(t, 403);
    await poll(t);
    assert.match(t.status().skipped[0].reason, /Kaneo refused a request \(403\)/);
    t.kaneoAnswers = failsAtComments(t, 401);
    await assert.rejects(poll(t), { status: 401 });
    t.kaneoAnswers = failsAtComments(t, 429);
    await assert.rejects(poll(t), { status: 429 });
    t.kaneoAnswers = (...request) => {
      if (failsAtComments(t)(...request) !== null) throw new TypeError('ECONNRESET');
      return null;
    };
    await assert.rejects(poll(t), { status: 0 });
    assert.equal(count(t.events(), NOTE), 0);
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
    const [{ failure }] = JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'));
    assert.deepEqual([failure.count, t.columnNow('s'), t.needsYou('s').length], [minute / 5, 'In Progress', 1]);
  }
  assert.equal(count(t.events(), 'pull/1 failed: HTTP 502'), 1, 'noted once for all six polls');
});

describe('after a restart', () => {
  const saysAsBot = (t, key, content) => fake.state.comments.push({
    id: `bot-${key}-${fake.state.comments.length}`, taskId: t.tasks[key].id, userId: 'u_bot', content, createdAt: new Date().toISOString(),
  });
  const blockedBy = (needs) => `🔀 temper: Moved to Blocked\n\n${needsYouText(needs, ON_CARD)}`;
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
    ['stopped at landing', stoppedUntilMainIsRight('It failed.', 'feat/x', 'main')],
  ]) {
    test(`a card that ${what} is told nothing until the user does something`, async () => {
      const t = await blockedCard(blockedBy(needs));
      await polls(t, 3);
      restart(t);
      await polls(t, 2);
      assert.deepEqual([t.comments('s').length, t.columnNow('s')], [1, 'Blocked']);
    });
  }

  test('an answer on a card without any work of the team is told so once, also when the reply of Kaneo is lost', async () => {
    const t = await blockedCard(blockedBy(ASKED));
    await t.say('s', ANSWER);
    fake.state.loseCommentAnswerTo = 'POST';
    await poll(t).catch(() => {});
    await polls(t, 2);
    assert.equal(t.needsYou('s').length, 2);
    assert.ok(t.needsYou('s')[1].includes(NOTHING_LEFT));
    assert.match(t.needsYou('s')[1], /\*\*B: Start again with a new card\*\*\n1\. Make a new card/);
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

  test('an answer that cannot help gets the plain reply once, and so does the next one', async () => {
    const t = await blockedCard(blockedBy(stopped('It failed.', 'feat/x')));
    await poll(t);
    for (const times of [1, 2]) {
      await t.say('s', ANSWER);
      await polls(t, 3);
      assert.equal(timesSaid(t, CANNOT_HELP), times);
    }
    assert.equal(t.needsYou('s').length, 1);
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  test('held cards are read at every poll, and the other Blocked cards one for each poll', async () => {
    const others = ['b', 'c', 'd'];
    const initiative = { key: 'i', type: 'initiative', column: 'Blocked' };
    const t = await heldCard(ASKS, { cards: [...others.map((key) => story({ key, column: 'Blocked' })), initiative] });
    fake.requests.length = 0;
    await polls(t, 4);
    assert.deepEqual(['s', ...others, 'i'].map((key) => readsOf(t, key)), [4, 1, 1, 1, 1]);
  });
});
