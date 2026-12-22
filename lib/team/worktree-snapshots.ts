import {
  appendFileSync,
  copyFileSync,
  existsSync,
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

export function worktreeTree(worktree: string): string {
  const temporary = mkdtempSync(path.join(tmpdir(), 'temper-snapshot-'));
  try {
    const index = path.join(temporary, 'index');
    copyIndex(worktree, index);
    const env = { ...safeGitEnv(), GIT_INDEX_FILE: index };
    runGit(['-C', worktree, 'add', '-A'], { env });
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
