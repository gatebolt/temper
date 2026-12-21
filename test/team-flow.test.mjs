import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runWatcher } from '../lib/watch.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { blockedNote, count, git, roles, settle, setup, sleep, team } from './helpers/watch-setup.mjs';

const FULL = [
  '/temper:role-tech-lead KAN-1 task=card round=1',
  '/temper:role-engineer KAN-1 task=1 round=1',
  '/temper:role-reviewer KAN-1 task=1 round=1',
  '/temper:role-qa KAN-1 task=card round=1',
  '/temper:role-check KAN-1 task=card round=1',
];

test('claim to PR: tech lead, one task engineer and reviewer, QA, check, then landed as a PR', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }], script: team() });
  await settle(t.opts);
  assert.deepEqual(roles(t), FULL);
  assert.match(t.prompts()[0], /^\/temper:role-tech-lead KAN-1 task=card round=1 session=\S+ base=main$/);
  assert.equal(t.ghState().prs.length, 1);
  assert.equal(await t.column('s'), 'In Progress');
  const comments = t.comments('s');
  assert.ok(comments.some((c) => /^🔧 temper: \*\*tech-lead\*\* · strong \(opus\) · /.test(c)), comments.join('\n'));
  assert.ok(comments.some((c) => /^🔧 temper: \*\*check\*\* · /.test(c)), comments.join('\n'));
});

test('a dead session is retried once with its work saved as WIP', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:engineer@1': [{ sh: 'echo half > half.txt' }, { exit: 3 }] }) });
  await settle(t.opts);
  assert.deepEqual(roles(t), [FULL[0], FULL[1], ...FULL.slice(1)]);
  const log = git(['-C', t.clone(), 'log', '--format=%s', 'feat/KAN-1-thing']);
  assert.match(log, /^chore\(KAN-1\): wip before retry$/m);
  assert.equal(git(['-C', t.clone(), 'show', 'feat/KAN-1-thing:half.txt']), 'half');
  assert.equal(t.ghState().prs.length, 1);
});

test('never waits: while a role session sleeps, the board is polled and status.json lastPollAt advances', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'tech-lead': [{ sleep: 30_000 }] }) });
  const status = () => (existsSync(join(t.state, 'status.json')) ? t.status() : {});
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, signal: controller.signal });
  try {
    await waitFor(() => status().session?.role === 'tech-lead', 'the tech lead running');
    const first = status().lastPollAt;
    await waitFor(() => status().lastPollAt !== first, 'another poll');
    assert.equal(status().session?.role, 'tech-lead');
    assert.equal(status().session?.ticket, 'KAN-1');
    assert.equal(t.calls().length, 1);
  } finally {
    controller.abort();
    await running;
  }
  assert.equal(t.status().session, null);
});

test('Blocked, then the user Answer:, then the card continues with the top role', async () => {
  const asks = [{ handoff: { fields: { points: 2, plan: 'plan.md', question: ['Which colour?'] } } }, { result: {} }];
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:tech-lead@1': asks }) });
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Which colour?'), t.comments('s').join('\n'));
  await sleep(5);
  await t.client.request('POST', `/comment/${t.tasks.s.id}`, { content: 'Answer: blue' });
  await settle(t.opts);
  assert.deepEqual(roles(t), [FULL[0], ...FULL]);
  assert.match(t.prompts()[1], / note=\S+$/);
  assert.equal(t.ghState().prs.length, 1);
});

test('a usage-limit exit pauses the watcher and posts one line', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'tech-lead': [{ stderr: 'Claude AI usage limit reached|1893456000' }, { exit: 1 }] }) });
  await settle(t.opts);
  await settle(t.opts);
  assert.equal(count(t.events(), 'watch: paused until'), 1, t.events());
  assert.match(t.events(), /^KAN-1 watch: paused until 2030-01-01T00:00:00\.000Z$/m);
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('s'), 'In Progress');
});
