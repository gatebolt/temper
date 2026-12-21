import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { readVersion } from '../lib/version.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { BOT_EMAIL, NAMES, ROOT, count, done, esc, fake, pluginOf, result, setup, sleep } from './helpers/watch-setup.mjs';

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

test('a start-up sign-in that fails short of a refusal is tried again by the first cycle', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  // The first listing of the bot's keys fails once signed in: not a refused sign-in, so the watcher carries on.
  let failed = false;
  const fetch = async (url, init) => {
    if (failed || !String(url).includes('/api/auth/api-key/list')) return globalThis.fetch(url, init);
    failed = true;
    return new Response(JSON.stringify({ code: 'BUSY' }), { status: 500 });
  };
  const controller = new AbortController();
  await runWatcher({ ...t.opts, fetch, signal: controller.signal, pollMs: () => 1000, sleep: async (ms) => {
    await sleep(Math.min(ms, 50));
    if (ms === 1000) controller.abort();
  } });
  assert.equal(failed, true);
  assert.doesNotMatch(t.events(), /watch: (refused|waiting)/);
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
});

test('a 403 that ends a cycle is said as Kaneo refusing a request, and the watcher waits', async () => {
  const t = await setup();
  const controller = new AbortController();
  const forbidden = () => new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 });
  await runWatcher({ ...t.opts, fetch: failingFetch(forbidden), signal: controller.signal,
    sleep: async () => controller.abort() });
  assert.match(t.events(), /watch: waiting — Kaneo refused a request \(/);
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

test('a session whose clean-up fails still frees the watcher once its processes are gone', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const pidFile = join(t.state, 'cards', 'KAN-1.pid');
  t.opts.env.FAKE_CLAUDE_SH_LOG = join(t.base, 'sh.log');
  // A folder in the pid file's place can't be removed as a file.
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ sh: `rm -f '${pidFile}' && mkdir '${pidFile}'` }, result()] }));
  const controller = new AbortController();
  let pause;
  let naps = 0;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1000, sleep: async (ms) => {
    await sleep(Math.min(ms, 50));
    if (ms !== 1000) return;
    pause ??= writePause(t.home, 'update');
    naps += 1;
    if (naps === 10 || t.status().watcherPaused) controller.abort();
  } });
  assert.match(t.events(), /watch: waiting — cycle failed/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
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

test('a cycle that fails during a card session stops the session before a pause is acknowledged', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ onTerm: { file: cleaned, ms: 400 } }, { emit: 'build: task 1/1 — go' }, { sleep: 30_000 }] }));
  const controller = new AbortController();
  let pause;
  let early = false;
  const sampler = setInterval(() => {
    if (pause && t.status().watcherPaused && !existsSync(cleaned)) early = true;
  }, 10);
  try {
    await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 45_000, sleep: async (ms) => {
      if (ms === 45_000) { controller.abort(); return; }
      await sleep(ms);
      if (pause || t.status().current?.phase !== 'build') return;
      pause = writePause(t.home, 'update');
      throw new Error('boom');
    } });
  } finally {
    clearInterval(sampler);
    for (const { pid } of t.calls()) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  assert.equal(early, false, 'acknowledged while the session was being stopped');
  assert.equal(existsSync(cleaned), true, 'the session was stopped, with its grace');
  assert.match(t.events(), /watch: waiting — cycle failed \(boom\)/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
});

test('a progress line read after the session was reaped does not bring its card back to the status', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const go = join(t.base, 'go');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ lateLine: 'check: gates — late', after: go }, ...done] }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().current, null);
  writeFileSync(go, '');
  await waitFor(() => t.events().includes('KAN-1 check: gates — late'), 'the late line');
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

// Kaneo takes every request and answers none, from when `isSilent` says so.
const silentFetch = (isSilent) => (url, init) => (isSilent(String(url), init) ? new Promise((_, reject) => {
  if (init.signal?.aborted) reject(init.signal.reason);
  init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
}) : globalThis.fetch(url, init));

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

test('a stop deletes the session\'s key and posts its comment before anything else it tells Kaneo', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stopMs: 1500 },
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const asked = [];
  const answers = silentFetch((url) => controller.signal.aborted && url.includes('/time-entry'));
  const fetch = (url, init) => {
    if (controller.signal.aborted) asked.push(`${init.method} ${String(url).split('/api/')[1].split('/').slice(0, 3).join('/')}`);
    return answers(url, init);
  };
  const running = runWatcher({ ...t.opts, sleep: undefined, pollMs: () => 60_000, signal: controller.signal, fetch });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  controller.abort();
  await running;
  const id = t.cardState('KAN-1').sessions[0];
  const [comment] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(comment, new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.match(t.events(), /time entry for KAN-1 failed/);
  const at = (what) => asked.findIndex((a) => a.startsWith(what));
  assert.ok(at('POST auth/api-key/delete') < at('POST comment/'), asked.join('\n'));
  assert.ok(at('POST comment/') > 0 && at('POST comment/') < at('POST time-entry'), asked.join('\n'));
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
