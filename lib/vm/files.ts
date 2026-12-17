// Files and folders that a command looks at or deletes, where a card session may have written links, mounts or names.
import { lstatSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { setImmediate as nextRound } from 'node:timers/promises';
import { shellWord } from '../shell-words.ts';
import type { Vm } from './context.ts';
import { firstLine } from './service.ts';

export const reasonOf = (err: unknown) => {
  const { stderr, message, code, syscall, path: file } = err as NodeJS.ErrnoException & { stderr?: unknown };
  if (code === 'ENOENT' && syscall?.startsWith('spawn')) return `${file} isn't installed`;
  return firstLine(String(stderr || message || err));
};

export const isThere = (file: string) => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

export const entries = (dir: string) => {
  try {
    return readdirSync(dir).toSorted();
  } catch {
    return [];
  }
};

export const realOf = (file: string) => {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
};

// Why `target` can't be taken for a folder in `given`, or null, also when it isn't there: a symlink anywhere from `given`
// down would lead somewhere else. Above it the user's own links are fine, and git gives paths without them.
export function pathProblem(given: string, target: string): string | null {
  const real = path.join(realOf(path.dirname(given)) ?? path.dirname(given), path.basename(given));
  const root = target.startsWith(`${real}/`) ? real : given;
  const inside = path.relative(root, target);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return `${target} is outside ${root}`;
  let at = root;
  for (const part of ['', ...inside.split(path.sep)]) {
    at = path.join(at, part);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (!st) return null;
    if (!st.isDirectory()) return `${at} is ${st.isSymbolicLink() ? 'a symlink' : 'a file'}, not a folder`;
  }
  return null;
}

// A path or a branch for a command line that the user copies: both can hold anything a card session wrote.
export const word = (text: string) => (/^[\w./@%+=:,-]+$/.test(text) ? text : shellWord(text));
export function shown(vm: Vm, file: string) {
  for (const home of [vm.home, realOf(vm.home)]) {
    const rest = home && file.startsWith(`${home}/`) ? file.slice(home.length) : '';
    if (rest && word(rest) === rest) return `~${rest}`;
  }
  return word(file);
}

// Where something is mounted, by Linux's list. It also has the folders of one disk that are mounted elsewhere on it.
export function mountPoints(): string[] {
  try {
    const lines = readFileSync('/proc/self/mountinfo', 'utf8').split('\n').filter(Boolean);
    return lines.map((l) => l.split(' ')[4].replace(/\\(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8))));
  } catch {
    return [];
  }
}

// The first thing at or under `given` that is mounted there, or null: deleting it would delete from another place.
export function mountIn(
  given: string,
  seam: { stat?: (file: string) => Pick<Stats, 'dev'>; mounts?: string[] } = {},
): string | null {
  const { stat = lstatSync, mounts = mountPoints() } = seam;
  const dir = realpathSync(given);
  const mounted = mounts.find((at) => at === dir || at.startsWith(`${dir}/`));
  if (mounted) return mounted;
  const { dev } = stat(dir);
  const walk = (folder: string): string | null => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const at = path.join(folder, entry.name);
      const found = stat(at).dev === dev ? walk(at) : at;
      if (found) return found;
    }
    return null;
  };
  return walk(dir);
}

// What deleting `file` would free at least. A file with another name elsewhere, as pnpm makes them, stays there and makes
// it unsure. A link counts as nothing, and so does what can't be read.
export function measure(file: string): { bytes: number; isSure: boolean } {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st?.isFile()) return st.nlink > 1 ? { bytes: 0, isSure: false } : { bytes: st.size, isSure: true };
  const total = { bytes: 0, isSure: true };
  for (const name of st?.isDirectory() ? entries(file) : []) {
    const { bytes, isSure } = measure(path.join(file, name));
    total.bytes += bytes;
    total.isSure &&= isSure;
  }
  return total;
}

export const sizeOf = (file: string): number => measure(file).bytes;

export function sizeText(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit && value < 9.95 ? value.toFixed(1).replace('.0', '') : String(Math.round(value));
  return `${digits} ${units[unit]}`;
}

// What has been deleted so far, also by a deletion that then fails.
export type Tally = { things: number; bytes: number };

// So often a long deletion lets Ctrl-C through.
const THINGS_A_ROUND = 100;

// Deletes a file or folder. It never follows a link, deletes the link itself, and stops at another disk and at Ctrl-C.
export async function deleteAt(vm: Vm, file: string, tally: Tally, dev?: number): Promise<void> {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st) return;
  if (dev !== undefined && st.dev !== dev) throw new Error(`${file} is on another disk`);
  if (tally.things % THINGS_A_ROUND === 0) await nextRound();
  if (vm.signal.aborted) throw new Error('it was stopped');
  if (st.isDirectory()) {
    for (const name of readdirSync(file)) await deleteAt(vm, path.join(file, name), tally, st.dev);
    rmdirSync(file);
  } else {
    unlinkSync(file);
    if (st.isFile() && st.nlink === 1) tally.bytes += st.size;
  }
  tally.things += 1;
}

// Deletes as `deleteAt` does, but goes on past what can't be deleted. Gives why for each of those. `spared` stay, and so do
// the folders they are in.
export async function deleteMost(
  vm: Vm,
  file: string,
  tally: Tally,
  spared: string[] = [],
  dev?: number,
): Promise<string[]> {
  try {
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (!st?.isDirectory() || (dev !== undefined && st.dev !== dev)) {
      await deleteAt(vm, file, tally, dev);
      return [];
    }
    const problems: string[] = [];
    const names = readdirSync(file).map((name) => path.join(file, name));
    for (const at of names.filter((name) => !spared.includes(name))) {
      problems.push(...(await deleteMost(vm, at, tally, spared, st.dev)));
    }
    if (!problems.length && !names.some((name) => spared.includes(name))) {
      rmdirSync(file);
      tally.things += 1;
    }
    return problems;
  } catch (err) {
    if (vm.signal.aborted) throw err;
    return [reasonOf(err)];
  }
}
