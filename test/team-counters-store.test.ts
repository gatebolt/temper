import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { freshCounters, loadCounters, saveCounters } from '../lib/team/counters-store.ts';
import type { Counters } from '../lib/team/types.ts';
import type { Ctx, CycleOptions } from '../lib/watch/options.ts';
import { tempDir } from './helpers/temp-dir.ts';

function setup() {
  const home = tempDir('temper-counters-');
  const posted: string[] = [];
  const noted: string[] = [];
  const o = {
    paths: statePaths(home),
    post: (line: string) => posted.push(line),
    noteOnce: (line: string) => noted.push(line),
  } as unknown as CycleOptions;
  const ctx = { projectId: 'p1' } as Ctx;
  const file = join(statePaths(home).state, 'boards', 'p1.json');
  return { o, ctx, posted, noted, file };
}

// Every field set away from its fresh value, so a field that doesn't round-trip shows.
const full: Counters = {
  trail: ['tech-lead', 'engineer'],
  questions: { perTask: { '1': 2 }, card: 3 },
  fixHistory: { '1': [{ round: 2, findingIds: ['f1', 'f2'] }] },
  retries: 1,
  looks: ['working', 'stuck'],
  checkFailures: 2,
  qaFailures: { '1': 1, '2': 0, '3': 4 },
  current: {
    role: 'investigator',
    task: 2,
    round: 1,
    tier: 'standard',
    note: 'why',
    level: 2,
    subject: { role: 'engineer', task: 2, round: 3 },
  },
  investigations: 1,
  handledReviews: ['r9'],
};

test('counters survive a reload', () => {
  const { o, ctx } = setup();
  saveCounters(o, ctx, 'KAN-1', full);
  saveCounters(o, ctx, 'KAN-2', freshCounters());
  assert.deepEqual(loadCounters(o, ctx, 'KAN-1'), full);
  assert.deepEqual(loadCounters(o, ctx, 'KAN-2'), freshCounters());
});

test('saving counters keeps the rest of the board state', () => {
  const { o, ctx, file } = setup();
  saveCounters(o, ctx, 'KAN-1', full);
  const state = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...state, doneCards: ['x'] }));
  saveCounters(o, ctx, 'KAN-1', freshCounters());
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).doneCards, ['x']);
});

test('a missing entry loads fresh counters and says so once', () => {
  const { o, ctx, posted, noted } = setup();
  assert.deepEqual(loadCounters(o, ctx, 'KAN-1'), freshCounters());
  assert.deepEqual(posted, []);
  assert.equal(noted.length, 1);
  assert.match(noted[0], /KAN-1.*none saved/);
});

test('a corrupt entry loads fresh counters and says so', () => {
  const { o, ctx, posted, file } = setup();
  saveCounters(o, ctx, 'KAN-1', full);
  const state = JSON.parse(readFileSync(file, 'utf8'));
  state.counters['KAN-1'].trail = 'not a list';
  writeFileSync(file, JSON.stringify(state));
  assert.deepEqual(loadCounters(o, ctx, 'KAN-1'), freshCounters());
  assert.match(posted.join('\n'), /KAN-1.*unreadable/);
});

test('fresh counters are all zero and empty, with nothing current', () => {
  assert.deepEqual(freshCounters(), {
    trail: [],
    questions: { perTask: {}, card: 0 },
    fixHistory: {},
    retries: 0,
    looks: [],
    checkFailures: 0,
    qaFailures: { '1': 0, '2': 0, '3': 0 },
    current: null,
    investigations: 0,
    handledReviews: [],
  });
});
