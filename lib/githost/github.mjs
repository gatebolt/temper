// The only code that calls gh or pushes to a remote.
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { githubRepoOf } from '../board.mjs';
import { runGit, safeGitEnv } from '../safe-git.mjs';

const CREDENTIALS = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
const LOG_LINES = 200;
const RUNS_SEARCHED = 20;

const realOrSelf = (p) => { try { return realpathSync(p); } catch { return p; } };

// A gh call or a git network command (clone, fetch, push) that failed. Most are GitHub or the network having a bad
// moment, so a land waits and tries again; kind 'rejected' is a push GitHub refused as not a fast-forward, which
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

export function githubHost({ repo, remote = `https://github.com/${repo}.git`, gh = 'gh', env = process.env }) {
  const gitEnv = { ...safeGitEnv(env), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (args) => runGit([...CREDENTIALS, ...args], { env: gitEnv }).trim();
  const netGit = (args, kindOf) => hostCall(() => git(args), kindOf);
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

  return {
    repo,
    remote,
    defaultBranch: () => run(['repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name']).trim(),
    ensureClone(dir) {
      if (!existsSync(dir)) { netGit(['clone', '-q', remote, dir]); return; }
      const have = git(['-C', dir, 'config', '--get', 'remote.origin.url']);
      if (!sameRepo(have, remote)) throw new Error(`${dir} is a clone of ${have}, not ${remote}`);
    },
    fetch: (dir) => { netGit(['-C', dir, 'fetch', '-q', '--prune', 'origin']); },
    pushBranch: (dir, branch) => {
      netGit(['-C', dir, 'push', '--no-verify', 'origin', `refs/heads/${branch}:refs/heads/${branch}`],
        (err) => (NOT_FAST_FORWARD.test(String(err?.stderr ?? '')) ? 'rejected' : 'transient'));
    },
    // Pushes the commit GitHub's own `from` branch is on: no ref in the clone, which a card can write, is read.
    createBranch: (dir, from, branch) => {
      const sha = netGit(['-C', dir, 'ls-remote', remote, `refs/heads/${from}`]).split(/\s/)[0];
      if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`${remote} has no branch ${from}`);
      netGit(['-C', dir, 'fetch', '-q', remote, sha]);
      netGit(['-C', dir, 'push', '--no-verify', remote, `${sha}:refs/heads/${branch}`]);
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
