// Where prune moves a folder before it deletes it. Nothing that looks its old path up can write into it any more, so it is
// judged for the last time in here, and only then deleted. The name says how far that came: a folder that was only moved
// goes back to its place, and one that was judged is deleted without another look.
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { mirrorsDir, reposDir, shareDir, trashDir } from '../paths.ts';
import type { Vm } from './context.ts';
import { realOf } from './disk.ts';
import { deleteAt, entries, isThere, mountPoints, pathProblem, reasonOf } from './files.ts';
import type { Tally } from './files.ts';

const MOVED = 'moved-';
const JUDGED = 'judged-';
const NOTE = 'note.json';

// What lies in one folder of the trash: whose it is, and the old path of each thing in it, which is named by its number.
type Note = { name: string; what: string; from: string[] };
export type Trash = Note & { dir: string; isJudged: boolean };

const placeIn = (dir: string, n: number) => path.join(dir, String(n));

// The folder is only worth keeping while something is in it.
function tidy(home: string) {
  try {
    rmdirSync(trashDir(home));
  } catch {
    /* something else is in it */
  }
}

// Whether `file` can't be moved to the trash: they are on two disks, or on one that is mounted twice.
export function isElsewhere(home: string, file: string, mounts = mountPoints()): boolean {
  const root = isThere(trashDir(home)) ? trashDir(home) : shareDir(home);
  if (lstatSync(file).dev !== lstatSync(root).dev) return true;
  const mountOf = (given: string) => {
    const real = realpathSync(given);
    const over = mounts.filter((at) => at === real || real.startsWith(at.replace(/\/?$/, '/')));
    return over.toSorted((a, b) => b.length - a.length)[0];
  };
  return mountOf(file) !== mountOf(root);
}

// Moves folders of temper's own out of the way, all of them or none. Gives their place in the trash.
export function moveAside(home: string, note: Note): Trash {
  const root = trashDir(home);
  for (const file of [root, ...note.from]) {
    const problem = pathProblem(shareDir(home), file);
    if (problem) throw new Error(problem);
  }
  mkdirSync(root, { recursive: true });
  const trash = { ...note, dir: mkdtempSync(path.join(root, MOVED)), isJudged: false };
  try {
    writeFileSync(path.join(trash.dir, NOTE), `${JSON.stringify(note)}\n`);
    note.from.forEach((file, n) => renameSync(file, placeIn(trash.dir, n)));
  } catch (err) {
    putBack(home, trash);
    throw err;
  }
  return trash;
}

// Where in the trash the thing from this path lies now.
export const placeOf = ({ dir, from }: Trash, file: string) => {
  const n = from.indexOf(file);
  return n < 0 ? file : placeIn(dir, n);
};

// Gives a path in this folder of the trash, or a text with such paths in it, as it was before the move.
export function asBefore({ dir, from }: Trash): (text: string) => string {
  const places = from.flatMap((file, n) =>
    [placeIn(dir, n), realOf(placeIn(dir, n))].flatMap((at) => (at ? [{ at, file }] : [])),
  );
  // So that the place 1 isn't found in the place 10.
  const ends = (text: string) => /^([^\w-]|$)/.test(text);
  const back = (text: string, { at, file }: (typeof places)[number]) =>
    text.split(at).reduce((before, after) => `${before}${ends(after) ? file : at}${after}`);
  return (text) => places.reduce(back, text);
}

// Moves one thing back to its old path, or gives why that can't be.
function moveBack(home: string, at: string, file: string): string | null {
  const parent = path.dirname(file);
  const roots = [reposDir(home), mirrorsDir(home)];
  if (roots.every((root) => pathProblem(root, parent))) return "its old place isn't one of temper's";
  if (!isThere(parent)) return 'the folder it was in is gone';
  // A rename would replace an empty folder there.
  if (isThere(file)) return 'its old place is taken';
  renameSync(at, file);
  return null;
}

// Moves everything back to its old path. Why something stays in the trash, or null. It doesn't throw: one folder that
// can't go back must not keep the rest from being looked at.
export function putBack(home: string, { dir, from }: Trash): string | null {
  let why: string | null = null;
  try {
    readdirSync(dir);
  } catch (err) {
    return `it can't be read: ${reasonOf(err)}`;
  }
  for (const [n, file] of from.entries()) {
    const at = placeIn(dir, n);
    try {
      const stays = isThere(at) ? moveBack(home, at, file) : null;
      why ??= stays;
    } catch (err) {
      why ??= `it can't be put back: ${reasonOf(err)}`;
    }
  }
  if (why) return why;
  if (!entries(dir).every((name) => name === NOTE)) {
    return from.length ? "it holds something that its note doesn't name" : "its note can't be read";
  }
  try {
    rmSync(dir, { recursive: true });
  } catch (err) {
    return `it can't be deleted, though it is empty: ${reasonOf(err)}`;
  }
  tidy(home);
  return null;
}

// From here on nobody looks at it again.
export function approve(trash: Trash): Trash {
  const dir = path.join(path.dirname(trash.dir), path.basename(trash.dir).replace(MOVED, JUDGED));
  renameSync(trash.dir, dir);
  return { ...trash, dir, isJudged: true };
}

// The note goes last, so that the rest of a deletion that fails still says whose it is.
export async function emptyTrash(vm: Vm, { dir }: Trash, tally: Tally) {
  const problem = pathProblem(shareDir(vm.home), dir);
  if (problem) throw new Error(problem);
  for (const name of entries(dir)) if (name !== NOTE) await deleteAt(vm, path.join(dir, name), tally);
  rmSync(dir, { recursive: true });
  tidy(vm.home);
}

const isMadeHere = (root: string, name: string) =>
  [MOVED, JUDGED].some((start) => name.startsWith(start)) && lstatSync(path.join(root, name)).isDirectory();

// What lies in the trash, or in its place, and isn't a folder that `moveAside` makes.
export function strangersIn(home: string): string[] {
  const root = trashDir(home);
  if (pathProblem(shareDir(home), root)) return [root];
  return entries(root)
    .filter((name) => !isMadeHere(root, name))
    .map((name) => path.join(root, name));
}

// What earlier runs left in the trash.
export function trashOf(home: string): Trash[] {
  const root = trashDir(home);
  if (pathProblem(shareDir(home), root)) return [];
  return entries(root)
    .filter((name) => isMadeHere(root, name))
    .map((name) => {
      const dir = path.join(root, name);
      const trash = { name, what: 'files', from: [], dir, isJudged: name.startsWith(JUDGED) };
      try {
        const note = JSON.parse(readFileSync(path.join(dir, NOTE), 'utf8'));
        const from = Array.isArray(note.from) ? note.from.map(String) : [];
        return { ...trash, name: String(note.name), what: String(note.what), from };
      } catch {
        return trash;
      }
    });
}
