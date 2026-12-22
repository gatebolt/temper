import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGit, safeGit, safeGitEnv } from '../safe-git.ts';

type Snapshot = { toolUseId: string; tree: string };

function copyIndex(worktree: string, copy: string): void {
  const index = safeGit(worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  if (!existsSync(index)) return;
  const writtenAt = Math.floor(statSync(index).mtimeMs / 1000);
  copyFileSync(index, copy);
  // git rereads a file only when it is as new as the index: a copy that looked newer would hide a same-second edit.
  utimesSync(copy, writtenAt, writtenAt);
}

const isOnDisk = (file: string) => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

// `git ls-files -v` tags an assume-unchanged file with a small letter and a skip-worktree one with S.
function filesGitSkips(worktree: string, env: NodeJS.ProcessEnv): string[] {
  return runGit(['-C', worktree, 'ls-files', '-v', '-z'], { env, maxBuffer: Infinity })
    .split('\0')
    .filter((line) => /^[a-zS] /.test(line))
    .map((line) => line.slice(2));
}

// One that is not on disk stays skipped: a sparse checkout leaves it out, nobody deleted it.
function stopSkippingFilesOnDisk(worktree: string, env: NodeJS.ProcessEnv): void {
  const skipped = filesGitSkips(worktree, env).filter((name) => isOnDisk(path.join(worktree, name)));
  if (skipped.length === 0) return;
  const input = skipped.map((name) => `${name}\0`).join('');
  // git clears only one kind of mark in a call.
  for (const unmark of ['--no-assume-unchanged', '--no-skip-worktree']) {
    runGit(['-C', worktree, 'update-index', unmark, '-z', '--stdin'], { env, input });
  }
}

export function worktreeTree(worktree: string): string {
  const temporary = mkdtempSync(path.join(tmpdir(), 'temper-snapshot-'));
  try {
    const index = path.join(temporary, 'index');
    copyIndex(worktree, index);
    const env = { ...safeGitEnv(), GIT_INDEX_FILE: index };
    stopSkippingFilesOnDisk(worktree, env);
    runGit(['-C', worktree, 'add', '-A', '--sparse'], { env });
    return runGit(['-C', worktree, 'write-tree'], { env }).trim();
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export function appendSnapshot(file: string, { toolUseId, tree }: Snapshot): void {
  appendFileSync(file, `${JSON.stringify({ toolUseId, tree })}\n`);
}

function parseSnapshot(line: string): Snapshot | null {
  try {
    const { toolUseId, tree } = JSON.parse(line) as Partial<Record<keyof Snapshot, unknown>>;
    return typeof toolUseId === 'string' && typeof tree === 'string' ? { toolUseId, tree } : null;
  } catch {
    return null;
  }
}

export function readSnapshots(file: string): Map<string, string> | { unreadable: string } {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    return { unreadable: (err as Error).message };
  }
  const snapshots = text.split('\n').flatMap((line) => parseSnapshot(line) ?? []);
  if (snapshots.length === 0) return { unreadable: `${file} has no readable snapshot` };
  return new Map(snapshots.map(({ toolUseId, tree }) => [toolUseId, tree]));
}

export function filesBetween(worktree: string, from: string, to: string): string[] {
  const names = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', from, to, '--', '.', ':(exclude).scratch/'];
  return runGit(['-C', worktree, ...names])
    .split('\0')
    .filter(Boolean);
}
