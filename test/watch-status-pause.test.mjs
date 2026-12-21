import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { statePaths } from '../lib/paths.ts';
import { readVersion } from '../lib/version.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle, runWatcher } from '../lib/watch.ts';
import { UNSANDBOXED_WARNING } from '../lib/watch/refusals.ts';
import { temperProcess } from './helpers/temper-process.ts';
import { ROOT, BOT_EMAIL, sleep, setup, result, ready, done, count, blockedPr, pluginOf, updateDuringSession, silentFetch, start, landingCard, fake, team, settle, roles } from './helpers/watch-setup.mjs';

test('writes status.json and timestamped events', async () => {
  const lead = team()['tech-lead'];
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }, { key: 'c', type: 'story', column: 'Blocked' },
      { key: 'p', type: 'story', labels: ['Paused'] }],
    script: team({ 'tech-lead': [{ emit: 'Reading.\nbuild: task 1/2 — add the table' }, { sleep: 300 }, ...lead] }),
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const status = t.status();
  assert.ok(Math.abs(Date.parse(status.updatedAt) - Date.now()) < 60_000);
  assert.ok(Math.abs(Date.parse(status.lastPollAt) - Date.now()) < 60_000);
  assert.deepEqual(status.current, { ticket: 'KAN-1', phase: 'tech-lead', startedAt: status.session.startedAt });
  assert.deepEqual({ ...status.session, startedAt: 0, lastActivityAt: 0 }, { ticket: 'KAN-1', role: 'tech-lead',
    task: 'card', round: 1, tier: 'strong', model: 'opus', startedAt: 0, lastActivityAt: 0 });
  assert.deepEqual(status.queue, ['KAN-2']);
  assert.deepEqual(status.blocked, ['KAN-3']);
  assert.deepEqual(status.paused, ['KAN-4']);
  assert.deepEqual(status.prs, []);
  assert.equal(status.droppedWrites, 0);
  assert.equal(typeof status.kaneoRequestsLastMinute, 'number');
  await waitFor(() => t.events().includes('KAN-1 build: task 1/2'), 'the session\'s line');
  const raw = readFileSync(join(t.state, 'events.log'), 'utf8').split('\n').filter(Boolean);
  for (const line of raw) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z \S/);
  assert.match(t.events(), /^KAN-1 build: task 1\/2 — add the table$/m);
  assert.doesNotMatch(t.events(), /Reading/);
  await settle(t.opts);
});

test('status.json names the card being built, its role and when the role started, while it runs', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }],
    script: team({ 'tech-lead': [{ sleep: 700 }, ...team()['tech-lead']],
      engineer: [{ sleep: 700 }, ...team().engineer] }),
  });
  const phase = (name) => waitFor(() => existsSync(join(t.state, 'status.json')) && t.status().current?.phase === name,
    `the ${name} phase in status.json`);
  const before = Date.now();
  const running = settle(t.opts);
  await phase('tech-lead');
  const { startedAt } = t.status().current;
  assert.ok(Date.parse(startedAt) >= before && Date.parse(startedAt) <= Date.now(), startedAt);
  await phase('engineer');
  assert.equal(t.status().current.ticket, 'KAN-1');
  assert.ok(Date.parse(t.status().current.startedAt) > Date.parse(startedAt));
  await running;
  assert.equal(t.status().current, null);
  assert.equal(t.status().session, null);
});

test('a stop gives the role session its kill grace, and leaves the card for the next watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(team({
    'KAN-1:tech-lead@1': [{ onTerm: { file: cleaned, ms: 300 } }, { sleep: 30_000 }] })));
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the role session');
  await sleep(200);
  controller.abort();
  await running;
  assert.equal(existsSync(cleaned), true, 'the session was killed before its SIGTERM handler finished');
  assert.equal(alive(t.calls()[0].pid), false);
  assert.equal(await t.column('s'), 'In Progress');
  rmSync(cleaned);
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length === 2, 'the next watcher\'s session');
  assert.deepEqual(roles(t), ['/temper:role-tech-lead KAN-1 task=card round=1',
    '/temper:role-tech-lead KAN-1 task=card round=1']);
  await settle(t.opts);
});

test('no session starts until Safety Net is installed and configured', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready }, safetyNet: false });
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\necho "registry unreachable" >&2\nexit 1\n');
  const opts = { ...t.opts, npm };
  assert.equal(await runCycle(opts), 'idle');
  assert.equal(await runCycle(opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Ready');
  assert.equal(count(t.events(), 'watch: waiting — no card session can start: installing cc-safety-net@2.9.6 failed'),
    1, t.events());
});

test('a paused watcher starts no session, and still lands and follows PRs', async () => {
  const followed = [];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }, { key: 'pr', type: 'story', column: 'In Review' }, { ...landingCard, key: 'l' }],
    script: { '*': ready },
    land: async ({ card, board }) => {
      await board.unlabel(card.id, 'ready-to-land');
      await board.moveCard(card.id, 'In Review', 'PR open');
      return { ok: true };
    },
    upkeep: async ({ rec, board, prs }) => {
      followed.push(rec.number);
      await board.moveCard(rec.cardId, 'Done', 'PR merged');
      prs.drop(rec.cardId);
      return 'done';
    },
  });
  blockedPr(t, 'pr', 'review');
  writePause(t.home, 'user');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.deepEqual(followed, [1]);
  assert.equal(await t.column('pr'), 'Done');
  assert.equal(await t.column('l'), 'In Review');
  assert.equal(await t.column('s'), 'Ready');
});

test('a paused watcher starts no fix session for a red PR', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], script: team(),
    upkeep: async ({ rec, board, prs }) => {
      if (rec.phase !== 'ci') return 'skipped';
      await board.moveCard(rec.cardId, 'In Progress', 'CI red: fix try 1 of 2');
      prs.update(rec.cardId, { phase: 'fixing' });
      return 'fix';
    },
  });
  blockedPr(t, 's', 'ci');
  writePause(t.home, 'user');
  // The red CI is decided, and its fix round waits for the pause to end.
  await runCycle(t.opts);
  assert.equal(t.calls().length, 0);
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the engineer');
  assert.deepEqual(roles(t), ['/temper:role-engineer KAN-1 task=card round=1']);
});

test('a pause is acknowledged in the status file once no session runs', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }, { key: 'b', type: 'story' }],
    script: team({ 'tech-lead': [{ sleep: 1500 }, ...team()['tech-lead']] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  const pause = writePause(t.home, 'update');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().watcherPaused, null, 'not while the tech lead runs');
  assert.equal(t.status().current.phase, 'tech-lead');
  await settle(t.opts);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
  assert.equal(t.calls().length, 1, 'the engineer waits for the pause to end');
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().watcherPaused, null);
  assert.equal(t.status().current.phase, 'engineer');
  await settle(t.opts);
});

test('a resumed watcher withdraws its acknowledgement before it starts a session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: team({ 'tech-lead': [{ sleep: 500 }, ...team()['tech-lead']] }) });
  writePause(t.home, 'user');
  await runCycle(t.opts);
  clearPause(t.home);
  await runCycle(t.opts);
  assert.ok(t.status().current, 'a card in status.json');
  assert.equal(t.status().watcherPaused, null);
  await settle(t.opts);
});

test('a new pause straight after another is acknowledged with its own start', async () => {
  const t = await setup();
  writePause(t.home, 'user', () => Date.UTC(2026, 0, 1));
  await runCycle(t.opts);
  const second = writePause(t.home, 'rotate', () => Date.UTC(2026, 0, 2));
  await runCycle(t.opts);
  assert.equal(t.status().watcherPaused.since, second.since);
});

test('a pause is acknowledged while Safety Net can not be installed', async () => {
  const t = await setup({ safetyNet: false });
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\necho "registry unreachable" >&2\nexit 1\n');
  const pause = writePause(t.home, 'update');
  assert.equal(await runCycle({ ...t.opts, npm }), 'idle');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

test('a pause and its end are each said once', async () => {
  const t = await setup();
  writePause(t.home, 'user', () => Date.UTC(2026, 0, 1));
  await runCycle(t.opts);
  await runCycle(t.opts);
  clearPause(t.home);
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.equal(count(t.events(), 'watch: paused — by user since 2026-01-01T00:00:00.000Z; no card session starts\n'), 1,
    t.events());
  assert.equal(count(t.events(), 'watch: pause ended\n'), 1, t.events());
});

test('an unreadable pause file pauses the watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(statePaths(t.home).pause, '{"since": "20');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(t.status().watcherPaused.idle, true);
});

// Runs the watcher until its first poll wait, or until it stops on its own.
async function watchUntilIdle(opts) {
  const controller = new AbortController();
  await runWatcher({ ...opts, signal: controller.signal, pollMs: () => 7777, sleep: async (ms) => {
    if (ms === 7777) controller.abort();
    else await sleep(ms);
  } });
}

test('each start is logged with its version', async () => {
  for (const [version, said] of [['0.17.0', '0.17.0'], [null, 'unknown']]) {
    const t = await setup();
    const { pluginDir } = pluginOf(t, version);
    await watchUntilIdle({ ...t.opts, pluginDir });
    assert.deepEqual(t.events().split('\n').slice(0, 2), [`watch: started — temper ${said}`, UNSANDBOXED_WARNING]);
    assert.equal(t.status().version, version);
    await fake.close();
  }
});

test('a new version on disk stops the watcher before the next role session', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: team() });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await assert.rejects(watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir }),
    { name: 'VersionChanged', from: '0.17.0', to: '0.18.0' });
  assert.deepEqual(roles(t), ['/temper:role-tech-lead KAN-1 task=card round=1']);
  assert.equal(await t.column('a'), 'In Progress', 'the role session running finished');
  assert.equal(await t.column('b'), 'Ready');
  assert.equal(count(t.events(), 'watch: installed version changed from 0.17.0 to 0.18.0, restarting\n'), 1, t.events());
  assert.equal(existsSync(join(t.state, 'watch.pid')), false, 'the next watcher can start');
});

test('a paused watcher lands what is finished, then restarts on a new version too', async () => {
  const landed = [];
  const t = await setup({ cards: [landingCard], land: async ({ card, board }) => {
    landed.push(card.ticket);
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: true };
  } });
  const plugin = pluginOf(t, '0.17.0');
  const opts = { ...t.opts, pluginDir: plugin.pluginDir };
  const pause = writePause(t.home, 'user');
  const land = opts.land;
  opts.land = async (given) => { plugin.set('0.18.0'); return land(given); };
  await assert.rejects(watchUntilIdle(opts), { name: 'VersionChanged' });
  assert.deepEqual(landed, ['KAN-1']);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

test('an unreadable version on disk never stops the watcher', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: team() });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.prompts().length, 5);
  assert.doesNotMatch(t.events(), /installed version changed/);
  assert.equal(t.status().version, '0.17.0', 'the version it runs, not the one on disk');
});

test('a watcher whose own version could not be read restarts once one can be', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: team() });
  const plugin = pluginOf(t, null);
  updateDuringSession(t, plugin, '0.18.0');
  await assert.rejects(watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir }),
    { name: 'VersionChanged', from: 'unknown', to: '0.18.0' });
});

test('runWatcher sleeps the poll interval only after a cycle with nothing to do', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: team() });
  const controller = new AbortController();
  const slept = [];
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: (ms) => {
    slept.push({ ms, sessions: t.calls().length });
    if (ms === 7777) controller.abort();
    return sleep(ms === 7777 ? 0 : ms);
  } });
  assert.deepEqual(slept.filter((s) => s.ms === 7777), [{ ms: 7777, sessions: 10 }]);
});

const DOWN = () => { throw new TypeError('ECONNREFUSED'); };

const REFUSED = () => new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 });

// A fetch whose every board call is answered by `answer` while `failing()` holds; signing in works.
const failingFetch = (answer, failing = () => true) => async (url, init) => (
  !String(url).includes('/api/auth/') && failing() ? answer() : globalThis.fetch(url, init));

test('a Kaneo outage backs off from 65 s to a 10 min cap and says so once', async () => {
  const t = await setup();
  const controller = new AbortController();
  let slept = 0;
  const waits = [];
  const fetch = failingFetch(DOWN, () => {
    if (waits.length === 7) return false;
    waits.push(slept);
    slept = 0;
    return waits.length < 7;
  });
  await runWatcher({ ...t.opts, fetch, signal: controller.signal, pollMs: () => 45_000, sleep: async (ms) => {
    assert.ok(ms <= 45_000, `slept ${ms} in one go`);
    slept += ms;
    if (waits.length === 7) controller.abort();
  } });
  assert.deepEqual(waits, [0, 65_000, 130_000, 260_000, 520_000, 600_000, 600_000]);
  assert.equal(count(t.events(), 'watch: waiting — Kaneo unreachable (Kaneo request failed: ECONNREFUSED)\n'), 1);
  assert.equal(count(t.events(), 'watch: resumed\n'), 1);
});

const LISTS = { queue: ['KAN-4'], prs: [{ ticket: 'KAN-2', url: 'https://github.com/o/app/pull/9', phase: 'ci' }],
  blocked: ['KAN-1'], paused: ['KAN-5'] };

const listsOf = ({ queue, prs, blocked, paused }) => ({ queue, prs, blocked, paused });

// What a watcher killed while it built KAN-3 leaves behind.
function leaveStatus(t) {
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'status.json'), JSON.stringify({ ...LISTS, current: { ticket: 'KAN-3', phase: 'build' } }));
}

test('a pause is acknowledged at the start and kept, with the last known lists, while Kaneo is unreachable', async () => {
  const t = await setup();
  leaveStatus(t);
  const pause = writePause(t.home, 'update');
  const controller = new AbortController();
  let atFirstRequest;
  const down = failingFetch(DOWN);
  const fetch = (...args) => { atFirstRequest ??= t.status(); return down(...args); };
  await runWatcher({ ...t.opts, fetch, signal: controller.signal, sleep: async () => controller.abort() });
  for (const status of [atFirstRequest, t.status()]) {
    assert.deepEqual(status.watcherPaused, { since: pause.since, idle: true });
    assert.equal(status.current, null);
    assert.equal(status.version, readVersion(ROOT));
    assert.deepEqual(listsOf(status), LISTS);
  }
});

test('a pause is acknowledged before the watcher exits on a rejected key', async () => {
  const t = await setup();
  leaveStatus(t);
  const pause = writePause(t.home, 'rotate');
  await assert.rejects(runWatcher({ ...t.opts, fetch: failingFetch(REFUSED), sleep: async () => {} }),
    /Kaneo rejected the watcher's key, and the new one made for it too/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
  assert.deepEqual(listsOf(t.status()), LISTS);
});

// Runs the watcher for one good cycle, then `change`, then a cycle that fails for good.
async function exitAfterChange(t, opts, change, expected) {
  let changed = false;
  await assert.rejects(runWatcher({ ...t.opts, ...opts(() => changed), signal: AbortSignal.timeout(20_000),
    sleep: async () => { if (!changed) { change(); changed = true; } } }), expected);
  assert.equal(changed, true);
}

// A missing claude is noticed at the start of a cycle, so its file is enough.
const leaving = (t) => [
  ['a rejected key', (failing) => ({ fetch: failingFetch(REFUSED, failing) }), () => {},
    /Kaneo rejected the watcher's key, and the new one made for it too/],
  ['a rejected key and a refused sign-in', (failing) => ({ fetch: failingFetch(REFUSED, failing) }),
    () => { fake.state.users.find((u) => u.id === 'u_bot').password = 'changed'; },
    /Kaneo rejected the watcher's key, and a new one could not be made: /],
  ['a missing claude', () => ({}), () => rmSync(t.opts.claude), { name: 'ClaudeMissing' }],
];

test('a pause written after the start is acknowledged before the watcher exits', async () => {
  for (const i of [0, 1, 2]) {
    const t = await setup();
    const [how, opts, breakIt, expected] = leaving(t)[i];
    let pause;
    await exitAfterChange(t, opts, () => { pause = writePause(t.home, 'rotate'); breakIt(); }, expected);
    assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true }, how);
    await fake.close();
  }
});

test('a pause cleared after it was acknowledged is not left in the status when the watcher exits', async () => {
  for (const i of [0, 1, 2]) {
    const t = await setup();
    const [how, opts, breakIt, expected] = leaving(t)[i];
    writePause(t.home, 'rotate');
    await exitAfterChange(t, opts, () => {
      assert.ok(t.status().watcherPaused, how);
      clearPause(t.home);
      breakIt();
    }, expected);
    assert.equal(t.status().watcherPaused, null, how);
    await fake.close();
  }
});

test('a pause written during a back-off is acknowledged within a poll, with the lists of the last good cycle', async () => {
  const t = await setup({ cards: [{ key: 'b', type: 'story', column: 'Blocked' },
    { key: 'p', type: 'story', column: 'Backlog', labels: ['Paused'] }] });
  const controller = new AbortController();
  const ends = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
  let down = false;
  let tries = 0;
  let pause;
  await runWatcher({ ...t.opts, fetch: failingFetch(DOWN, () => { if (down) tries += 1; return down; }),
    signal: ends, pollMs: () => 45_000, sleep: async () => {
      if (!down) down = true;
      else if (!pause) pause = writePause(t.home, 'update');
      else controller.abort();
    } });
  assert.equal(tries, 1, 'before Kaneo is asked again');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.deepEqual(listsOf(t.status()), { queue: [], prs: [], blocked: ['KAN-1'], paused: ['KAN-2'] });
});

test('a new version on disk restarts the watcher while Kaneo is unreachable, during a back-off too', async () => {
  for (const sleepsBefore of [0, 1]) {
    const t = await setup();
    const plugin = pluginOf(t, '0.17.0');
    let slept = 0;
    let tries = 0;
    const fetch = failingFetch(DOWN, () => {
      tries += 1;
      if (!sleepsBefore) plugin.set('0.18.0');
      return true;
    });
    await assert.rejects(runWatcher({ ...t.opts, fetch, pluginDir: plugin.pluginDir, pollMs: () => 45_000,
      signal: AbortSignal.timeout(20_000), sleep: async () => { slept += 1; plugin.set('0.18.0'); await sleep(1); } }),
    { name: 'VersionChanged', from: '0.17.0', to: '0.18.0' });
    assert.equal(slept, sleepsBefore);
    assert.equal(tries, 1);
    await fake.close();
  }
});

test('a cycle that fails during a role session leaves it running, and a pause waits for it to stop', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ onTerm: { file: cleaned, ms: 400 } }, { emit: 'build: task 1/1 — go' }, { sleep: 30_000 }] }));
  const controller = new AbortController();
  let pause;
  let early = false;
  let after = 0;
  const sampler = setInterval(() => {
    if (pause && t.status().watcherPaused && !existsSync(cleaned)) early = true;
  }, 10);
  // Once the tech lead runs, the next read of the board fails, and with it the cycle.
  const fetch = (url, init) => {
    if (pause || !String(url).includes('/api/task/tasks/') || !existsSync(join(t.state, 'status.json'))
      || t.status().current?.phase !== 'tech-lead') return globalThis.fetch(url, init);
    pause = writePause(t.home, 'update');
    return Promise.reject(new TypeError('boom'));
  };
  try {
    await runWatcher({ ...t.opts, fetch, signal: controller.signal, pollMs: () => 45_000, sleep: async (ms) => {
      await sleep(Math.min(ms, 50));
      if (pause && ++after === 10) controller.abort();
    } });
  } finally {
    clearInterval(sampler);
    for (const { pid } of t.calls()) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  assert.equal(early, false, 'acknowledged while the session ran or was being stopped');
  assert.equal(t.calls().length, 1, 'the session went on after the failed cycle');
  assert.equal(existsSync(cleaned), true, 'the session was stopped at the end, with its grace');
  assert.match(t.events(), /watch: waiting — Kaneo unreachable \(.*boom\)/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
});

// The watcher as it starts with a password Kaneo refuses, then waits: `nap(n)` runs at the nth sleep of that wait.
const refusedStart = (t, nap, opts = {}) => {
  writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\npassword=wrong\n`, { mode: 0o600 });
  let naps = 0;
  return runWatcher({ ...t.opts, limits: { ...t.opts.limits, refusalWaitMs: 300_000 }, pollMs: () => 45_000,
    signal: AbortSignal.timeout(20_000), ...opts, sleep: async () => { naps += 1; nap(naps); } });
};

test('a pause written while the watcher waits out a refused sign-in is acknowledged within a poll', async () => {
  const t = await setup();
  leaveStatus(t);
  const controller = new AbortController();
  let pause;
  let seen;
  await refusedStart(t, (n) => {
    if (n === 1) pause = writePause(t.home, 'update');
    else { seen = t.status(); controller.abort(); }
  }, { signal: controller.signal });
  assert.deepEqual(seen.watcherPaused, { since: pause.since, idle: true });
  assert.deepEqual(listsOf(seen), LISTS);
  assert.equal(seen.actingAs, null);
  assert.doesNotMatch(t.events(), /waiting/, 'told to stop, it stops without another word');
});

test('a pause written or cleared in the last of that wait is right in the status when the watcher exits', async () => {
  for (const left of [true, false]) {
    const t = await setup();
    if (!left) writePause(t.home, 'update');
    await assert.rejects(refusedStart(t, () => (left ? writePause(t.home, 'update') : clearPause(t.home)),
      { pollMs: () => 300_000 }), { name: 'WatchRefused' });
    assert.equal(!!t.status().watcherPaused, left);
    await fake.close();
  }
});

test('a watcher told to stop while it waits out a refused sign-in installs no Safety Net', async () => {
  const t = await setup({ safetyNet: false });
  const ran = join(t.base, 'npm-ran');
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', `#!/bin/sh\ntouch '${ran}'\nexit 1\n`);
  const controller = new AbortController();
  await refusedStart(t, () => controller.abort(), { signal: controller.signal, npm });
  assert.equal(existsSync(ran), false);
});

test('status.json says who the watcher acts as once it is signed in, before any board is read', async () => {
  const t = await setup();
  leaveStatus(t);
  const left = JSON.parse(readFileSync(join(t.state, 'status.json'), 'utf8'));
  writeFileSync(join(t.state, 'status.json'), JSON.stringify({ ...left, skipped: [{ name: 'OLD', reason: 'gone' }] }));
  const controller = new AbortController();
  let first;
  const fetch = (url, init) => {
    if (!String(url).includes('/api/auth/')) { first ??= t.status(); controller.abort(); }
    return globalThis.fetch(url, init);
  };
  await runWatcher({ ...t.opts, fetch, signal: controller.signal });
  assert.deepEqual(first.actingAs, { name: 'AI Snr Dev', email: BOT_EMAIL });
  assert.deepEqual(first.skipped, []);
  assert.deepEqual(listsOf(first), LISTS);
});

test('a stop ends within its limit though Kaneo answers nothing any more', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stopMs: 1000 },
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, sleep: undefined, pollMs: () => 60_000, signal: controller.signal,
    fetch: silentFetch(() => controller.signal.aborted) });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  const began = Date.now();
  controller.abort();
  await running;
  const took = Date.now() - began;
  assert.ok(took < 6000, `${took} ms`);
  assert.match(t.events(), /could not post the session comment/);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('a stop ends within its limit though Kaneo has told the watcher to wait for longer', async () => {
  const t = await setup({ limits: { stopMs: 500 } });
  const controller = new AbortController();
  let told = 0;
  const fetch = failingFetch(() => { told += 1; return new Response('', { status: 429, headers: { 'retry-after': '20' } }); });
  const running = runWatcher({ ...t.opts, signal: controller.signal, fetch });
  await waitFor(() => told, 'Kaneo\'s first 429');
  const began = Date.now();
  controller.abort();
  await running;
  const took = Date.now() - began;
  assert.ok(took < 10_000, `${took} ms`);
  assert.equal(told, 1, 'it was still waiting when the stop came');
});

test('a watcher told to stop while it makes a new key ends as one that was told to stop', async () => {
  const t = await setup();
  const controller = new AbortController();
  let signIns = 0;
  const fetch = async (url, init) => {
    if (String(url).endsWith('/sign-in/email') && ++signIns === 2) {
      controller.abort();
      throw new TypeError('ECONNRESET');
    }
    return failingFetch(REFUSED)(url, init);
  };
  await runWatcher({ ...t.opts, fetch, signal: controller.signal });
  assert.equal(signIns >= 2, true);
});

test('a new version on disk restarts the watcher while it waits out a refused sign-in', async () => {
  const t = await setup();
  const plugin = pluginOf(t, '0.17.0');
  let naps;
  await assert.rejects(refusedStart(t, (n) => { naps = n; plugin.set('0.18.0'); },
    { pluginDir: plugin.pluginDir }), { name: 'VersionChanged' });
  assert.equal(naps, 1);
});

test('a watcher key Kaneo stops taking is replaced once, and the watcher goes on', async () => {
  const t = await setup();
  const controller = new AbortController();
  let polls = 0;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: async (ms) => {
    if (ms !== 7777) return;
    polls += 1;
    if (polls === 1) fake.state.keys = fake.state.keys.filter((k) => !k.name.includes(' watcher '));
    else controller.abort();
  } });
  assert.equal(polls, 2);
  assert.equal(count(t.events(), "watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one\n"), 1);
  assert.equal(t.events().match(/^watch: key — created temper-\S+ watcher /gm).length, 2, t.events());
  assert.doesNotMatch(t.events(), /refused|waiting/);
});

test('a rejected token or a missing claude stops runWatcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const fetch = async (url, init) => (String(url).includes('/api/auth/') ? globalThis.fetch(url, init)
    : new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 }));
  await assert.rejects(runWatcher({ ...t.opts, fetch, sleep: async () => {} }),
    /Kaneo rejected the watcher's key, and the new one made for it too/);
  assert.equal(count(t.events(), "watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one\n"), 1);
  await assert.rejects(runWatcher({ ...t.opts, claude: join(t.base, 'missing', 'claude'), sleep: async () => {} }),
    /claude not found/);
  await assert.rejects(runCycle({ ...t.opts, claude: join(t.base, 'missing', 'claude') }), /claude not found/);
  assert.equal(await t.column('s'), 'Ready');
});

test('a leftover card session is stopped when the watcher starts; one not carrying its run id is left', async () => {
  const t = await setup();
  const pidFile = join(t.state, 'cards', 'KAN-1.pid');
  mkdirSync(dirname(pidFile), { recursive: true });
  // Node, not /bin/sh: macOS hides a system binary's environment from ps -E.
  const group = "require('child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); setInterval(() => {}, 1000)";
  const leftover = spawn(process.execPath, ['-e', group],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'abc123' } });
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'other' } });
  try {
    await sleep(200);
    writeFileSync(pidFile, `${leftover.pid} abc123\n`);
    writeFileSync(join(t.state, 'cards', 'KAN-2.pid'), `${stranger.pid} abc123\n`);
    const stopped = new AbortController();
    stopped.abort();
    await runWatcher({ ...t.opts, signal: stopped.signal });
    await waitFor(() => !alive(leftover.pid), 'the leftover to die', { tries: 200 });
    assert.match(t.events(), /^watch: stopped a leftover card session$/m);
    assert.equal(alive(stranger.pid), true);
    assert.match(t.events(), new RegExp(`^watch: note — cards/KAN-2\\.pid names process ${stranger.pid}, `
      + "which can't be shown to be a card session; left it running$", 'm'));
    assert.equal(existsSync(pidFile), false);
  } finally {
    for (const pid of [leftover.pid, stranger.pid]) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
});

// What a watcher that was killed while it worked leaves, and what only looks like it.
function scratchIn(t) {
  const share = join(t.home, '.local', 'share', 'temper-watch');
  const put = (...parts) => {
    const dir = join(...parts);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file'), 'x');
    return dir;
  };
  const left = [
    put(t.state, 'land', 'KAN-1-aB3_x9'), put(t.state, 'upkeep', 'pr-7-Zz09ab'),
    put(share, 'repos', 'o', 'lib.new-Ab12_z'),
  ];
  return { share, put, left };
}

test('the scratch clones of a killed watcher are deleted at the next start, and no clone in use', async () => {
  const t = await setup();
  const { share, put, left } = scratchIn(t);
  // Every repo with a clone has a mirror, this oddly named one too.
  put(share, 'mirrors', 'o', 'tool.new-abcdef.git');
  const kept = [
    put(share, 'repos', 'o', 'app'), put(share, 'repos', 'o', 'tool.new-abcdef'), put(share, 'repos', 'o', 'app.new-abc'),
    put(share, 'repos', 'o', 'app', 'x.new-abcdef'), put(t.state, 'cards'),
    // Copied by hand: the watcher makes a clone only while there is none.
    put(share, 'repos', 'o', 'app.new-backup'),
  ];
  await start(t);
  assert.deepEqual(left.map(existsSync), [false, false, false]);
  assert.deepEqual(kept.map((dir) => existsSync(join(dir, 'file'))), kept.map(() => true));
  assert.match(t.events(), /^watch: deleted 3 scratch clones that a killed watcher left$/m);
  await start(t);
  assert.equal(count(t.events(), 'scratch clone'), 1);
});

test('no link is followed to a scratch clone', async () => {
  const t = await setup();
  const { share, put, left } = scratchIn(t);
  const outside = put(t.base, 'outside');
  const others = [
    put(outside, 'land', 'KAN-2-abcdef'), put(outside, 'owner', 'app.new-abcdef'), put(outside, 'clone'),
  ];
  symlinkSync(join(outside, 'clone'), join(left[0], 'inside'));
  symlinkSync(join(outside, 'clone'), join(t.state, 'land', 'KAN-3-abcdef'));
  symlinkSync(join(outside, 'owner'), join(share, 'repos', 'linked'));
  renameSync(join(t.state, 'upkeep'), join(outside, 'upkeep'));
  symlinkSync(join(outside, 'upkeep'), join(t.state, 'upkeep'));
  await start(t);
  assert.equal(existsSync(left[0]), false);
  for (const dir of [...others, join(outside, 'upkeep', 'pr-7-Zz09ab')]) assert.ok(existsSync(join(dir, 'file')), dir);
});

test('a second watcher touches nothing of the one that runs', async (ctx) => {
  const t = await setup();
  const { left } = scratchIn(t);
  const other = await temperProcess(ctx, 'run');
  writeFileSync(join(t.state, 'watch.pid'), `${other.pid}\n`);
  await assert.rejects(start(t), /a watcher is already running/);
  assert.deepEqual(left.map(existsSync), [true, true, true]);
});

test("a scratch clone that can't be deleted is said, and the watcher starts", { skip: process.getuid() === 0 }, async () => {
  const t = await setup();
  const { left } = scratchIn(t);
  chmodSync(left[0], 0o500);
  await start(t);
  assert.deepEqual(left.map(existsSync), [true, false, false]);
  assert.match(t.events(), /^watch: note — could not delete ~\/\.local\/state\/temper-watch\/land\/KAN-1-aB3_x9: EACCES/m);
});

test('a card in Ready without a type label is noted once and never run', async () => {
  const t = await setup();
  const mine = fake.state.addTask({ projectId: t.kan.project.id, title: 'by hand', column: 'Ready' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), `watch: note — card KAN-${mine.number} is in Ready without a type: label; `
    + 'it won\'t be built\n'), 1);
  assert.equal(t.calls().length, 0);
});

test('idling says how many cards are Blocked, once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', column: 'Blocked' }], other: [{ key: 'b', type: 'story', column: 'Blocked' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'watch: idle — 2 Blocked, nothing Ready\n'), 1);
});
