// What temper's work leaves on this VM: clones, worktrees and Docker projects, and which of it exists nowhere else. Card
// sessions can write the clones, so their folders, config and .git files are checked before any other git runs in them.
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { removeComposeProject } from '../docker-cleanup.ts';
import { mirrorProblem } from '../githost/github.ts';
import {
  cloneDir,
  hooksDir,
  isRepo,
  isStateName,
  mirrorDir,
  mirrorsDir,
  reposDir,
  shareDir,
  statePaths,
  trashDir,
  wrapperDir,
} from '../paths.ts';
import { distrustedConfig, realish, runGit, safeGit, worktreesDirProblem } from '../safe-git.ts';
import { askGithub, oneLine, storedToken } from './checks.ts';
import type { Vm } from './context.ts';
import { entries, isThere, mountIn, pathProblem, reasonOf, shown, word } from './files.ts';
import { limited } from './programs.ts';
import { firstLine } from './service.ts';
import { strangersIn, trashOf } from './trash.ts';

export { sizeOf } from './files.ts';

// One folder of clones and one of mirrors hold each repo by its owner and name. Either can be missing.
// `was` is the real path a clone had before it was moved to the trash, which git still has for its worktrees.
export type Copy = { repo: string; clone: string; mirror: string; was?: string };
// `path` is where git lists it, and `at` where its folder is: elsewhere once that was moved to the trash.
export type Worktree = { path: string; at: string; branch: string | null; head: string };
// Something found here: `what`, as in `has uncommitted changes`, then the place `at`, if that says more.
export type Found = { what: string; at?: string };
// Work that exists only here, or may. `what` follows the name of its branch, or "it" without one.
// `unsure` is why GitHub's side of it can't be told, and `isClosed` is for what can't be looked into at all.
export type Work = Found & { branch: string | null; see?: string; unsure?: string; isClosed?: true };

export const seeText = ({ what, see }: { what: string; see: string }) =>
  `see ${/\b(commits|changes)\b/.test(what) ? 'them' : 'it'}: ${oneLine(see)}`;
export const foundText = (vm: Vm, { what, at }: Found) => (at === undefined ? what : `${what}: ${shown(vm, at)}`);

const WORKTREES = path.join('.claude', 'worktrees');
// A clone that the watcher is still making, or was killed over: it holds only what GitHub has.
const HALF_MADE = /\.new-\w{6}$/;
const MERGING = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'BISECT_LOG',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
];
// Of the arguments for one hash-object, so that they fit a command line.
const HASHED_AT_ONCE = 200;
// With it true, git takes an untracked WORK.txt for the tracked work.txt beside it.
const EXACT_NAMES = ['-c', 'core.ignorecase=false'];
const LISTING_MAX = 256 * 1024 * 1024;

// Every repo that has a clone or a mirror here.
export function copies(home: string): Copy[] {
  const under = (dir: string, end: string) =>
    entries(dir).flatMap((owner) =>
      entries(path.join(dir, owner))
        .filter((name) => name.endsWith(end))
        .map((name) => `${owner}/${name.slice(0, name.length - end.length)}`),
    );
  const repos = new Set([...under(reposDir(home), ''), ...under(mirrorsDir(home), '.git')]);
  return [...repos]
    .filter((repo) => isRepo(repo) && !HALF_MADE.test(repo))
    .toSorted()
    .map((repo) => ({ repo, clone: cloneDir(home, repo), mirror: mirrorDir(home, repo) }));
}

const gitDirOf = (dir: string) => safeGit(dir, ['rev-parse', '--absolute-git-dir']);

// Why no git may run in the clone, or null.
export function distrust(home: string, { repo, clone }: Copy): string | null {
  const gitDir = path.join(clone, '.git');
  const admins = path.join(gitDir, 'worktrees');
  const found = pathProblem(shareDir(home), gitDir) ?? pathProblem(gitDir, admins) ?? worktreesDirProblem(clone);
  if (found) return found.startsWith('has ') ? `it ${found}` : found;
  for (const name of entries(admins)) {
    const problem = pathProblem(admins, path.join(admins, name));
    if (problem) return problem;
  }
  try {
    // Without a whole .git, git would take a repo of a folder above it.
    if (!existsSync(gitDir) || gitDirOf(clone) !== path.join(realpathSync(clone), '.git'))
      return 'it has no whole .git';
    const why = distrustedConfig(clone, `https://github.com/${repo}.git`);
    return why && (why.startsWith('git config') ? why : `it ${why}`);
  } catch (err) {
    return reasonOf(err);
  }
}

// A path that git has for something in the clone, as it is now.
function nowAt({ clone, was }: Copy, file: string) {
  const real = path.join(realish(path.dirname(file)), path.basename(file));
  return was && (real === was || real.startsWith(`${was}/`)) ? realpathSync(clone) + real.slice(was.length) : real;
}

// The clone itself comes first.
export function worktreesOf(copy: Copy): Worktree[] {
  return safeGit(copy.clone, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .filter(Boolean)
    .map((entry) => {
      const lines = entry.split('\0');
      const value = (name: string) => lines.find((l) => l.startsWith(`${name} `))?.slice(name.length + 1);
      const at = nowAt(copy, value('worktree')!);
      return {
        path: at,
        at,
        branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null,
        head: value('HEAD') ?? '',
      };
    });
}

// Folders among the clone's worktrees that git has no entry for. An empty one is nothing.
export function strayFolders(copy: Copy, worktrees: Worktree[]): string[] {
  const dir = path.join(copy.clone, WORKTREES);
  const known = new Set(worktrees.map((w) => path.basename(w.path)));
  return entries(dir).filter((name) => {
    const st = lstatSync(path.join(dir, name));
    return !known.has(name) && !(st.isDirectory() && !readdirSync(path.join(dir, name)).length);
  });
}

// The path that a file of git's names, or null.
function pathIn(copy: Copy, file: string, start = '', from = path.dirname(file)): string | null {
  try {
    const text = readFileSync(file, 'utf8').replace(/\n$/, '');
    return text.startsWith(start) ? nowAt(copy, path.resolve(from, text.slice(start.length))) : null;
  } catch {
    return null;
  }
}

// The entries of .git/worktrees that name this worktree's folder. One of them can have been rewritten to.
function entriesOf(copy: Copy, tree: Worktree): string[] {
  const admins = path.join(realpathSync(copy.clone), '.git', 'worktrees');
  return entries(admins)
    .map((name) => path.join(admins, name))
    .filter((admin) => pathIn(copy, path.join(admin, 'gitdir')) === path.join(tree.path, '.git'));
}

// The one entry that git has for a worktree that was judged.
export const entryOf = (copy: Copy, tree: Worktree): string => entriesOf(copy, tree)[0];

// Why this worktree of a clone that is trusted can't be taken for what git lists it as, or null. Follows "its". Only files
// are read: git itself would follow the .git file there, which can have been written to lead to another repo, whose config
// could run anything.
function worktreeProblem(vm: Vm, copy: Copy, tree: Worktree): string | null {
  const clone = realpathSync(copy.clone);
  if (path.dirname(tree.path) !== path.join(clone, WORKTREES)) {
    return `worktree is outside the clone: ${shown(vm, tree.path)}`;
  }
  const st = lstatSync(tree.at, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) return `worktree is ${st.isSymbolicLink() ? 'a symlink' : 'a file'}`;
  const owners = entriesOf(copy, tree);
  if (owners.length !== 1) return "worktree's folder is also another worktree's";
  if (!st) return null;
  const [admin] = owners;
  const dotGit = path.join(tree.at, '.git');
  const named = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile()
    ? pathIn(copy, dotGit, 'gitdir: ', tree.path)
    : null;
  const common = pathIn(copy, path.join(admin, 'commondir'));
  if (!named || path.dirname(named) !== path.dirname(admin) || common !== path.join(clone, '.git')) {
    return '.git file leads out of the clone';
  }
  if (named !== admin) return "worktree's folder is another worktree's";
  return isThere(path.join(admin, 'config.worktree')) ? 'worktree has git settings of its own' : null;
}

type Answer = { has: boolean | null; why: string };

const tokens = new WeakMap<Vm, ReturnType<typeof storedToken>>();

// GitHub's answer to a question on a repo, asked with the watcher's token, or why there is none to be had.
export async function github(vm: Vm, repo: string, rest = '', accept?: string) {
  if (!tokens.has(vm)) tokens.set(vm, storedToken(vm));
  const token = await tokens.get(vm)!;
  if ('result' in token) return { answer: null, why: firstLine(token.found) };
  const answer = await askGithub(vm, token.token, `/repos/${repo}${rest}`, accept);
  const why = answer.verdict === 'missing' ? `GitHub doesn't show ${repo} to this token` : answer.why;
  return { answer, why };
}

function inMirror({ mirror }: Copy, sha: string): boolean {
  try {
    if (mirrorProblem(mirror)) return false;
    const args = ['for-each-ref', '--count=1', '--format=%(refname)', '--contains', sha, 'refs/remotes/origin/'];
    return runGit(['--git-dir', mirror, ...args]).trim() !== '';
  } catch {
    return false;
  }
}

// The repo's .claude/temper.md on this branch, as the mirror has it, or null without one. Throws when it can't be told.
export function temperMdIn({ mirror }: Copy, branch: string): string | null {
  if (!isThere(mirror)) return null;
  const problem = mirrorProblem(mirror);
  if (problem) throw new Error(`its mirror ${problem}`);
  const git = (...args: string[]) => runGit(['--git-dir', mirror, ...args]);
  const ref = `refs/remotes/origin/${branch}`;
  if (!git('for-each-ref', '--format=%(refname)', ref).split('\n').includes(ref)) {
    throw new Error(`its mirror has no ${branch}`);
  }
  const [entry] = git('ls-tree', ref, '--', '.claude/temper.md').split('\n');
  const sha = /^100\d{3} blob ([0-9a-f]+)\t/.exec(entry)?.[1];
  return sha ? git('cat-file', 'blob', sha) : null;
}

// Whether GitHub has this very commit, in a branch or in a pull request whose branch is gone.
async function onGithub(vm: Vm, copy: Copy, sha: string): Promise<Answer> {
  if (inMirror(copy, sha)) return { has: true, why: '' };
  const { answer, why } = await github(vm, copy.repo, `/commits/${sha}`, 'application/vnd.github.sha');
  if (answer?.verdict === 'ok' && answer.text.trim() === sha) return { has: true, why };
  // 422 is "No commit found for SHA". A 404 is about the repo.
  return { has: answer?.status === 422 ? false : null, why };
}

// The tips of GitHub's branches, as the mirror last fetched them: never the clone's own, which a card session can write.
function githubTips({ mirror }: Copy): string[] {
  if (!existsSync(mirror) || mirrorProblem(mirror)) return [];
  const args = ['--git-dir', mirror, 'for-each-ref', '--format=%(objectname)', 'refs/remotes/origin/'];
  return [...new Set(runGit(args, { maxBuffer: LISTING_MAX }).split('\n').filter(Boolean))];
}

// How many commits of `rev` GitHub doesn't have, or -1 and why when that can't be told. `where` names the clone or the
// mirror for git.
async function unpushed(vm: Vm, copy: Copy, where: string[], rev: string): Promise<{ count: number; why: string }> {
  const tip = runGit([...where, 'rev-parse', '--verify', '-q', `${rev}^{commit}`]).trim();
  const missing = new Set<string>();
  const found = githubTips(copy);
  for (;;) {
    // A tip that isn't here yet is ignored: the commits below it are then asked about.
    const args = [...where, 'rev-list', '--ignore-missing', tip, '--not', ...found];
    const left = runGit(args, { maxBuffer: LISTING_MAX }).split('\n').filter(Boolean);
    const next = left.find((sha) => !missing.has(sha));
    // Past this many the number itself says nothing more.
    if (next === undefined || missing.size >= 50) return { count: left.length, why: '' };
    const { has, why } = await onGithub(vm, copy, next);
    if (has === null) return { count: -1, why };
    if (has) found.push(next);
    else missing.add(next);
  }
}

// `repo` and `clone` name one clone. Throws when the clone can't be trusted.
export async function onlyHere(vm: Vm, clone: string, repo: string, branch: string): Promise<number> {
  const copy = { repo, clone, mirror: mirrorDir(vm.home, repo) };
  const problem = distrust(vm.home, copy);
  if (problem) throw new Error(`${clone} can't be trusted: ${problem}`);
  return (await unpushed(vm, copy, ['-C', clone], `refs/heads/${branch}`)).count;
}

const refName = (ref: string) => ref.replace(/^refs\/heads\//, '');

// `rev` is the commit that was seen, and `name` what the user can look it up by.
type Tip = { rev: string; name: string; branch: string | null };

async function commitWork(vm: Vm, copy: Copy, { rev, name, branch }: Tip, inMirror = false): Promise<Work[]> {
  const [flag, dir] = inMirror ? ['--git-dir', copy.mirror] : ['-C', copy.clone];
  const { count, why } = await unpushed(vm, copy, [flag, dir], rev);
  if (count === 0) return [];
  const log = `git ${flag} ${shown(vm, dir)} log ${word(name)}`;
  if (count < 0) {
    const what = `temper can't tell whether GitHub has its commits: ${why}`;
    return [{ branch, what, see: log, unsure: why }];
  }
  const many = count === 1 ? '1 commit that was' : `${count} commits that were`;
  return [{ branch, what: `has ${many} never pushed`, see: log }];
}

type IndexEntry = { tag: string; mode: string; sha: string; file: string };

// Git for the files of a worktree: `where` names its folder and its git dir, so that no .git file is followed.
const filesGit = (where: string[], args: string[]) =>
  runGit([...EXACT_NAMES, ...where, '--no-optional-locks', ...args], { maxBuffer: LISTING_MAX });

// `H` is the tag of a file that git watches as usual.
const indexOf = (where: string[]): IndexEntry[] =>
  filesGit(where, ['ls-files', '-v', '--stage', '-z'])
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [tag, mode, sha] = line.split(' ');
      return { tag, mode, sha, file: line.slice(line.indexOf('\t') + 1) };
    });

const SUBMODULE = '160000';
const submodulesOf = (index: IndexEntry[]) => index.filter(({ mode }) => mode === SUBMODULE).map(({ file }) => file);

const isEmptyFolder = (file: string) => lstatSync(file).isDirectory() && !readdirSync(file).length;

// A file that git was told to take for unchanged, and that isn't as the index has it. Only a plain file can be compared.
function hiddenChange(tree: string, where: string[], index: IndexEntry[]): string | null {
  const flagged = index.flatMap((entry) => {
    const st = lstatSync(path.join(tree, entry.file), { throwIfNoEntry: false });
    return entry.tag === 'H' || entry.mode === SUBMODULE || !st ? [] : [{ ...entry, st }];
  });
  const other = flagged.find(({ mode, st }) => !st.isFile() || mode !== (st.mode & 0o100 ? '100755' : '100644'));
  if (other) return other.file;
  for (let n = 0; n < flagged.length; n += HASHED_AT_ONCE) {
    const some = flagged.slice(n, n + HASHED_AT_ONCE);
    const hashes = filesGit(where, ['hash-object', '--', ...some.map(({ file }) => file)]).split('\n');
    const changed = some.find(({ sha }, i) => sha !== hashes[i]);
    if (changed) return changed.file;
  }
  return null;
}

// The first other repo at any depth under `dir`, ignored by git or not: a .git, or a bare one. `skip` are folders looked at
// on their own. Throws for a folder that can't be read.
function innerRepo(dir: string, skip: Set<string>, isTop = true): string | null {
  const found = readdirSync(dir, { withFileTypes: true });
  if (['HEAD', 'objects', 'refs'].every((name) => found.some((entry) => entry.name === name))) return dir;
  for (const entry of found) {
    const at = path.join(dir, entry.name);
    if (entry.name === '.git') {
      if (!isTop) return at;
    } else if (entry.isDirectory() && entry.name !== 'node_modules' && !skip.has(at)) {
      const inner = innerRepo(at, skip, false);
      if (inner) return inner;
    }
  }
  return null;
}

// What git status doesn't show of a worktree, or of the clone itself, as the disk has it.
function unseenWork(copy: Copy, tree: Worktree, worktrees: Worktree[], where: string[]): Found | null {
  const isClone = tree.path === worktrees[0].path;
  const others = worktrees.slice(1).map((w) => w.path);
  const at = realpathSync(tree.at);
  const mounted = lstatSync(at).dev === lstatSync(copy.clone).dev ? mountIn(at) : at;
  if (mounted) return { what: 'has a folder from another disk', at: mounted };
  const its = new Set(isClone ? others : []);
  const repo = innerRepo(at, its);
  if (repo) return { what: 'holds another git repo', at: repo };
  const nested = others.find((other) => !its.has(other) && other.startsWith(`${tree.path}/`));
  if (nested) return { what: 'holds another worktree', at: nested };
  const index = indexOf(where);
  const submodule = submodulesOf(index).find((folder) => {
    const file = path.join(at, folder);
    return isThere(file) && !isEmptyFolder(file);
  });
  if (submodule) return { what: 'has files in the folder of a submodule', at: path.join(at, submodule) };
  const changed = hiddenChange(at, where, index);
  return changed === null ? null : { what: 'has a change that git status hides', at: path.join(at, changed) };
}

// What in the files of a worktree, or of the clone itself, exists only here: the one judge of a folder before it goes.
function fileWork(vm: Vm, copy: Copy, tree: Worktree, worktrees: Worktree[]): Work[] {
  const isClone = tree.path === worktrees[0].path;
  const { branch, at } = tree;
  const problem = isClone ? null : worktreeProblem(vm, copy, tree);
  if (problem) return [{ branch, what: `its ${problem}`, isClosed: true }];
  if (!isThere(at)) return [];
  const gitDir = isClone ? path.join(at, '.git') : entryOf(copy, tree);
  const where = ['-C', at, '--git-dir', gitDir, '--work-tree', at];
  const see = `git -C ${shown(vm, at)} status`;
  if (MERGING.some((name) => existsSync(path.join(gitDir, name)))) {
    return [{ branch, what: 'is in the middle of a merge or rebase', see }];
  }
  if (existsSync(path.join(gitDir, 'modules'))) return [{ branch, what: 'holds the repo of a submodule', see }];
  const unseen = unseenWork(copy, tree, worktrees, where);
  if (unseen) return [{ branch, ...unseen }];
  // No repo lies inside, so `dirty` runs no git in one, and still shows a pointer to one that was changed.
  const status = ['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=dirty', '--', '.'];
  const changes = filesGit(where, [...status, ...(isClone ? [`:(exclude)${WORKTREES}`] : [])]);
  return changes ? [{ branch, what: 'has uncommitted changes', see }] : [];
}

// Git names the branch that a stash was made on only in its message.
function stashWork(vm: Vm, { clone }: Copy, branches?: string[]): Work[] {
  const see = `git -C ${shown(vm, clone)} stash list`;
  const stash = safeGit(clone, ['for-each-ref', '--format=%(refname)', 'refs/stash']);
  if (!stash) return [];
  if (!branches) return [{ branch: null, what: 'has a stash', see }];
  const messages = runGit(['-C', clone, 'stash', 'list', '--format=%gs'], { maxBuffer: LISTING_MAX }).split('\n');
  const isOn = (branch: string) =>
    messages.some((m) => [`WIP on ${branch}:`, `On ${branch}:`].some((start) => m.startsWith(start)));
  return branches.filter(isOn).map((branch) => ({ branch, what: 'has a stash', see }));
}

const CHANGED = 'has changed while it was looked at';

export const tipOf = (clone: string, branch: string) =>
  safeGit(clone, ['rev-parse', '--verify', `refs/heads/${branch}`]);

// What of these branches, with the commits they were seen at, and of these worktrees exists only here. What was seen must
// still be so at the end: GitHub is asked in between. The files come last, so that what goes next was looked at just now.
export async function workIn(vm: Vm, copy: Copy, tips: Map<string, string>, worktrees: Worktree[]): Promise<Work[]> {
  const problem = distrust(vm.home, copy);
  if (problem) return [{ branch: null, what: `its clone can't be looked at: ${problem}` }];
  const found: Work[] = [];
  for (const [branch, rev] of tips) found.push(...(await commitWork(vm, copy, { rev, name: branch, branch })));
  for (const { branch, head } of worktrees) {
    if (!branch) found.push(...(await commitWork(vm, copy, { rev: head, name: head, branch })));
  }
  found.push(...stashWork(vm, copy, [...tips.keys()]), ...filesIn(vm, copy, worktrees));
  const now = new Map(worktreesOf(copy).map((w) => [w.path, w]));
  for (const { path: listed, branch, head } of worktrees) {
    const same = now.get(listed);
    if (same?.branch !== branch || same.head !== head) found.push({ branch, what: CHANGED });
  }
  const branches = new Set(branchesOf(copy));
  for (const [branch, rev] of tips) {
    if (!branches.has(branch) || tipOf(copy.clone, branch) !== rev) found.push({ branch, what: CHANGED });
  }
  return found;
}

export const branchesOf = ({ clone }: Copy) =>
  safeGit(clone, ['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/']).split('\n').filter(Boolean);

// What in the files of these worktrees exists only here.
function filesIn(vm: Vm, copy: Copy, worktrees: Worktree[]): Work[] {
  const all = worktreesOf(copy);
  return worktrees.flatMap((tree) => fileWork(vm, copy, tree, all));
}

// Every ref of a clone or a mirror with its commit, but GitHub's.
const refsOf = (where: string[]): { rev: string; ref: string }[] =>
  runGit([...where, 'for-each-ref', '--format=%(objectname) %(refname)'], { maxBuffer: LISTING_MAX })
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ rev: line.slice(0, line.indexOf(' ')), ref: line.slice(line.indexOf(' ') + 1) }))
    .filter(({ ref }) => !ref.startsWith('refs/remotes/'));

// What of a whole clone that is trusted exists only here.
export async function allWorkIn(vm: Vm, copy: Copy): Promise<Work[]> {
  const look = () => ({ refs: refsOf(['-C', copy.clone]), worktrees: worktreesOf(copy) });
  const before = look();
  const found: Work[] = [];
  for (const { rev, ref } of before.refs.filter((r) => r.ref !== 'refs/stash')) {
    found.push(...(await commitWork(vm, copy, { rev, name: refName(ref), branch: refName(ref) })));
  }
  for (const { branch, head } of before.worktrees) {
    if (!branch) found.push(...(await commitWork(vm, copy, { rev: head, name: head, branch })));
  }
  const strays = strayFolders(copy, before.worktrees).map((name) => ({
    branch: null,
    what: "has a folder that git doesn't know",
    at: path.join(copy.clone, WORKTREES, name),
  }));
  found.push(...stashWork(vm, copy), ...strays, ...filesIn(vm, copy, before.worktrees));
  if (JSON.stringify(look()) !== JSON.stringify(before)) found.push({ branch: null, what: CHANGED });
  return found;
}

// Commits that the watcher took into the mirror to push, and that only the mirror still has.
export async function mirrorWork(vm: Vm, copy: Copy): Promise<Work[]> {
  const problem = mirrorProblem(copy.mirror);
  if (problem) return [{ branch: null, what: `its mirror ${problem}`, isClosed: true }];
  const mounted = mountIn(copy.mirror);
  if (mounted) return [{ branch: null, what: 'its mirror has a folder from another disk', at: mounted }];
  const found: Work[] = [];
  for (const { rev, ref } of refsOf(['--git-dir', copy.mirror])) {
    const name = ref.replace(/^refs\/(temper\/incoming|heads)\//, '');
    found.push(...(await commitWork(vm, copy, { rev, name: ref, branch: `its mirror's ${name}` }, true)));
  }
  return found;
}

// What lies among temper's own things, in its share folder and its state folder, and isn't of temper's making.
export function strangers(home: string): string[] {
  const { state } = statePaths(home);
  const kindOf = (file: string) => lstatSync(file, { throwIfNoEntry: false });
  const others = (dir: string, isOurs: (file: string, name: string) => boolean) =>
    kindOf(dir)?.isDirectory()
      ? entries(dir)
          .map((name) => path.join(dir, name))
          .filter((file) => !isOurs(file, path.basename(file)))
      : [];
  // A link is told where its repo is looked at.
  const canBeRepo = (file: string, name: string) =>
    isRepo(`${path.basename(path.dirname(file))}/${name}`) && !kindOf(file)?.isFile();
  const isOwner = (file: string, name: string) => isRepo(`${name}/x`) && !kindOf(file)?.isFile();
  const perOwner = (dir: string, isOurs: typeof canBeRepo) => [
    ...others(dir, isOwner),
    ...entries(dir).flatMap((owner) => others(path.join(dir, owner), isOurs)),
  ];
  const known = [wrapperDir, hooksDir, mirrorsDir, reposDir, trashDir].map((of) => of(home));
  return [
    ...others(state, (_, name) => isStateName(name)),
    ...others(shareDir(home), (file) => known.includes(file)),
    ...perOwner(reposDir(home), canBeRepo),
    ...perOwner(mirrorsDir(home), (file, name) => name.endsWith('.git') && canBeRepo(file, name)),
  ];
}

// Whether the clone or a worktree of it has files that git ignores, but for node_modules. False when it can't be told.
export function hasIgnored(vm: Vm, copy: Copy): boolean {
  const outside = [`:(exclude)${WORKTREES}`, ':(exclude,glob)**/node_modules/**'];
  const list = ['ls-files', '-o', '-i', '--exclude-standard', '-z', '--', '.', ...outside];
  try {
    if (distrust(vm.home, copy)) return false;
    return worktreesOf(copy).some((tree, n) => {
      if (!isThere(tree.at) || (n > 0 && worktreeProblem(vm, copy, tree))) return false;
      const gitDir = n > 0 ? entryOf(copy, tree) : path.join(tree.at, '.git');
      const files = filesGit(['-C', tree.at, '--git-dir', gitDir, '--work-tree', tree.at], list).split('\0');
      // node_modules itself is one when it is a link.
      return files.some((file) => file && path.basename(file) !== 'node_modules');
    });
  } catch {
    return false;
  }
}

// Every branch in every clone that exists only on this VM, or may. One without a branch is about the clone. A mirror counts
// only without its clone: beside one it holds squashed branches, whose commits were never to be pushed.
export async function workOnlyHere(vm: Vm): Promise<(Work & { repo: string })[]> {
  const found: (Work & { repo: string })[] = trashOf(vm.home)
    .filter((trash) => !trash.isJudged)
    .map(({ name, dir }) => ({ repo: name, branch: null, what: `was moved to ${shown(vm, dir)} by a cut-off prune` }));
  for (const file of strangersIn(vm.home).filter(isThere)) {
    found.push({ repo: path.basename(file), branch: null, what: "isn't a folder that temper made", at: file });
  }
  const others = strangers(vm.home);
  for (const file of others) {
    found.push({ repo: path.basename(file), branch: null, what: "isn't something temper made", at: file });
  }
  for (const copy of copies(vm.home)) {
    const { repo } = copy;
    if ([copy.clone, copy.mirror].some((file) => others.includes(file))) continue;
    const hasClone = isThere(copy.clone);
    const problem = hasClone ? distrust(vm.home, copy) : null;
    if (problem) {
      found.push({ repo, branch: null, what: `can't be looked at: ${problem}`, isClosed: true });
      continue;
    }
    try {
      const work = await (hasClone ? allWorkIn : mirrorWork)(vm, copy);
      found.push(...work.map((w) => ({ ...w, repo })));
    } catch (err) {
      if (vm.signal.aborted) throw err;
      found.push({ repo, branch: null, what: `can't be looked at: ${reasonOf(err)}`, isClosed: true });
    }
  }
  return found;
}

const PROJECT_LABEL = 'com.docker.compose.project';
const PROJECT = /^temper-.+-\d+-(card|land)$/;

// The Docker projects with a name that temper gives to cards' tests. None without Docker or its daemon.
export async function composeProjects(vm: Vm): Promise<string[]> {
  const docker = async (args: string[]) => {
    const r = await limited(vm).run('docker', args);
    return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
  };
  const filter = ['--filter', `label=${PROJECT_LABEL}`];
  const label = ['--format', `{{.Label "${PROJECT_LABEL}"}}`];
  const names = await docker(['ps', '-a', ...filter, ...label]);
  for (const kind of ['network', 'volume']) names.push(...(await docker([kind, 'ls', ...filter, ...label])));
  // `image ls` can't print labels.
  const images = await docker(['image', 'ls', '-q', ...filter]);
  if (images.length) {
    const format = `{{index .Config.Labels "${PROJECT_LABEL}"}}`;
    names.push(...(await docker(['image', 'inspect', '--format', format, ...new Set(images)])));
  }
  return [...new Set(names)].filter((name) => PROJECT.test(name)).toSorted();
}

// Deletes all that these Docker projects have. `gone` is how many things went, when some are left.
export async function removeProjects(vm: Vm, projects: string[]): Promise<{ gone: number; left: string[] }> {
  const left = async () => (await composeProjects(vm)).filter((p) => projects.includes(p));
  const removeAll = () => {
    const found = projects.flatMap((p) => Object.values(removeComposeProject(p, { env: vm.env }) ?? {}));
    return found.reduce((sum, n) => sum + n, 0);
  };
  const before = removeAll();
  if (!(await left()).length) return { gone: before, left: [] };
  // It counts what it finds, not what goes, so a second try tells how much the first one left.
  const gone = Math.max(0, before - removeAll());
  return { gone, left: await left() };
}
