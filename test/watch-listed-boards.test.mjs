import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { buildNextCard, fake, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const badEntry = (problem) => `watch: bad entry — ${problem}\n`;

test('a watch list keeps the watcher off other boards', async () => {
  const t = await setup({ appIn: 'ws2', cards: [story({ key: 'k' })], other: [story({ key: 'o' })],
    watch: JSON.stringify({ watch: ['Other/app'] }) });
  t.giveBot('ws2');
  const from = fake.requests.length;
  await buildNextCard(t.opts);
  assert.equal(await runCycle(t.opts), 'idle');
  const mine = fake.requests.slice(from);
  assert.deepEqual(sessionTickets(t), ['APP-1']);
  assert.equal(await t.column('k'), 'Ready');
  const homeId = fake.state.projects.find((p) => p.slug === 'kan').id;
  assert.ok(mine.some((r) => r.body?.organizationId === 'ws2'), 'ws2 was checked');
  assert.ok(!mine.some((r) => r.body?.organizationId === 'ws1'), 'a rights check for ws1');
  for (const r of mine) {
    assert.ok(!r.path.includes(homeId), `${r.method} ${r.path}`);
    assert.ok(!r.path.includes('workspaceId=ws1') || r.path.startsWith('/api/project'), `${r.method} ${r.path}`);
  }
});

test('no watch key builds every board as today', async () => {
  const t = await setup({ appIn: 'ws2', cards: [story({ key: 'k' })], other: [story({ key: 'o' })] });
  t.giveBot('ws2');
  await buildNextCard(t.opts);
  await buildNextCard(t.opts);
  assert.deepEqual(sessionTickets(t).sort(), ['APP-1', 'KAN-1']);
});

test('a bad entry stops the watcher at start-up', async () => {
  const t = await setup({ cards: [story({ key: 'k' })],
    watch: JSON.stringify({ watch: ['Home/NOPE', 'Nowhere/*'] }) });
  await assert.rejects(runWatcher(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/NOPE: no board NOPE in Home')), t.events());
  assert.ok(t.events().includes(badEntry("Nowhere/*: the bot hasn't joined a workspace named Nowhere")), t.events());
  assert.match(t.events(), /^watch: refused — the watch list in ~\/\.config\/temper\/watch\.json has 2 bad entries; fix it with temper boards$/m);
  assert.deepEqual(t.calls(), []);
  assert.equal(await t.column('k'), 'Ready');
});

test('a board renamed in Kaneo mid-run stops the watcher, and its next card stays in Ready', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story', position: 1 }, story({ key: 'l', position: 2 })],
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('k'), 'Blocked');
  fake.state.projects.find((p) => p.slug === 'kan').slug = 'renamed';
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/kan: no board kan in Home')), t.events());
  assert.equal(await t.column('l'), 'Ready');
  assert.deepEqual(t.calls(), []);
});
