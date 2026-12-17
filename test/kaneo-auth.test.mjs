import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { withSession, BotLoginError } from '../lib/kaneo-auth.mjs';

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

test("a key can't manage keys", () => withFake(async (fake, login) => {
  const { key } = await withSession(login, (s) => s.createKey('temper k'));
  const res = await fetch(`${fake.url}/api/auth/api-key/create`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'x', expiresIn: 86400 }),
  });
  assert.equal(res.status, 401);
}));

test('createKey below a day is refused by the server', () => withFake(async (fake, login) => {
  const { token } = await (await fetch(`${fake.url}/api/auth/sign-in/email`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: login.email, password: login.password }),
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
  fake.state.invitations.push({ id: 'inv1', userId: 'u_bot', organizationId: 'ws1', role: 'member', status: 'pending' });
  await withSession(login, async (s) => {
    assert.deepEqual(await s.listInvites(), [{ id: 'inv1', organizationId: 'ws1', role: 'member' }]);
    await s.acceptInvite('inv1');
    assert.deepEqual(await s.listInvites(), []);
  });
}));
