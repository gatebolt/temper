import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startSession } from '../lib/session.ts';
import { alive } from './helpers/alive.mjs';
import { waitFor } from './helpers/wait-for.mjs';

function session(script, { pidFile } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'temper-session-')));
  const out = join(base, 'out');
  const start = () =>
    startSession({
      command: process.execPath,
      args: ['-e', script, out],
      cwd: base,
      env: { PATH: process.env.PATH },
      pidFile: pidFile ?? join(base, 'pid'),
      stderrLog: join(base, 'stderr.log'),
      killGraceMs: 300,
      onLine: () => {},
    });
  const pidIn = () => (existsSync(out) ? Number(readFileSync(out, 'utf8')) : 0);
  return { start, pidIn };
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
