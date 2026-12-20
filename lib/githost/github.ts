// The only code that calls gh or pushes to a remote. Its git runs in the watcher's own bare mirror of the repo
// (lib/paths.ts mirrorDir), which card sessions can't write, and names GitHub by its url, never by a remote a
// config names: a card session's clone is only ever fetched from with its config's programs turned off, or
// fetched into from the mirror, never handed the credential. Before each git in the mirror its config is checked
// to hold only what the watcher wrote, so a mirror a card session planted or changed is refused.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { githubRepoOf } from '../board.ts';
import { mirrorDir } from '../paths.ts';
import { type FailureKind, WORKFLOW_REFUSAL, failureKind, reasonLine } from './refusals.ts';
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
// The permission check's test push goes here, a ref no Actions workflow runs on, and is deleted at once.
const CHECK_REF = 'refs/temper/permission-check';
// The PR probe's head: no such branch, so a token that may open PRs is refused as invalid (422), never helped.
const PROBE_HEAD = 'temper-permission-check-no-such-branch';
// Valid, and run only by hand, should it ever reach a branch.
const CHECK_WORKFLOW = 'name: temper permission check\non: workflow_dispatch\njobs:\n  check:\n'
  + '    runs-on: ubuntu-latest\n    steps:\n      - run: "true"\n';

export type Permission = 'Contents' | 'Workflows' | 'Pull requests';
// What a token lacks for one repo, each with GitHub's words; `unsure` when GitHub or the network couldn't say.
export type PermissionCheck = { missing: { permission: Permission; why: string }[]; unsure: string | null };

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

// A gh call or a git network command (fetch, ls-remote, push) that failed, named by the line of what it printed that
// says why (refusals.ts). Kind 'transient' is GitHub or the network having a bad moment, so a land waits and tries
// again; 'rejected' is a push refused as not a fast-forward; 'refused' is anything else, which trying again won't fix.
export type HostErrorKind = FailureKind;
type Failure = { stderr?: unknown; stdout?: unknown; status?: unknown; message?: unknown } | undefined;

export class HostError extends Error {
  declare kind: HostErrorKind;
  declare stdout: unknown;
  declare stderr: unknown;
  declare status: unknown;
  constructor(err: unknown, kind: HostErrorKind = 'transient') {
    super(reasonLine(String((err as Failure)?.stderr || (err as Failure)?.message || err)) || 'host command failed');
    this.name = 'HostError';
    this.kind = kind;
    this.stdout = (err as Failure)?.stdout;
    this.stderr = (err as Failure)?.stderr;
    this.status = (err as Failure)?.status;
  }
}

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

const kindOf = (err: unknown) => failureKind(String((err as Failure)?.stderr || (err as Failure)?.message || err));
const hostCall = <T>(fn: () => T) => {
  try { return fn(); } catch (err) { throw new HostError(err, kindOf(err)); }
};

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
  failedLog(branch: string, headSha?: string): string;
  checkPermissions(): PermissionCheck;
};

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
  const netGit = (args: string[]) => {
    checkMirror();
    return hostCall(() => git([...CREDENTIALS, '--git-dir', mirror, ...args]));
  };
  const run = (args: string[], input?: string) => hostCall(() =>
    execFileSync(gh, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }));
  const json = <T>(args: string[]): T => JSON.parse(run(args));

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
    netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`]);
  };

  // A commit, made in the mirror, adding a workflow file no branch has: GitHub lets a token push a workflow file
  // another branch already has without the Workflows permission.
  const checkCommit = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'temper-permission-'));
    try {
      const file = path.join(dir, 'workflow.yml');
      writeFileSync(file, CHECK_WORKFLOW);
      const blob = inMirror(['hash-object', '-w', file]);
      const stamp = `${Date.now()}-${process.pid}`;
      const indexEnv = { ...gitEnv, GIT_INDEX_FILE: path.join(dir, 'index') };
      runGit(['--git-dir', mirror, 'update-index', '--add', '--cacheinfo',
        `100644,${blob},.github/workflows/temper-permission-check-${stamp}.yml`], { env: indexEnv });
      const tree = runGit(['--git-dir', mirror, 'write-tree'], { env: indexEnv }).trim();
      return git(['-c', 'user.name=temper', '-c', 'user.email=temper@localhost', '--git-dir', mirror, 'commit-tree',
        tree, '-m', 'temper permission check']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  // Whether the token can push, push a workflow file and open a PR here, found by trying: a fine-grained token
  // can't be asked what it may do. A force push, so a test ref a failed delete left is replaced, then deleted.
  const checkPermissions = (): PermissionCheck => {
    const found: PermissionCheck = { missing: [], unsure: null };
    const lacks = (permission: Permission, why: string) => {
      if (!found.missing.some((m) => m.permission === permission)) found.missing.push({ permission, why });
    };
    const failed = (err: unknown, permission: Permission) => {
      if (!(err instanceof HostError)) throw err;
      if (err.kind === 'transient') found.unsure ??= err.message;
      // GitHub names the file, whose name differs each check.
      else lacks(permission, err.message.replace(/`\.github\/workflows\/[^`]*`/g, 'a workflow file'));
    };
    ensureMirror();
    try {
      netGit(['push', '-q', '--no-verify', remote, `+${checkCommit()}:${CHECK_REF}`]);
      try { netGit(['push', '-q', '--no-verify', remote, `:${CHECK_REF}`]); } catch { /* the next check deletes it */ }
    } catch (err) {
      failed(err, WORKFLOW_REFUSAL.test(String((err as Failure)?.stderr ?? '')) ? 'Workflows' : 'Contents');
    }
    // A classic token, or gh's own login, says its scopes; a fine-grained token says none.
    try {
      const scopes = run(['api', 'user', '--include']).match(/^x-oauth-scopes:(.*)$/im)?.[1];
      if (scopes !== undefined) {
        const have = scopes.split(',').map((x) => x.trim());
        const said = `the token's scopes are ${scopes.trim() || 'none'}`;
        if (!have.includes('repo') && !have.includes('public_repo')) lacks('Contents', `${said}: no repo scope`);
        if (!have.includes('workflow')) lacks('Workflows', `${said}: no workflow scope`);
      }
    } catch (err) {
      // Anything but a bad moment is the test push's to say.
      if (err instanceof HostError && err.kind === 'transient') found.unsure ??= err.message;
    }
    try {
      run(['api', `repos/${repo}/pulls`, '-X', 'POST', '-f', 'title=temper permission check', '-f', `head=${PROBE_HEAD}`,
        '-f', 'base=main']);
    } catch (err) {
      if (!/\b422\b/.test(String((err as Failure)?.stderr ?? ''))) failed(err, 'Pull requests');
    }
    return found;
  };

  return {
    repo,
    remote,
    mirror,
    checkPermissions,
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
