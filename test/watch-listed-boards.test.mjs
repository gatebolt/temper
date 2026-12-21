import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { runWatcher } from '../lib/watch.ts';
import { done, fake, setup } from './helpers/watch-setup.mjs';

const watchFile = (t, body) => writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), JSON.stringify(body));
const badEntry = (problem) => `watch: bad entry — ${problem}\n`;

test('a watch list keeps the watcher off other boards', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done }, watch: JSON.stringify({ watch: ['Other/app'] }) });
  t.giveBot('ws2');
  const from = fake.requests.length;
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = fake.requests.slice(from);
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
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
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts().sort(), ['/temper:card APP-1 base=main', '/temper:card KAN-1 base=main']);
});

test('a bad entry stops the watcher at start-up', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/NOPE', 'Nowhere/*'] }) });
  await assert.rejects(runWatcher(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/NOPE: no board NOPE in Home')), t.events());
  assert.ok(t.events().includes(badEntry("Nowhere/*: the bot hasn't joined a workspace named Nowhere")), t.events());
  assert.match(t.events(), /^watch: refused — the watch list in ~\/\.config\/temper\/watch\.json has 2 bad entries; fix it with temper boards$/m);
  assert.deepEqual(t.calls(), []);
  assert.equal(await t.column('k'), 'Ready');
});

test('an entry that stops matching mid-run stops the watcher after the current card', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  const moved = await t.column('k');
  assert.notEqual(moved, 'Ready');
  fake.state.projects.find((p) => p.slug === 'kan').slug = 'renamed';
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/kan: no board kan in Home')), t.events());
  assert.equal(await t.column('k'), moved);
  assert.equal(await t.column('l'), 'Ready');
  assert.equal(t.prompts().length, 1);
});

test('a watch list made malformed mid-run stops the watcher', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  watchFile(t, { watch: [] });
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused', message: /watch must list at least one entry/ });
  assert.equal(t.prompts().length, 1);
  assert.equal(await t.column('l'), 'Ready');
});
