// The only code that calls gh or pushes to a remote. Its git runs in the watcher's own bare mirror of the repo
// (lib/paths.ts mirrorDir), which card sessions can't write, and names GitHub by its url, never by a remote a
// config names: a card session's clone is only ever fetched from with its config's programs turned off, or
// fetched into from the mirror, never handed the credential. Before each git in the mirror its config is checked
// to hold only what the watcher wrote, so a mirror a card session planted or changed is refused.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { githubRepoOf } from '../board.ts';
import { mirrorDir } from '../paths.ts';
import { UPLOAD_PACK, runGit, safeGitEnv } from '../safe-git.ts';
import {
  ciOutcome, failedChecksOf, newestRuns, runBucket, statusBucket,
  type Ci, type FailedCheck, type Job, type Status, type WorkflowRun,
} from './checks.ts';

const CREDENTIALS = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
// GitHub's branches as the mirror last fetched them, and as a clone or scratch clone sees them.
const GITHUB_REFS = '+refs/heads/*:refs/remotes/origin/*';
const ORIGIN_REFS = '+refs/remotes/origin/*:refs/remotes/origin/*';
// Where a branch taken from a clone waits in the mirror for its push.
const INCOMING = 'refs/temper/incoming';
const PULL_HEADS = 'refs/temper/pulls';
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
const PRS_SEARCHED = 100;

const realOrSelf = (p: string) => { try { return realpathSync(p); } catch { return p; } };

// The line of git's output that names the branch and why, among what the server had to say.
const REFUSED_PUSH = /! \[(remote )?rejected\].*/;
const REMOTE_LINE = 'remote:';
const REMOTE_SAID_MAX = 2000;

// Which rule, file or secret was at fault. Cut between lines only: half a secret would no longer be found and redacted.
const remoteSaid = (output: string) => {
  let said = '';
  for (const line of output.split('\n').filter((l) => l.startsWith(REMOTE_LINE))) {
    const words = line.slice(REMOTE_LINE.length).trim();
    if (said.length + words.length > REMOTE_SAID_MAX) break;
    if (words) said += ` ${words}`;
  }
  return said;
};

// A gh call or a git network command (fetch, ls-remote, push) that failed. Most are GitHub or the network having a
// bad moment, so a land waits and tries again. Trying again won't fix a push GitHub refused: kind 'rejected' is one
// that is not a fast-forward, 'declined' one that a rule or the token's rights forbid. 'refused' is any other answer
// that is not known to pass.
export type HostErrorKind = 'transient' | 'rejected' | 'declined' | 'refused';
type Failure = { stderr?: unknown; stdout?: unknown; status?: unknown; message?: unknown } | undefined;

export class HostError extends Error {
  declare kind: HostErrorKind;
  declare stdout: unknown;
  declare stderr: unknown;
  declare status: unknown;
  constructor(err: unknown, kind: HostErrorKind = 'transient') {
    const said = String((err as Failure)?.stderr || (err as Failure)?.message || err).trim();
    const why = (REFUSED_PUSH.exec(said)?.[0] ?? said.split('\n')[0]) || 'host command failed';
    const details = kind === 'declined' ? remoteSaid(said) : '';
    super(details ? `${why}:${details}` : why);
    this.name = 'HostError';
    this.kind = kind;
    this.stdout = (err as Failure)?.stdout;
    this.stderr = (err as Failure)?.stderr;
    this.status = (err as Failure)?.status;
  }
}

export class DraftsUnavailable extends HostError {}

// How gh says that it could not reach GitHub, or that GitHub is down or wants fewer requests. A query that fails names
// "HTTP 502", and a change "status code: 502".
const OUT_OF_REACH = new RegExp([
  String.raw`\b(HTTP|status code:) (5\d\d|429)\b`, 'rate limit', 'error connecting to', 'dial tcp', 'no such host',
  'i/o timeout', 'handshake timeout', 'deadline exceeded', '(operation|connection) timed out',
  'connection (refused|reset)', 'network is unreachable', 'broken pipe', String.raw`\bEOF\b`,
].join('|'), 'i');
const NO_LOG = /failed to get run log: HTTP 410\b|log not found/;
const NO_DRAFTS = /Draft pull requests are not supported in this repository/;
// Only what git gives as the reason, in brackets after the branch, up to a ref it quotes: a branch is named after its
// card's title.
const NOT_FAST_FORWARD = /rejected\]\s+\S+ -> \S+ \((non-fast-forward|fetch first)\)/;
const DECLINED = /\[remote rejected\]\s+\S+ -> \S+ \([^']*(declined|refusing to allow)/;

const stderrOf = (err: unknown) => String((err as Failure)?.stderr ?? '');
const pushFailureKind = (err: unknown): HostErrorKind => {
  const said = stderrOf(err);
  if (NOT_FAST_FORWARD.test(said)) return 'rejected';
  return DECLINED.test(said) ? 'declined' : 'transient';
};

const draftFailureKind = (err: unknown): HostErrorKind => (OUT_OF_REACH.test(stderrOf(err)) ? 'transient' : 'refused');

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

export type NewPr = { head: string; base: string; title: string; body: string; draft?: boolean };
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
  hasEveryCommit(dir: string, branch: string, number: number): boolean;
  ensureClone(dir: string, main: string): void;
  createBranch(from: string, branch: string): void;
  findPr(head: string): { number: number; url: string; state: string } | null;
  openPr(pr: NewPr): { number: number; url: string };
  describePr(number: number, text: { title: string; body: string }): void;
  markReady(number: number): void;
  markDraft(number: number): void;
  prState(number: number | string): 'open' | 'merged' | 'closed';
  checks(headSha: string): 'red' | 'pending' | 'green' | 'none';
  failedChecks(sha: string): FailedCheck[];
  ciFor(checks: FailedCheck[], sha: string): Ci;
  headSha(number: number | string): string;
  failedLog(branch: string, headSha: string): string;
  jobLog(id: number): string | null;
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
  const netGit = (args: string[], kindOf?: (err: unknown) => HostErrorKind) => {
    checkMirror();
    return hostCall(() => git([...CREDENTIALS, '--git-dir', mirror, ...args]), kindOf);
  };
  const run = (args: string[], input?: string, kindOf?: (err: unknown) => HostErrorKind) => hostCall(() =>
    execFileSync(gh, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }), kindOf);
  const runForDraft = (args: string[], input?: string, kindOf?: (err: unknown) => HostErrorKind) => {
    try {
      return run(args, input, kindOf);
    } catch (err) {
      throw NO_DRAFTS.test(stderrOf(err)) ? new DraftsUnavailable(err) : err;
    }
  };
  const createPr = ({ head, base, title, body, draft = false }: NewPr) => {
    const args = ['pr', 'create', '--repo', repo, '--head', head, '--base', base, '--title', title, '--body-file', '-'];
    return draft ? runForDraft([...args, '--draft'], body) : run(args, body);
  };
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
    netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`], pushFailureKind);
  };

  // Whether GitHub has every commit on `dir`'s branch: on one of its branches, or under the pull request's head, which
  // it keeps once the branch is deleted or squashed.
  const hasEveryCommit = (dir: string, branch: string, number: number) => {
    fetch();
    const head = `${PULL_HEADS}/${number}`;
    netGit(['fetch', '-q', '--no-tags', remote, `+refs/pull/${number}/head:${head}`]);
    const tip = take(dir, branch);
    return inMirror(['rev-list', '--max-count=1', tip, '--not', '--remotes=origin', head]) === '';
  };

  const headSha = (number: number | string) => {
    const sha = run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.head.sha']).trim();
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`pull request ${number} has no head commit`);
    return sha;
  };

  // CI on a commit, from the Actions runs (Actions: read) and commit statuses (Commit statuses: read): a fine-grained
  // token can't be given the Checks permission `gh pr checks` needs.
  const everyPage = <T>(route: string) => json<T[]>(['api', route, '--paginate', '--slurp']);
  const runsOn = (sha: string) =>
    everyPage<{ workflow_runs?: WorkflowRun[] }>(`repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`)
      .flatMap(({ workflow_runs: runs = [] }) => runs);
  const statusesOn = (sha: string) =>
    everyPage<{ statuses?: Status[] }>(`repos/${repo}/commits/${sha}/status?per_page=100`)
      .flatMap(({ statuses = [] }) => statuses);
  const withJobs = (run: WorkflowRun) => ({ run,
    jobs: everyPage<{ jobs: Job[] }>(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`).flatMap(({ jobs }) => jobs) });
  const workflowName = (id: number) => json<{ name: string }>(['api', `repos/${repo}/actions/workflows/${id}`]).name;
  // Null when GitHub has no log, as for one that has expired.
  const endOfLog = (args: string[]) => {
    try {
      return run(['run', 'view', ...args, '--repo', repo, '--log-failed']).split('\n').slice(-LOG_LINES).join('\n');
    } catch (err) {
      if (NO_LOG.test(stderrOf(err))) return null;
      throw err;
    }
  };

  return {
    repo,
    remote,
    mirror,
    headSha,
    hasEveryCommit,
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
      type Found = { number: number; url: string; state: string; isCrossRepository: boolean };
      const found = json<Found[]>(['pr', 'list', '--repo', repo, '--head', head, '--state', 'all',
        '--json', 'number,url,state,isCrossRepository', '--limit', String(PRS_SEARCHED)]);
      // A fork's branch can have the same name.
      const own = found.filter((p) => !p.isCrossRepository);
      const pr = own.find((p) => p.state === 'OPEN') ?? own[0];
      return pr ? { number: pr.number, url: pr.url, state: pr.state } : null;
    },
    openPr(pr: NewPr) {
      const url = createPr(pr).trim().split('\n').pop()!;
      const number = Number(url.match(/\/pull\/(\d+)/)?.[1]);
      if (!number) throw new HostError(`gh pr create printed no pull request url: ${url}`);
      return { number, url };
    },
    // Through the REST API, which needs no more than a fine-grained token's Pull requests permission.
    describePr(number: number, { title, body }: { title: string; body: string }) {
      run(['api', `repos/${repo}/pulls/${number}`, '--method', 'PATCH', '--silent', '--input', '-'],
        JSON.stringify({ title, body }));
    },
    markReady(number: number) {
      run(['pr', 'ready', String(number), '--repo', repo]);
    },
    markDraft(number: number) {
      runForDraft(['pr', 'ready', String(number), '--repo', repo, '--undo'], undefined, draftFailureKind);
    },
    prState(number: number | string) {
      const { state } = json<{ state: 'OPEN' | 'MERGED' | 'CLOSED' }>(['pr', 'view', String(number), '--repo', repo, '--json', 'state']);
      const mapped = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }[state];
      if (!mapped) throw new Error(`unknown pull request state ${state}`);
      return mapped as 'open' | 'merged' | 'closed';
    },
    checks(sha: string) {
      return ciOutcome([...newestRuns(runsOn(sha)).map(runBucket), ...statusesOn(sha).map(statusBucket)]);
    },
    failedChecks(sha: string) {
      const failed = newestRuns(runsOn(sha)).filter((r) => runBucket(r) === 'fail');
      return failedChecksOf({ runs: failed.map(withJobs), statuses: statusesOn(sha) }, workflowName);
    },
    // What another commit's CI says of the same checks: every run of their workflows, and every status.
    ciFor(checks: FailedCheck[], sha: string) {
      const isSameWorkflow = (r: WorkflowRun) => checks.some(({ workflowId }) => workflowId === r.workflow_id);
      return { runs: runsOn(sha).filter(isSameWorkflow).map(withJobs), statuses: statusesOn(sha) };
    },
    // The newest failed run of that commit: with several workflows the newest run is often one that passed.
    failedLog(branch: string, headSha: string) {
      const runs = json<{ databaseId: number; conclusion: string; headSha: string }[]>(['run', 'list', '--repo', repo, '--branch', branch,
        '--json', 'databaseId,conclusion,headSha', '--limit', String(RUNS_SEARCHED)]);
      const found = runs.find((r) => r.conclusion === 'failure' && r.headSha === headSha);
      if (!found) return `(no failed run log found on ${branch} at ${headSha} in its last ${RUNS_SEARCHED} runs)`;
      return endOfLog([String(found.databaseId)]) ?? '(GitHub has no log of the failed run)';
    },
    jobLog: (id: number) => endOfLog(['--job', String(id)]),
  };
}
