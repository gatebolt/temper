import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statePaths } from '../../lib/paths.ts';

// A real process that looks like `temper <verb>`, until the test ends it.
export async function temperProcess(verb: string, env: NodeJS.ProcessEnv = {}) {
  const script = join(mkdtempSync(join(tmpdir(), 'temper-proc-')), 'temper');
  writeFileSync(script, "console.log('up'); setInterval(() => {}, 1000);");
  const child = spawn(process.execPath, [script, verb], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, ...env },
  });
  await once(child.stdout, 'data');
  // A test that fails before it ends this must not keep the test run from ending.
  child.unref();
  child.stdout.destroy();
  process.on('exit', () => child.kill('SIGKILL'));
  return {
    pid: child.pid!,
    end: async () => {
      child.ref();
      child.kill('SIGKILL');
      await once(child, 'exit');
    },
  };
}

// The lock as a command with this pid holds it. `children` are programs it started.
export function holdLock(
  home: string,
  by: string,
  pid: number,
  children: { pid: number; started: string | null }[] = [],
) {
  const { state } = statePaths(home);
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'command.pid'), `${pid}\n`);
  writeFileSync(join(state, 'command.json'), JSON.stringify({ by, pid, children }));
}
