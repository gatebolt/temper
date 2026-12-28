import { readFileSync, statSync } from 'node:fs';
import { statePaths } from '../paths.ts';
import type { StatusFile } from '../watch/types.ts';

type Watcher = { pid: number; since: number };

// As its lock names it. Null without a lock: a watcher that starts has none yet. One that was killed leaves its own.
export function lockedWatcher(home: string): Watcher | null {
  const { pid: file } = statePaths(home);
  try {
    return { pid: Number(readFileSync(file, 'utf8')), since: statSync(file).mtimeMs };
  } catch {
    return null;
  }
}

// A watcher that has just started has not written a report of its own yet.
export const isOlder = (report: Partial<StatusFile> | null, { since }: Watcher) =>
  Date.parse(report?.updatedAt ?? '') < since;
