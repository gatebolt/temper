import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { writeWhole } from './disk.ts';

export const WATCH_SHOWN = '~/.config/temper/watch.json';
export const watchFile = (home: string) => path.join(home, '.config', 'temper', 'watch.json');

// Every other key is kept as written, and `undefined` removes this one. A file that isn't there is made, for the
// watcher's user alone.
export function writeWatchKey(home: string, key: string, value: unknown): void {
  const file = watchFile(home);
  let given: Record<string, unknown> = {};
  let mode = 0o600;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
    mode = statSync(file).mode & 0o777;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const written = { ...given, [key]: value };
  if (value === undefined) delete written[key];
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeWhole(file, `${JSON.stringify(written, null, 2)}\n`, { mode });
}
