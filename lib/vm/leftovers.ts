// What temper's work leaves on this VM: clones, worktrees and Docker projects, and which of it exists nowhere else. Card
// sessions can write the clones, so their folders, config and .git files are checked before any other git runs in them.
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { mirrorProblem } from '../githost/github.ts';
import { cloneDir, isRepo, mirrorDir, mirrorsDir, reposDir, shareDir } from '../paths.ts';
import { distrustedConfig, realish, runGit, safeGit, worktreesDirProblem } from '../safe-git.ts';
import { shellWord } from '../shell-words.ts';
import { askGithub, storedToken } from './checks.ts';
import type { Vm } from './context.ts';
import { limited } from './programs.ts';
import { firstLine } from './service.ts';

// One folder of clones and one of mirrors hold each repo by its owner and name. Either can be missing.
export type Copy = { repo: string; clone: string; mirror: string };
export type Worktree = { path: string; branch: string | null; head: string };
// Work that exists only here, or may. `what` follows the name of its branch, or "it" without one.
export type Work = { branch: string | null; what: string; see?: string };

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
const LISTING_MAX = 256 * 1024 * 1024;

export const reasonOf = (err: unknown) => {
  const { stderr, message } = err as { stderr?: unknown; message?: unknown };
  return firstLine(String(stderr || message || err));
};

const entries = (dir: string) => {
  try {
    return readdirSync(dir).toSorted();
  } catch {
    return [];
  }
};

// Why `target` can't be taken for a folder in `root`, or null, also when it isn't there: a symlink anywhere from `root`
// down would lead somewhere else.
export function pathProblem(root: string, target: string): string | null {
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

// The clone itself comes first.
export function worktreesOf({ clone }: Copy): Worktree[] {
  return safeGit(clone, ['worktree', 'list', '--porcelain', '-z'])
    .split('\0\0')
    .filter(Boolean)
    .map((entry) => {
      const lines = entry.split('\0');
      const value = (name: string) => lines.find((l) => l.startsWith(`${name} `))?.slice(name.length + 1);
      return {
        path: value('worktree')!,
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

const realOf = (file: string) => {
  try {
    return realpathSync(file);
  } catch {
    return null;
  }
};

// The folder that an entry of .git/worktrees names, or null.
function folderOf(admin: string): string | null {
  try {
    return realish(path.dirname(path.resolve(admin, readFileSync(path.join(admin, 'gitdir'), 'utf8').trim())));
  } catch {
    return null;
  }
}

// Why this worktree of a clone that is trusted can't be taken for what git lists it as, or null. Follows "its".
function worktreeProblem(vm: Vm, { repo, clone }: Copy, tree: Worktree): string | null {
  const real = realpathSync(clone);
  const at = path.join(realish(path.dirname(tree.path)), path.basename(tree.path));
  if (path.dirname(at) !== path.join(real, WORKTREES)) {
    return `worktree is outside the clone: ${shown(vm, tree.path)}`;
  }
  const admins = path.join(real, '.git', 'worktrees');
  const st = lstatSync(tree.path, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) return `worktree is ${st.isSymbolicLink() ? 'a symlink' : 'a file'}`;
  // An entry can have been rewritten to name the folder of another.
  const owners = entries(admins).filter((name) => folderOf(path.join(admins, name)) === at);
  if (owners.length !== 1) return "worktree's folder is also another worktree's";
  if (!st) return null;
  // The .git file there can have been written to lead to another repo, whose config could run anything.
  let gitDir = '';
  let common = '';
  try {
    gitDir = gitDirOf(tree.path);
    common = safeGit(tree.path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  } catch {
    /* it leads nowhere */
  }
  if (path.dirname(gitDir) !== admins || common !== path.dirname(admins)) return '.git file leads out of the clone';
  if (path.basename(gitDir) !== owners[0]) return "worktree's folder is another worktree's";
  const why = distrustedConfig(tree.path, `https://github.com/${repo}.git`);
  return why && `clone can't be trusted: ${why}`;
}

// A path or a branch for a command line that the user copies: both can hold anything a card session wrote.
const word = (text: string) => (/^[\w./@%+=:,-]+$/.test(text) ? text : shellWord(text));
export function shown(vm: Vm, file: string) {
  for (const home of [vm.home, realOf(vm.home)]) {
    const rest = home && file.startsWith(`${home}/`) ? file.slice(home.length) : '';
    if (rest && word(rest) === rest) return `~${rest}`;
  }
  return word(file);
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

async function commitWork(vm: Vm, copy: Copy, rev: string, branch: string | null, inMirror = false): Promise<Work[]> {
  const [flag, dir] = inMirror ? ['--git-dir', copy.mirror] : ['-C', copy.clone];
  const { count, why } = await unpushed(vm, copy, [flag, dir], rev);
  if (count === 0) return [];
  const log = `git ${flag} ${shown(vm, dir)} log ${word(refName(rev))}`;
  if (count < 0) return [{ branch, what: `temper can't tell whether GitHub has its commits: ${why}`, see: log }];
  const many = count === 1 ? '1 commit that was' : `${count} commits that were`;
  return [{ branch, what: `has ${many} never pushed`, see: log }];
}

type IndexEntry = { tag: string; mode: string; sha: string; file: string };

// `H` is the tag of a file that git watches as usual.
const indexOf = (tree: string): IndexEntry[] =>
  runGit(['-C', tree, 'ls-files', '-v', '--stage', '-z'], { maxBuffer: LISTING_MAX })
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
function hiddenChange(tree: string, index: IndexEntry[]): string | null {
  const flagged = index.flatMap((entry) => {
    const st = lstatSync(path.join(tree, entry.file), { throwIfNoEntry: false });
    return entry.tag === 'H' || entry.mode === SUBMODULE || !st ? [] : [{ ...entry, st }];
  });
  const other = flagged.find(({ mode, st }) => !st.isFile() || mode !== (st.mode & 0o100 ? '100755' : '100644'));
  if (other) return other.file;
  for (let n = 0; n < flagged.length; n += HASHED_AT_ONCE) {
    const some = flagged.slice(n, n + HASHED_AT_ONCE);
    const hashes = safeGit(tree, ['hash-object', '--', ...some.map(({ file }) => file)]).split('\n');
    const changed = some.find(({ sha }, i) => sha !== hashes[i]);
    if (changed) return changed.file;
  }
  return null;
}

// The first .git at any depth under `dir` but its own, ignored by git or not. `skip` are folders looked at on their own.
// Throws for a folder that can't be read.
function innerRepo(dir: string, skip: Set<string>, isTop = true): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.name === '.git') {
      if (!isTop) return at;
    } else if (entry.isDirectory() && entry.name !== 'node_modules' && !skip.has(at)) {
      const found = innerRepo(at, skip, false);
      if (found) return found;
    }
  }
  return null;
}

// What git status doesn't show of a worktree, or of the clone itself, as the disk has it.
function unseenWork(vm: Vm, tree: Worktree, worktrees: Worktree[]): string | null {
  const isClone = tree.path === worktrees[0].path;
  const others = worktrees.slice(1).map((w) => path.join(realish(path.dirname(w.path)), path.basename(w.path)));
  const at = realpathSync(tree.path);
  const its = new Set(isClone ? others : []);
  const repo = innerRepo(at, its);
  if (repo) return `holds another git repo: ${shown(vm, repo)}`;
  const nested = others.find((other) => !its.has(other) && other.startsWith(`${at}/`));
  if (nested) return `holds another worktree: ${shown(vm, nested)}`;
  const index = indexOf(at);
  const submodule = submodulesOf(index).find((folder) => {
    const file = path.join(at, folder);
    return lstatSync(file, { throwIfNoEntry: false }) && !isEmptyFolder(file);
  });
  if (submodule) return `has files in the folder of a submodule: ${shown(vm, path.join(at, submodule))}`;
  const changed = hiddenChange(at, index);
  return changed && `has a change that git status hides: ${shown(vm, path.join(at, changed))}`;
}

// What in the files of a worktree, or of the clone itself, exists only here: the one judge of a folder before it goes.
// A tracked file that is only missing is no work, and is what a deletion that failed partway leaves.
function fileWork(vm: Vm, copy: Copy, tree: Worktree, worktrees: Worktree[]): Work[] {
  const isClone = tree.path === worktrees[0].path;
  const { branch } = tree;
  const problem = isClone ? null : worktreeProblem(vm, copy, tree);
  if (problem) return [{ branch, what: `its ${problem}` }];
  if (!existsSync(tree.path)) return [];
  const gitDir = gitDirOf(tree.path);
  const see = `git -C ${shown(vm, tree.path)} status`;
  if (MERGING.some((name) => existsSync(path.join(gitDir, name)))) {
    return [{ branch, what: 'is in the middle of a merge or rebase', see }];
  }
  // Git would run in a repo inside this one, under a config that nothing has checked.
  if (existsSync(path.join(gitDir, 'modules'))) return [{ branch, what: 'holds the repo of a submodule', see }];
  const unseen = unseenWork(vm, tree, worktrees);
  if (unseen) return [{ branch, what: unseen }];
  const status = ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignore-submodules=all'];
  const where = ['--', '.', ...(isClone ? [`:(exclude)${WORKTREES}`] : [])];
  const changes = runGit(['-C', tree.path, '--no-optional-locks', ...status, ...where], { maxBuffer: LISTING_MAX });
  const isWork = changes.split('\0').some((line) => line && !line.startsWith(' D '));
  return isWork ? [{ branch, what: 'has uncommitted changes', see }] : [];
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

// What of these branches and worktrees exists only here. The clone is trusted. The files come last, so that what is
// deleted next was looked at a moment ago.
export async function workIn(vm: Vm, copy: Copy, branches: string[], worktrees: Worktree[]): Promise<Work[]> {
  const found: Work[] = [];
  for (const branch of branches) found.push(...(await commitWork(vm, copy, `refs/heads/${branch}`, branch)));
  for (const { branch, head } of worktrees) {
    if (!branch) found.push(...(await commitWork(vm, copy, head, branch)));
  }
  return [...found, ...stashWork(vm, copy, branches), ...filesIn(vm, copy, worktrees)];
}

// What in the files of these worktrees exists only here.
export function filesIn(vm: Vm, copy: Copy, worktrees: Worktree[]): Work[] {
  const all = worktreesOf(copy);
  return worktrees.flatMap((tree) => fileWork(vm, copy, tree, all));
}

// The same of the whole clone.
export function allFilesIn(vm: Vm, copy: Copy): Work[] {
  const worktrees = worktreesOf(copy);
  const strays = strayFolders(copy, worktrees).map((name) => ({
    branch: null,
    what: `has a folder that git doesn't know: ${shown(vm, path.join(copy.clone, WORKTREES, name))}`,
  }));
  return [...strays, ...filesIn(vm, copy, worktrees)];
}

// What of a whole clone that is trusted exists only here.
export async function allWorkIn(vm: Vm, copy: Copy): Promise<Work[]> {
  const refs = runGit(['-C', copy.clone, 'for-each-ref', '--format=%(refname)'], { maxBuffer: LISTING_MAX })
    .split('\n')
    .filter((ref) => ref && ref !== 'refs/stash' && !ref.startsWith('refs/remotes/'));
  const found: Work[] = [];
  for (const ref of refs) found.push(...(await commitWork(vm, copy, ref, refName(ref))));
  for (const { branch, head } of worktreesOf(copy)) {
    if (!branch) found.push(...(await commitWork(vm, copy, head, branch)));
  }
  return [...found, ...stashWork(vm, copy), ...allFilesIn(vm, copy)];
}

// Commits that the watcher took into the mirror to push, and that only the mirror still has.
export async function mirrorWork(vm: Vm, copy: Copy): Promise<Work[]> {
  const problem = mirrorProblem(copy.mirror);
  if (problem) return [{ branch: null, what: `its mirror ${problem}` }];
  const refs = runGit(['--git-dir', copy.mirror, 'for-each-ref', '--format=%(refname)'], { maxBuffer: LISTING_MAX })
    .split('\n')
    .filter((ref) => ref && !ref.startsWith('refs/remotes/'));
  const found: Work[] = [];
  for (const ref of refs) {
    const name = ref.replace(/^refs\/(temper\/incoming|heads)\//, '');
    found.push(...(await commitWork(vm, copy, ref, `its mirror's ${name}`, true)));
  }
  return found;
}

// Every branch in every clone that exists only on this VM, or may. One without a branch is about the clone.
export async function workOnlyHere(vm: Vm): Promise<(Work & { repo: string })[]> {
  const found: (Work & { repo: string })[] = [];
  for (const copy of copies(vm.home)) {
    if (!lstatSync(copy.clone, { throwIfNoEntry: false })) continue;
    const { repo } = copy;
    const problem = distrust(vm.home, copy);
    if (problem) {
      found.push({ repo, branch: null, what: `can't be looked at: ${problem}` });
      continue;
    }
    try {
      found.push(...(await allWorkIn(vm, copy)).map((work) => ({ ...work, repo })));
    } catch (err) {
      if (vm.signal.aborted) throw err;
      found.push({ repo, branch: null, what: `can't be looked at: ${reasonOf(err)}` });
    }
  }
  return found;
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

// What has been deleted so far, also by a deletion that then fails.
export type Tally = { things: number; bytes: number };

// The files that git judges the others by go last, so that a deletion which fails partway can be judged again.
const isGits = (name: string) => Number(name.startsWith('.git')) + Number(name === '.git');
export const inOrder = (names: string[]) => names.toSorted().toSorted((a, b) => isGits(a) - isGits(b));

// Deletes a file or folder. It never follows a link, and deletes the link itself.
export function deleteAt(file: string, tally: Tally) {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) {
    for (const name of inOrder(readdirSync(file))) deleteAt(path.join(file, name), tally);
    rmdirSync(file);
  } else {
    unlinkSync(file);
    if (st.isFile() && st.nlink === 1) tally.bytes += st.size;
  }
  tally.things += 1;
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
