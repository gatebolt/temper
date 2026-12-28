import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { FAILS, GATE, HANG, teamScript } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { kill, now, rolesThatRan } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { setup, story } from './helpers/watch-setup.mjs';

const ASKS = session(asksUser('architect'));
const GOES_ON = 'temper goes on with this card';
const PAUSED = 'temper is paused. It goes on with this card after: temper resume';

const TRIES = { tries: 400 };

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
const untilSessions = (t, times) => pollUntil(t, () => t.calls().length === times, `session ${times} to start`);
const isHeld = (t) => memoOf(t.opts).stoppedCards.has(t.tasks.s.id);

async function stoppedCard(...architects) {
  const t = await setup({ cards: [story()], gates: GATE });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work: { 'architect card': architects } })));
  await pollUntil(t, () => t.columnNow('s') === 'Blocked' && memoOf(t.opts).build === null, 'the card to stop');
  return t;
}

// The pause of a command keeps the card from starting, and STATUS doesn't tell it.
async function movedAndKilled(t) {
  writePause(t.home, 'update');
  await t.move('s', 'Ready');
  await poll(t);
  assert.deepEqual([t.columnNow('s'), t.calls().length], ['In Progress', 1]);
  await kill(t);
}

describe('a card that temper moved to In Progress, killed before it started', { concurrency: 1 }, () => {
  test('is held again after a restart, says so, and goes on', async () => {
    const t = await stoppedCard([FAILS], [HANG]);
    await movedAndKilled(t);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('s'), isHeld(t), now(t), t.needsYou('s').length], ['In Progress', true, GOES_ON, 1]);
    clearPause(t.home);
    await untilSessions(t, 2);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['In Progress', 1]);
  });

  test('goes on at the first poll when nothing holds it back', async () => {
    const t = await stoppedCard([FAILS], [HANG]);
    await movedAndKilled(t);
    clearPause(t.home);
    await untilSessions(t, 2);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('the same when the user had stopped it by a move to Backlog', async () => {
    const t = await stoppedCard([FAILS], [HANG], [HANG]);
    await t.move('s', 'Ready');
    await untilSessions(t, 2);
    await t.move('s', 'Backlog');
    await pollUntil(t, () => memoOf(t.opts).build === null, 'the card to be let go');
    assert.equal(t.needsYou('s').length, 1);
    writePause(t.home, 'update');
    await t.move('s', 'Ready');
    await poll(t);
    await kill(t);
    clearPause(t.home);
    await untilSessions(t, 3);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['In Progress', 1]);
  });

  test('without an answer to its question, it is not asked the same again', async () => {
    const t = await stoppedCard(ASKS, [HANG]);
    await movedAndKilled(t);
    clearPause(t.home);
    await untilSessions(t, 2);
    assert.deepEqual([t.needsYou('s').length, rolesThatRan(t)], [1, ['architect card', 'architect card']]);
    assert.doesNotMatch(t.comment('s', 'NOTES'), /temper could not tell/);
  });

  test("with an answer that came while temper was off, the role gets it", async () => {
    const t = await stoppedCard(ASKS, [HANG]);
    await movedAndKilled(t);
    await t.say('s', 'Answer: Name and price.');
    clearPause(t.home);
    await untilSessions(t, 2);
    assert.match(t.comment('s', 'NOTES'), /answer: Name and price\./);
    assert.equal(t.needsYou('s').length, 1);
  });

  test("says that it waits for the end of the user's pause", async () => {
    const t = await stoppedCard([FAILS], [HANG]);
    writePause(t.home, 'user');
    await t.move('s', 'Ready');
    await poll(t);
    await kill(t);
    await polls(t, 2);
    assert.deepEqual([now(t), isHeld(t), t.needsYou('s').length], [PAUSED, true, 1]);
  });

  test('is held at the next poll when Kaneo fails while that is told', async () => {
    const t = await stoppedCard([FAILS], [HANG]);
    await movedAndKilled(t);
    let isRefused = false;
    t.fetch = async (url, init) => {
      if (isRefused || !String(init?.body).includes(GOES_ON)) return globalThis.fetch(url, init);
      isRefused = true;
      return new Response('{"message":"down"}', { status: 503 });
    };
    await poll(t);
    assert.deepEqual([isRefused, isHeld(t)], [true, false]);
    await poll(t);
    assert.deepEqual([now(t), isHeld(t), t.needsYou('s').length], [GOES_ON, true, 1]);
  });
});
