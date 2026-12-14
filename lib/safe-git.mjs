// Card sessions can write the loop folder's .git, so the runner's own git calls turn hooks and fsmonitor
// off, and it refuses to touch the repo at all while its config names a program to run, or its refs could
// swap one commit for another.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export const SAFE_GIT = ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', '-c', 'log.showSignature=false'];

// Repo config that makes git run a program, or point it somewhere else. The runner's own calls turn hooks
// and fsmonitor off, but the user's don't: in new-app and no-remote modes the loop folder is the user's
// own repo, so a hooks path or an fsmonitor command planted there would run in their next `git status`.
const RISKY = [
  /^filter\./, /^merge\..+\.driver$/, /^diff\..+\.(command|textconv)$/, /^diff\.external$/,
  /^url\./, /^includeif\./, /^include\./, /^gpg\./, /^credential\./, /^protocol\./, /^sequence\.editor$/, /^pager\./,
  /^core\.(sshcommand|gitproxy|askpass|pager|editor|worktree|alternaterefscommand)$/,
  /^remote\..+\.(pushurl|receivepack|uploadpack|proxy|vcs)$/,
  /^submodule\..+\.update$/, /^uploadpack\.packobjectshook$/,
];
// core.fsmonitor true or false picks git's own daemon or none; any other value is a command.
// core.hooksPath may name a dir inside the work tree, as husky's `.husky/_` does: those hooks are the repo's
// own, committed. An absolute path, `~`, or a path that climbs out of the tree points anywhere.
const hooksInTree = (value) => {
  const v = value.trim();
  if (!v || path.isAbsolute(v) || v.startsWith('~')) return false;
  const norm = path.posix.normalize(v);
  return norm !== '..' && !norm.startsWith('../');
};
const riskyValue = (name, value) =>
  (name === 'core.fsmonitor' && !/^(true|false|yes|no|on|off|1|0)?$/i.test(value.trim()))
  || (name === 'core.hookspath' && !hooksInTree(value));

// Git's repo-locating variables. Every runner call names its repo, so these could only point it at the
// wrong one: `git rebase --exec` in a linked worktree exports GIT_DIR, for one.
const LOCATING = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX'];

// The environment for those calls: no repo-locating variables, and replace refs off here as well as by flag.
export const safeGitEnv = (env = process.env) => ({
  ...Object.fromEntries(Object.entries(env).filter(([k]) => !LOCATING.includes(k))),
  GIT_NO_REPLACE_OBJECTS: '1',
});

// An undefined repo path reaches git as `-C undefined`, a blank one as the cwd: refuse both first.
export function requireRepoPath(p, what = 'repo path') {
  if (typeof p !== 'string' || p.trim() === '') throw new Error(`${what} is missing`);
  return p;
}

// The -C, --git-dir and --work-tree values in a git argv, each required.
export function requireRepoArgs(args) {
  for (let i = 0; i < args.length; i++) if (['-C', '--git-dir', '--work-tree'].includes(args[i])) requireRepoPath(args[i + 1], `git ${args[i]}`);
  return args;
}

export const safeGit = (cwd, args) => execFileSync('git', [...SAFE_GIT, '-C', requireRepoPath(cwd), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: safeGitEnv() }).trim();

const isDir = (p) => { try { return statSync(p).isDirectory(); } catch { return false; } };

function realish(p) {
  try { return realpathSync(p); } catch { return path.resolve(p); }
}

// Reads the repo's own config (local and worktree scopes) without acting on any of it. Returns what
// would make git run something or read a different history, phrased to follow "loop folder", or null.
// Grafts aren't turned off by --no-replace-objects, so their file refuses too. A main checkout's .git
// holding a commondir or gitdir file would send git, the user's own included, to a config and hooks
// elsewhere: checked before any git call.
export function distrustedConfig(cwd, originPath) {
  const dotGit = path.join(requireRepoPath(cwd), '.git');
  if (isDir(dotGit)) {
    const planted = ['commondir', 'gitdir'].find((f) => existsSync(path.join(dotGit, f)));
    if (planted) return `has a ${planted} file (.git/${planted})`;
  }
  const grafts = safeGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (existsSync(path.join(grafts, 'info', 'grafts'))) return 'has a grafts file (.git/info/grafts)';
  const replaced = safeGit(cwd, ['for-each-ref', '--format=%(refname)', 'refs/replace/']).split('\n').filter(Boolean);
  if (replaced.length) return `has a replace ref ${replaced[0]}`;
  const parts = safeGit(cwd, ['config', '--list', '--show-scope', '-z']).split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!['local', 'worktree'].includes(parts[i])) continue;
    const [key, ...rest] = parts[i + 1].split('\n');
    const name = key.toLowerCase();
    if (RISKY.some((r) => r.test(name)) || riskyValue(name, rest.join('\n'))) return `git config has ${key}`;
    if (name === 'remote.origin.url' && realish(rest.join('\n')) !== realish(originPath)) return 'git config has remote.origin.url (not the bare repo)';
  }
  return null;
}

// The loop folder's .claude and .claude/worktrees must be real folders: a symlink at either would point the
// cards' worktrees, and the runner's reads of them, elsewhere. Phrased to follow "loop folder", or null.
export function worktreesDirProblem(loopFolder) {
  for (const rel of ['.claude', '.claude/worktrees']) {
    let st;
    try { st = lstatSync(path.join(loopFolder, rel)); } catch { return null; }
    if (!st.isDirectory()) return `has ${rel} as ${st.isSymbolicLink() ? 'a symlink' : 'a file'}, not a folder`;
  }
  return null;
}

// .claude/temper.md as it is on the bare repo's default branch, or null when the branch has none. Its
// Gates: and Network: lines are read from here, never from a card's branch.
export function temperMdOnMain(originPath, main) {
  try {
    return execFileSync('git', [...SAFE_GIT, '--git-dir', requireRepoPath(originPath, 'originPath'), 'cat-file', 'blob', `${main}:.claude/temper.md`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: safeGitEnv() });
  } catch {
    return null;
  }
}
