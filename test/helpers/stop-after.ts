import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { TestContext } from 'node:test';

// Kills the process when the test ends, however it ends. With a minus before the pid, its whole group.
export const killAfter = (ctx: TestContext, pid: () => number | undefined) =>
  ctx.after(() => {
    try {
      const it = pid();
      if (it) process.kill(it, 'SIGKILL');
    } catch {
      /* gone, or it never began */
    }
  });

// The same for a child of this process, and waits until it is gone.
export const stopAfter = (ctx: TestContext, child: ChildProcess) =>
  ctx.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGKILL');
    await once(child, 'exit');
  });
