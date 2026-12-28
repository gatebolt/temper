import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { FAILS, teamScript } from './helpers/build-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { finishCard, setup, story } from './helpers/watch-setup.mjs';

test('writes status.json and timestamped events', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, story({ key: 'b' }), story({ key: 'c', column: 'Blocked' }),
      story({ key: 'p', labels: ['Paused'] })],
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const status = t.status();
  assert.ok(Math.abs(Date.parse(status.updatedAt) - Date.now()) < 60_000);
  assert.equal(status.current, null);
  assert.deepEqual(status.queue, ['KAN-2']);
  assert.deepEqual(status.blocked, ['KAN-1', 'KAN-3']);
  assert.deepEqual(status.paused, ['KAN-4']);
  assert.deepEqual(status.prs, []);
  assert.equal(typeof status.kaneoRequestsLastMinute, 'number');
  const raw = readFileSync(join(t.state, 'events.log'), 'utf8').split('\n').filter(Boolean);
  for (const line of raw) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z \S/);
  assert.match(t.events(), /^KAN-1 watch: blocked — temper cannot read what to build/m);
});

test('status.json names the card being built, its phase and when it started, while it runs', async () => {
  const t = await setup({ cards: [story({ key: 'a' })] });
  const goOn = join(t.base, 'go-on');
  const work = { 'architect card': [{ sh: `until [ -e '${goOn}' ]; do sleep 0.05; done` }, FAILS] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(teamScript('KAN-1', { work })));
  const before = Date.now();
  assert.equal(await runCycle(t.opts), 'ran');
  const { startedAt } = t.status().current;
  assert.ok(Date.parse(startedAt) >= before && Date.parse(startedAt) <= Date.now(), startedAt);
  await waitFor(async () => (await runCycle(t.opts), t.calls().length > 0), 'the first role');
  assert.deepEqual(t.status().current, {
    ticket: 'KAN-1', phase: 'the Architect', startedAt, doing: 'the Architect is at work',
  });
  writeFileSync(goOn, '');
  await finishCard(t.opts);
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
