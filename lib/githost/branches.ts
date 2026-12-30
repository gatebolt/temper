import path from 'node:path';
import { UPLOAD_PACK } from '../safe-git.ts';
import { HostError, pushFailureKind, type HostErrorKind } from './host-error.ts';
import type { MirrorGit } from './mirror.ts';

// GitHub's branches as the mirror last fetched them, and as a clone or scratch clone sees them.
const GITHUB_REFS = '+refs/heads/*:refs/remotes/origin/*';
const ORIGIN_REFS = '+refs/remotes/origin/*:refs/remotes/origin/*';
// Where a branch taken from a clone waits in the mirror for its push.
const INCOMING = 'refs/temper/incoming';
const PULL_HEADS = 'refs/temper/pulls';

const absolute = (dir: string) => {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error(`${dir} is not an absolute path`);
  return dir;
};

const newBranchFailureKind = (err: unknown): HostErrorKind => (
  pushFailureKind(err) === 'declined' ? 'declined' : 'transient');

export function branchesOn(
  { git, inMirror, netGit, ensureMirror, checkMirror }: MirrorGit,
  { remote, mirror }: { remote: string; mirror: string },
) {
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

  // GitHub's own `from` branch, pushed as `branch`: no ref a card could write is read.
  const createBranch = (from: string, branch: string) => {
    ensureMirror();
    const sha = netGit(['ls-remote', remote, `refs/heads/${from}`]).split(/\s/)[0];
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`${remote} has no branch ${from}`);
    netGit(['fetch', '-q', '--no-tags', remote, sha]);
    netGit(['push', '-q', '--no-verify', remote, `${sha}:refs/heads/${branch}`], newBranchFailureKind);
  };

  return {
    fetch,
    fetchInto,
    take,
    push,
    pushBranch: (dir: string, branch: string) => push(take(dir, branch), branch),
    hasEveryCommit,
    createBranch,
  };
}
