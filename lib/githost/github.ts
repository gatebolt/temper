// The only code that calls gh or pushes to a remote. Its git runs in the watcher's own bare mirror of the repo
// (lib/paths.ts mirrorDir), which card sessions can't write, and names GitHub by its url, never by a remote a
// config names: a card session's clone is only ever fetched from with its config's programs turned off, or
// fetched into from the mirror, never handed the credential. Before each git in the mirror its config is checked
// to hold only what the watcher wrote, so a mirror a card session planted or changed is refused.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { githubRepoOf } from '../board.ts';
import { mirrorDir } from '../paths.ts';
import { UPLOAD_PACK, runGit, safeGitEnv } from '../safe-git.ts';

const CREDENTIALS = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
// GitHub's branches as the mirror last fetched them, and as a clone or scratch clone sees them.
const GITHUB_REFS = '+refs/heads/*:refs/remotes/origin/*';
const ORIGIN_REFS = '+refs/remotes/origin/*:refs/remotes/origin/*';
// Where a branch taken from a clone waits in the mirror for its push.
const INCOMING = 'refs/temper/incoming';
const LOG_LINES = 200;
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
const RUNS_SEARCHED = 20;

// A run's outcome as one of the buckets ciOutcome reads; a run superseded by a newer one on the same commit is left out.
const RUN_RED = ['failure', 'cancelled', 'timed_out', 'startup_failure', 'action_required'];
type Bucket = 'pending' | 'fail' | 'pass' | 'skipping';
type Run = { id: number; workflow_id: number; event: string; status: string; conclusion: string | null };
const runBucket = (r: Run): Bucket => {
  if (r.status !== 'completed') return 'pending';
  if (RUN_RED.includes(r.conclusion as string)) return 'fail';
  return r.conclusion === 'success' || r.conclusion === 'neutral' ? 'pass' : 'skipping';
};
// The newest run of each workflow for each event: re-running a workflow from scratch makes a new run.
const newestRuns = (runs: Run[]) => {
  const newest = new Map<string, Run>();
  for (const r of runs) {
    const key = `${r.workflow_id}:${r.event}`;
    if (!newest.has(key) || r.id > newest.get(key)!.id) newest.set(key, r);
  }
  return [...newest.values()];
};
const STATUS_BUCKET: Record<string, Bucket> = { success: 'pass', pending: 'pending', failure: 'fail', error: 'fail' };
const ciOutcome = (buckets: Bucket[]) => {
  if (buckets.includes('fail')) return 'red';
  if (buckets.includes('pending')) return 'pending';
  return buckets.includes('pass') ? 'green' : 'none';
};

const realOrSelf = (p: string) => { try { return realpathSync(p); } catch { return p; } };

// A gh call or a git network command (fetch, ls-remote, push) that failed. Most are GitHub or the network having a
// bad moment, so a land waits and tries again; kind 'rejected' is a push GitHub refused as not a fast-forward, which
// trying again won't fix.
export type HostErrorKind = 'transient' | 'rejected';
type Failure = { stderr?: unknown; stdout?: unknown; status?: unknown; message?: unknown } | undefined;

export class HostError extends Error {
  declare kind: HostErrorKind;
  declare stdout: unknown;
  declare stderr: unknown;
  declare status: unknown;
  constructor(err: unknown, kind: HostErrorKind = 'transient') {
    super(String((err as Failure)?.stderr || (err as Failure)?.message || err).trim().split('\n')[0] || 'host command failed');
    this.name = 'HostError';
    this.kind = kind;
    this.stdout = (err as Failure)?.stdout;
    this.stderr = (err as Failure)?.stderr;
    this.status = (err as Failure)?.status;
  }
}

const NOT_FAST_FORWARD = /non-fast-forward|\(fetch first\)/;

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

const hostCall = <T>(fn: () => T, kindOf: (err: unknown) => HostErrorKind = () => 'transient') => {
  try { return fn(); } catch (err) { throw new HostError(err, kindOf(err)); }
};

// A review on a PR; state is GitHub's, as CHANGES_REQUESTED or APPROVED; login is the reviewer's, '' for a deleted one.
export type PrReview = { id: string; state: string; body: string; login: string };
export type PrComment = { id: string; body: string; login: string; at: string };

const WRITE = new Set(['admin', 'maintain', 'write']);

export type GitHost = {
  repo: string;
  remote: string;
  mirror: string;
  defaultBranch(): string;
  fetch(): void;
  fetchInto(dir: string, refspecs?: string[]): void;
  take(dir: string, branch: string): string;
  push(sha: string, branch: string): void;
  pushBranch(dir: string, branch: string): void;
  ensureClone(dir: string, main: string): void;
  createBranch(from: string, branch: string): void;
  findPr(head: string): { number: number; url: string; state: string } | null;
  openPr(pr: { head: string; base: string; title: string; body: string }): { number: number; url: string };
  prState(number: number | string): 'open' | 'merged' | 'closed';
  checks(number: number | string): 'red' | 'pending' | 'green' | 'none';
  reviews(number: number | string): PrReview[];
  // The login of the GitHub account gh acts as: the user's own.
  viewer(): string;
  // A PR's review comments and issue comments, each id marked with its kind; login '' for a deleted account.
  comments(number: number | string): PrComment[];
  // When the PR's head commit was made: its last push, near enough.
  pushedAt(number: number | string): string;
  // Whether a login may push to the repo (write, maintain or admin); asked once per login for this host.
  canWrite(login: string): boolean;
  failedLog(branch: string, headSha?: string): string;
};

// Each gh setup's login, asked once per process: it changes only with the token or the gh behind it.
const viewers = new Map<string, string>();
const viewerKey = (gh: string, env: NodeJS.ProcessEnv) =>
  createHash('sha256').update([gh, env.GH_TOKEN, env.GITHUB_TOKEN, env.GH_CONFIG_DIR, env.HOME].join('\0')).digest('hex');

export function githubHost({
  repo, remote = `https://github.com/${repo}.git`, mirror = mirrorDir(os.homedir(), repo), gh = 'gh', env = process.env,
}: {
  repo: string; remote?: string; mirror?: string; gh?: string; env?: NodeJS.ProcessEnv;
}): GitHost {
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
  const run = (args: string[], input?: string) => hostCall(() =>
    execFileSync(gh, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }));
  const json = <T>(args: string[]): T => JSON.parse(run(args));
  // canWrite's answers: the host is made each cycle, so they hold for one tick.
  const writers = new Map<string, boolean>();
  // Each PR's head commit and when it was made, for the tick: a commit's date never changes, so only a new head asks.
  const pushedAts = new Map<string, { sha: string; at: string }>();

  const sameRepo = (a: string, b: string) => {
    if (a === b) return true;
    const x = githubRepoOf(a);
    const y = githubRepoOf(b);
    if (x && y) return x.toLowerCase() === y.toLowerCase();
    return !x && !y && existsSync(a) && existsSync(b) && realOrSelf(a) === realOrSelf(b);
  };
  const absolute = (dir: string) => {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error(`${dir} is not an absolute path`);
    return dir;
  };

  // Made if missing; checked, made or found.
  const ensureMirror = () => {
    if (!existsSync(path.join(mirror, 'HEAD'))) {
      mkdirSync(path.dirname(mirror), { recursive: true });
      git(['init', '-q', '--bare', mirror]);
    }
    checkMirror();
  };
  // GitHub's branches into the mirror.
  const fetch = () => {
    ensureMirror();
    netGit(['fetch', '-q', '--prune', '--no-tags', remote, GITHUB_REFS]);
  };
  // The mirror's copy of GitHub's branches into `dir`'s origin/*, or the given refspecs (from the mirror's refs or
  // commits). Local, and with no credential.
  const fetchInto = (dir: string, refspecs = [ORIGIN_REFS]) => {
    const prune = refspecs.length === 1 && refspecs[0] === ORIGIN_REFS ? ['--prune'] : [];
    // upload-pack runs in the mirror, under its config.
    checkMirror();
    git(['-C', absolute(dir), 'fetch', '-q', '--no-tags', ...prune, '--upload-pack', UPLOAD_PACK, mirror, ...refspecs]);
  };
  // `dir`'s branch into the mirror, with upload-pack's hooks and config programs off in `dir`: returns its commit.
  const take = (dir: string, branch: string) => {
    ensureMirror();
    const ref = `${INCOMING}/${branch}`;
    inMirror(['fetch', '-q', '--no-tags', '--upload-pack', UPLOAD_PACK, absolute(dir), `+refs/heads/${branch}:${ref}`]);
    return inMirror(['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  };
  // A commit already in the mirror, pushed to GitHub's branch as a fast-forward: never forced.
  const push = (sha: string, branch: string) => {
    netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`],
      (err) => (NOT_FAST_FORWARD.test(String((err as Failure)?.stderr ?? '')) ? 'rejected' : 'transient'));
  };

  return {
    repo,
    remote,
    mirror,
    defaultBranch: () => run(['repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name']).trim(),
    fetch,
    fetchInto,
    take,
    push,
    pushBranch: (dir: string, branch: string) => push(take(dir, branch), branch),
    // The card sessions' clone, made from the mirror (fetched first) on <main>, its origin GitHub's url so cards
    // see origin/<branch>. Made beside `dir` and moved in, so a failure leaves nothing half made.
    ensureClone(dir: string, main: string) {
      if (existsSync(dir)) {
        const have = git(['-C', dir, 'config', '--get', 'remote.origin.url']);
        if (!sameRepo(have, remote)) throw new Error(`${dir} is a clone of ${have}, not ${remote}`);
        return;
      }
      mkdirSync(path.dirname(dir), { recursive: true });
      const made = mkdtempSync(`${dir}.new-`);
      try {
        git(['init', '-q', made]);
        git(['-C', made, 'remote', 'add', 'origin', remote]);
        fetchInto(made);
        git(['-C', made, 'checkout', '-q', '-b', main, '--track', `refs/remotes/origin/${main}`]);
        renameSync(made, dir);
      } finally {
        rmSync(made, { recursive: true, force: true });
      }
    },
    // GitHub's own `from` branch, pushed as `branch`: no ref a card could write is read.
    createBranch: (from: string, branch: string) => {
      ensureMirror();
      const sha = netGit(['ls-remote', remote, `refs/heads/${from}`]).split(/\s/)[0];
      if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`${remote} has no branch ${from}`);
      netGit(['fetch', '-q', '--no-tags', remote, sha]);
      netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`]);
    },
    findPr(head: string) {
      const [pr] = json<{ number: number; url: string; state: string }[]>(['pr', 'list', '--repo', repo, '--head', head, '--state', 'all',
        '--json', 'number,url,state', '--limit', '1']);
      return pr ? { number: pr.number, url: pr.url, state: pr.state } : null;
    },
    openPr({ head, base, title, body }: { head: string; base: string; title: string; body: string }) {
      const url = run(['pr', 'create', '--repo', repo, '--head', head, '--base', base, '--title', title,
        '--body-file', '-'], body).trim().split('\n').pop()!;
      const number = Number(url.match(/\/pull\/(\d+)/)?.[1]);
      if (!number) throw new Error(`gh pr create printed no pull request url: ${url}`);
      return { number, url };
    },
    prState(number: number | string) {
      const { state } = json<{ state: 'OPEN' | 'MERGED' | 'CLOSED' }>(['pr', 'view', String(number), '--repo', repo, '--json', 'state']);
      const mapped = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }[state];
      if (!mapped) throw new Error(`unknown pull request state ${state}`);
      return mapped as 'open' | 'merged' | 'closed';
    },
    // CI on the PR's head commit, from the Actions runs (Actions: read) and commit statuses (Commit statuses: read):
    // a fine-grained token can't be given the Checks permission `gh pr checks` needs.
    checks(number: number | string) {
      const sha = run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.head.sha']).trim();
      if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`pull request ${number} has no head commit`);
      const { workflow_runs: runs = [] } = json<{ workflow_runs?: Run[] }>(['api', `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`]);
      const { statuses = [] } = json<{ statuses?: { state: string }[] }>(['api', `repos/${repo}/commits/${sha}/status`]);
      return ciOutcome([...newestRuns(runs).map(runBucket), ...statuses.map((s) => STATUS_BUCKET[s.state])]);
    },
    // Every page, each review as one line of JSON: `--paginate` alone prints one array per page, run together.
    reviews(number: number | string) {
      const lines = run(['api', `repos/${repo}/pulls/${number}/reviews?per_page=100`, '--paginate',
        '--jq', '.[] | {id, state, body, login: .user.login} | @json']).split('\n').filter(Boolean);
      return lines.map((line) => {
        const r = JSON.parse(line) as { id: number | string; state: string; body?: string | null; login?: string | null };
        return { id: String(r.id), state: r.state, body: r.body ?? '', login: r.login ?? '' };
      });
    },
    comments(number: number | string) {
      const read = (kind: string, api: string) =>
        run(['api', `repos/${repo}/${api}/${number}/comments?per_page=100`, '--paginate',
          '--jq', '.[] | {id, body, login: .user.login, at: .created_at} | @json']).split('\n').filter(Boolean)
          .map((line) => {
            const c = JSON.parse(line) as { id: number | string; body?: string | null; login?: string | null; at: string };
            return { id: `${kind}:${c.id}`, body: c.body ?? '', login: c.login ?? '', at: c.at };
          });
      return [...read('comment', 'pulls'), ...read('issue-comment', 'issues')];
    },
    pushedAt(number: number | string) {
      const sha = run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.head.sha']).trim();
      if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`pull request ${number} has no head commit`);
      const key = String(number);
      const known = pushedAts.get(key);
      if (known?.sha === sha) return known.at;
      const at = run(['api', `repos/${repo}/commits/${sha}`, '--jq', '.commit.committer.date']).trim();
      pushedAts.set(key, { sha, at });
      return at;
    },
    canWrite(login: string) {
      if (!writers.has(login)) {
        let permission = '';
        try {
          permission = run(['api', `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`, '--jq', '.permission']).trim();
        } catch {
          // No collaborator, or GitHub can't say: no write access.
        }
        writers.set(login, WRITE.has(permission));
      }
      return writers.get(login) as boolean;
    },
    viewer() {
      const key = viewerKey(gh, env);
      const known = viewers.get(key);
      if (known) return known;
      const login = run(['api', 'user', '--jq', '.login']).trim();
      if (!login) throw new HostError('gh api user gave no login');
      viewers.set(key, login);
      return login;
    },
    // The newest failed run on the branch, on the PR's head commit when `headSha` is given: with several workflows
    // the newest run is often one that passed.
    failedLog(branch: string, headSha?: string) {
      const runs = json<{ databaseId: number; conclusion: string; headSha: string }[]>(['run', 'list', '--repo', repo, '--branch', branch,
        '--json', 'databaseId,conclusion,headSha', '--limit', String(RUNS_SEARCHED)]);
      const failed = runs.filter((r) => r.conclusion === 'failure');
      const found = (headSha && failed.find((r) => r.headSha === headSha)) || failed[0];
      if (!found) return `(no failed run log found on ${branch} in its last ${RUNS_SEARCHED} runs)`;
      const log = run(['run', 'view', String(found.databaseId), '--repo', repo, '--log-failed']);
      return log.split('\n').slice(-LOG_LINES).join('\n');
    },
  };
}
