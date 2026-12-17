import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { withSession } from '../lib/kaneo-auth.mjs';
import { createClient } from '../lib/kaneo.mjs';
import { BOT_ROLE, BOT_RIGHTS, checkRights } from '../lib/rights.mjs';

const login = (fake) => ({ url: fake.url, email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' });

const grant = (fake, skip = [], extra = []) => {
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  const rights = Object.entries(BOT_RIGHTS).flatMap(([r, as]) => as.map((a) => `${r}:${a}`));
  for (const p of [...rights, ...extra]) if (!skip.includes(p)) fake.state.setRole('ws1', BOT_ROLE, p);
};

async function withBot(setup, fn) {
  const fake = await startFakeKaneo({ token: 'owner-token' });
  try {
    setup(fake);
    const { key } = await withSession(login(fake), (s) => s.createKey('temper test'));
    return await fn(createClient({ url: fake.url, token: key, perMinute: Infinity }), fake);
  } finally { await fake.close(); }
}

test('the exact role passes', () => withBot((f) => grant(f), async (client) => {
  assert.deepEqual(await checkRights(client, 'ws1'), { ok: true });
}));

test('an extra right is named', () => withBot((f) => grant(f, [], ['task:delete']), async (client) => {
  assert.deepEqual(await checkRights(client, 'ws1'), { ok: false, extra: ['task:delete'], missing: [] });
}));

test('a missing right is named', () => withBot((f) => grant(f, ['task:assign']), async (client) => {
  assert.deepEqual(await checkRights(client, 'ws1'), { ok: false, extra: [], missing: ['task:assign'] });
}));

test('a non-member is refused with every bot right missing', () => withBot(() => {}, async (client) => {
  const result = await checkRights(client, 'ws1');
  assert.equal(result.ok, false);
  assert.deepEqual(result.extra, []);
  assert.equal(result.missing.length, 9);
  assert.ok(result.missing.includes('workspace:read'));
}));

test("the owner's login is refused", async () => {
  const fake = await startFakeKaneo({ token: 'owner-token' });
  try {
    const result = await checkRights(createClient({ url: fake.url, token: 'owner-token', perMinute: Infinity }), 'ws1');
    assert.equal(result.ok, false);
    assert.ok(result.extra.includes('task:delete'));
    assert.ok(result.extra.includes('project:update'));
    assert.deepEqual(result.missing, []);
  } finally { await fake.close(); }
});

test('the fake refuses a card delete and a project update to a role without the right', () => withBot((f) => {
  grant(f);
  f.state.addProject();
  f.state.addTask({ projectId: f.state.projects[0].id, column: 'To Do' });
}, async (client, fake) => {
  const err = await client.request('DELETE', `/task/${fake.state.tasks[0].id}`).catch((e) => e);
  assert.equal(err.status, 403);
  assert.equal(err.code, 'MISSING_PERMISSION');
  const put = await client.request('PUT', `/project/${fake.state.projects[0].id}`, { name: 'n', icon: 'i', slug: 's', description: '', isPublic: false }).catch((e) => e);
  assert.equal(put.code, 'MISSING_PERMISSION');
}));

test('has-permission answered in an unexpected shape names the call', async () => {
  const client = { request: async () => ({ ok: true }) };
  await assert.rejects(checkRights(client, 'ws1'), { message: 'Kaneo answered POST organization/has-permission with an unexpected shape' });
});
