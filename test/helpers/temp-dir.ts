import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made: string[] = [];

function remove(dir: string) {
  const options = { recursive: true, force: true, maxRetries: 3 } as const;
  try {
    rmSync(dir, options);
  } catch {
    // A test closed a folder in it.
    spawnSync('chmod', ['-R', 'u+rwx', dir]);
    rmSync(dir, options);
  }
}

process.on('exit', () => {
  if (process.env.TEMPER_KEEP_TEMP) return;
  for (const dir of made) {
    try {
      remove(dir);
    } catch (err) {
      console.error(`${dir} couldn't be deleted: ${(err as Error).message}`);
    }
  }
});

// A new folder that goes when this test file ends. With TEMPER_KEEP_TEMP=1 it stays, to look into.
export function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
