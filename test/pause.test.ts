import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { clearPause, readPause, writePause } from '../lib/vm/pause.ts';
import { tempDir } from './helpers/temp-dir.ts';

const newHome = () => tempDir('temper-pause-');
const NOON = Date.UTC(2026, 11, 17, 12);

function saved(text: string) {
  const home = newHome();
  const file = statePaths(home).pause;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, new Date(NOON), new Date(NOON));
  return home;
}

test('a pause is read back as it was written, and is gone once cleared', () => {
  const home = newHome();
  assert.equal(readPause(home), null);
  const pause = writePause(home, 'user', () => NOON);
  assert.deepEqual(pause, { since: '2026-12-17T12:00:00.000Z', by: 'user' });
  assert.deepEqual(readPause(home), pause);
  assert.equal(statePaths(home).pause, join(home, '.local', 'state', 'temper-watch', 'pause.json'));
  clearPause(home);
  assert.equal(readPause(home), null);
  clearPause(home);
});

test('a pause by a command names its process, so a wait whose command died can be told from a live one', () => {
  for (const by of ['update', 'rotate', 'prune'] as const) {
    const home = newHome();
    assert.deepEqual(
      writePause(home, by, () => NOON),
      { since: '2026-12-17T12:00:00.000Z', by, pid: process.pid },
    );
    assert.equal(readPause(home)?.pid, process.pid);
  }
});

test('a pause file left by: "sandbox" reads as the user\'s pause', () => {
  const home = saved('{"since":"2026-12-17T12:00:00.000Z","by":"sandbox","pid":1}');
  assert.equal(readPause(home)?.by, 'user');
});

test('an unreadable pause file is a pause by the user, with the same start each time it is read', () => {
  for (const text of [
    '',
    '{"since": "2026-',
    'null',
    '[]',
    '{}',
    '{"since": 5, "by": "user"}',
    '{"since": "x", "by": "cat"}',
  ]) {
    const home = saved(text);
    const expected = { since: '2026-12-17T12:00:00.000Z', by: 'user' };
    assert.deepEqual(readPause(home), expected, text);
    assert.deepEqual(readPause(home), expected, text);
    assert.equal(readFileSync(statePaths(home).pause, 'utf8'), text, 'left as it was');
  }
});

test('a pause file that can not be opened is still a pause', () => {
  const home = newHome();
  mkdirSync(statePaths(home).pause, { recursive: true });
  assert.equal(readPause(home)?.by, 'user');
});
