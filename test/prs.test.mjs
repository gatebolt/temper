import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prStore } from '../lib/prs.ts';

let tmp, file;
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'temper-prs-')));
  file = join(tmp, 'state', 'prs.json');
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const rec = (over) => ({ cardId: 'c1', projectId: 'p1', repo: 'o/r', number: 7,
  url: 'https://github.com/o/r/pull/7', branch: 'feat/kan-1-x', kind: 'ticket', ...over });

test('an empty store has no records', () => {
  const prs = prStore(file);
  assert.deepEqual(prs.all(), []);
  assert.equal(prs.get('c1'), null);
});

test('track records a pr waiting on ci, and persists it', () => {
  prStore(file).track(rec());
  const prs = prStore(file);
  assert.deepEqual(prs.get('c1'), { ...rec(), phase: 'ci' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 1);
  assert.deepEqual(readdirSync(join(tmp, 'state')), ['prs.json'], 'no temp file is left');
});

const FAILURE = { message: 'no', count: 1, since: 0, blocked: false };

test('tracking a card again waits on ci again, keeping what is known but the empty checks', () => {
  const prs = prStore(file);
  prs.track(rec());
  prs.update('c1', { failure: FAILURE, noneSeen: 1, phase: 'review' });
  prs.track(rec({ number: 7 }));
  assert.deepEqual(prs.all(), [{ ...rec(), failure: FAILURE, phase: 'ci' }]);
});

test('a draft is tracked as building, and tracking it again without a phase waits on ci', () => {
  const prs = prStore(file);
  assert.equal(prs.track(rec({ phase: 'building' })).phase, 'building');
  assert.equal(prs.track(rec()).phase, 'ci');
});

test('a record that becomes a ticket on its own keeps no base', () => {
  const prs = prStore(file);
  prs.track(rec({ kind: 'project-ticket', base: 'project/KAN-1-x', gatedHead: 'abc' }));
  prs.update('c1', { noneSeen: 1, noneSince: 5 });
  assert.equal(prs.track(rec({ kind: 'project-ticket', base: 'project/KAN-1-x' })).base, 'project/KAN-1-x');
  assert.deepEqual(prs.track(rec()), { ...rec(), phase: 'ci' });
});

test('update changes one record, drop removes it', () => {
  const prs = prStore(file);
  prs.track(rec());
  prs.track(rec({ cardId: 'c2', number: 8 }));
  assert.equal(prs.update('c2', { phase: 'review' }).phase, 'review');
  assert.equal(prs.get('c1').phase, 'ci');
  assert.equal(prs.update('nope', { phase: 'review' }), null);
  prs.drop('c1');
  assert.deepEqual(prs.all().map((r) => r.cardId), ['c2']);
});
