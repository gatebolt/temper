// Card sessions can write .git, so refuse a repo whose config names a program to run.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import type { Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { githubRepoOf } from './board.ts';

// No automatic maintenance: its worktree prune (newer git, after a fetch or commit) follows a symlink a card
// planted in .git/worktrees and empties whatever it points to.
export const SAFE_GIT = ['--no-replace-objects', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
  '-c', 'commit.gpgsign=false', '-c', 'log.showSignature=false',
  '-c', 'maintenance.auto=false', '-c', 'gc.auto=0',
  '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false'];

// For git status: looking for changes inside a nested repo runs the programs that repo's own config names.
export const IGNORE_NESTED_CHANGES = '--ignore-submodules=dirty';

// A local fetch runs upload-pack in the repo fetched from, under that repo's config, and passes none of its own -c
// on: this names the same safe git for it. Its words need no shell quoting.
export const UPLOAD_PACK = ['git', ...SAFE_GIT, 'upload-pack'].join(' ');

// Config keys (lowercased) that make git run a program or read other config, or send a credential elsewhere
// (http.*). The runner refuses a loop folder that has one, and the guard refuses a card session that sets one.
// Unlike the runner, the user's own git runs hooks: in new-app and no-remote modes a planted hook runs in their
// next `git status`.
export const RISKY_GIT_CONFIG = [
  /^filter\./, /^merge\..+\.driver$/, /^diff\..+\.(command|textconv)$/, /^diff\.external$/,
  /^url\./, /^http\./, /^includeif\./, /^include\./, /^gpg\./, /^credential\./, /^protocol\./,
  /^sequence\.editor$/, /^pager\./, /^hook\./,
  /^core\.(sshcommand|gitproxy|askpass|pager|editor|worktree|alternaterefscommand)$/,
  /^remote\..+\.(pushurl|receivepack|uploadpack|proxy|vcs)$/,
  /^submodule\..+\.update$/, /^uploadpack\.packobjectshook$/,
  // These run nothing: they let a merge drop main's changes, or leave out the merge commit, and still succeed.
  /^branch\..+\.mergeoptions$/, /^pull\.twohead$/, /^merge\.default$/,
];
// core.fsmonitor true or false picks git's own daemon or none; any other value is a command.
// core.hooksPath may name a dir inside the work tree, as husky's `.husky/_` does: those hooks are the repo's
// own, committed. An absolute path, `~`, or a path that climbs out of the tree points anywhere.
const hooksInTree = (value: string) => {
  const v = value.trim();
  if (!v || path.isAbsolute(v) || v.startsWith('~')) return false;
  const norm = path.posix.normalize(v);
  return norm !== '..' && !norm.startsWith('../');
};
const riskyValue = (name: string, value: string) =>
  (name === 'core.fsmonitor' && !/^(true|false|yes|no|on|off|1|0)?$/i.test(value.trim()))
  || (name === 'core.hookspath' && !hooksInTree(value));

// Every call names its repo with -C or --git-dir, so git's own repo-locating variables (GIT_DIR, which
// `git rebase --exec` exports in a linked worktree, and the rest) could only point it at the wrong one.
const LOCATING = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX'];

export const safeGitEnv = (env: NodeJS.ProcessEnv = process.env) => ({
  ...Object.fromEntries(Object.entries(env).filter(([k]) => !LOCATING.includes(k))),
  GIT_NO_REPLACE_OBJECTS: '1',
});

// What a card session and the gates never see: GitHub's tokens and the ssh agent would let them write refs past the
// gates, and the Kaneo key is read from its file.
const SECRET_ENV = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST',
  'TEMPER_KANEO_TOKEN', 'TEMPER_KANEO_URL', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID'];
export const withoutSecrets = (env: NodeJS.ProcessEnv) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_ENV.includes(k)));

// No global/system config, so none of the user's filters (git-lfs) run on card content.
const NO_USER_CONFIG = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
export const isolatedGitEnv = () => ({ ...safeGitEnv(), ...NO_USER_CONFIG });

export function requireRepoPath(p: unknown, what = 'repo path') {
  if (typeof p !== 'string' || p.trim() === '') throw new Error(`${what} is missing`);
  return p;
}

export function requireRepoArgs(args: string[]) {
  for (let i = 0; i < args.length; i++) {
    if (['-C', '--git-dir', '--work-tree'].includes(args[i])) requireRepoPath(args[i + 1], `git ${args[i]}`);
  }
  return args;
}

// Every git the runner starts goes through here, which ignores global and system config whatever
// env is given: none of the user's config, nor a credential helper or proxy in it, reaches the watcher's git.
// Returns stdout untrimmed.
type GitOpts = { env?: NodeJS.ProcessEnv; cwd?: string; maxBuffer?: number; encoding?: BufferEncoding; input?: string };
export const runGit = (args: string[], { env = safeGitEnv(), ...opts }: GitOpts = {}) =>
  execFileSync('git', [...SAFE_GIT, ...requireRepoArgs(args)],
    { encoding: 'utf8', stdio: [opts.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], ...opts,
      env: { ...env, ...NO_USER_CONFIG } });

// The one read of the user's global config, outside any repo: an identity key (user.name, user.email), or ''.
export function globalGitConfig(key: string, env: NodeJS.ProcessEnv = process.env) {
  try {
    return execFileSync('git', [...SAFE_GIT, 'config', '--global', '--get', key],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: os.homedir(), env: safeGitEnv(env) }).trim();
  } catch { return ''; }
}

export const safeGit = (cwd: string, args: string[]) => runGit(['-C', requireRepoPath(cwd), ...args]).trim();

export function userIdentity(clone: string) {
  const local = (key: string) => { try { return safeGit(clone, ['config', '--local', '--get', key]); } catch { return ''; } };
  const get = (key: string) => globalGitConfig(key) || local(key);
  return [['user.name', get('user.name')], ['user.email', get('user.email')]]
    .filter(([, v]) => v).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
}

// For output that can be long when only its start is needed: past HEAD_BYTES git is stopped and `cut` is set.
const HEAD_BYTES = 64 * 1024;
export function gitHead(dir: string, args: string[], env?: NodeJS.ProcessEnv) {
  try {
    return { out: runGit(['-C', requireRepoPath(dir), ...args], { env, maxBuffer: HEAD_BYTES }), cut: false };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOBUFS') throw err;
    return { out: String((err as { stdout?: unknown }).stdout ?? ''), cut: true };
  }
}

// Whether the clone can run and land cards: clean, and on the default branch. Paths under
// .claude/worktrees are the cards' own worktrees, so they don't count. Phrased to follow "clone", or null.
export function cloneProblem(clone: string, main: string) {
  const status = ['status', '--porcelain', '-z', '--untracked-files=all', IGNORE_NESTED_CHANGES, '--', '.',
    ':(exclude).claude/worktrees'];
  const { out, cut } = gitHead(clone, status, safeGitEnv());
  if (out || cut) return 'has uncommitted changes';
  if (safeGit(clone, ['branch', '--show-current']) !== main) return `is not on ${main}`;
  return null;
}

// A card's branch: <kind>/<ticket>-<slug>, as in feat/KAN-12-thing, never kan-12 or feat/kan-123-other.
export const isTicketBranch = (branch: string, ticket: string) =>
  new RegExp(`^[^/]+/${ticket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-`, 'i').test(branch);

export function ticketBranches(loopFolder: string, ticket: string) {
  const glob = `*${ticket.replace(/[*?[\]\\]/g, '\\$&')}*`;
  return safeGit(loopFolder, ['branch', '--list', '--ignore-case', '--format=%(refname:short)', glob])
    .split('\n').filter((b) => isTicketBranch(b, ticket));
}

const isDir = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

// The real path of `p`, or for a path that doesn't exist yet, of its nearest existing parent with the rest after.
export function realish(p: string) {
  let head = path.resolve(p);
  const tail: string[] = [];
  for (;;) {
    try { return path.join(realpathSync(head), ...tail.reverse()); } catch { /* not there yet */ }
    const parent = path.dirname(head);
    if (parent === head) return path.join(head, ...tail.reverse());
    tail.push(path.basename(head));
    head = parent;
  }
}

// A GitHub url names its repo in any form (ssh or https, any case); a path names its real folder.
function sameRemote(actual: string, expected: string) {
  const want = githubRepoOf(expected);
  if (want) return githubRepoOf(actual)?.toLowerCase() === want.toLowerCase();
  return !githubRepoOf(actual) && realish(actual) === realish(expected);
}

// Grafts survive --no-replace-objects, and a commondir/gitdir file in a main .git redirects git to other
// config: checked before any git call. `expectedRemote` is the url or path origin must name.
export function distrustedConfig(cwd: string, expectedRemote: string) {
  const dotGit = path.join(requireRepoPath(cwd), '.git');
  if (isDir(dotGit)) {
    const planted = ['commondir', 'gitdir'].find((f) => existsSync(path.join(dotGit, f)));
    if (planted) return `has a ${planted} file (.git/${planted})`;
  }
  const grafts = safeGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (existsSync(path.join(grafts, 'info', 'grafts'))) return 'has a grafts file (.git/info/grafts)';
  // Bounded: a card could write enough refs or config to overflow the read, which then counts as risky.
  const refs = gitHead(cwd, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/replace/'], safeGitEnv());
  const replaced = refs.out.trim();
  if (replaced) return `has a replace ref ${replaced}`;
  const config = gitHead(cwd, ['config', '--list', '--show-scope', '-z'], safeGitEnv());
  if (config.cut) return 'has a git config too big to check';
  const parts = config.out.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (!['local', 'worktree'].includes(parts[i])) continue;
    const [key, ...rest] = parts[i + 1].split('\n');
    const name = key.toLowerCase();
    if (RISKY_GIT_CONFIG.some((r) => r.test(name)) || riskyValue(name, rest.join('\n'))) return `git config has ${key}`;
    if (name === 'remote.origin.url' && !sameRemote(rest.join('\n'), expectedRemote)) {
      return 'git config has remote.origin.url (not the expected remote)';
    }
    // Another remote's url, under a name that is a url itself say, steers a fetch or push that names it.
    if (/^remote\..+\.url$/.test(name) && name !== 'remote.origin.url') {
      return `git config has ${key} (only origin may have a url)`;
    }
    // `fetch --prune` honours a refspec, which could map any ref onto refs/remotes/origin/<main>.
    const remote = key.match(/^remote\.(.+)\.fetch$/i)?.[1];
    if (remote && rest.join('\n') !== `+refs/heads/*:refs/remotes/${remote}/*`) {
      return `git config has ${key} (not the default refspec)`;
    }
  }
  return null;
}

// What to do about either problem. "Remove it" could be read as the clone, which holds the cards' branches.
export const cloneRefusal = (problem: string) =>
  `clone ${problem}; remove that from it, but keep the clone, which can hold unpushed commits`;

// The loop folder's .claude and .claude/worktrees must be real folders: a symlink at either would point the
// cards' worktrees, and the runner's reads of them, elsewhere. Phrased to follow "loop folder", or null.
export function worktreesDirProblem(loopFolder: string) {
  for (const rel of ['.claude', '.claude/worktrees']) {
    let st: Stats;
    try { st = lstatSync(path.join(loopFolder, rel)); } catch { return null; }
    if (!st.isDirectory()) return `has ${rel} as ${st.isSymbolicLink() ? 'a symlink' : 'a file'}, not a folder`;
  }
  return null;
}
