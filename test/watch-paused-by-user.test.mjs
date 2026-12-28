import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, test } from 'node:test';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { DONE, FAILS, GATE, HANG, teamScript } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { now, stopWatchers } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const PAUSED = 'temper is paused. It goes on with this card after: temper resume';
const WAITS_HERE = '🔀 temper: Moved to In Progress\n\nWaits here, as temper is paused';
const GOES_ON = 'temper goes on with this card';
const LOGGED_OUT = [{ apiError: 'authentication_failed', resultEvent: { ...DONE.resultEvent, is_error: true, result: 'no' } }];

afterEach(stopWatchers);

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what);
const untilSessions = (t, times) => pollUntil(t, () => t.calls().length === times, `session ${times} to start`);
const untilBlocked = (t, key = 's') => pollUntil(t, () => t.columnNow(key) === 'Blocked' && memoOf(t.opts).build === null, `${key} to stop`);
const timesWritten = (text) => fake.requests.filter(({ body }) => JSON.stringify(body ?? '').includes(text)).length;

async function stoppedCard(architects, others = {}) {
  const cards = [story(), ...Object.keys(others).map((key) => story({ key, column: 'Backlog' }))];
  const t = await setup({ cards, gates: GATE });
  const works = [architects, ...Object.values(others)];
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(
    Object.assign({}, ...works.map((sessions, i) => teamScript(`KAN-${i + 1}`, { work: { 'architect card': sessions } })))));
  await untilBlocked(t);
  return t;
}

describe('while the user has paused temper', () => {
  for (const [what, ending, bringOn] of [
    ['moved to Ready', [FAILS], (t) => t.move('s', 'Ready')],
    ['that has its answer', session(asksUser('architect')), (t) => t.say('s', 'Answer: Name and price.')],
  ]) {
    test(`a stopped card ${what} says so once, and goes on after the pause`, async () => {
      const t = await stoppedCard([ending, [HANG]]);
      writePause(t.home, 'user');
      await bringOn(t);
      await polls(t, 3);
      assert.equal(t.columnNow('s'), 'In Progress');
      assert.ok(t.comment('s', 'STATUS').includes(`**Now:** ${PAUSED}. **Next:** temper goes on where it stopped.`));
      assert.equal(timesWritten(PAUSED), 1);
      assert.equal(t.comments('s').at(-1), WAITS_HERE);
      clearPause(t.home);
      await untilSessions(t, 2);
      assert.doesNotMatch(t.comment('s', 'STATUS'), /temper is paused/);
    });
  }

  test('and another card is still built, a waiting card says it, also when Kaneo fails at first', async () => {
    const t = await stoppedCard([[FAILS], [HANG]], { b: [[HANG]] });
    await t.move('b', 'Ready');
    await untilSessions(t, 2);
    await t.move('s', 'Ready');
    await poll(t);
    assert.equal(now(t), `${GOES_ON} after KAN-2, which is being built`);
    writePause(t.home, 'user');
    fake.state.failOnce.push('PUT comment');
    await polls(t, 3);
    assert.equal(now(t), PAUSED);
    clearPause(t.home);
    await polls(t, 2);
    assert.equal(now(t), `${GOES_ON} after KAN-2, which is being built`);
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-2']);
  });
});

test('a pause by an update is not told, as it ends by itself, and one by the user that takes its place is', async () => {
  const t = await stoppedCard([[FAILS], [HANG]]);
  writePause(t.home, 'update');
  await t.move('s', 'Ready');
  await polls(t, 2);
  assert.equal(now(t), GOES_ON);
  writePause(t.home, 'user');
  await polls(t, 2);
  assert.equal(now(t), PAUSED);
  assert.equal(timesWritten(PAUSED), 1);
});

test('with a pause and a login that is gone, a card says the pause first, and then the login', async () => {
  const t = await stoppedCard([[FAILS], [HANG]], { b: [LOGGED_OUT, [HANG]] });
  await t.move('b', 'Ready');
  await untilBlocked(t, 'b');
  writePause(t.home, 'user');
  await t.move('s', 'Ready');
  await polls(t, 2);
  assert.equal(now(t), PAUSED);
  clearPause(t.home);
  await polls(t, 2);
  assert.equal(now(t), 'temper goes on with this card once Claude can be used again: see KAN-2');
  await t.move('b', 'Backlog');
  await untilSessions(t, 3);
  assert.equal(sessionTickets(t).at(-1), 'KAN-1');
});
