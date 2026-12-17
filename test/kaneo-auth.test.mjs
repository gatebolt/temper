import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withSession, BotLoginError } from '../lib/kaneo-auth.ts';
import { keyManager, keyNames, KEY_NAME_MAX } from '../lib/keys.ts';

const BOT = { id: 'u_bot', name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' };

async function withFake(fn) {
  const fake = await startFakeKaneo({ token: 'owner-token' });
  try { return await fn(fake, { url: fake.url, email: BOT.email, password: BOT.password }); } finally { await fake.close(); }
}

const rest = (fake, key, path = '/api/workspace') =>
  fetch(`${fake.url}${path}`, { headers: { authorization: `Bearer ${key}` } });

test('withSession signs in, runs fn, and signs out even when fn throws', () => withFake(async (fake, login) => {
  await assert.rejects(withSession(login, async (session) => {
    assert.equal(session.user.name, 'AI Snr Dev');
    assert.equal(fake.state.sessions.size, 1);
    throw new Error('boom');
  }), /boom/);
  assert.ok(fake.requests.some((r) => r.method === 'POST' && r.path === '/api/auth/sign-out'));
  assert.equal(fake.state.sessions.size, 0);
}));

test('a wrong password is a BotLoginError SIGN_IN, and the password is not in its message', () => withFake(async (fake, login) => {
  const err = await withSession({ ...login, password: 'wrong-pass-XYZ' }, async () => {}).catch((e) => e);
  assert.ok(err instanceof BotLoginError);
  assert.equal(err.code, 'SIGN_IN');
  assert.ok(!err.message.includes('wrong-pass-XYZ'));
}));

test("a refusal carries Kaneo's status and code, and an error without an answer neither", () => withFake(async (fake, login) => {
  const refusal = async (changes) => {
    const err = await withSession({ ...login, ...changes }, async () => {}).catch((e) => e);
    return [err.code, err.status, err.reason];
  };
  assert.deepEqual(await refusal({ password: 'wrong' }), ['SIGN_IN', 401, 'INVALID_EMAIL_OR_PASSWORD']);
  assert.deepEqual(await refusal({ url: fake.url.replace('127.0.0.1', 'localhost') }), ['SIGN_IN', 403, 'INVALID_ORIGIN']);
  const html = async () => new Response('<html>', { status: 404 });
  assert.deepEqual(await refusal({ fetch: html }), ['SIGN_IN', 404, null]);
  assert.deepEqual(await refusal({ url: 'http://127.0.0.1:1' }), ['NETWORK', 0, null]);
}));

test("the session's own token reads Kaneo as the bot, until it ends", () => withFake(async (fake, login) => {
  const token = await withSession(login, async (s) => {
    assert.equal((await rest(fake, s.token)).status, 200);
    assert.equal(fake.requests.at(-1).userId, 'u_bot');
    return s.token;
  });
  assert.equal((await rest(fake, token)).status, 401);
}));

test('an unreachable server is a BotLoginError NETWORK', async () => {
  const err = await withSession({ url: 'http://127.0.0.1:1', email: 'a@b.c', password: 'pw-SECRET' }, async () => {}).catch((e) => e);
  assert.equal(err.code, 'NETWORK');
  assert.ok(!err.message.includes('pw-SECRET'));
});

test('a sign-in answered 5xx or 429 is a BotLoginError NETWORK, not SIGN_IN', async () => {
  for (const status of [503, 429]) {
    const fetch = async () => new Response(JSON.stringify({ code: 'BUSY' }), { status });
    const err = await withSession({ url: 'http://k.example', email: 'a@b.c', password: 'pw-SECRET', fetch },
      async () => {}).catch((e) => e);
    assert.equal(err.code, 'NETWORK', String(status));
    assert.match(err.message, new RegExp(String(status)));
    assert.ok(!err.message.includes('pw-SECRET'));
  }
});

test('createKey makes a 1-day key named as given, and the key authenticates REST calls as the bot', () => withFake(async (fake, login) => {
  const created = await withSession(login, (s) => s.createKey('temper TEMPER-1 s1'));
  assert.equal(created.start, created.key.slice(0, 6));
  const stored = fake.state.keysOf('u_bot')[0];
  assert.equal(stored.name, 'temper TEMPER-1 s1');
  assert.ok(Math.abs(Date.parse(created.expiresAt) - Date.now() - 86_400_000) < 60_000);
  const res = await rest(fake, created.key);
  assert.equal(res.status, 200);
  assert.equal(fake.requests.at(-1).userId, 'u_bot');
}));

test("a key can't manage keys: Kaneo wants a session", () => withFake(async (fake, login) => {
  const { key } = await withSession(login, (s) => s.createKey('temper k'));
  const res = await fetch(`${fake.url}/api/auth/api-key/create`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'x', expiresIn: 86400 }),
  });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'SESSION_REQUIRED');
}));

test('createKey below a day is refused by the server', () => withFake(async (fake, login) => {
  const { token } = await (await fetch(`${fake.url}/api/auth/sign-in/email`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: fake.url },
    body: JSON.stringify({ email: login.email, password: login.password }),
  })).json();
  const res = await fetch(`${fake.url}/api/auth/api-key/create`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'x', expiresIn: 3600 }),
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'EXPIRES_IN_IS_TOO_SMALL');
}));

test("listKeys and deleteKey see and remove only the bot's keys; a refused delete is REQUEST", () => withFake(async (fake, login) => {
  fake.state.keys.push({ id: 'k_owner', userId: 'u_owner', name: 'owner key', key: 'kan_owner', start: 'kan_ow', expiresAt: new Date(Date.now() + 1e8).toISOString() });
  await withSession(login, async (s) => {
    const a = await s.createKey('temper A');
    await s.createKey('temper B');
    const listed = await s.listKeys();
    assert.deepEqual(listed.map((k) => k.name).sort(), ['temper A', 'temper B']);
    assert.ok(listed.every((k) => !('key' in k)));
    await s.deleteKey(a.id);
    assert.deepEqual((await s.listKeys()).map((k) => k.name), ['temper B']);
    await assert.rejects(s.deleteKey('k_owner'), (e) => e.code === 'REQUEST');
  });
  assert.equal(fake.state.keysOf('u_owner').length, 1);
}));

test('an expired key is refused', () => withFake(async (fake, login) => {
  const { key } = await withSession(login, (s) => s.createKey('temper k'));
  fake.state.expireKeys();
  assert.equal((await rest(fake, key)).status, 401);
  assert.equal((await rest(fake, 'owner-token')).status, 200);
}));

test('listInvites and acceptInvite work for the bot', () => withFake(async (fake, login) => {
  fake.state.invitations.push({ id: 'inv1', email: BOT.email, organizationId: 'ws1', role: 'member', status: 'pending' });
  await withSession(login, async (s) => {
    assert.deepEqual(await s.listInvites(), [{ id: 'inv1', organizationId: 'ws1', role: 'member' }]);
    await s.acceptInvite('inv1');
    assert.deepEqual(await s.listInvites(), []);
  });
}));

test('listKeys reads every page of { apiKeys, total }', () => withFake(async (fake, login) => {
  const expiresAt = new Date(Date.now() + 1e8).toISOString();
  for (let i = 0; i < 250; i += 1) {
    fake.state.keys.push({ id: `k${i}`, userId: 'u_bot', name: `temper old ${i}`, key: `kan_old${i}`, start: 'kan_ol', expiresAt });
  }
  await withSession(login, async (s) => {
    const listed = await s.listKeys();
    assert.equal(listed.length, 250);
    assert.equal(new Set(listed.map((k) => k.id)).size, 250);
  });
  const pages = fake.requests.filter((r) => r.path.startsWith('/api/auth/api-key/list'));
  assert.equal(pages.length, 3);
}));

const answering = (fake, path, body) => async (url, init) => (new URL(url).pathname === `/api/auth/${path}`
  ? new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  : fetch(url, init));

test('an unexpected answer is a REQUEST error naming the call, not a TypeError', () => withFake(async (fake, login) => {
  const cases = [
    ['api-key/list', [], (s) => s.listKeys(), 'GET api-key/list'],
    ['api-key/create', { ok: true }, (s) => s.createKey('temper x'), 'POST api-key/create'],
    ['organization/list-user-invitations', { invitations: [] }, (s) => s.listInvites(), 'GET organization/list-user-invitations'],
  ];
  for (const [path, body, use, named] of cases) {
    const err = await withSession({ ...login, fetch: answering(fake, path, body) }, use).catch((e) => e);
    assert.ok(err instanceof BotLoginError, named);
    assert.equal(err.code, 'REQUEST');
    assert.equal(err.message, `Kaneo answered ${named} with an unexpected shape`);
  }
  const signIn = await withSession({ ...login, fetch: answering(fake, 'sign-in/email', { user: {} }) }, async () => {})
    .catch((e) => e);
  assert.equal(signIn.message, 'Kaneo answered POST sign-in/email with an unexpected shape');
}));

test('a bot whose email is not verified cannot list its invites', () => withFake(async (fake, login) => {
  fake.state.users.find((u) => u.id === 'u_bot').emailVerified = false;
  const err = await withSession(login, (s) => s.listInvites()).catch((e) => e);
  assert.equal(err.code, 'REQUEST');
  assert.match(err.message, /403 EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION/);
}));

test('a watcher start whose key list fails creates no key, so retries leak none', () => withFake(async (fake, login) => {
  const keysDir = mkdtempSync(join(tmpdir(), 'temper-keys-'));
  const manager = keyManager({ login, post: () => {}, secrets: [], keysDir, board: () => null,
    fetch: answering(fake, 'api-key/list', []), host: 'rig' });
  for (let i = 0; i < 3; i += 1) await assert.rejects(manager.start(), /GET api-key\/list with an unexpected shape/);
  assert.deepEqual(fake.state.keysOf('u_bot'), []);
  assert.ok(!fake.requests.some((r) => r.path === '/api/auth/api-key/create'));
}));

test('a key name over 32 characters is refused, as better-auth does by default', () => withFake(async (fake, login) => {
  await withSession(login, async (s) => {
    assert.ok((await s.createKey('x'.repeat(32))).key);
    await assert.rejects(s.createKey('x'.repeat(33)), /400 INVALID_NAME_LENGTH/);
  });
}));

test("key names fit in 32 characters whatever the host or ticket, and `ours` knows only this host's", () => {
  const sid = '0b1c2d3e-1234-4abc-8def-0123456789ab';
  for (const host of ['rig', 'a'.repeat(253), 'dev-box.example.internal']) {
    const names = keyNames(host);
    const made = [names.watcher(Date.UTC(2026, 11, 17, 10, 23)), names.session('TEMPER-6', sid),
      names.session('AVERYLONGPROJECTKEY-123456', sid), names.session('X-1234567890123456', sid)];
    for (const name of made) {
      assert.ok(name.length <= KEY_NAME_MAX, `${name} is ${name.length}`);
      assert.ok(names.ours.test(name), name);
      assert.ok(!keyNames(`${host}-other`).ours.test(name), name);
    }
  }
  const names = keyNames('rig');
  assert.match(names.watcher(Date.UTC(2026, 11, 17, 10, 23)), /^temper-[0-9a-f]{4} watcher 2612171023$/);
  assert.match(names.session('TEMPER-6', sid), /^temper-[0-9a-f]{4} TEMPER-6 0b1c2d3e$/);
  assert.match(names.session('AVERYLONGPROJECTKEY-123456', sid), / AVER-123456 0b1c2d3e$/);
});

test("a sign-in sends Kaneo's own origin, which better-auth wants once Node's fetch sends Fetch Metadata", () => withFake(async (fake, login) => {
  await withSession(login, async () => {});
  assert.equal(fake.requests.find((r) => r.path === '/api/auth/sign-in/email').headers.origin, fake.url);
  const signIn = (headers) => fetch(`${fake.url}/api/auth/sign-in/email`, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email: login.email, password: login.password }) });
  assert.equal((await (await signIn({})).json()).code, 'MISSING_OR_NULL_ORIGIN');
  assert.equal((await (await signIn({ origin: 'https://elsewhere.example' })).json()).code, 'INVALID_ORIGIN');
}));

test('the fake holds a key to 100 requests a minute, as Kaneo does', () => withFake(async (fake, login) => {
  const { key } = await withSession(login, (s) => s.createKey('temper rate'));
  for (let i = 0; i < 100; i += 1) assert.equal((await rest(fake, key)).status, 200);
  const res = await rest(fake, key);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('retry-after'), '60');
  assert.equal((await res.json()).code, 'RATE_LIMITED');
}));
