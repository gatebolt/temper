import assert from 'node:assert/strict';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { showStop } from '../lib/vm/show-stop.ts';
import { writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { CODE, GATE, GOOD_WORK, HANG, teamScript, writeFile } from './helpers/build-rig.mjs';
import { fakeVm } from './helpers/fake-vm.ts';
import { session } from './helpers/fix-sessions.mjs';
import { INVESTIGATOR_LOOKED, longCall, MINUTE, SAYS_WORKING } from './helpers/quiet-role.mjs';
import { gate } from './helpers/role-rig.mjs';
import { addSubTicket } from './helpers/sub-tickets-on-board.mjs';
import { inColumn, rolesThatRan, roleStarted, stopWatchers, TEAM, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, leaveToLanding, setup, sleep, story } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

const LANDS = { key: 'l', type: 'story', column: 'Backlog' };
const label = (t, key, { board } = t.kan) => board.label(t.tasks[key].id, 'ready-to-land');

// The first landing lasts until `end` is called, or until temper stops.
function longLanding() {
  const started = Promise.withResolvers();
  const ended = Promise.withResolvers();
  const landed = [];
  return {
    landed,
    started: started.promise,
    end: ended.resolve,
    land: async ({ card, board, signal }) => {
      started.resolve();
      signal?.addEventListener('abort', ended.resolve, { once: true });
      await ended.promise;
      if (signal?.aborted) return { ok: false, reason: 'stopped', aborted: true };
      // Before the move, as a test can see that at once.
      landed.push(card.ticket);
      await board.unlabel(card.id, 'ready-to-land');
      await board.moveCard(card.id, 'In Review', 'PR open');
      return { ok: true };
    },
  };
}

// KAN-1 is built by a real team while another card lands: KAN-2, or APP-1. After a landing only its own board is read
// again.
async function teamWith(work, { isOnOtherBoard = false } = {}) {
  const landing = longLanding();
  const cards = isOnOtherBoard ? { cards: [story()], other: [LANDS] } : { cards: [story(), LANDS] };
  const t = await setup({ ...cards, gates: GATE, land: landing.land });
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  return { t, landing };
}

async function untilLanding(t, landing, linked = t.kan) {
  await label(t, 'l', linked);
  await landing.started;
}

describe('while another card lands', () => {
  test('the end of a role is seen, and the next one starts', async () => {
    const { t, landing } = await teamWith({});
    const role = gate(t);
    const architect = [role.closed, ...session(...GOOD_WORK['architect card'])];
    const work = { 'architect card': architect, 'tech-lead card': [HANG] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
    watch(t);
    await roleStarted(t, 'architect card');
    await untilLanding(t, landing);
    role.open();
    await roleStarted(t, 'tech-lead card');
    assert.deepEqual(landing.landed, []);
    const { ticket, phase } = t.status().current;
    assert.deepEqual({ ticket, phase }, { ticket: 'KAN-2', phase: 'land' });
    landing.end();
    await inColumn(t, 'In Review', 'l');
    await waitFor(() => t.status().current?.ticket === 'KAN-1', 'the status to name the card that is built');
    assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card']);
  });

  test('a quiet role gets its look', async () => {
    const { t, landing } = await teamWith({});
    const call = longCall(t);
    const work = { 'architect card': [call.action, HANG], 'investigator card': SAYS_WORKING };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
    watch(t);
    await waitFor(call.hasStarted, 'the Architect to be quiet');
    await untilLanding(t, landing);
    await sleep(500);
    writeFileSync(t.clockFile, String(15 * MINUTE));
    await waitFor(() => count(t.comment('s', 'STATUS'), INVESTIGATOR_LOOKED) === 1, 'the look on the card');
    assert.deepEqual(landing.landed, []);
  });

  test('a card that is finished meanwhile lands next, and its team does not start again', async () => {
    const { t, landing } = await teamWith({}, { isOnOtherBoard: true });
    const role = gate(t);
    const work = { 'check card': [role.closed, ...session(...GOOD_WORK['check card'])] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
    watch(t);
    await roleStarted(t, 'check card');
    await untilLanding(t, landing, t.app);
    role.open();
    await waitFor(() => t.labelsNow('s').includes('ready-to-land'), 'the team to finish');
    assert.deepEqual(landing.landed, []);
    landing.end();
    await inColumn(t, 'In Review');
    assert.deepEqual([landing.landed, rolesThatRan(t)], [['APP-1', 'KAN-1'], TEAM]);
    assert.equal(count(t.events(), 'the team is done — ready to land'), 1, t.events());
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('a claim that was halfway is not taken for a move by the user', async () => {
    const { t, landing } = await teamWith({ 'architect card': [HANG] }, { isOnOtherBoard: true });
    let isRefused = false;
    t.opts.fetch = async (url, init) => {
      if (isRefused || init?.method !== 'PUT' || !String(url).includes('/task/status/')) return globalThis.fetch(url, init);
      isRefused = true;
      await label(t, 'l', t.app);
      throw new TypeError('ECONNREFUSED');
    };
    watch(t);
    await landing.started;
    assert.deepEqual([isRefused, t.columnNow('s')], [true, 'Ready']);
    await roleStarted(t, 'architect card');
    landing.end();
    await waitFor(() => t.events().includes('watch: resumed'), 'the poll with the landing to end');
    assert.doesNotMatch(t.events(), /role ended/);
    assert.deepEqual([t.columnNow('l'), t.columnNow('s')], ['In Review', 'In Progress']);
  });
});

const unclaimed = { key: 's', type: 'story', column: 'Backlog' };

// A build whose polls do what `tick` says, and a card that is ready to land. `tick` gets the number of the poll.
async function builtBesideLanding(tick, { land, pollMs = 50, signal, isReadyToLand = 'l' } = {}) {
  const landing = longLanding();
  const t = await setup({ cards: [unclaimed, LANDS], land: land ?? landing.land });
  Object.assign(t.opts, { pollMs: () => pollMs, ...(signal ? { signal } : {}) });
  await runCycle(t.opts);
  const m = memoOf(t.opts);
  const seen = { ticks: 0, backUps: 0, isOver: false, tickets: null };
  m.build = {
    card: await t.card('s'),
    claimedOn: m.ctxs[0],
    backUp: async () => { seen.backUps += 1; },
    tick: async () => {
      seen.ticks += 1;
      await tick?.(seen.ticks, seen);
      return seen.isOver ? 'finished' : 'working';
    },
    moveSubTickets: async ({ cards, subTickets }) => {
      seen.tickets = [cards, subTickets].map((listed) => listed.map(({ ticket }) => ticket));
    },
    isRunning: () => !seen.isOver,
    isFinished: () => seen.isOver,
    isOver: () => seen.isOver,
    waitsFor: () => null,
    current: () => ({ ticket: 'KAN-1', phase: 'the Engineer', startedAt: '', doing: 'the Engineer is on task 1' }),
  };
  await label(t, isReadyToLand);
  return { t, m, landing, seen };
}

const ticksReach = (seen, ticks) => waitFor(() => seen.ticks >= ticks, `poll ${ticks} of the build`);

describe('the polls beside a landing', () => {
  test('one starts only once the last has ended', async () => {
    let inside = 0;
    let most = 0;
    const { t, landing, seen } = await builtBesideLanding(async () => {
      inside += 1;
      most = Math.max(most, inside);
      await sleep(200);
      inside -= 1;
    });
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 3);
    landing.end();
    await cycle;
    assert.deepEqual([most, inside], [1, 0]);
  });

  test('each sees a sub-ticket made since the cycle began, and never among the cards', async () => {
    const { t, landing, seen } = await builtBesideLanding((tick) => {
      if (tick === 1) addSubTicket(t, 'piece', 'Ready');
    });
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 3);
    landing.end();
    await cycle;
    assert.deepEqual(seen.tickets, [['KAN-1', 'KAN-2'], ['KAN-3']]);
  });

  test('one that is under way ends before the cycle goes on', async () => {
    let isUnderWay = false;
    const { t, landing, seen } = await builtBesideLanding(async () => {
      isUnderWay = true;
      await sleep(400);
      isUnderWay = false;
    });
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 1);
    landing.end();
    assert.equal(await cycle, 'ran');
    assert.deepEqual([isUnderWay, seen.ticks], [false, 1]);
  });

  test('one that is under way ends before temper stops the card', async () => {
    const stop = new AbortController();
    let isUnderWay = false;
    const { t, seen } = await builtBesideLanding(async () => {
      isUnderWay = true;
      await sleep(400);
      isUnderWay = false;
    }, { signal: stop.signal });
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 1);
    stop.abort();
    assert.equal(await cycle, 'idle');
    assert.deepEqual([isUnderWay, seen.ticks], [false, 1]);
  });

  test('one that fails is noted once, and neither the landing nor the next poll suffers', async () => {
    const { t, landing, seen } = await builtBesideLanding((tick) => {
      if (tick <= 2) throw new Error('the disk is on fire');
    });
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 4);
    landing.end();
    assert.equal(await cycle, 'ran');
    assert.deepEqual(landing.landed, ['KAN-2']);
    assert.equal(count(t.events(), 'the disk is on fire'), 1, t.events());
  });

  test('one that fails while nothing can be logged does not end temper', async () => {
    let log;
    const { t, landing, seen } = await builtBesideLanding((tick) => {
      if (tick === 1) {
        renameSync(log, `${log}.1`);
        mkdirSync(log);
        throw new Error('the disk is full');
      }
      if (tick === 2) {
        rmSync(log, { recursive: true });
        renameSync(`${log}.1`, log);
      }
    });
    log = join(t.state, 'events.log');
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 3);
    landing.end();
    assert.equal(await cycle, 'ran');
    assert.deepEqual(landing.landed, ['KAN-2']);
  });

  test('each brings the newest commits to GitHub and writes the status', async () => {
    const backUpsAtTick = [];
    const { t, landing, seen } = await builtBesideLanding((tick, all) => { backUpsAtTick.push(all.backUps); });
    const cycle = runCycle(t.opts);
    await landing.started;
    const before = t.status().updatedAt;
    await ticksReach(seen, 3);
    const after = t.status().updatedAt;
    landing.end();
    await cycle;
    assert.ok(after > before, 'the status is written while the other card lands');
    // The cycle itself makes the first.
    assert.deepEqual(backUpsAtTick.slice(0, 2), [2, 3]);
  });

  test('the wait for the next one ends with the landing', async () => {
    const { t, landing, seen } = await builtBesideLanding(null, { pollMs: 10 * MINUTE });
    const cycle = runCycle(t.opts);
    await landing.started;
    landing.end();
    const inTime = await Promise.race([cycle, sleep(10_000).then(() => 'too late')]);
    assert.deepEqual([inTime, seen.ticks], ['working', 1]);
  });

  test('there is none when no card is built', async () => {
    const { t, m, landing, seen } = await builtBesideLanding();
    m.build = null;
    const cycle = runCycle(t.opts);
    await landing.started;
    await sleep(300);
    landing.end();
    assert.equal(await cycle, 'idle');
    assert.equal(seen.ticks, 0);
  });

  test('the card that is built does not land, whatever its labels say', async () => {
    const landed = [];
    const land = async ({ card }) => { landed.push(card.ticket); return { ok: false, skip: true, reason: 'not now' }; };
    const { t, seen } = await builtBesideLanding(null, { land, isReadyToLand: 's' });
    assert.equal(await runCycle(t.opts), 'working');
    assert.deepEqual([landed, seen.ticks], [[], 1]);
  });

  test('a pause is acknowledged only once the landing is over', async () => {
    const { t, m, landing, seen } = await builtBesideLanding((_tick, all) => { all.isOver = true; });
    const pause = writePause(t.home, 'user');
    const cycle = runCycle(t.opts);
    await ticksReach(seen, 1);
    await waitFor(() => m.build === null, 'the build to be let go');
    await sleep(200);
    assert.equal(t.status().watcherPaused, null);
    landing.end();
    await cycle;
    assert.equal(await runCycle(t.opts), 'idle');
    assert.deepEqual([seen.ticks, t.status().watcherPaused], [1, { since: pause.since, idle: true }]);
  });
});

test('temper stop tells of the pull request that was being opened and of the card that was being built', async () => {
  const t = await setup({ cards: [story(), LANDS], gates: 'sleep 600' });
  const work = { 'engineer 1': [writeFile(CODE, 'export const half = 1;'), HANG] };
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  const watcher = watch(t);
  await roleStarted(t, 'engineer 1');
  await leaveToLanding(t, 'l', 'feat/KAN-2-l');
  await waitFor(() => t.status().current?.phase === 'land', 'the landing');
  await sleep(1_000);
  const { vm, output } = fakeVm();
  const aboutCards = await showStop({ ...vm, home: t.home }, watcher.stop, { isRunning: true, startsAgain: false });
  assert.deepEqual([...output().split('\n'), ...aboutCards], [
    "KAN-2's pull request is being opened.",
    'KAN-1 is being built: the Engineer is on task 1.',
    'Stopping the Engineer... stopped.',
    'Saving its unfinished work... saved on the branch and on GitHub.',
    'Writing PROGRESS on the card... written.',
    "KAN-2's pull request is opened once temper runs again.",
    'KAN-1 is in Blocked. To go on: type temper start, then move the card to Ready.',
  ]);
  assert.deepEqual([t.columnNow('s'), t.columnNow('l'), t.labelsNow('l').includes('ready-to-land')],
    ['Blocked', 'In Progress', true]);
});
