import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendSession, readSession } from '../lib/session-log.ts';
import { statePaths } from '../lib/paths.ts';

const record = (over = {}) => ({ at: '2026-12-19T10:00:00.000Z', repo: 'o/app', ticket: 'KAN-1', type: 'story',
  session: 'abc', temper: '0.20.0', minutes: 3, outcome: 'ready to land', tokens: { m: { in: 1, out: 2 } }, costUsd: 0.5, ...over });

test('appendSession adds one line per call and readSession reads each back', () => {
  const home = mkdtempSync(join(tmpdir(), 'sl-'));
  appendSession(record(), { home });
  appendSession(record({ ticket: 'KAN-2' }), { home });
  const lines = readFileSync(statePaths(home).sessions, 'utf8').trimEnd().split('\n');
  assert.deepEqual(lines.map(readSession), [record(), record({ ticket: 'KAN-2' })]);
});

test('a secret in a record is redacted', () => {
  const home = mkdtempSync(join(tmpdir(), 'sl-'));
  appendSession(record({ outcome: 'Blocked — token hunter2 refused' }), { home, secrets: ['hunter2'] });
  const text = readFileSync(statePaths(home).sessions, 'utf8');
  assert.doesNotMatch(text, /hunter2/);
  assert.equal(readSession(text.trim()).outcome, 'Blocked — token *** refused');
});

test('readSession is null for a line that is not a record', () => {
  for (const line of ['{"at":', '[]', '', '{"at":"x"}', '{"ticket":"K"}', 'null']) assert.equal(readSession(line), null, line);
});

test('a secret with a quote or a backslash is redacted too', () => {
  const home = mkdtempSync(join(tmpdir(), 'sl-'));
  const secret = 'pa"ss\\word';
  appendSession(record({ outcome: `Blocked — ${secret} refused` }), { home, secrets: [secret] });
  const text = readFileSync(statePaths(home).sessions, 'utf8');
  assert.doesNotMatch(text, /pa/);
  assert.equal(readSession(text.trim()).outcome, 'Blocked — *** refused');
});
