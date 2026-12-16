// The only code that calls gh or pushes to a remote. Its git runs in the watcher's own bare mirror of the repo
// (lib/paths.mjs mirrorDir), which card sessions can't write, and names GitHub by its url, never by a remote a
// config names: a card session's clone is only ever fetched from with its config's programs turned off, or
// fetched into from the mirror, never handed the credential. Before each git in the mirror its config is checked
// to hold only what the watcher wrote, so a mirror a card session planted or changed is refused.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { githubRepoOf } from '../board.mjs';
import { mirrorDir } from '../paths.mjs';
import { UPLOAD_PACK, runGit, safeGitEnv } from '../safe-git.mjs';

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
const MIRROR_CONFIG = {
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
const runBucket = (r) => {
  if (r.status !== 'completed') return 'pending';
  if (RUN_RED.includes(r.conclusion)) return 'fail';
  return r.conclusion === 'success' || r.conclusion === 'neutral' ? 'pass' : 'skipping';
};
// The newest run of each workflow for each event: re-running a workflow from scratch makes a new run.
const newestRuns = (runs) => {
  const newest = new Map();
  for (const r of runs) {
    const key = `${r.workflow_id}:${r.event}`;
    if (!newest.has(key) || r.id > newest.get(key).id) newest.set(key, r);
  }
  return [...newest.values()];
};
const STATUS_BUCKET = { success: 'pass', pending: 'pending', failure: 'fail', error: 'fail' };
const ciOutcome = (buckets) => {
  if (buckets.includes('fail')) return 'red';
  if (buckets.includes('pending')) return 'pending';
  return buckets.includes('pass') ? 'green' : 'none';
};

const realOrSelf = (p) => { try { return realpathSync(p); } catch { return p; } };

// A gh call or a git network command (fetch, ls-remote, push) that failed. Most are GitHub or the network having a
// bad moment, so a land waits and tries again; kind 'rejected' is a push GitHub refused as not a fast-forward, which
// trying again won't fix.
export class HostError extends Error {
  constructor(err, kind = 'transient') {
    super(String(err?.stderr || err?.message || err).trim().split('\n')[0] || 'host command failed');
    this.name = 'HostError';
    this.kind = kind;
    this.stdout = err?.stdout;
    this.stderr = err?.stderr;
    this.status = err?.status;
  }
}

const NOT_FAST_FORWARD = /non-fast-forward|\(fetch first\)/;

// A mirror holding what the watcher didn't write: no GitHub call is made until it is removed, and the watcher
// rebuilds it. Not a HostError, which is GitHub having a bad moment.
export class MirrorRefusal extends Error {
  constructor(mirror, what) {
    super(`mirror ${mirror} ${what}; remove the mirror and the watcher rebuilds it`);
    this.name = 'MirrorRefusal';
  }
}

// What in the mirror the watcher didn't write, phrased to follow "mirror <path>", or null. The mirror and its
// owner and mirrors folders must be real folders: a symlink would point the watcher's git at another repo.
function mirrorProblem(mirror) {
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

const hostCall = (fn, kindOf = () => 'transient') => {
  try { return fn(); } catch (err) { throw new HostError(err, kindOf(err)); }
};

export function githubHost({
  repo, remote = `https://github.com/${repo}.git`, mirror = mirrorDir(os.homedir(), repo), gh = 'gh', env = process.env,
}) {
  const gitEnv = safeGitEnv(env);
  const git = (args) => runGit(args, { env: gitEnv }).trim();
  const checkMirror = () => {
    const why = mirrorProblem(mirror);
    if (why) throw new MirrorRefusal(mirror, why);
  };
  const inMirror = (args) => { checkMirror(); return git(['--git-dir', mirror, ...args]); };
  // The credential is given here and only here: runGit reads no global or system config, and the mirror's is
  // checked first.
  const netGit = (args, kindOf) => {
    checkMirror();
    return hostCall(() => git([...CREDENTIALS, '--git-dir', mirror, ...args]), kindOf);
  };
  const run = (args, input) => hostCall(() =>
    execFileSync(gh, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }));
  const json = (args) => JSON.parse(run(args));

  const sameRepo = (a, b) => {
    if (a === b) return true;
    const x = githubRepoOf(a);
    const y = githubRepoOf(b);
    if (x && y) return x.toLowerCase() === y.toLowerCase();
    return !x && !y && existsSync(a) && existsSync(b) && realOrSelf(a) === realOrSelf(b);
  };
  const absolute = (dir) => {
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
  const fetchInto = (dir, refspecs = [ORIGIN_REFS]) => {
    const prune = refspecs.length === 1 && refspecs[0] === ORIGIN_REFS ? ['--prune'] : [];
    // upload-pack runs in the mirror, under its config.
    checkMirror();
    git(['-C', absolute(dir), 'fetch', '-q', '--no-tags', ...prune, '--upload-pack', UPLOAD_PACK, mirror, ...refspecs]);
  };
  // `dir`'s branch into the mirror, with upload-pack's hooks and config programs off in `dir`: returns its commit.
  const take = (dir, branch) => {
    ensureMirror();
    const ref = `${INCOMING}/${branch}`;
    inMirror(['fetch', '-q', '--no-tags', '--upload-pack', UPLOAD_PACK, absolute(dir), `+refs/heads/${branch}:${ref}`]);
    return inMirror(['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
  };
  // A commit already in the mirror, pushed to GitHub's branch as a fast-forward: never forced.
  const push = (sha, branch) => {
    netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`],
      (err) => (NOT_FAST_FORWARD.test(String(err?.stderr ?? '')) ? 'rejected' : 'transient'));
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
    pushBranch: (dir, branch) => push(take(dir, branch), branch),
    // The card sessions' clone, made from the mirror (fetched first) on <main>, its origin GitHub's url so cards
    // see origin/<branch>. Made beside `dir` and moved in, so a failure leaves nothing half made.
    ensureClone(dir, main) {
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
    createBranch: (from, branch) => {
      ensureMirror();
      const sha = netGit(['ls-remote', remote, `refs/heads/${from}`]).split(/\s/)[0];
      if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`${remote} has no branch ${from}`);
      netGit(['fetch', '-q', '--no-tags', remote, sha]);
      netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`]);
    },
    findPr(head) {
      const [pr] = json(['pr', 'list', '--repo', repo, '--head', head, '--state', 'all',
        '--json', 'number,url,state', '--limit', '1']);
      return pr ? { number: pr.number, url: pr.url, state: pr.state } : null;
    },
    openPr({ head, base, title, body }) {
      const url = run(['pr', 'create', '--repo', repo, '--head', head, '--base', base, '--title', title,
        '--body-file', '-'], body).trim().split('\n').pop();
      const number = Number(url.match(/\/pull\/(\d+)/)?.[1]);
      if (!number) throw new Error(`gh pr create printed no pull request url: ${url}`);
      return { number, url };
    },
    prState(number) {
      const { state } = json(['pr', 'view', String(number), '--repo', repo, '--json', 'state']);
      const mapped = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }[state];
      if (!mapped) throw new Error(`unknown pull request state ${state}`);
      return mapped;
    },
    // CI on the PR's head commit, from the Actions runs (Actions: read) and commit statuses (Commit statuses: read):
    // a fine-grained token can't be given the Checks permission `gh pr checks` needs.
    checks(number) {
      const sha = run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.head.sha']).trim();
      if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`pull request ${number} has no head commit`);
      const { workflow_runs: runs = [] } = json(['api', `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`]);
      const { statuses = [] } = json(['api', `repos/${repo}/commits/${sha}/status`]);
      return ciOutcome([...newestRuns(runs).map(runBucket), ...statuses.map((s) => STATUS_BUCKET[s.state])]);
    },
    // The newest failed run on the branch, on the PR's head commit when `headSha` is given: with several workflows
    // the newest run is often one that passed.
    failedLog(branch, headSha) {
      const runs = json(['run', 'list', '--repo', repo, '--branch', branch,
        '--json', 'databaseId,conclusion,headSha', '--limit', String(RUNS_SEARCHED)]);
      const failed = runs.filter((r) => r.conclusion === 'failure');
      const found = (headSha && failed.find((r) => r.headSha === headSha)) || failed[0];
      if (!found) return `(no failed run log found on ${branch} in its last ${RUNS_SEARCHED} runs)`;
      const log = run(['run', 'view', String(found.databaseId), '--repo', repo, '--log-failed']);
      return log.split('\n').slice(-LOG_LINES).join('\n');
    },
  };
}
