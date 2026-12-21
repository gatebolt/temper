import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePlan } from '../lib/team/plan.ts';

test('a plan task carries its tier, reason and files', () => {
  const md = `# Plan\n\n### Task 1: Add parser\n\n- Model: Standard — two parsers, described in words\n- Files: lib/a.ts, lib/b.ts ,test/a.test.ts\n\nbody\n\n### Task 2: Wire it\n- Model: strong — tricky\n- Files: lib/c.ts\n`;
  const r = parsePlan(md);
  assert.deepEqual(r, {
    tasks: [
      {
        n: 1,
        name: 'Add parser',
        tier: 'standard',
        reason: 'two parsers, described in words',
        files: ['lib/a.ts', 'lib/b.ts', 'test/a.test.ts'],
      },
      { n: 2, name: 'Wire it', tier: 'strong', reason: 'tricky', files: ['lib/c.ts'] },
    ],
  });
});

test('a task line without a Model line is an error naming the task', () => {
  const r = parsePlan('### Task 4: Thing\n\n- Files: a.ts\n');
  assert.ok('error' in r && /Task 4/.test(r.error) && /Model/.test(r.error));
});

test('a task without a Files line is an error naming the task', () => {
  const r = parsePlan('### Task 2: Thing\n- Model: basic — easy\n');
  assert.ok('error' in r && /Task 2/.test(r.error) && /Files/.test(r.error));
});

test('an unknown tier is an error', () => {
  const r = parsePlan('### Task 1: Thing\n- Model: Opus — hard\n- Files: a.ts\n');
  assert.ok('error' in r && /tier/.test(r.error) && /Opus/.test(r.error));
});

test('a plan with no tasks is an error', () => {
  const r = parsePlan('# nothing here\n');
  assert.ok('error' in r);
});
