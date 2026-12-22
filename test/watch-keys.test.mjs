import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitFor } from './helpers/wait-for.mjs';
import { keyManager } from '../lib/keys.ts';
import { readVersion } from '../lib/version.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { UNSANDBOXED_WARNING } from '../lib/watch/refusals.ts';
import { BOT_EMAIL, BOT_PASSWORD, MIN, NAMES, ROOT, TAG, bearerOf, done, esc, fake, keepKeys, ready, sessionIdOf, setup, watcherKeys } from './helpers/watch-setup.mjs';

test('the watcher key is deleted when runWatcher stops', async () => {
  const t = await setup();
  const controller = new AbortController();
  let during;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1, sleep: async () => {
    during ??= watcherKeys().map((k) => k.id);
    controller.abort();
  } });
  assert.equal(during.length, 1);
  assert.deepEqual(watcherKeys(), []);
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${TAG} watcher \\S+ \\(id ${during[0]}, starts \\S+\\)`, 'm'));
  assert.deepEqual(t.events().split('\n').slice(0, 3), [`watch: started — temper ${readVersion(ROOT)}`,
    UNSANDBOXED_WARNING, 'watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)']);
});

test('the watcher swaps its own key after 22 hours of fake time', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': [{ emit: 'build: task 1/1 — x' }, { advanceClock: 22 * 60 * MIN }, { sleep: 300 }, ...done] } });
  assert.equal(await runCycle(t.opts), 'idle');
  const [first] = watcherKeys();
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const keys = watcherKeys();
  assert.equal(keys.length, 1);
  assert.notEqual(keys[0].id, first.id);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id));
  assert.match(t.events(), new RegExp(`^watch: key — swapped ${keys[0].name} \\(id ${keys[0].id}, starts ${keys[0].start}\\), `
    + 'expires \\S+$', 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${first.name} \\(id ${first.id}, starts \\S+\\)`, 'm'));
  assert.equal(await t.column('s'), 'Done');
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sessionKeysLeft = () => fake.state.keysOf('u_bot')
  .filter((k) => new RegExp(`^${TAG} [A-Z]+-\\d+ `).test(k.name));

test('a card session\'s temper-board reads its session key file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  rmSync(t.keyFile);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Testing');
});

test('each session gets its own key, named temper <ticket> <session id>, and its board moves are made with it',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  const id = sessionIdOf(t.calls()[0]);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(key, made.map((k) => k.name).join(', '));
  const [watcher] = watcherKeys();
  assert.notEqual(key.id, watcher.id);
  const move = fake.requests.find((r) => r.method === 'PUT' && r.path === `/api/task/status/${t.tasks.s.id}`
    && r.body.status === 'testing');
  assert.ok(move, 'the session moved its card');
  assert.equal(move.userId, 'u_bot');
  assert.equal(bearerOf(move), key.key, 'the move was made with the session key');
  assert.match(t.events(), new RegExp(`^watch: key — created ${esc(NAMES.session('KAN-1', id))} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(NAMES.session('KAN-1', id))} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.ok(!t.events().includes(key.key));
});

test('the session\'s argv carries --session-id <uuid> and its env names the key file, never a key', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const shLog = join(t.base, 'sh.log');
  const script = { '*': [{ sh: 'ls -l "$TEMPER_KANEO_KEY_FILE"; cat "$TEMPER_KANEO_KEY_FILE"' }, ...done] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(script));
  const made = keepKeys();
  assert.equal(await runCycle({ ...t.opts, env: { ...t.env, FAKE_CLAUDE_SH_LOG: shLog } }), 'ran');
  const [call] = t.calls();
  const id = sessionIdOf(call);
  assert.match(id, UUID);
  assert.deepEqual(call.argv.slice(0, 4), ['-p', '/temper:card KAN-1 base=main', '--session-id', id]);
  assert.equal(call.env.TEMPER_SESSION_ID, id);
  assert.equal(call.env.TEMPER_KANEO_KEY_FILE, join(t.state, 'keys', id));
  assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
  for (const k of made) assert.ok(!JSON.stringify(call).includes(k.key), `${k.name} reached the session's env`);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  const shown = readFileSync(shLog, 'utf8');
  // macOS marks a file that has attributes with an @.
  assert.match(shown, /^-rw-------[ @]/m);
  assert.ok(shown.includes(`url=${fake.url}\nkey=${key.key}\n`), shown);
  assert.deepEqual(t.cardState('KAN-1').sessions, [id]);
});

test('the session key and its file are gone after the session, after a crash, and after a stall stop', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }, { key: 'c', type: 'story' }],
    script: { 'KAN-1': done, 'KAN-2': [{ exit: 2 }], 'KAN-3': [{ advanceClock: 11_000 }, { sleep: 30_000 }] },
  });
  const made = keepKeys();
  const keysDir = join(t.state, 'keys');
  for (const [i, ticket] of ['KAN-1', 'KAN-2', 'KAN-3'].entries()) {
    assert.equal(await runCycle(t.opts), 'ran');
    const call = t.calls()[i];
    assert.equal(call.argv[1].split(' ')[1], ticket);
    const id = sessionIdOf(call);
    assert.ok(made.some((k) => k.name === NAMES.session(ticket, id)), ticket);
    assert.deepEqual(sessionKeysLeft(), [], ticket);
    assert.deepEqual(readdirSync(keysDir), [], ticket);
  }
  assert.equal(await t.column('b'), 'Blocked');
  assert.equal(await t.column('c'), 'Blocked');
});

test('a stopped watcher deletes its session\'s key and file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  assert.equal(sessionKeysLeft().length, 1);
  controller.abort();
  await running;
  assert.deepEqual(sessionKeysLeft(), []);
  assert.deepEqual(readdirSync(join(t.state, 'keys')), []);
});

test('two sessions of one card use two different keys', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { 'KAN-1#1': [{ exit: 2 }], 'KAN-1#2': done } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const ids = t.calls().map(sessionIdOf);
  assert.equal(new Set(ids).size, 2);
  const keys = ids.map((id) => made.find((k) => k.name === NAMES.session('KAN-1', id)));
  assert.ok(keys.every(Boolean));
  assert.notEqual(keys[0].id, keys[1].id);
  assert.deepEqual(t.cardState('KAN-1').sessions, ids);
});

const SWAP_SCRIPT = [{ emit: 'build: task 1/1 — x' }, { advanceClock: 22 * 60 * MIN }, { sleep: 300 },
  { move: 'Testing' }, ...ready];

test('a session past 22 hours of fake time gets a new key in the same file without being stopped', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': SWAP_SCRIPT } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('s'), 'Testing');
  const id = sessionIdOf(t.calls()[0]);
  const [first, second, ...more] = made.filter((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(second, 'the session key was swapped');
  assert.deepEqual(more, []);
  const move = fake.requests.find((r) => r.method === 'PUT' && r.path === `/api/task/status/${t.tasks.s.id}`
    && r.body.status === 'testing');
  assert.equal(bearerOf(move), second.key, 'the move after the swap used the new key, read from the same file');
  const swapped = t.comments('s').find((c) => c.includes('Key swapped'));
  assert.equal(swapped, `🔧 temper: Key swapped — ${NAMES.session('KAN-1', id)} (${first.id}, starts ${first.start}) → `
    + `${second.id}, starts ${second.start}`);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id), 'the old key is gone');
  assert.deepEqual(sessionKeysLeft(), []);
});

test('a key swap uses the watcher\'s clock', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': SWAP_SCRIPT } });
  const made = keepKeys((k) => { k.expiresAt = '2100-01-01T00:00:00.000Z'; });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = sessionIdOf(t.calls()[0]);
  assert.equal(made.filter((k) => k.name === NAMES.session('KAN-1', id)).length, 2);
  assert.ok(t.comments('s').some((c) => c.includes('Key swapped')));
});

test('endSession deletes a key whose file could not be written, and the half-written file', async () => {
  const t = await setup();
  const keysDir = join(t.base, 'keys');
  const lines = [];
  const keys = keyManager({ login: { url: fake.url, email: BOT_EMAIL, password: BOT_PASSWORD }, secrets: [], keysDir,
    post: (line) => lines.push(line), board: () => undefined });
  // A folder in the key file's place: the .tmp file is written and can't be renamed over it.
  mkdirSync(join(keysDir, 'abcdef12-x'), { recursive: true });
  await assert.rejects(keys.sessionKey({ ticket: 'KAN-1', sessionId: 'abcdef12-x', projectId: 'p' }), { syscall: 'rename' });
  assert.equal(sessionKeysLeft().length, 1);
  const [record] = await keys.endSession('abcdef12-x');
  assert.ok(record.deletedAt);
  assert.deepEqual(sessionKeysLeft(), []);
  assert.equal(existsSync(join(keysDir, 'abcdef12-x.tmp')), false);
  assert.ok(lines.some((line) => line.startsWith("watch: note — could not delete ")), lines.join('\n'));
  assert.deepEqual(await keys.endSession('abcdef12-x'), []);
});

test('endSession deletes the key and returns its record, though nothing can be posted', async () => {
  const t = await setup();
  const keysDir = join(t.base, 'keys');
  let isDiskFull = false;
  const refused = [];
  const post = (line) => {
    if (!isDiskFull) return;
    refused.push(line);
    throw new Error('the disk is full');
  };
  const keys = keyManager({ login: { url: fake.url, email: BOT_EMAIL, password: BOT_PASSWORD }, secrets: [], keysDir,
    post, board: () => undefined });
  const { file } = await keys.sessionKey({ ticket: 'KAN-1', sessionId: 'abcdef12-y', projectId: 'p' });
  rmSync(file);
  mkdirSync(file);
  writeFileSync(`${file}.tmp`, 'half');
  isDiskFull = true;
  const [record] = await keys.endSession('abcdef12-y');
  assert.ok(record.deletedAt);
  assert.ok(refused.some((line) => line.startsWith('watch: note — could not delete ')), refused.join('\n'));
  assert.ok(refused.some((line) => line.startsWith('watch: key — deleted ')), refused.join('\n'));
  assert.deepEqual(sessionKeysLeft(), []);
  assert.equal(existsSync(`${file}.tmp`), false);
});

test('a card session whose key file can not be written fails its cycle and leaves no key', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const made = keepKeys();
  rmSync(join(t.state, 'keys'), { recursive: true, force: true });
  writeFileSync(join(t.state, 'keys'), 'a file in the place of the folder');
  await t.move('s', 'Ready');
  await assert.rejects(runCycle(t.opts), { syscall: 'mkdir' });
  assert.equal(made.filter((k) => k.name.startsWith(`${TAG} KAN-1 `)).length, 1);
  assert.deepEqual(sessionKeysLeft(), []);
  assert.deepEqual(t.calls(), []);
});
