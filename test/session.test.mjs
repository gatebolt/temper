import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { startSession } from '../lib/session.ts';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { tempDir } from './helpers/temp-dir.ts';

function session(script, { pidFile } = {}) {
  const base = tempDir('temper-session-');
  const out = join(base, 'out');
  const stderrLog = join(base, 'stderr.log');
  const start = () =>
    startSession({
      command: process.execPath,
      args: ['-e', script, out],
      cwd: base,
      env: { PATH: process.env.PATH },
      pidFile: pidFile ?? join(base, 'pid'),
      stderrLog,
      secrets: () => ['hunter2'],
      killGraceMs: 300,
      onLine: () => {},
    });
  const pidIn = () => (existsSync(out) ? Number(readFileSync(out, 'utf8')) : 0);
  return { start, pidIn, stderrLog };
}
const RUN_ON = 'setInterval(() => {}, 1000);';
const SAY_PID = "require('node:fs').writeFileSync(process.argv[1], String(process.pid));";

test('a session whose pid file can not be written is stopped, as nothing would find it again', async () => {
  const { start, pidIn } = session(SAY_PID + RUN_ON, { pidFile: '/nonexistent/folder/pid' });
  assert.throws(start, { code: 'ENOENT' });
  await new Promise((r) => setTimeout(r, 700));
  const pid = pidIn();
  try {
    assert.ok(!pid || !alive(pid), `process ${pid} still runs`);
  } finally {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
  }
});

test('a pid file that was only half written is removed', (t) => {
  const pidFile = join(tempDir('temper-session-pid-'), 'pid');
  const { start } = session(RUN_ON, { pidFile });
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, text) => {
    write(file, text.slice(0, 3));
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  assert.throws(start, { code: 'ENOSPC' });
  assert.equal(existsSync(pidFile), false);
});

test('a folder in the pid file\'s place is removed', () => {
  const pidFile = join(tempDir('temper-session-pid-'), 'pid');
  mkdirSync(pidFile);
  const { start } = session(RUN_ON, { pidFile });
  assert.throws(start, { code: 'EISDIR' });
  assert.equal(existsSync(pidFile), false);
});

test('a pid file that can not be removed leaves the write its own error', (t) => {
  const folder = tempDir('temper-session-pid-');
  const pidFile = join(folder, 'pid');
  mkdirSync(pidFile);
  writeFileSync(join(pidFile, 'kept'), '');
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  const { start } = session(RUN_ON, { pidFile });
  assert.throws(start, { code: 'EISDIR' });
});

test('reap kills what ignores SIGTERM in the session\'s group, its output and run id gone', async (t) => {
  const deaf = "process.on('SIGTERM', () => {}); " + SAY_PID + RUN_ON;
  const { start, pidIn } = session(
    `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(deaf)}, process.argv[1]], ` +
      "{ env: {}, stdio: 'ignore' }).unref();",
  );
  const s = start();
  await s.exited;
  await waitFor(() => pidIn(), 'the child to start');
  const pid = pidIn();
  t.after(() => alive(pid) && process.kill(pid, 'SIGKILL'));
  await s.reap();
  await waitFor(() => !alive(pid), 'the child to die', { tries: 80 });
});

test('a session is running until every process it left is gone', async () => {
  const child = (detached) =>
    `const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(RUN_ON)}], ` +
    `{ detached: ${detached}, stdio: 'ignore' }); c.unref(); ` +
    "require('node:fs').writeFileSync(process.argv[1], String(c.pid));";
  for (const detached of [false, true]) {
    const { start, pidIn } = session(child(detached));
    const s = start();
    assert.equal(s.running(), true);
    await s.exited;
    assert.ok(alive(pidIn()));
    assert.equal(s.running(), true, `a ${detached ? 'detached ' : ''}child is left`);
    await s.reap();
    await waitFor(() => !alive(pidIn()), 'the child to die');
    assert.equal(s.running(), false);
  }
});

const SAY_ERRORS = "process.stderr.write('first\\n  bad key hunter2  \\n\\n');";

test('the last error line is the last one with text, trimmed and redacted, and null before there is one', async () => {
  const { start, stderrLog } = session(SAY_ERRORS);
  const s = start();
  assert.equal(s.lastStderrLine(), null);
  await s.exited;
  await s.reap();
  assert.equal(s.lastStderrLine(), 'bad key ***');
  assert.equal(readFileSync(stderrLog, 'utf8'), 'first\n  bad key ***  \n\n');
});

test('a session whose error log can not be written ends normally, and its last error line is still known', async () => {
  const { start, stderrLog } = session(SAY_ERRORS);
  mkdirSync(stderrLog);
  const s = start();
  assert.deepEqual(await s.exited, { code: 0, signal: null });
  await s.reap();
  assert.equal(s.lastStderrLine(), 'bad key ***');
});
