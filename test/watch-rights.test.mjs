import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { BOT_EMAIL, MIN, buildNextCard, count, fake, finishCard, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const skipLine = (reason) => `watch: skipped — APP (o/other): ${reason}\n`;

test('a board where the bot has an extra right is skipped and named; the other board builds', async () => {
  const t = await setup({ appIn: 'ws2', cards: [story({ key: 'k' })], other: [story({ key: 'o' })] });
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  await buildNextCard(t.opts);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(sessionTickets(t), ['KAN-1']);
  assert.equal(await t.column('o'), 'Ready');
  assert.equal(count(t.events(), skipLine('AI Snr Dev has extra right task:delete')), 1, t.events());
  assert.deepEqual(t.status().skipped, [{ name: 'APP (o/other)', reason: 'AI Snr Dev has extra right task:delete', passes: false }]);
});

test('a board where the bot is missing a right is skipped and named', async () => {
  const t = await setup({ appIn: 'ws2', other: [story({ key: 'o' })] });
  t.giveBot('ws2', { ...BOT_RIGHTS, label: ['create', 'read'] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.ok(t.events().includes(skipLine('AI Snr Dev is missing right label:update')), t.events());
});

const inviteBot = (workspaceId) => fake.state.invitations.push({ id: `inv_${workspaceId}`, organizationId: workspaceId,
  email: BOT_EMAIL, role: BOT_ROLE, status: 'pending' });

test('an invite that arrives mid-run is accepted at the next sign-in, and its board builds without a restart',
  async () => {
    const t = await setup({ appIn: 'ws2', cards: [story({ key: 'k' }), story({ key: 'l' })],
      other: [story({ key: 'o' })] });
    t.giveBot('ws2', { ...BOT_RIGHTS, label: ['create', 'read'] });
    await buildNextCard(t.opts);
    assert.ok(t.events().includes(skipLine('AI Snr Dev is missing right label:update')), t.events());
    // The owner fixes the role, takes the bot out and invites it back.
    fake.state.members = fake.state.members.filter((x) => !(x.workspaceId === 'ws2' && x.userId === 'u_bot'));
    fake.state.setRole('ws2', BOT_ROLE, 'label:update');
    inviteBot('ws2');
    // The key of KAN-2's first role is the next sign-in; it joins ws2, and ws2's failed check is forgotten.
    await buildNextCard(t.opts);
    assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
    await buildNextCard(t.opts);
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-2', 'APP-1']);
  });

test('an idle watcher signs in every few minutes to accept invites', async () => {
  const t = await setup({ appIn: 'ws2', other: [story({ key: 'o' })] });
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws2', BOT_ROLE, `${resource}:${action}`);
  }
  assert.equal(await runCycle(t.opts), 'idle', 'a workspace the bot isn\'t in is not seen');
  inviteBot('ws2');
  assert.equal(await runCycle(t.opts), 'idle');
  writeFileSync(t.clockFile, String(6 * MIN));
  await buildNextCard(t.opts);
  assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
  assert.deepEqual(sessionTickets(t), ['APP-1']);
});

test('a skipped board builds once its role is fixed, without a restart', async () => {
  const t = await setup({ appIn: 'ws2', other: [story({ key: 'o' })] });
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  assert.equal(await runCycle(t.opts), 'idle');
  fake.state.roles = fake.state.roles.filter((r) => !(r.workspaceId === 'ws2' && r.permission === 'task:delete'));
  // A skipped board's rights are asked again a few minutes on, not every cycle.
  writeFileSync(t.clockFile, String(6 * MIN));
  await buildNextCard(t.opts);
  assert.deepEqual(sessionTickets(t), ['APP-1']);
  assert.deepEqual(t.status().skipped, []);
});

test('a passed rights check is made again when the watcher key is swapped', async () => {
  const t = await setup({ appIn: 'ws2',
    other: [{ key: 'o', type: 'story' }, { key: 'p', type: 'story' }, { key: 'q', type: 'story' }] });
  t.giveBot('ws2');
  assert.equal(await runCycle(t.opts), 'ran');
  fake.state.setRole('ws2', BOT_ROLE, 'task:delete');
  assert.equal(await runCycle(t.opts), 'ran', 'before the swap the passed check stands');
  writeFileSync(t.clockFile, String(23 * 60 * MIN));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.ok(t.events().includes(skipLine('AI Snr Dev has extra right task:delete')), t.events());
});

test('a 403 from Kaneo on one board skips it for the cycle; the other board builds', async () => {
  const t = await setup({ appIn: 'ws2', cards: [story({ key: 'k' })], other: [story({ key: 'o' })] });
  t.giveBot('ws2');
  let refuse = true;
  const fetch = (url, init) => {
    if (refuse && String(url).includes(`/api/task/tasks/${t.app.project.id}`)) {
      refuse = false;
      return Promise.resolve(new Response(JSON.stringify({ message: 'no', code: 'MISSING_PERMISSION' }), { status: 403 }));
    }
    return globalThis.fetch(url, init);
  };
  const opts = { ...t.opts, fetch };
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('k'), 'In Progress');
  assert.match(t.events(), /^watch: skipped — APP \(o\/other\): Kaneo refused a request \(403\)/m);
  const asked = () => fake.requests.filter((r) => r.path === '/api/auth/organization/has-permission'
    && r.body.organizationId === 'ws2').length;
  const before = asked();
  await finishCard(opts);
  await buildNextCard(opts);
  assert.ok(asked() > before, 'the workspace\'s rights were checked again');
  assert.deepEqual(sessionTickets(t), ['KAN-1', 'APP-1']);
});

const refusing = (when) => (url, init) => (when(String(url), init)
  ? Promise.resolve(new Response(JSON.stringify({ message: 'no', code: 'MISSING_PERMISSION' }), { status: 403 }))
  : globalThis.fetch(url, init));

test('a 403 in a per-board step skips each refused board under its own name', async () => {
  const t = await setup({ cards: [{ key: 'kd', type: 'story', column: 'Done' }],
    other: [{ key: 'od', type: 'story', column: 'Done' }] });
  // The follow-up scan reads each Done card's comments: both are refused.
  const fetch = refusing((url, init) => (init?.method ?? 'GET') === 'GET'
    && [t.tasks.kd.id, t.tasks.od.id].some((id) => url.endsWith(`/api/comment/${id}`)));
  assert.equal(await runCycle({ ...t.opts, fetch }), 'idle');
  const reason = 'Kaneo refused a request (403); checking AI Snr Dev\'s rights again next cycle';
  assert.equal(count(t.events(), `watch: skipped — KAN (o/app): ${reason}\n`), 1, t.events());
  assert.equal(count(t.events(), `watch: skipped — APP (o/other): ${reason}\n`), 1, t.events());
  assert.deepEqual(t.status().skipped.map((x) => [x.name, x.passes]).sort(), [['APP (o/other)', true], ['KAN (o/app)', true]]);
});
