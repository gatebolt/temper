import { existsSync, lstatSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { runGit, safeGitEnv } from '../safe-git.ts';
import { hostCall, type HostErrorKind } from './host-error.ts';

const CREDENTIALS = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
// The mirror's whole config as `git init --bare` writes it, with no user config: the keys and the values each may
// have. Any other key, or value, was written by someone else.
const BOOL = ['true', 'false'];
const MIRROR_CONFIG: Record<string, string[]> = {
  'core.repositoryformatversion': ['0'], 'core.bare': ['true'], 'core.filemode': BOOL, 'core.ignorecase': BOOL,
  'core.precomposeunicode': BOOL, 'core.symlinks': BOOL, 'core.logallrefupdates': BOOL,
};
// Files that make git read objects, config or history from elsewhere.
const MIRROR_REDIRECTS = ['objects/info/alternates', 'commondir', 'gitdir', 'info/grafts'];
// A config bigger than this is not one `git init` wrote.
const MIRROR_CONFIG_MAX = 4096;

// A mirror holding what the watcher didn't write: no GitHub call is made until it is removed, and the watcher
// rebuilds it. Not a HostError, which is GitHub having a bad moment.
export class MirrorRefusal extends Error {
  constructor(mirror: string, what: string) {
    super(`mirror ${mirror} ${what}; remove the mirror and the watcher rebuilds it`);
    this.name = 'MirrorRefusal';
  }
}

// What in the mirror the watcher didn't write, phrased to follow "mirror <path>", or null. The mirror and its
// owner and mirrors folders must be real folders: a symlink would point the watcher's git at another repo.
export function mirrorProblem(mirror: string) {
  for (const dir of [mirror, path.dirname(mirror), path.dirname(path.dirname(mirror))]) {
    // One not made yet is made by ensureMirror, and a git in it fails.
    const st = lstatSync(dir, { throwIfNoEntry: false });
    if (st && !st.isDirectory()) {
      return `is reached through ${dir}, ${st.isSymbolicLink() ? 'a symlink' : 'a file'}, not a folder`;
    }
  }
  const planted = MIRROR_REDIRECTS.find((f) => lstatSync(path.join(mirror, f), { throwIfNoEntry: false }));
  if (planted) return `has a ${planted} file the watcher didn't write`;
  const file = path.join(mirror, 'config');
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st?.isFile()) return 'has a config that is not a plain file';
  if (st.size > MIRROR_CONFIG_MAX) return 'has a config too big to be the watcher\'s';
  // Read by git from / with no repo, so the mirror's own config is only read as a file, includes not followed.
  const list = runGit(['config', '--file', file, '--no-includes', '--list', '-z'], { cwd: '/' });
  for (const entry of list.split('\0').filter(Boolean)) {
    const [key, ...rest] = entry.split('\n');
    if (!MIRROR_CONFIG[key]?.includes(rest.join('\n'))) return `has config the watcher didn't write (${key})`;
  }
  return null;
}

// Whether all of `base` is in `branch`, as the mirror last fetched them from GitHub: never the clone's refs, which a
// card can write. A branch missing there counts as moved.
export function isInBranch(mirror: string, base: string, branch: string) {
  try {
    runGit(['--git-dir', mirror, 'merge-base', '--is-ancestor', `refs/remotes/origin/${base}`,
      `refs/remotes/origin/${branch}`]);
    return true;
  } catch { return false; }
}

// Whether a merge of the branch into its base would bring in commits of main, all as the mirror last fetched them.
export function bringsIn(mirror: string, main: string, branch: string, base: string): boolean {
  const [ofMain, ofBranch, ofBase] = [main, branch, base].map((name) => `refs/remotes/origin/${name}`);
  const shared = runGit(['--git-dir', mirror, 'merge-base', '--all', ofMain, ofBranch]).trim().split('\n');
  return runGit(['--git-dir', mirror, 'rev-list', '--max-count=1', ...shared, `^${ofBase}`]) !== '';
}

export function hasTwoParents(mirror: string, branch: string): boolean {
  const parents = ['log', '-1', '--format=%P', `refs/remotes/origin/${branch}`];
  return runGit(['--git-dir', mirror, ...parents]).trim().includes(' ');
}

// The branch's commit as the mirror last fetched it from GitHub.
export const commitOf = (mirror: string, branch: string) =>
  runGit(['--git-dir', mirror, 'rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`]).trim();

export type MirrorGit = ReturnType<typeof mirrorGit>;

export function mirrorGit({ mirror, env }: { mirror: string; env: NodeJS.ProcessEnv }) {
  const gitEnv = safeGitEnv(env);
  const git = (args: string[]) => runGit(args, { env: gitEnv }).trim();
  const checkMirror = () => {
    const why = mirrorProblem(mirror);
    if (why) throw new MirrorRefusal(mirror, why);
  };
  const inMirror = (args: string[]) => { checkMirror(); return git(['--git-dir', mirror, ...args]); };
  // The credential is given here and only here: runGit reads no global or system config, and the mirror's is
  // checked first.
  const netGit = (args: string[], kindOf?: (err: unknown) => HostErrorKind) => {
    checkMirror();
    return hostCall(() => git([...CREDENTIALS, '--git-dir', mirror, ...args]), kindOf);
  };
  // Made if missing; checked, made or found.
  const ensureMirror = () => {
    if (!existsSync(path.join(mirror, 'HEAD'))) {
      mkdirSync(path.dirname(mirror), { recursive: true });
      git(['init', '-q', '--bare', mirror]);
    }
    checkMirror();
  };
  return { git, inMirror, netGit, ensureMirror, checkMirror };
}
