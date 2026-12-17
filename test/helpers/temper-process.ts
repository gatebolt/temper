import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A real process that looks like `temper <verb>`, until the test ends it.
export async function temperProcess(verb: string) {
  const script = join(mkdtempSync(join(tmpdir(), 'temper-proc-')), 'temper');
  writeFileSync(script, "console.log('up'); setInterval(() => {}, 1000);");
  const child = spawn(process.execPath, [script, verb], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  return {
    pid: child.pid!,
    end: async () => {
      child.kill('SIGKILL');
      await once(child, 'exit');
    },
  };
}
