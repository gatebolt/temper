import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitFor } from './helpers/wait-for.mjs';
import { runCycle } from '../lib/watch/cycle.ts';
import { done, setup } from './helpers/watch-setup.mjs';

// --- Status and events -----------------------------------------------------------------------------------------

test('writes status.json and timestamped events', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }, { key: 'c', type: 'story', column: 'Blocked' },
      { key: 'p', type: 'story', labels: ['Paused'] }],
    script: { '*': [{ emit: 'Reading.\nbuild: task 1/2 — add the table' }, ...done] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const status = t.status();
  assert.ok(Math.abs(Date.parse(status.updatedAt) - Date.now()) < 60_000);
  assert.equal(status.current, null);
  assert.deepEqual(status.queue, ['KAN-2']);
  assert.deepEqual(status.blocked, ['KAN-3']);
  assert.deepEqual(status.paused, ['KAN-4']);
  assert.deepEqual(status.prs, []);
  assert.equal(typeof status.kaneoRequestsLastMinute, 'number');
  const raw = readFileSync(join(t.state, 'events.log'), 'utf8').split('\n').filter(Boolean);
  for (const line of raw) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z \S/);
  assert.match(t.events(), /^KAN-1 build: task 1\/2 — add the table$/m);
  assert.doesNotMatch(t.events(), /Reading/);
});

test('status.json names the card being built, its phase and when it started, while it runs', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — go' }, { sleep: 700 }, { emit: 'check: gates — running' },
      { sleep: 1500 }, ...done] },
  });
  const phase = (name) => waitFor(() => existsSync(join(t.state, 'status.json')) && t.status().current?.phase === name,
    `the ${name} phase in status.json`);
  const before = Date.now();
  const running = runCycle(t.opts);
  await phase('build');
  const { startedAt } = t.status().current;
  assert.ok(Date.parse(startedAt) >= before && Date.parse(startedAt) <= Date.now(), startedAt);
  await phase('check');
  assert.deepEqual(t.status().current, { ticket: 'KAN-1', phase: 'check', startedAt });
  await running;
  assert.equal(t.status().current, null);
});

test('status.json lists the open PRs', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], upkeep: async () => 'waiting' });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.s.id, projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket',
    phase: 'review' }]));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.status().prs, [{ ticket: 'KAN-1', url: 'https://github.com/o/app/pull/1', phase: 'review' }]);
});
