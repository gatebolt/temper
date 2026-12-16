// The only code that calls gh or pushes to a remote. Its git runs in the watcher's own bare mirror of the repo
// (lib/paths.mjs mirrorDir), which card sessions can't write, and names GitHub by its url, never by a remote a
// config names: a card session's clone is only ever fetched from with its config's programs turned off, or
// fetched into from the mirror, never handed the credential.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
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
const RUNS_SEARCHED = 20;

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

const hostCall = (fn, kindOf = () => 'transient') => {
  try { return fn(); } catch (err) { throw new HostError(err, kindOf(err)); }
};

export function githubHost({
  repo, remote = `https://github.com/${repo}.git`, mirror = mirrorDir(os.homedir(), repo), gh = 'gh', env = process.env,
}) {
  const gitEnv = safeGitEnv(env);
  const git = (args) => runGit(args, { env: gitEnv }).trim();
  const inMirror = (args) => git(['--git-dir', mirror, ...args]);
  // The credential is given here and only here: runGit reads no global or system config.
  const netGit = (args, kindOf) => hostCall(() => git([...CREDENTIALS, '--git-dir', mirror, ...args]), kindOf);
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

  const ensureMirror = () => {
    if (existsSync(path.join(mirror, 'HEAD'))) return;
    mkdirSync(path.dirname(mirror), { recursive: true });
    git(['init', '-q', '--bare', mirror]);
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
    checks(number) {
      let list;
      try {
        list = json(['pr', 'checks', String(number), '--repo', repo, '--json', 'bucket']);
      } catch (err) {
        // gh signals pending (exit 8) and failed (exit 1) by exit code and still prints the JSON.
        try { list = JSON.parse(err.stdout); } catch { list = null; }
        if (!Array.isArray(list)) {
          if (/no checks reported/i.test(`${err.stdout}${err.stderr}`)) return 'none';
          throw err;
        }
      }
      const buckets = list.map((c) => c.bucket);
      if (buckets.some((b) => b === 'fail' || b === 'cancel')) return 'red';
      if (buckets.includes('pending')) return 'pending';
      return buckets.includes('pass') ? 'green' : 'none';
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
