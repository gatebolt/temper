import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loopAlive, releaseLock, takeLock } from '../lib/loop-lock.ts';

const lockFile = () => join(realpathSync(mkdtempSync(join(tmpdir(), 'temper-lock-'))), 'p', 'loop.pid');
const live = (...pids) => (pid) => pids.includes(pid);

test('the lock is taken when free, refused while a live loop holds it, and released only by its holder', () => {
  const file = lockFile();
  assert.equal(takeLock(file, { pid: 111, isAlive: live() }), null);
  assert.equal(readFileSync(file, 'utf8'), '111\n');
  assert.equal(takeLock(file, { pid: 222, isAlive: live(111) }), 111);
  releaseLock(file, 222);
  assert.equal(existsSync(file), true);
  releaseLock(file, 111);
  assert.equal(existsSync(file), false);
});

test('a stale lock is replaced, and a corrupt one too', () => {
  const file = lockFile();
  for (const stale of ['999\n', 'not a pid\n']) {
    assert.equal(takeLock(file, { pid: 111, isAlive: live() }), null);
    writeFileSync(file, stale);
    assert.equal(takeLock(file, { pid: 222, isAlive: live() }), null);
    assert.equal(readFileSync(file, 'utf8'), '222\n');
    releaseLock(file, 222);
  }
});

test('a lock another loop took after this one judged it stale is left to that loop', () => {
  const file = lockFile();
  takeLock(file, { pid: 999, isAlive: live() });
  // Between this starter's read of the stale lock and its removal, loop 111 replaced it with its own.
  const replace = () => writeFileSync(file, '111\n');
  assert.equal(takeLock(file, { pid: 222, isAlive: live(111), onStale: replace }), 111);
  assert.equal(readFileSync(file, 'utf8'), '111\n');
});

test('a takeover file a crashed starter left behind holds up a new one only until it is old', () => {
  const file = lockFile();
  takeLock(file, { pid: 999, isAlive: live() });
  writeFileSync(`${file}.takeover`, '555\n');
  const old = new Date(Date.now() - 60_000);
  utimesSync(`${file}.takeover`, old, old);
  assert.equal(takeLock(file, { pid: 222, isAlive: live() }), null);
  assert.equal(readFileSync(file, 'utf8'), '222\n');
  assert.equal(existsSync(`${file}.takeover`), false);
});

test('only a live process started as a watcher holds the lock', () => {
  const pid = process.ppid;
  const holds = (...args) => {
    const file = lockFile();
    takeLock(file, { pid, isAlive: live() });
    const isAlive = (p) => loopAlive(p, { commandLine: () => args.map((a) => `${a}\0`).join('') });
    return takeLock(file, { pid: 222, isAlive }) === pid;
  };
  const node = '/home/u/.nvm/versions/node/v24.1.0/bin/node';
  const temper = '/usr/lib/node_modules/@gatebolt/temper/dist/bin/temper';
  for (const args of [
    [node, temper, 'run', '--claude', '/usr/bin/claude'],
    [node, '--no-warnings', temper, 'run'],
    [node, '/home/u/.claude/plugins/temper/bin/temper-watch', 'run', '--claude', '/usr/bin/claude'],
  ]) assert.equal(holds(...args), true, args.join(' '));
  for (const args of [
    [node, temper, 'logs'],
    [node, temper, 'status', 'run'],
    [node, '/home/u/temper/server.js', 'run'],
    [node, '/usr/bin/npm', '--prefix', '/home/u/temper', 'run', 'build'],
    ['tail', '-f', '/home/u/.local/state/temper-watch/events.log'],
    [node, '/home/u/.claude/plugins/temper/bin/temper-watch', 'status'],
    [],
  ]) assert.equal(holds(...args), false, args.join(' '));
});

test('a live process whose command line can not be read holds the lock', () => {
  const unreadable = () => { throw new Error('EACCES'); };
  assert.equal(loopAlive(process.ppid, { commandLine: unreadable }), true);
});
