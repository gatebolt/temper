import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBoard } from '../lib/board.ts';
import { createClient } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { writeStatus } from '../lib/watch/status.ts';
import { runWatchdog } from '../lib/watchdog/run.ts';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const MIN = 60_000;
const TOKEN = 'tok-WATCHDOG-SECRET-123';
const NOW = Date.parse('2026-12-21T12:00:00.000Z');
const ago = (minutes) => new Date(NOW - minutes * MIN).toISOString();

let fake;
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

// One linked board, a home with a status file, and a watchdog client that fails while `rig.down` is set.
async function rig() {
  fake = await startFakeKaneo({ token: TOKEN, keyRequestsPerMinute: Infinity });
  const home = tempDir('temper-watchdog-');
  const paths = statePaths(home);
  mkdirSync(paths.state, { recursive: true });
  const project = fake.state.addProject({ slug: 'kan', name: 'KAN', description: 'GitHub: o/app', workspaceId: 'ws1' });
  const owner = createClient({ url: fake.url, token: TOKEN, perMinute: Infinity });
  const board = createBoard({ client: owner, projectId: project.id, workspaceId: 'ws1' });
  await board.ensureColumns();
  const t = { home, paths, board, down: false, clock: NOW, flag: join(paths.state, 'watchdog-flag.json') };
  // `failLabels` is how many label writes still fail.
  t.failLabels = 0;
  t.client = {
    recentRequests: () => 0,
    request: (method, path, ...rest) => {
      if (t.down) return Promise.reject(new Error('Kaneo is down'));
      if (method === 'POST' && path === '/label' && t.failLabels > 0 && t.failLabels--) {
        return Promise.reject(new Error('label refused'));
      }
      return owner.request(method, path, ...rest);
    },
  };
  t.status = (lastPollAt, session = null) =>
    writeFileSync(paths.status, JSON.stringify({ updatedAt: ago(0), lastPollAt, session }));
  t.quiet = (minutes) => ({ ticket: 'KAN-4', role: 'engineer', lastActivityAt: ago(minutes) });
  t.events = () => (existsSync(paths.events) ? readFileSync(paths.events, 'utf8') : '');
  t.tickets = async () => (await board.listCards()).filter((c) => c.title.startsWith('Watchdog'));
  t.cards = async () => (await board.listCards()).filter((c) => c.labels.includes('watchdog'));
  // Runs `loops` loops; `between(n)` runs after loop n, to change what the next one finds.
  t.run = async (loops, between = () => {}) => {
    const controller = new AbortController();
    let n = 0;
    const sleep = async () => {
      await between(++n);
      if (n >= loops) controller.abort();
    };
    await runWatchdog({ home, client: t.client, now: () => t.clock, sleep, signal: controller.signal });
  };
  return t;
}

test('a 15-minute quiet session raises the flag once per episode, even when the flag is taken away', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(15));
  const seen = [];
  await t.run(3, () => {
    seen.push(existsSync(t.flag) ? JSON.parse(readFileSync(t.flag, 'utf8')) : null);
    rmSync(t.flag, { force: true });
  });
  assert.equal(seen[0].kind, 'quiet-session');
  assert.equal(seen[0].ticket, 'KAN-4');
  assert.ok(seen[0].raisedAt);
  assert.deepEqual(seen.slice(1), [null, null]);
});

// What the watcher itself writes, through writeStatus: contract 5 as it is, not as a test would hand-make it.
function realStatus(t, session) {
  const o = { paths: t.paths, now: () => NOW };
  const m = { lastPollAt: ago(1), roleSession: session, droppedWrites: 0, version: '1.0.0', current: null, ctxs: null,
    watcherPaused: null, keys: null, started: false, skipped: new Map() };
  writeStatus(o, m);
}

test("a quiet session in the status.json the watcher's own writeStatus wrote raises the flag", async () => {
  const t = await rig();
  realStatus(t, { ticket: 'KAN-4', role: 'engineer', task: 1, round: 1, tier: 'standard', model: 'sonnet',
    startedAt: ago(30), lastActivityAt: ago(15) });
  await t.run(1);
  const flag = JSON.parse(readFileSync(t.flag, 'utf8'));
  assert.deepEqual([flag.kind, flag.ticket], ['quiet-session', 'KAN-4']);
});

test('the stall setting raises the quiet limit the watchdog judges by', async () => {
  const t = await rig();
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{ "stallMinutes": 30 }');
  t.status(ago(1), t.quiet(20));
  await t.run(1);
  assert.equal(existsSync(t.flag), false, 'quiet 20 minutes is under 30');
  t.status(ago(1), t.quiet(30));
  await t.run(1);
  assert.equal(JSON.parse(readFileSync(t.flag, 'utf8')).kind, 'quiet-session');
});

test('a flag the Flow lead has not taken yet is left alone', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(15));
  let first;
  await t.run(2, (n) => {
    if (n === 1) first = readFileSync(t.flag, 'utf8');
  });
  assert.equal(readFileSync(t.flag, 'utf8'), first);
});

test('a frozen watcher raises a watcher-frozen flag', async () => {
  const t = await rig();
  t.status(ago(1));
  await t.run(2, () => (t.clock += 16 * MIN));
  assert.equal(JSON.parse(readFileSync(t.flag, 'utf8')).kind, 'watcher-frozen');
});

test('a stale poll from before the watcher started is not a frozen watcher', async () => {
  const t = await rig();
  t.status(ago(300));
  await t.run(1);
  assert.equal(existsSync(t.flag), false);
  assert.equal((await t.cards()).length, 0);
  assert.equal(t.events(), '');
  // A watcher that never polls again is frozen once the grace is over.
  await t.run(2, () => (t.clock += 16 * MIN));
  assert.equal(JSON.parse(readFileSync(t.flag, 'utf8')).kind, 'watcher-frozen');
});

test('one ticket per board with a checklist, however many loops see the issue', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(20));
  await t.run(3);
  const cards = await t.cards();
  assert.equal(cards.length, 1);
  assert.match(cards[0].description, /- \[ \] .*KAN-4/);
  assert.equal(cards[0].column, 'Blocked');
});

test('all resolved closes the ticket, and a closed ticket is never reopened', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(20));
  await t.run(2, (n) => {
    if (n === 1) t.status(ago(1), t.quiet(1));
  });
  let cards = await t.cards();
  assert.equal(cards.length, 1);
  assert.equal(cards[0].column, 'Done');
  assert.match(cards[0].description, /- \[x\] .*KAN-4/);
  t.status(ago(40));
  await t.run(2, () => (t.clock += 16 * MIN));
  cards = await t.cards();
  assert.deepEqual(cards.map((c) => c.column).sort(), ['Blocked', 'Done']);
});

test('a failed label does not create a second ticket next loop, and it is not Blocked until labelled', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(20));
  t.failLabels = 1;
  const columns = [];
  await t.run(3, async () => columns.push((await t.tickets()).map((c) => c.column)));
  assert.deepEqual(columns[0], ['Backlog']);
  const tickets = await t.tickets();
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].column, 'Blocked');
  assert.ok(tickets[0].labels.includes('watchdog'));
});

test('a loop that fails is said once, not every minute', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(20));
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{ nope');
  await t.run(3);
  assert.equal(t.events().match(/a loop failed/g)?.length, 1);
});

test('nothing open and nothing to close asks Kaneo for nothing', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(1));
  let asked = 0;
  const inner = t.client.request;
  t.client.request = (...args) => (asked++, inner(...args));
  await t.run(3);
  assert.equal(asked, 0);
});

test('Kaneo down: the issue goes to events.log and the ticket is retried next loop', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(20));
  t.down = true;
  await t.run(3, (n) => {
    if (n === 1) t.down = false;
  });
  assert.match(t.events(), /watchdog: .*KAN-4.*quiet since/);
  assert.match(t.events(), /watchdog: note — .*Kaneo is down/);
  assert.equal((await t.cards()).length, 1);
});

test('nothing secret reaches events.log, the flag or watchdog.json', async () => {
  const t = await rig();
  t.status(ago(1), t.quiet(20));
  await t.run(2);
  for (const file of [t.paths.events, t.flag, join(t.paths.state, 'watchdog.json')]) {
    assert.ok(!readFileSync(file, 'utf8').includes(TOKEN), file);
  }
});
