import type { Card } from '../board.ts';
import { prTitle } from '../conventional.ts';
import { redact } from '../events.ts';
import { DraftsUnavailable, HostError, MirrorRefusal } from '../githost/github.ts';
import type { PrRecord, PrStore } from '../prs.ts';
import { withJsonForms } from '../transcripts.ts';
import type { Ctx } from '../watch/types.ts';
import type { CardWorktree } from './card-worktree.ts';
import { isAheadOfMain } from './mirror-git.ts';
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
export type Backup = { run(): BackupResult };

type PullRequest = { number: number; url: string };

// Runs while a role is at work, so it reads the card's branch from the clone and never touches the worktree.
export function backup(ctx: Ctx, card: Card, { branch }: CardWorktree, prs: PrStore, secrets: () => string[]): Backup {
  const { host } = ctx;
  const pullRequest = cardPullRequest(ctx, card, branch, prs);
  let pushed: string | null = null;
  let prUrl = pullRequest.tracked()?.url ?? null;
  let isPushed = false;
  let isPrSettled = false;

  function pushNewCommits(): void {
    isPushed = false;
    const newest = host.take(ctx.clone, branch);
    if (newest !== pushed && isAheadOfMain(ctx, newest)) {
      host.push(newest, branch);
      pushed = newest;
    }
    isPushed = true;
  }

  function failed(err: unknown): BackupResult {
    if (!(err instanceof HostError || err instanceof MirrorRefusal)) throw err;
    const reason = redact(err.message, withJsonForms(secrets()));
    const isWaiting = err instanceof HostError && err.kind === 'transient';
    const othersPushed = err instanceof HostError && err.kind === 'rejected';
    return { prUrl, isPushed, waiting: isWaiting ? reason : null, refused: isWaiting ? null : reason, othersPushed };
  }

  return {
    run() {
      refuseUnsafeClone(ctx);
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
  };
}

function cardPullRequest({ host, main, projectId }: Ctx, card: Card, branch: string, prs: PrStore) {
  function tracked(): PrRecord | null {
    const record = prs.get(card.id);
    return record?.branch === branch ? record : null;
  }

  function openDraft(): PullRequest | null {
    try {
      return host.openPr({ head: branch, base: main, title: prTitle(card), body: draftBody(card), draft: true });
    } catch (err) {
      if (err instanceof DraftsUnavailable) return null;
      throw err;
    }
  }

  function findOrOpen(): PullRequest | null {
    const found = host.findPr(branch);
    if (found && found.state !== 'OPEN') return null;
    return found ?? openDraft();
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
        kind: 'ticket',
        phase: 'building',
        failure: undefined,
      });
    },
  };
}

const draftBody = ({ ticket }: Card) =>
  `temper's work on ${ticket}, which may not be finished: the card says how far it is. ` +
  'temper marks this draft ready once its own checks have passed.';
