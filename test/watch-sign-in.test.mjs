import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MOVE_MARKER } from '../lib/board.ts';
import { withSession } from '../lib/kaneo-auth.ts';
import { keyNames } from '../lib/keys.ts';
import { BOT_ROLE } from '../lib/rights.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { FAILS, teamScript } from './helpers/build-rig.mjs';
import { BOT_EMAIL, BOT_PASSWORD, HOST, NAMES, TAG, TOKEN, bearerOf, buildNextCard, esc, fake, keepKeys, sessionIdOf, setup, sleep, story, watcherKeys } from './helpers/watch-setup.mjs';

const ownerToken = (r) => r.headers.authorization === `Bearer ${TOKEN}`;
const KEY_LINE = /^watch: key — created (temper-\S+ watcher \S+) \(id (\S+), starts (\S+)\), expires (\S+)$/m;

test('the watcher acts as AI Snr Dev: every request after start is made with a bot key', async () => {
  const work = { 'architect card': [{ board: ['card-get', { ref: 'KAN-1' }] }, FAILS] };
  const t = await setup({ cards: [story()], other: [story({ key: 'o' })], script: teamScript('KAN-1', { work }) });
  const made = keepKeys();
  const from = fake.requests.length;
  await buildNextCard(t.opts);
  const mine = fake.requests.slice(from);
  assert.ok(mine.length > 10, `${mine.length} requests`);
  assert.equal(mine.filter(ownerToken).length, 0, 'a request used the user\'s key');
  for (const r of mine.filter((x) => x.path !== '/api/auth/sign-in/email')) {
    assert.equal(r.userId, 'u_bot', `${r.method} ${r.path}`);
  }
  // The board calls use the watcher's key or the role's own, never a sign-in session's token.
  const [key] = watcherKeys();
  const session = made.find((k) => k.name === NAMES.session('KAN-1', sessionIdOf(t.calls()[0])));
  const rest = mine.filter((r) => !r.path.startsWith('/api/auth/'));
  assert.ok(rest.length > 0);
  for (const r of rest) assert.ok([key.key, session.key].includes(bearerOf(r)), `${r.method} ${r.path}`);
  assert.ok(rest.some((r) => bearerOf(r) === session.key), 'the role made its own board calls');
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)));
  assert.equal(fake.state.comments.find((c) => c.taskId === t.tasks.s.id).userId, 'u_bot');
});

test('the first events-log lines say acting as AI Snr Dev and log the watcher key, never the key itself', async () => {
  const t = await setup();
  assert.equal(await runCycle(t.opts), 'idle');
  const lines = t.events().split('\n');
  assert.equal(lines[0], 'watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)');
  const [, name, id, start, expires] = KEY_LINE.exec(lines[1]) ?? [];
  const [key] = watcherKeys();
  assert.deepEqual([name, id, start, expires], [key.name, key.id, key.start, key.expiresAt], lines[1]);
  assert.match(name, new RegExp(`^${TAG} watcher \\d{10}$`));
  assert.ok(!t.events().includes(key.key));
  assert.deepEqual(t.status().actingAs, { name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com' });
  assert.deepEqual(t.status().skipped, []);
});

for (const [problem, spoil, said] of [
  ['a missing', (t) => rmSync(t.botFile), /~\/\.config\/temper\/kaneo-bot, and it is missing/],
  ['a too-open', (t) => chmodSync(t.botFile, 0o644), /chmod 600 ~\/\.config\/temper\/kaneo-bot/],
  ['an incomplete', (t) => writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\n`),
    /kaneo-bot has no password= line/],
]) {
  test(`${problem} kaneo-bot file refuses to start, waits, and never uses the user's key`, async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story' }] });
    spoil(t);
    const from = fake.requests.length;
    const slept = [];
    await assert.rejects(runWatcher({ ...t.opts, sleep: (ms) => { slept.push(ms); return sleep(ms); } }), said);
    assert.deepEqual(slept, [5]);
    assert.match(t.events(), /^watch: refused — /m);
    assert.match(t.events(), said);
    assert.ok(!t.events().includes(BOT_PASSWORD));
    assert.equal(fake.requests.slice(from).filter(ownerToken).length, 0);
    assert.equal(t.calls().length, 0);
    assert.equal(existsSync(join(t.state, 'watch.pid')), false);
  });
}

test('a bot url Kaneo does not trust as an origin refuses to start, naming the url, not the password', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const other = fake.url.replace('127.0.0.1', 'localhost');
  writeFileSync(t.botFile, `url=${other}\nemail=${BOT_EMAIL}\npassword=bot-pass\n`);
  await assert.rejects(runWatcher({ ...t.opts, sleep: () => sleep(1) }),
    /INVALID_ORIGIN.*must be the address Kaneo is set up with/);
  assert.doesNotMatch(t.events(), /Check the email and password/);
});

test('a wrong bot password refuses to start', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\npassword=wrong-pass-SECRET\n`);
  const from = fake.requests.length;
  const slept = [];
  await assert.rejects(runWatcher({ ...t.opts, sleep: (ms) => { slept.push(ms); return sleep(ms); } }),
    /could not sign in as ai-snr-dev@gatebolt\.com/);
  assert.deepEqual(slept, [5]);
  assert.match(t.events(), /^watch: refused — could not sign in as ai-snr-dev@gatebolt\.com: .*kaneo-bot/m);
  assert.ok(!t.events().includes('wrong-pass-SECRET'));
  assert.equal(fake.requests.slice(from).filter(ownerToken).length, 0);
  assert.equal(await t.column('s'), 'Ready');
});

test('ai-snr-dev invites are accepted at start; an invite with another role is not', async () => {
  const t = await setup();
  for (const ws of ['ws2', 'ws3']) fake.state.workspaces.push({ id: ws, name: ws });
  fake.state.invitations.push(
    { id: 'inv_a', organizationId: 'ws2', email: BOT_EMAIL, role: BOT_ROLE, status: 'pending' },
    { id: 'inv_b', organizationId: 'ws3', email: BOT_EMAIL, role: 'admin', status: 'pending' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.ok(fake.state.members.some((m) => m.workspaceId === 'ws2' && m.userId === 'u_bot' && m.role === BOT_ROLE));
  assert.ok(!fake.state.members.some((m) => m.workspaceId === 'ws3' && m.userId === 'u_bot'));
  assert.equal(fake.state.invitations.find((i) => i.id === 'inv_b').status, 'pending');
  assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
  assert.doesNotMatch(t.events(), /ws3/);
});

test("this host's leftover keys and key files are deleted at startup; any other key is left", async () => {
  const t = await setup();
  const login = { url: fake.url, email: BOT_EMAIL, password: BOT_PASSWORD };
  const sid = '0b1c2d3e-1234-4abc-8def-0123456789ab';
  const elsewhere = keyNames(`${HOST}-2`);
  const kept = ['other', 'temper KAN-1 s1', 'temper notes', elsewhere.watcher(0), elsewhere.session('KAN-1', sid),
    `${NAMES.session('KAN-1', sid)} copy`, `${TAG} KAN-1 s1`];
  const made = await withSession(login, async (s) => {
    const all = [];
    for (const name of [NAMES.session('KAN-1', sid), NAMES.watcher(0), ...kept]) {
      all.push(await s.createKey(name));
    }
    return all;
  });
  const keysDir = join(t.state, 'keys');
  mkdirSync(keysDir, { recursive: true });
  writeFileSync(join(keysDir, sid), `url=${fake.url}\nkey=${made[0].key}\n`, { mode: 0o600 });
  assert.equal(await runCycle(t.opts), 'idle');
  const left = fake.state.keysOf('u_bot');
  assert.deepEqual(left.filter((k) => kept.includes(k.name)).map((k) => k.name).sort(), [...kept].sort());
  assert.equal(watcherKeys().length, 1);
  assert.ok(!left.some((k) => [made[0].id, made[1].id].includes(k.id)));
  assert.equal(left.length, kept.length + 1);
  assert.deepEqual(readdirSync(keysDir), []);
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(NAMES.session('KAN-1', sid))} \\(id ${made[0].id}, starts ${made[0].start}\\)$`, 'm'));
});
