import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { cloneDir, isStateName, mirrorDir, mirrorsDir, statePaths } from '../lib/paths.ts';

test('a repo\'s mirror is a bare repo under the watcher\'s mirrors folder, apart from its clone', () => {
  const home = '/home/u';
  assert.equal(mirrorsDir(home), join(home, '.local', 'share', 'temper-watch', 'mirrors'));
  assert.equal(mirrorDir(home, 'o/app'), join(mirrorsDir(home), 'o', 'app.git'));
  assert.equal(cloneDir(home, 'o/app'), join(home, '.local', 'share', 'temper-watch', 'repos', 'o', 'app'));
});

test('mirrorDir refuses what is not owner/repo, as cloneDir does', () => {
  for (const repo of ['o', 'o/app/x', '../app', 'o/..', 'o/.', '', 'o/a b']) {
    assert.throws(() => mirrorDir('/home/u', repo), /is not owner\/repo/, repo);
    assert.throws(() => cloneDir('/home/u', repo), /is not owner\/repo/, repo);
  }
});

test('sessions.jsonl is a known state file beside events.log', () => {
  assert.equal(isStateName('sessions.jsonl'), true);
  assert.equal(isStateName('sessions.jsonl.tmp'), true);
  assert.equal(isStateName('sessions.txt'), false);
  assert.ok(statePaths('/home/u').sessions.endsWith(join('temper-watch', 'sessions.jsonl')));
});

test('stop-steps.jsonl is a known state file', () => {
  assert.equal(isStateName('stop-steps.jsonl'), true);
  assert.equal(isStateName('stop-steps.txt'), false);
  assert.ok(statePaths('/home/u').stopSteps.endsWith(join('temper-watch', 'stop-steps.jsonl')));
});

test('to-clean.json is a known state file', () => {
  assert.equal(isStateName('to-clean.json'), true);
  assert.equal(isStateName('to-clean.json.123.tmp'), true);
  assert.ok(statePaths('/home/u').toClean.endsWith(join('temper-watch', 'to-clean.json')));
});
