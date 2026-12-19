// One at a time of the commands that change what the watcher runs on. The pause can't say so: the user's own pause looks
// the same whoever works under it.
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { commandAlive, commandVerb, releaseLock, takeLock } from '../loop-lock.ts';
import { statePaths } from '../paths.ts';
import type { Vm } from './context.ts';
import { writeWhole } from './disk.ts';

export type LockedBy =
  'update' | 'rotate' | 'sandbox' | 'boards' | 'auto-update' | 'limits' | 'prune' | 'install' | 'uninstall';
// `by` is null when the command hasn't written its name yet.
export type Holder = { by: LockedBy | null; pid: number };

// `started` tells the program from another that got its pid later. Null where there is no /proc.
type Child = { pid: number; started: string | null };
// Beside the lock, which holds the command's pid alone.
type LockRecord = { by: LockedBy; pid: number; children: Child[] };

const POLL_MS = 2000;
const VERBS = [
  'update',
  'finish-update',
  'rotate',
  'sandbox',
  'boards',
  'auto-update',
  'prune',
  'install',
  'uninstall',
];
const lockFile = (home: string) => path.join(statePaths(home).state, 'command.pid');
const recordFile = (home: string) => path.join(statePaths(home).state, 'command.json');
const recordTemp = (home: string) => `${recordFile(home)}.tmp`;

export const lockFiles = (home: string) => [recordFile(home), recordTemp(home), lockFile(home)];

export class CommandRunning extends Error {}
// The state folder takes no lock. Nothing was run.
export class NoLock extends Error {}
export const holderName = ({ by }: Holder) => (by ? `temper ${by}` : 'another temper command');
export const runningText = (holder: Holder) =>
  `${holderName(holder).replace(/^a/, 'A')} is running (pid ${holder.pid}). Try again when it ends.`;

const read = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

function readRecord(home: string): LockRecord | null {
  try {
    const value = JSON.parse(read(recordFile(home)) ?? 'null');
    return Array.isArray(value?.children) ? value : null;
  } catch {
    return null;
  }
}

const writeRecord = (home: string, record: LockRecord) =>
  writeWhole(recordFile(home), `${JSON.stringify(record)}\n`, { temp: recordTemp(home) });

// The state, parent and start time of a process, from the part of its stat line after its name, which can hold anything.
function statOf(pid: number) {
  const fields = read(`/proc/${pid}/stat`)
    ?.replace(/^.*\) /s, '')
    .split(' ');
  return fields ? { state: fields[0], parent: Number(fields[1]), started: fields[19] } : null;
}

// This process and those that it was started by.
function ownLine(): Set<number> {
  const line = new Set<number>();
  for (let pid = process.pid; pid && !line.has(pid); pid = statOf(pid)?.parent ?? 0) line.add(pid);
  return line;
}

const hasProc = () => read('/proc/self/stat') !== null;

function childAlive({ pid, started }: Child) {
  if (started !== null && hasProc()) {
    const stat = statOf(pid);
    // Z has ended, and waits for a parent that may never ask.
    return stat?.started === started && stat.state !== 'Z';
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// The homes whose lock this process holds. Its pid in a lock file can also be from before a reboot.
const mine = new Set<string>();

// The live process behind a lock that this pid took: the command, or a program it was killed over.
function livePid(home: string, pid: number): number | null {
  if (pid === process.pid ? mine.has(home) : commandAlive(pid, VERBS)) return pid;
  const record = readRecord(home);
  return (record?.pid === pid && record.children.find(childAlive)?.pid) || null;
}

// Who holds the lock, or null. One left behind is nobody's.
export function lockHolder(home: string): Holder | null {
  const taken = Number(read(lockFile(home))?.trim());
  const pid = taken ? livePid(home, taken) : null;
  if (pid === null) return null;
  const record = readRecord(home);
  return { by: record?.pid === taken ? record.by : null, pid };
}

// Whether this process is a program that the lock's holder started, and so works under its lock.
export const isUnderLock = (home: string) => readRecord(home)?.children.some((c) => c.pid === process.pid) ?? false;

// Another of these commands that runs now for this home folder, found by its process: for when no lock can tell. Null
// without /proc.
export function commandByProcess(home: string): Holder | null {
  const uid = process.getuid?.();
  const own = ownLine();
  const isOther = (pid: number) => {
    try {
      if (own.has(pid) || statSync(`/proc/${pid}`).uid !== uid) return false;
    } catch {
      return false;
    }
    const its = read(`/proc/${pid}/environ`)
      ?.split('\0')
      .find((entry) => entry.startsWith('HOME='));
    return its === undefined || its === `HOME=${home}`;
  };
  let pids: number[] = [];
  try {
    pids = readdirSync('/proc').map(Number).filter(Number.isInteger).filter(isOther);
  } catch {
    /* no /proc */
  }
  for (const pid of pids) {
    const verb = commandVerb(pid);
    if (verb && VERBS.includes(verb)) return { by: verb.replace(/^finish-/, '') as LockedBy, pid };
  }
  return null;
}

// Runs `fn` while no other of these commands can, or throws CommandRunning. `fn` must run its programs with the vm it is
// given: those are recorded, so that the lock holds until they have ended even when this process is killed.
export async function locked<T>(vm: Vm, by: LockedBy, fn: (vm: Vm) => Promise<T>): Promise<T> {
  const { home } = vm;
  let taken: ReturnType<typeof takeLock>;
  try {
    taken = takeLock(lockFile(home), { isAlive: (pid) => livePid(home, pid) !== null });
  } catch (err) {
    throw new NoLock((err as Error).message);
  }
  if (taken !== null) {
    const holder = lockHolder(home);
    throw new CommandRunning(holder ? runningText(holder) : 'Another temper command was running. Try again.');
  }
  mine.add(home);
  const record: LockRecord = { by, pid: process.pid, children: [] };
  const save = () => {
    try {
      writeRecord(home, record);
    } catch {
      /* a full disk: the lock then holds for this process alone */
    }
  };
  const run: Vm['run'] = async (cmd, args, options) => {
    let child: Child | undefined;
    const onStart = (pid: number) => {
      child = { pid, started: statOf(pid)?.started ?? null };
      record.children.push(child);
      save();
      options?.onStart?.(pid);
    };
    try {
      return await vm.run(cmd, args, { ...options, onStart });
    } finally {
      record.children = record.children.filter((c) => c !== child);
      save();
    }
  };
  try {
    save();
    return await fn({ ...vm, run });
  } finally {
    mine.delete(home);
    if (read(lockFile(home))?.trim() === String(process.pid)) rmSync(recordFile(home), { force: true });
    releaseLock(lockFile(home));
  }
}

// `locked`, but for a command that has asked the user for something: it waits for the other to end.
export async function lockedInTurn<T>(vm: Vm, by: LockedBy, fn: (vm: Vm) => Promise<T>): Promise<T> {
  let said = '';
  for (;;) {
    let began = false;
    try {
      return await locked(vm, by, (own) => {
        began = true;
        return fn(own);
      });
    } catch (err) {
      if (began || !(err instanceof CommandRunning)) throw err;
      const text = err.message.replace('Try again when it ends.', 'Waiting for it to end. Ctrl-C to cancel.');
      if (text !== said) vm.out(text);
      said = text;
    }
    await vm.sleep(POLL_MS);
  }
}
