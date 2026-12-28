import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { GATE, HANG, teamScript } from './helpers/build-rig.mjs';
import { progressOf } from './helpers/team-built-card.mjs';
import { kill, rolesThatRan, TEAM } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { setup, story } from './helpers/watch-setup.mjs';

const walkIn = (t) => t.events().split('\n').filter((line) => /^KAN-1 watch: (checked|goes on) — /.test(line));

test('a card that was cut off: what was checked and where it goes on is logged once, however often it is looked at', async () => {
  const t = await setup({ cards: [story()], gates: GATE });
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work: { 'tech-lead card': [HANG] } })));
  await waitFor(async () => (await runCycle(t.opts), rolesThatRan(t).includes('tech-lead card')), 'the Tech lead');
  await kill(t);
  let refusals = 0;
  t.opts.fetch = async (url, init) => {
    if (init?.method !== 'PUT' || !String(url).includes('/task/status/')) return globalThis.fetch(url, init);
    refusals += 1;
    throw new TypeError('ECONNREFUSED');
  };
  for (let i = 0; i < 3; i += 1) await runCycle(t.opts).catch(() => {});
  assert.equal(refusals >= 3, true, `${refusals} tries`);
  assert.deepEqual(walkIn(t), [
    'KAN-1 watch: checked — The Architect (the whole card, round 1): its report and its commits are in the branch',
    'KAN-1 watch: goes on — the Tech lead (the whole card, round 1)',
  ]);
});

test('a card that was done, but not yet with landing: nothing is left for the team', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
  const isDone = () => progressOf(t).includes('\nnow: done at');
  t.opts.fetch = async (url, init) => {
    if (isDone() && (init?.method ?? 'GET') !== 'GET') throw new TypeError('ECONNREFUSED');
    return globalThis.fetch(url, init);
  };
  await waitFor(async () => (await runCycle(t.opts).catch(() => {}), isDone()), 'PROGRESS to say done', { tries: 400 });
  assert.deepEqual(walkIn(t), []);
  await kill(t);
  t.opts.fetch = globalThis.fetch;
  await runCycle(t.opts);
  const lines = walkIn(t);
  assert.equal(lines.length, TEAM.length + 1, lines.join('\n'));
  assert.equal(lines.at(-1), 'KAN-1 watch: goes on — nothing is left for the team');
});
