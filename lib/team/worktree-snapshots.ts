import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runGit, safeGitEnv } from '../safe-git.ts';

type Snapshot = { toolUseId: string; tree: string };

// The role can write its repo's config: these keep it from hiding an edit, or from adding a file to its git folder.
const FIXED_CONFIG = ['-c', 'core.trustctime=true', '-c', 'core.checkStat=default', '-c', 'core.splitIndex=false'];

// Without optional locks, git does not refresh the index of a nested repo it looks into.
const git = (
  worktree: string,
  args: string[],
  { env = safeGitEnv(), input }: { env?: NodeJS.ProcessEnv; input?: string } = {},
) =>
  runGit([...FIXED_CONFIG, '-C', worktree, ...args], {
    env: { ...env, GIT_OPTIONAL_LOCKS: '0' },
    input,
    maxBuffer: Infinity,
  });

// A folder that lost its own .git is, to git, part of the repo around it.
function ownIndex(worktree: string): string {
  const topLevel = `${realpathSync.native(worktree)}\n`;
  const found = git(worktree, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-path', 'index']);
  if (!found.startsWith(topLevel)) {
    throw new Error(`${worktree} is not a git worktree of its own: git found ${found.split('\n')[0]}`);
  }
  return found.slice(topLevel.length).replace(/\n$/, '');
}

function copyIndex(index: string, copy: string): void {
  if (!existsSync(index)) return;
  const writtenAt = Math.floor(statSync(index).mtimeMs / 1000);
  copyFileSync(index, copy);
  // git rereads a file only when it is as new as the index: a copy that looked newer would hide a same-second edit.
  utimesSync(copy, writtenAt, writtenAt);
}

const isOnDisk = (file: string) => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

// `git ls-files -v` tags an assume-unchanged file with a small letter and a skip-worktree one with S.
function filesGitSkips(worktree: string, env: NodeJS.ProcessEnv): string[] {
  return git(worktree, ['ls-files', '-v', '-z'], { env })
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
    git(worktree, ['update-index', unmark, '-z', '--stdin'], { env, input });
  }
}

type NestedRepo = { folder: string; commit: string };

function nestedRepos(worktree: string, env: NodeJS.ProcessEnv): NestedRepo[] {
  return git(worktree, ['ls-files', '--stage', '-z'], { env })
    .split('\0')
    .flatMap((line) => {
      const [, commit, name] = /^160000 (\w+) \d\t([^]+)$/.exec(line) ?? [];
      return name ? [{ folder: path.join(worktree, name), commit }] : [];
    });
}

// A submodule that was never checked out is an empty folder.
const isCheckedOut = ({ folder }: NestedRepo) => isOnDisk(folder) && readdirSync(folder).length > 0;

// The tree holds a nested repo as a commit id alone, so edits in it that are not committed would go unseen.
function refuseUncommittedEdits({ folder, commit }: NestedRepo): void {
  const tree = worktreeTree(folder);
  if (tree !== git(folder, ['rev-parse', `${commit}^{tree}`]).trim()) {
    throw new Error(`${folder} is a nested git repo with uncommitted changes, which a snapshot can't hold`);
  }
}

export function worktreeTree(worktree: string): string {
  const index = ownIndex(worktree);
  // A role can delete its own TMPDIR.
  mkdirSync(tmpdir(), { recursive: true });
  const temporary = mkdtempSync(path.join(tmpdir(), 'temper-snapshot-'));
  try {
    const copy = path.join(temporary, 'index');
    copyIndex(index, copy);
    const env = { ...safeGitEnv(), GIT_INDEX_FILE: copy };
    stopSkippingFilesOnDisk(worktree, env);
    git(worktree, ['add', '-A', '--sparse'], { env });
    nestedRepos(worktree, env).filter(isCheckedOut).forEach(refuseUncommittedEdits);
    return git(worktree, ['write-tree'], { env }).trim();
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

type FileChanges = { all: string[]; added: string[]; deleted: string[] };

export function compareTrees(worktree: string, from: string, to: string): FileChanges {
  const options = ['-r', '-z', '--name-status', '--no-renames', '--ignore-submodules=none'];
  const output = git(worktree, ['diff-tree', ...options, from, to, '--', '.', ':(exclude).scratch/']);
  const changes = [...output.matchAll(/([A-Z])\0([^\0]+)\0/g)].map(([, status, file]) => ({ status, file }));
  const filesWith = (wanted: string) => changes.filter(({ status }) => status === wanted).map(({ file }) => file);
  return { all: changes.map(({ file }) => file), added: filesWith('A'), deleted: filesWith('D') };
}

export function filesBetween(worktree: string, from: string, to: string): string[] {
  return compareTrees(worktree, from, to).all;
}
