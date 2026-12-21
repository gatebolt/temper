import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBoard } from '../lib/board.ts';
import { createClient } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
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
  const t = { home, paths, board, down: false, flag: join(paths.state, 'watchdog-flag.json') };
  t.client = {
    recentRequests: () => 0,
    request: (...args) => (t.down ? Promise.reject(new Error('Kaneo is down')) : owner.request(...args)),
  };
  t.status = (lastPollAt, roleSession = null) =>
    writeFileSync(paths.status, JSON.stringify({ updatedAt: ago(0), lastPollAt, roleSession }));
  t.quiet = (minutes) => ({ ticket: 'KAN-4', role: 'engineer', lastActivityAt: ago(minutes) });
  t.events = () => (existsSync(paths.events) ? readFileSync(paths.events, 'utf8') : '');
  t.cards = async () => (await board.listCards()).filter((c) => c.labels.includes('watchdog'));
  // Runs `loops` loops; `between(n)` runs after loop n, to change what the next one finds.
  t.run = async (loops, between = () => {}) => {
    const controller = new AbortController();
    let n = 0;
    const sleep = async () => {
      await between(++n);
      if (n >= loops) controller.abort();
    };
    await runWatchdog({ home, client: t.client, now: () => NOW, sleep, signal: controller.signal });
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
  t.status(ago(30));
  await t.run(1);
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
  await t.run(1);
  cards = await t.cards();
  assert.deepEqual(cards.map((c) => c.column).sort(), ['Blocked', 'Done']);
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
