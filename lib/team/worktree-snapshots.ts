import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import { runGit, safeGitEnv } from '../safe-git.ts';
import { unredactedFailureText } from '../watch/text.ts';

export type Snapshot = { folder: string; at: number } & ({ tree: string } | { problem: string });
type SavedLine = Snapshot & { toolUseId: string };
export type FileChange = { file: string; status: 'A' | 'D' | 'M' | 'T' };

const MAX_ATTEMPTS = 5;

const git = (worktree: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  runGit(['-C', worktree, ...args], { env: { ...safeGitEnv(), ...env }, maxBuffer: Infinity });

type SnapshotToSave = { worktree: string; file: string; toolUseId: string; folder: string };

export function saveSnapshot({ worktree, file, toolUseId, folder }: SnapshotToSave): void {
  const save = (line: SavedLine) => appendFileSync(file, `${JSON.stringify(line)}\n`);
  // Before the files are read: timed later, it could pass for a snapshot from after a run's end and miss a last change.
  const at = Date.now();
  let tree: string;
  try {
    tree = treeOfChangingFiles(worktree, `${file}.${toolUseId}.index`);
  } catch (err) {
    save({ toolUseId, folder, at, problem: unredactedFailureText(err) });
    throw err;
  }
  save({ toolUseId, folder, at, tree });
}

// git add stops when a file it has listed is deleted before it gets there, as a command in the background can do.
function treeOfChangingFiles(worktree: string, indexCopy: string): string {
  for (let attempt = 1; ; attempt++) {
    try {
      return treeOfFiles(worktree, indexCopy);
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) throw err;
    }
  }
}

function treeOfFiles(worktree: string, indexCopy: string): string {
  const env = { GIT_INDEX_FILE: indexCopy };
  try {
    copyIndex(worktree, indexCopy);
    git(worktree, ['add', '-A'], env);
    return git(worktree, ['write-tree'], env).trim();
  } finally {
    rmSync(indexCopy, { force: true });
  }
}

function copyIndex(worktree: string, copy: string): void {
  const index = git(worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim();
  const writtenAt = Math.floor(statSync(index).mtimeMs / 1000);
  copyFileSync(index, copy);
  // git trusts a file's size and time unless the file is as new as the index: a newer-looking copy would hide an edit made in the same second.
  utimesSync(copy, writtenAt, writtenAt);
}

export function readSnapshots(file: string): Map<string, Snapshot> {
  if (!existsSync(file)) return new Map();
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  return new Map(
    lines.map((line) => {
      const saved = parseSavedLine(line);
      if (!saved) throw new Error(`${file} has a line that is not a snapshot: ${line}`);
      return [saved.toolUseId, saved];
    }),
  );
}

function parseSavedLine(line: string): SavedLine | null {
  try {
    const { toolUseId, folder, at, tree, problem } = JSON.parse(line) as Record<string, unknown>;
    if (typeof toolUseId !== 'string' || typeof folder !== 'string' || typeof at !== 'number') return null;
    if (typeof tree === 'string') return { toolUseId, folder, at, tree };
    return typeof problem === 'string' ? { toolUseId, folder, at, problem } : null;
  } catch {
    return null;
  }
}

export function changesBetween(worktree: string, from: string, to: string): FileChange[] {
  const output = git(worktree, ['diff-tree', '-r', '-z', '--name-status', from, to, '--', '.', ':(exclude).scratch/']);
  return [...output.matchAll(/([ADMT])\0([^\0]+)\0/g)].map(([, status, file]) => ({
    file,
    status: status as FileChange['status'],
  }));
}
