import type { Card } from '../board.ts';
import { prTitle } from '../conventional.ts';
import { redact } from '../events.ts';
import { DraftsUnavailable, HostError } from '../githost/host-error.ts';
import { MirrorRefusal } from '../githost/mirror.ts';
import type { PrRecord, PrStore } from '../prs.ts';
import { withJsonForms } from '../transcripts.ts';
import type { CardWorktree } from './card-types.ts';
import { branchesOnGithub, branchIsGone, isAheadOfBase, standingOnGithub } from './mirror-git.ts';
import { kindOfPr, type OnBase } from './on-base.ts';
import { refuseUnsafeClone } from './worktree-safety.ts';

// `isPushed`: every commit is on GitHub, even when the pull request is not there yet.
// `othersPushed`: refused, as GitHub's branch has commits that temper lacks.
export type BackupResult = {
  prUrl: string | null;
  isPushed: boolean;
  waiting: string | null;
  refused: string | null;
  othersPushed: boolean;
};
// `wasOnGithub`: the branch was there at some time, so when it is gone, somebody deleted it.
export type Backup = { run(): BackupResult; wasOnGithub(): boolean };

class BranchDeleted extends Error {}

type PullRequest = { number: number; url: string };

// Runs while a role is at work, so it reads the card's branch from the clone and never touches the worktree.
export function backup(
  on: OnBase,
  card: Card,
  worktree: CardWorktree,
  prs: PrStore,
  secrets: () => string[],
  wasThereBefore = false,
): Backup {
  const { host } = on;
  const { branch } = worktree;
  const pullRequest = cardPullRequest(on, card, branch, prs);
  let pushed: string | null = null;
  let prUrl = pullRequest.tracked()?.url ?? null;
  let isPushed = false;
  let isPrSettled = false;

  const wasOnGithub = () => wasThereBefore || pushed !== null || pullRequest.tracked() !== null;

  // A branch that is gone may have been merged, or given up by the user.
  function refuseToMakeItAgain(): void {
    if (!wasOnGithub()) return;
    host.fetch();
    if (!branchesOnGithub(on).includes(branch)) throw new BranchDeleted(branchIsGone(branch));
  }

  function pushNewCommits(): void {
    isPushed = false;
    const newest = host.take(on.clone, branch);
    if (newest !== pushed && isAheadOfBase(on, newest)) {
      if (standingOnGithub(on, newest, branch) !== 'there') {
        refuseToMakeItAgain();
        host.push(newest, branch);
      }
      pushed = newest;
    }
    isPushed = true;
  }

  function failed(err: unknown): BackupResult {
    if (!(err instanceof HostError || err instanceof MirrorRefusal || err instanceof BranchDeleted)) throw err;
    const reason = redact(err.message, withJsonForms(secrets()));
    const isWaiting = err instanceof HostError && err.kind === 'transient';
    const othersPushed = err instanceof HostError && err.kind === 'rejected';
    return { prUrl, isPushed, waiting: isWaiting ? reason : null, refused: isWaiting ? null : reason, othersPushed };
  }

  return {
    run() {
      refuseUnsafeClone(on);
      try {
        pushNewCommits();
        if (pushed && !isPrSettled) {
          prUrl = pullRequest.track()?.url ?? null;
          isPrSettled = true;
        }
      } catch (err) {
        return failed(err);
      }
      return { prUrl, isPushed, waiting: null, refused: null, othersPushed: false };
    },
    wasOnGithub,
  };
}

// For a build that has changed nothing yet: it only says what GitHub lacks.
export function comparison(on: OnBase, card: Card, worktree: CardWorktree, prs: PrStore, wasOnGithub: boolean): Backup {
  const { host, clone } = on;
  const { branch } = worktree;
  return {
    run() {
      refuseUnsafeClone(on);
      const pr = cardPullRequest(on, card, branch, prs).tracked();
      const newest = host.take(clone, branch);
      const standing = standingOnGithub(on, newest, branch);
      // GitHub keeps the commits of a pull request whose branch was deleted.
      const isKept = standing === 'no-branch' && pr !== null && host.hasEveryCommit(clone, branch, pr.number);
      const isPushed = standing === 'there' || isKept || !isAheadOfBase(on, newest);
      const refused = isPushed ? null : 'temper pushes nothing before it goes on with the card';
      return { prUrl: pr?.url ?? null, isPushed, waiting: null, refused, othersPushed: standing === 'apart' };
    },
    wasOnGithub: () => wasOnGithub,
  };
}

function cardPullRequest(on: OnBase, card: Card, branch: string, prs: PrStore) {
  const { host, base, projectId } = on;
  // The number of the pull request that the branch had before this build opened one. undefined: not looked yet.
  let older: number | null | undefined;

  function tracked(): PrRecord | null {
    const record = prs.get(card.id);
    return record?.branch === branch ? record : null;
  }

  function openDraft(): PullRequest | null {
    try {
      return host.openPr({ head: branch, base, title: prTitle(card), body: draftBody(card), draft: true });
    } catch (err) {
      if (err instanceof DraftsUnavailable) return null;
      throw err;
    }
  }

  function findOrOpen(): PullRequest | null {
    const found = host.findPr(branch);
    if (found?.state === 'OPEN') return found;
    const number = found?.number ?? null;
    if (older === undefined) older = number;
    // The user ended this build's own. An older one is another build's, on a branch of the same name.
    const wasOpenedByThisBuild = number !== null && number !== older;
    return wasOpenedByThisBuild ? null : openDraft();
  }

  return {
    tracked,
    track(): PrRecord | null {
      const pr = tracked() ?? findOrOpen();
      if (!pr) return null;
      return prs.track({
        cardId: card.id,
        projectId,
        repo: host.repo,
        number: pr.number,
        url: pr.url,
        branch,
        phase: 'building',
        failure: undefined,
        ...kindOfPr(on),
      });
    },
  };
}

const draftBody = ({ ticket }: Card) =>
  `temper's work on ${ticket}, which may not be finished: the card says how far it is. ` +
  'temper marks this draft ready once its own checks have passed.';
