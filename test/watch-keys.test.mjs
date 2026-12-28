import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitFor } from './helpers/wait-for.mjs';
import { keyManager } from '../lib/keys.ts';
import { readVersion } from '../lib/version.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { UNSANDBOXED_WARNING } from '../lib/watch/refusals.ts';
import { FAILS, HANG } from './helpers/build-rig.mjs';
import {
  BOT_EMAIL, BOT_PASSWORD, MIN, NAMES, ROOT, TAG, bearerOf, buildNextCard, esc, fake, keepKeys, sessionIdOf, setup, story,
  watcherKeys, whileARoleWorks,
} from './helpers/watch-setup.mjs';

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

const KEY_AGE_AT_SWAP = 22 * 60 * MIN;
const READ_THE_CARD = { board: ['card-get', { ref: 'KAN-1' }] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sessionKeysLeft = () => fake.state.keysOf('u_bot')
  .filter((k) => new RegExp(`^${TAG} [A-Z]+-\\d+ `).test(k.name));
const requestsWith = ({ key }) => fake.requests.filter((r) => bearerOf(r) === key);
const boardReadsWith = (t, key) => requestsWith(key)
  .filter((r) => r.path.startsWith(`/api/task/tasks/${t.tasks.s.projectId}`));

test('the watcher swaps its own key after 22 hours of fake time', async () => {
  const t = await setup({ cards: [story({ column: 'Backlog', description: 'No criteria.' })] });
  assert.equal(await runCycle(t.opts), 'idle');
  const [first] = watcherKeys();
  writeFileSync(t.clockFile, String(KEY_AGE_AT_SWAP));
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const keys = watcherKeys();
  assert.equal(keys.length, 1);
  assert.notEqual(keys[0].id, first.id);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id));
  assert.match(t.events(), new RegExp(`^watch: key — swapped ${keys[0].name} \\(id ${keys[0].id}, starts ${keys[0].start}\\), `
    + 'expires \\S+$', 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${first.name} \\(id ${first.id}, starts \\S+\\)`, 'm'));
  assert.equal(await t.column('s'), 'Blocked', 'the board still works with the new key');
});

test('each role gets its own key, named temper <ticket> <session id>, and its board reads are made with it', async () => {
  const t = await setup({ cards: [story()], script: { '*': [READ_THE_CARD, FAILS] } });
  rmSync(t.keyFile);
  const made = keepKeys();
  await buildNextCard(t.opts);
  const id = sessionIdOf(t.calls()[0]);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(key, made.map((k) => k.name).join(', '));
  const [watcher] = watcherKeys();
  assert.notEqual(key.id, watcher.id);
  const reads = requestsWith(key);
  assert.ok(boardReadsWith(t, key).length > 0, 'the role read the board with its own key');
  assert.deepEqual([...new Set(reads.map((r) => `${r.method} ${r.userId}`))], ['GET u_bot']);
  assert.match(t.events(), new RegExp(`^watch: key — created ${esc(key.name)} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(key.name)} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.ok(!t.events().includes(key.key));
});

test("a role's argv carries --session-id <uuid> and its env names the key file, never a key", async () => {
  const t = await setup({ cards: [story()] });
  const made = keepKeys();
  await whileARoleWorks(t, {}, (call) => {
    const id = sessionIdOf(call);
    assert.match(id, UUID);
    assert.equal(call.env.TEMPER_SESSION_ID, id);
    const keyFile = join(t.state, 'keys', id);
    assert.equal(call.env.TEMPER_KANEO_KEY_FILE, keyFile);
    assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
    assert.ok(made.length > 1);
    for (const k of made) assert.ok(!JSON.stringify(call).includes(k.key), `${k.name} reached the role's env`);
    const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    assert.equal(readFileSync(keyFile, 'utf8'), `url=${fake.url}\nkey=${key.key}\n`);
    assert.deepEqual(t.cardState('KAN-1').sessions, [id]);
  });
});

test("a stopped watcher deletes its role's key and file", async () => {
  const t = await setup({ cards: [story()], script: { '*': [HANG] } });
  const controller = new AbortController();
  const ended = runWatcher({ ...t.opts, pollMs: () => 50, signal: controller.signal });
  try {
    await waitFor(() => t.calls().length, 'the role');
    assert.equal(sessionKeysLeft().length, 1);
    assert.deepEqual(readdirSync(join(t.state, 'keys')), [sessionIdOf(t.calls()[0])]);
  } finally {
    controller.abort();
    await ended;
  }
  assert.deepEqual(sessionKeysLeft(), []);
  assert.deepEqual(readdirSync(join(t.state, 'keys')), []);
});

test("a role past 22 hours on the watcher's clock gets a new key in the same file without being stopped", async () => {
  // A role that is quiet for so long would get a look, with a key of its own.
  const t = await setup({ cards: [story()], limits: { quietMs: Infinity } });
  const made = keepKeys((k) => { k.expiresAt = '2100-01-01T00:00:00.000Z'; });
  await whileARoleWorks(t, { lastly: [READ_THE_CARD] }, async (call) => {
    writeFileSync(t.clockFile, String(KEY_AGE_AT_SWAP));
    assert.equal(await runCycle(t.opts), 'working');
    const name = NAMES.session('KAN-1', sessionIdOf(call));
    const [first, second, ...more] = made.filter((k) => k.name === name);
    assert.ok(second, "the role's key was swapped");
    assert.deepEqual(more, []);
    assert.ok(readFileSync(call.env.TEMPER_KANEO_KEY_FILE, 'utf8').includes(`key=${second.key}\n`));
    assert.ok(!fake.state.keys.some((k) => k.id === first.id), 'the old key is gone');
    assert.match(t.events(), new RegExp(`^watch: key — swapped ${esc(name)} \\(id ${second.id}, starts ${second.start}\\)`, 'm'));
    assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(name)} \\(id ${first.id}, starts ${first.start}\\)`, 'm'));
    const swapped = t.comments('s').find((c) => c.includes('Key swapped'));
    assert.equal(swapped, `🔧 temper: Key swapped — ${name} (${first.id}, starts ${first.start}) → `
      + `${second.id}, starts ${second.start}`);
  });
  const [, second] = made.filter((k) => k.name.startsWith(`${TAG} KAN-1 `));
  assert.ok(boardReadsWith(t, second).length > 0,
    'the read after the swap used the new key, from the same file');
  assert.equal(t.calls().length, 1);
  assert.deepEqual(sessionKeysLeft(), []);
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

describe("a role's key that is due to be swapped", () => {
  const ROLE = 'abcdef12-z';
  const refuse = () => new Response('{"message":"Kaneo is down"}', { status: 500 });

  // `net.answer(path, send)` can answer in place of Kaneo. `send` passes the request on.
  async function dueKey() {
    const t = await setup();
    const net = { answer: null, sent: 0 };
    const clock = { now: Date.now() };
    const [lines, said] = [[], []];
    const keys = keyManager({
      login: { url: fake.url, email: BOT_EMAIL, password: BOT_PASSWORD }, secrets: [], keysDir: join(t.base, 'keys'),
      now: () => clock.now, post: (line) => lines.push(line), board: () => ({ comment: async (_ticket, text) => { said.push(text); } }),
      fetch: async (url, init) => {
        net.sent += 1;
        const send = () => globalThis.fetch(url, init);
        return (await net.answer?.(String(url), send)) ?? send();
      },
    });
    const { file } = await keys.sessionKey({ ticket: 'KAN-1', sessionId: ROLE, projectId: 'p' });
    clock.now += KEY_AGE_AT_SWAP;
    const inKaneo = () => sessionKeysLeft().map(({ key }) => key);
    const inFile = () => /^key=(.*)$/m.exec(readFileSync(file, 'utf8'))[1];
    return { keys, net, lines, said, file, inKaneo, inFile, first: inFile(), swap: () => keys.maybeSwapSessionKey(ROLE) };
  }
  const only = (part, answer) => (url, send) => (url.includes(part) ? answer(send) : undefined);
  const andLoseTheAnswer = async (send) => { await send(); throw new TypeError('socket hang up'); };

  test('is swapped though the old one can not be deleted, which the next polls try again', async () => {
    const { keys, net, lines, said, inKaneo, inFile, first, swap } = await dueKey();
    const { record: another } = await keys.sessionKey({ ticket: 'KAN-1', sessionId: '12abcdef-y', projectId: 'p' });
    net.answer = only('api-key/delete', refuse);
    const swapped = await swap();
    const second = inFile();
    assert.notEqual(second, first);
    assert.ok(inKaneo().includes(first) && inKaneo().includes(second));
    assert.equal(said.length, 1, 'the card is told of the swap');
    assert.deepEqual([await swap(), await swap()], [null, null]);
    assert.equal(lines.filter((line) => line.startsWith("watch: note — could not delete temper-")).length, 1, lines.join('\n'));
    net.answer = null;
    assert.equal(await swap(), null);
    assert.deepEqual(sessionKeysLeft().map(({ id }) => id).toSorted(), [another.id, swapped.id].toSorted());
    assert.deepEqual([inFile(), said.length], [second, 1]);
    const { sent } = net;
    assert.equal(await swap(), null);
    assert.equal(net.sent, sent, 'nothing is left to do');
  });

  test('is swapped once when the answer to the deletion is lost', async () => {
    const { keys, net, inKaneo, inFile, swap } = await dueKey();
    net.answer = only('api-key/delete', andLoseTheAnswer);
    assert.notEqual(await swap(), null);
    net.answer = null;
    assert.equal(await swap(), null);
    assert.deepEqual(inKaneo(), [inFile()]);
    const records = await keys.endSession(ROLE);
    assert.deepEqual(records.map(({ deletedAt }) => deletedAt !== null), [true, true]);
  });

  test('is still there when the answer with the new one is lost, and the next poll leaves one key', async () => {
    const { net, said, inKaneo, inFile, first, swap } = await dueKey();
    net.answer = only('api-key/create', andLoseTheAnswer);
    assert.equal(await swap(), null);
    assert.equal(inKaneo().length, 2);
    assert.ok(inKaneo().includes(first));
    assert.deepEqual([inFile(), said], [first, []]);
    net.answer = null;
    assert.notEqual(await swap(), null);
    assert.notEqual(inFile(), first);
    assert.deepEqual(inKaneo(), [inFile()]);
  });

  test('is still there when the file of the new one can not be written, and the next poll swaps it', async () => {
    const { lines, said, file, inKaneo, inFile, first, swap } = await dueKey();
    mkdirSync(`${file}.tmp`);
    assert.equal(await swap(), null);
    assert.ok(inKaneo().includes(first), 'the key in the file works');
    assert.deepEqual([inFile(), said], [first, []]);
    assert.match(lines.at(-1), /^watch: note — could not swap temper-\S+ KAN-1 abcdef12's key: /);
    rmSync(`${file}.tmp`, { recursive: true });
    assert.notEqual(await swap(), null);
    assert.notEqual(inFile(), first);
    assert.deepEqual([inKaneo(), said.length], [[inFile()], 1]);
  });

  test('has one key too many at most, however often its file can not be written', async () => {
    const { file, inKaneo, first, swap } = await dueKey();
    mkdirSync(`${file}.tmp`);
    for (let i = 0; i < 4; i += 1) {
      assert.equal(await swap(), null);
      assert.equal(inKaneo().length, 2, `after ${i + 1} polls`);
      assert.ok(inKaneo().includes(first), 'the key in the file works');
    }
  });

  for (const [what, path, answer] of [
    ['the old one could not be deleted', 'api-key/delete', refuse],
    ['the answer with the new one was lost', 'api-key/create', andLoseTheAnswer],
  ]) {
    test(`leaves no key when the role ends after ${what}`, async () => {
      const { keys, net, inKaneo, swap } = await dueKey();
      net.answer = only(path, answer);
      await swap();
      assert.equal(inKaneo().length, 2);
      net.answer = null;
      const records = await keys.endSession(ROLE);
      assert.deepEqual(inKaneo(), []);
      assert.ok(records.every(({ deletedAt }) => deletedAt !== null));
    });
  }
});
