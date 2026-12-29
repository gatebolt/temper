import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, test } from 'node:test';
import { designPath } from '../lib/team/core/card-files.ts';
import { memoOf } from '../lib/watch/options.ts';
import { readStopSteps } from '../lib/watch/stop-steps.ts';
import { architectOf, bash, GOOD_WORK, HANG, TWO_TASKS, workOnTwoTasks, writeFile } from './helpers/build-rig.mjs';
import { isWriteOnCard } from './helpers/each-write.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import {
  building, FILLS_UP, FULL, HALF, inRepo, killedWhen, poll, pollUntil, progressOf, QUOTES, savedAt, SLUG, splitsInto,
  statusOf, timesRan, TRIES, untilBlocked, untilFull, untilRole, whatTemperDid,
} from './helpers/full-memory.mjs';
import { MINUTE } from './helpers/quiet-role.mjs';
import { gate } from './helpers/role-rig.mjs';
import { DOWN, watchUntilStopped } from './helpers/stopped-watcher.mjs';
import { stopWatchers } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count } from './helpers/watch-setup.mjs';

const [, SECOND] = TWO_TASKS;
const DESIGNS = session(...GOOD_WORK['architect card']);
const NEARLY_FULL = { prompt: 124_000 };
const WARNING = 'The Architect has filled 62% of its memory: 124000 of 200000 tokens';
const FRESH = 'started a fresh Architect';
const FRESH_FROM_SAVED = `${FRESH} that goes on from the saved work`;
const HAD_ENDED = 'nothing, as the role had ended';
const GOES_ON = 'The Architect filled its memory, and goes on past the limit';
const OPEN = 'not known yet';
const FULL_AGAIN = 'its memory was full again: see the next block of the same role and task';

afterEach(stopWatchers);

const isFullMemory = (text) => text.includes('**FULL MEMORY**');
const partsOf = (t) => t.comments('s').filter(isFullMemory);
// What each block says after `key`.
const recorded = (t, key) => [...partsOf(t).join('\n').matchAll(new RegExp(`^${key}: (.*)$`, 'gm'))].map(([, value]) => value);
const whatTemperDidOnCard = (t) => recorded(t, 'temper did');
const didAndResult = (t) => whatTemperDidOnCard(t).map((did, index) => [did, recorded(t, 'result')[index]]);
const untilBlocks = (t, times) => pollUntil(t, () => recorded(t, 'full').length === times, `block ${times}`);
const refused = () => new Response('{"message":"down"}', { status: 503 });

// Kaneo answers what is asked, but takes nothing for the card.
function refuseWrites(t) {
  t.fetch = async (url, init) => (isWriteOnCard(url, init) ? refused() : globalThis.fetch(url, init));
  return () => { t.fetch = globalThis.fetch; };
}
// As the watcher does, which polls again after an outage.
const pollAgain = (t) => poll(t).catch((err) => { if (err.status !== 503) throw err; });
const pollAgainUntil = (t, isTrue, what) => waitFor(async () => (await pollAgain(t), isTrue()), what, TRIES);

describe('FULL MEMORY on the card', { concurrency: 1 }, () => {
  test('a split has one block, which gets its result with the plan, and STATUS lists the size of each task that is not finished', async () => {
    const t = await building({
      ...workOnTwoTasks(),
      'architect card': session(...architectOf(...TWO_TASKS, QUOTES)),
      'tech-lead card': [workOnTwoTasks()['tech-lead card'], splitsInto(2, ...TWO_TASKS, QUOTES)],
      'engineer 2': [[writeFile(SECOND.code, HALF), ...FILLS_UP], [HANG]],
    });
    await untilRole(t, 'engineer 1');
    const listOf = (...lines) => ['Estimated size of each task, in percent of the limit of 200000 tokens', ...lines].join('\n  - ');
    assert.ok(statusOf(t).includes(listOf('Task 1: ~45k, 23%', 'Task 2: ~45k, 23%')), statusOf(t));
    await untilBlocks(t, 1);
    const saved = savedAt(t).slice(0, 7);
    assert.deepEqual(didAndResult(t), [['asked the Tech lead to split task 2', OPEN]]);
    assert.deepEqual(['role', 'size', 'saved'].map((key) => recorded(t, key)[0]),
      ['engineer, task 2', '210000 tokens, limit 200000', `commit ${saved}`]);
    assert.equal(inRepo(t, 'show', `${saved}:${SECOND.code}`), HALF);
    await untilRole(t, 'engineer 2', 2);
    assert.deepEqual(didAndResult(t), [['asked the Tech lead to split task 2', 'task 2 became tasks 2 and 3']]);
    assert.ok(statusOf(t).includes(`${listOf('Task 2: ~45k, 23%', 'Task 3: ~45k, 23%')}\n`), statusOf(t));
  });

  test('a fresh role that crashes leaves its block open, and its second try closes it', async () => {
    const t = await building({ 'architect card': [FILLS_UP, [{ exit: 1 }], DESIGNS], 'tech-lead card': [HANG] });
    await untilRole(t, 'architect card', 3);
    assert.match(progressOf(t), /, failed /);
    assert.deepEqual(didAndResult(t), [[FRESH, OPEN]]);
    await untilRole(t, 'tech-lead card');
    assert.deepEqual(didAndResult(t), [[FRESH, 'the fresh Architect finished']]);
  });

  test('a role that goes on while Kaneo takes nothing has one block and one line, and is still looked at when it is quiet', async () => {
    const until = {};
    const t = await building((rig) => {
      until.down = gate(rig);
      return { 'architect card': [FILLS_UP, [until.down.closed, ...FILLS_UP]], 'investigator card': [HANG] };
    });
    await untilRole(t, 'architect card', 2);
    const takeWritesAgain = refuseWrites(t);
    until.down.open();
    await pollAgainUntil(t, () => whatTemperDid(t).length === 2, 'the second full memory');
    for (let i = 0; i < 3; i += 1) await pollAgain(t);
    writeFileSync(t.clockFile, String(15 * MINUTE));
    await pollAgainUntil(t, () => timesRan(t, 'investigator card') === 1, 'the look');
    assert.deepEqual([whatTemperDid(t).length, recorded(t, 'full').length], [2, 1]);
    takeWritesAgain();
    await untilBlocks(t, 2);
    await poll(t);
    assert.deepEqual(didAndResult(t),
      [[FRESH, FULL_AGAIN], ['let the Architect go on past the limit', OPEN]]);
    assert.equal(recorded(t, 'saved')[1], 'nothing');
    assert.equal(count(statusOf(t), GOES_ON), 1);
  });

  test('a block that Kaneo refuses for good is on the card with the next write', async () => {
    const until = {};
    const t = await building((rig) => {
      Object.assign(until, { refusing: gate(rig), done: gate(rig) });
      return {
        'architect card': [FILLS_UP, [until.refusing.closed, FULL, until.done.closed, ...DESIGNS]], 'tech-lead card': [HANG],
      };
    });
    await untilRole(t, 'architect card', 2);
    t.fetch = async (url, init) =>
      (isWriteOnCard(url, init) ? Response.json({ message: 'No.' }, { status: 400 }) : globalThis.fetch(url, init));
    until.refusing.open();
    await untilFull(t, 2);
    assert.equal(recorded(t, 'full').length, 1);
    t.fetch = globalThis.fetch;
    until.done.open();
    await untilRole(t, 'tech-lead card');
    assert.deepEqual(didAndResult(t),
      [[FRESH, FULL_AGAIN], ['let the Architect go on past the limit', 'the Architect finished']]);
  });

  test('when the user is asked, the block names the commit with the unfinished files, and the role that finishes closes it', async () => {
    const until = {};
    const t = await building((rig) => {
      until.again = gate(rig);
      const draft = writeFile(designPath(SLUG), 'half a design');
      return {
        'architect card': [FILLS_UP, [draft, FULL, until.again.closed, ...FILLS_UP], DESIGNS], 'tech-lead card': [HANG],
      };
    });
    await untilFull(t, 2);
    until.again.open();
    await untilBlocked(t);
    assert.deepEqual(didAndResult(t).at(-1), ['stopped the Architect, as only you can say how to go on', OPEN]);
    const [saved] = /[\da-f]{7}$/.exec(recorded(t, 'saved').at(-1));
    assert.equal(inRepo(t, 'show', `${saved}:${designPath(SLUG)}`), 'half a design');
    await t.say('s', 'Answer: Go on.');
    await untilRole(t, 'tech-lead card');
    assert.deepEqual(recorded(t, 'result'),
      [FULL_AGAIN, FULL_AGAIN, 'the Architect finished']);
  });

  test('a role that fills up with nothing written has nothing saved', async () => {
    const t = await building({ 'architect card': [FILLS_UP, [HANG]] });
    await untilRole(t, 'architect card', 2);
    assert.deepEqual([recorded(t, 'saved'), whatTemperDidOnCard(t)], [['nothing'], [FRESH]]);
  });

  test('a later session of the round that adds nothing has nothing saved, though the one before it left work', async () => {
    const until = {};
    const t = await building((rig) => {
      until.again = gate(rig);
      const draft = writeFile(designPath(SLUG), 'half a design');
      return { 'architect card': [[draft, ...FILLS_UP], [FULL, until.again.closed, ...FILLS_UP]] };
    });
    await untilFull(t, 2);
    until.again.open();
    await untilBlocked(t);
    const [first, ...later] = recorded(t, 'saved');
    assert.match(first, /^commit [\da-f]{7}$/);
    assert.deepEqual(later, ['nothing', 'nothing']);
    assert.equal(whatTemperDidOnCard(t)[0], FRESH_FROM_SAVED);
  });

  test('temper is killed once the block is on the card: the same block gets its result after the restart', async () => {
    const t = await building({
      'architect card': [[{ prompt: 100_000 }, ...FILLS_UP], DESIGNS], 'tech-lead card': [HANG],
    });
    await killedWhen(t, () => partsOf(t).length === 1, 'the block to be on the card');
    assert.deepEqual(didAndResult(t), [[FRESH, OPEN]]);
    await untilBlocked(t);
    await t.move('s', 'Ready');
    await untilRole(t, 'tech-lead card');
    assert.deepEqual(didAndResult(t), [[FRESH, 'the fresh Architect finished']]);
    assert.equal(partsOf(t).length, 1);
    assert.doesNotMatch(statusOf(t), /has filled \d+% of its memory/, 'it went from under the warning to full in one step');
  });

  test('Kaneo takes the block and loses the reply: there is one block', async () => {
    const t = await building({ 'architect card': [FILLS_UP, [HANG]] });
    let isLost = false;
    t.fetch = async (url, init) => {
      const response = await globalThis.fetch(url, init);
      if (isLost || !isWriteOnCard(url, init) || !isFullMemory(String(init.body))) return response;
      isLost = true;
      return refused();
    };
    await pollAgainUntil(t, () => timesRan(t, 'architect card') === 2, 'the fresh Architect to start');
    assert.equal(isLost, true);
    assert.deepEqual([partsOf(t).length, didAndResult(t)], [1, [[FRESH, OPEN]]]);
  });

  for (const [what, then, result, next] of [
    ['reports', DESIGNS, 'the Architect finished', ['tech-lead card', 1]],
    ['crashes', [{ exit: 1 }], 'the Architect ended without an accepted report', ['architect card', 2]],
  ]) {
    test(`a role that fills up and ${what} before temper looks has a block, and the card goes on as after any such end`, async () => {
      const until = {};
      const t = await building((rig) => {
        until.noPolls = gate(rig);
        return { 'architect card': [[until.noPolls.closed, FULL, ...then], [HANG]], 'tech-lead card': [HANG] };
      });
      await untilRole(t, 'architect card');
      until.noPolls.open();
      await waitFor(() => !memoOf(t.opts).build.isRunning(), 'the Architect to end');
      await untilRole(t, ...next);
      assert.deepEqual(didAndResult(t), [[HAD_ENDED, result]]);
      assert.equal(count(statusOf(t), 'The Architect had filled its memory when it ended'), 1);
      assert.deepEqual([whatTemperDid(t), t.needsYou('s')], [[], []]);
    });
  }

  test('a role that fills up and asks a question before temper looks has a block with the commit of its unfinished work', async () => {
    const until = {};
    const t = await building((rig) => {
      until.noPolls = gate(rig);
      const draft = writeFile(designPath(SLUG), 'half a design');
      return { 'architect card': [until.noPolls.closed, FULL, draft, ...session(asksUser('architect'))] };
    });
    await untilRole(t, 'architect card');
    until.noPolls.open();
    await waitFor(() => !memoOf(t.opts).build.isRunning(), 'the Architect to end');
    await untilBlocked(t);
    assert.deepEqual(didAndResult(t), [[HAD_ENDED, 'the Architect asked a question']]);
    const [saved] = /[\da-f]{7}$/.exec(recorded(t, 'saved')[0]) ?? [];
    assert.ok(saved, recorded(t, 'saved')[0]);
    assert.equal(inRepo(t, 'show', `${saved}:${designPath(SLUG)}`), 'half a design');
  });

  test('files that can not be saved at a split: the block does not say that the Tech lead was asked', async () => {
    const t = await building({ 'engineer 1': [bash('git checkout -q -b mine'), ...FILLS_UP] });
    await untilBlocked(t);
    assert.deepEqual(whatTemperDid(t), ['the Engineer (task 1): split']);
    assert.deepEqual(didAndResult(t), [['stopped the Engineer, as only you can say how to go on', OPEN]]);
    assert.deepEqual(recorded(t, 'saved'), ['nothing']);
  });

  test('with nothing to save when the user is to be asked, temper stop says that there was none', async () => {
    const until = {};
    const t = await building((rig) => {
      until.again = gate(rig);
      return { 'architect card': [FILLS_UP, [FULL, until.again.closed, ...FILLS_UP]] };
    });
    const { net, stop } = watchUntilStopped(t);
    net.answer = () => (whatTemperDid(t).length === 3 ? DOWN() : null);
    const untilSaid = (times) => waitFor(() => whatTemperDid(t).length === times, `full memory ${times}`);
    await untilSaid(2);
    until.again.open();
    await untilSaid(3);
    await waitFor(() => t.events().includes('watch: waiting — Kaneo unreachable'), 'the outage to be noticed');
    await stop();
    const steps = readStopSteps(t.home).filter(({ kind }) => kind === 'step').map(({ text }) => text);
    assert.ok(steps.some((step) => step.startsWith('Saving its unfinished work... there was none')), steps.join('\n'));
  });
});

describe('the warning at 60% of the limit', { concurrency: 1 }, () => {
  test('is one line for a session, however often temper looks, and nothing is written again', async () => {
    const t = await building({ 'architect card': [NEARLY_FULL, HANG] });
    await pollUntil(t, () => statusOf(t).includes(WARNING), 'the warning');
    let writes = 0;
    t.fetch = async (url, init) => {
      if (isWriteOnCard(url, init)) writes += 1;
      return globalThis.fetch(url, init);
    };
    for (let i = 0; i < 5; i += 1) await poll(t);
    assert.deepEqual([count(statusOf(t), WARNING), writes], [1, 0]);
  });

  test('is there before the line about its end when Kaneo took nothing until the role had ended', async () => {
    const until = {};
    const t = await building((rig) => {
      Object.assign(until, { down: gate(rig), seen: gate(rig) });
      const [skills, ...designs] = DESIGNS;
      return {
        'architect card': [skills, until.down.closed, NEARLY_FULL, until.seen.closed, ...designs], 'tech-lead card': [HANG],
      };
    });
    await untilRole(t, 'architect card');
    const takeWritesAgain = refuseWrites(t);
    until.down.open();
    for (let i = 0; i < 5; i += 1) await pollAgain(t);
    until.seen.open();
    await pollAgainUntil(t, () => t.events().includes('role ended — the Architect'), 'the Architect to end');
    await pollAgain(t);
    assert.ok(!statusOf(t).includes(WARNING));
    takeWritesAgain();
    await untilRole(t, 'tech-lead card');
    assert.equal(count(statusOf(t), WARNING), 1);
    assert.match(statusOf(t), /has filled 62% of its memory[^]*\n- \S+ The Architect: /);
  });
});
