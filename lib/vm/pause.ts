import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { statePaths } from '../paths.ts';
import { lockHolder } from './lock.ts';

const BY = ['user', 'update', 'rotate', 'prune', 'install'] as const;

// `pid` is the waiting command's process, for every `by` but the user's.
export type Pause = { since: string; by: (typeof BY)[number]; pid?: number };

const isPause = (value: Partial<Pause> | null): value is Pause =>
  typeof value?.since === 'string' && BY.some((by) => by === value.by);

// The file's own time, so every read of one unreadable file gives the same start.
function writtenAt(file: string) {
  try {
    return statSync(file).mtime.toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

// A file that can't be read counts as the user's pause: wrongly building is worse than wrongly waiting.
export function readPause(home: string): Pause | null {
  const file = statePaths(home).pause;
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (isPause(value)) return value;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
  }
  return { since: writtenAt(file), by: 'user' };
}

export function writePause(home: string, by: Pause['by'], now: () => number = Date.now): Pause {
  const file = statePaths(home).pause;
  const pause: Pause = { since: new Date(now()).toISOString(), by, ...(by === 'user' ? {} : { pid: process.pid }) };
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(pause)}\n`);
  renameSync(temp, file);
  return pause;
}

// The same over a pause that may be there already. Its time is kept, by which the watcher has acknowledged it.
export function takePause(home: string, by: Pause['by'], now: () => number): Pause {
  const since = Date.parse(readPause(home)?.since ?? '');
  return writePause(home, by, Number.isNaN(since) ? now : () => since);
}

export function clearPause(home: string) {
  rmSync(statePaths(home).pause, { force: true });
}

// Whether this command's pause is there though the command is gone. Asked by the command itself, it is one from before.
export function isLeftBy(home: string, by: Pause['by']): boolean {
  if (by === 'user' || readPause(home)?.by !== by) return false;
  const holder = lockHolder(home);
  return holder === null || holder.pid === process.pid || (holder.by !== null && holder.by !== by);
}
