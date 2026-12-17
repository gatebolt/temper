import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { commandAlive } from '../loop-lock.ts';
import { statePaths } from '../paths.ts';

const BY = ['user', 'update', 'rotate', 'prune'] as const;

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

export function clearPause(home: string) {
  rmSync(statePaths(home).pause, { force: true });
}

// Who the pause is still for: the user, or a command that still runs and will lift it. Null with no pause, and for one
// whose command is gone. `commandLine` is a test seam.
export function heldBy(home: string, seam: { commandLine?: (pid: number) => string } = {}): Pause['by'] | null {
  const pause = readPause(home);
  if (!pause || pause.by === 'user') return pause?.by ?? null;
  // The new version's own code ends an update, as `temper finish-update`.
  const verbs = pause.by === 'update' ? ['update', 'finish-update'] : [pause.by];
  return pause.pid !== undefined && commandAlive(pause.pid, verbs, seam) ? pause.by : null;
}

// Whether this command's pause is there though the command is gone. A pid can come round again, so one under this
// process's own was left by another: ask before this process writes its own.
export function isLeftBy(home: string, by: Pause['by']): boolean {
  const pause = readPause(home);
  if (by === 'user' || pause?.by !== by) return false;
  return pause.pid === process.pid || heldBy(home) === null;
}
