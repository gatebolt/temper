import type { Card } from '../board.ts';
import { prTitle } from '../conventional.ts';
import { redact } from '../events.ts';
import { DraftsUnavailable, HostError, MirrorRefusal, type GitHost } from '../githost/github.ts';
import type { PrStore } from '../prs.ts';
import { withJsonForms } from '../transcripts.ts';
import type { Ctx } from '../watch/types.ts';
import type { CardWorktree } from './card-worktree.ts';
import { isAheadOfMain } from './mirror-git.ts';
import { refuseUnsafeClone } from './worktree-safety.ts';

export type BackupResult = { prUrl: string | null; waiting: string | null; refused: string | null };
export type Backup = { run(): BackupResult };

// Runs while a role is at work, so it reads the card's branch from the clone and never touches the worktree.
export function backup(ctx: Ctx, card: Card, { branch }: CardWorktree, prs: PrStore, secrets: () => string[]): Backup {
  const { host } = ctx;
  let pushed: string | null = null;
  let prUrl: string | null = null;
  let isPrSettled = false;

  function pushNewCommits(): void {
    const newest = host.take(ctx.clone, branch);
    if (newest === pushed || !isAheadOfMain(ctx, newest)) return;
    host.push(newest, branch);
    pushed = newest;
  }

  function openDraft(): ReturnType<GitHost['openPr']> | null {
    try {
      return host.openPr({ head: branch, base: ctx.main, title: prTitle(card), body: draftBody(card), draft: true });
    } catch (err) {
      if (err instanceof DraftsUnavailable) return null;
      throw err;
    }
  }

  function trackPullRequest(): string | null {
    const tracked = prs.get(card.id);
    if (tracked?.branch === branch) return tracked.url;
    const found = host.findPr(branch);
    if (found && found.state !== 'OPEN') return null;
    const pr = found ?? openDraft();
    if (!pr) return null;
    prs.track({
      cardId: card.id,
      projectId: ctx.projectId,
      repo: host.repo,
      number: pr.number,
      url: pr.url,
      branch,
      kind: 'ticket',
      phase: 'building',
    });
    return pr.url;
  }

  function failed(err: unknown): BackupResult {
    if (!(err instanceof HostError || err instanceof MirrorRefusal)) throw err;
    const reason = redact(err.message, withJsonForms(secrets()));
    const isRefused = err instanceof HostError && err.kind !== 'transient';
    return isRefused ? { prUrl, waiting: null, refused: reason } : { prUrl, waiting: reason, refused: null };
  }

  return {
    run() {
      refuseUnsafeClone(ctx);
      try {
        pushNewCommits();
        if (pushed && !isPrSettled) {
          prUrl = trackPullRequest();
          isPrSettled = true;
        }
      } catch (err) {
        return failed(err);
      }
      return { prUrl, waiting: null, refused: null };
    },
  };
}

const draftBody = ({ ticket }: Card) =>
  `temper is still building ${ticket}. This stays a draft until temper marks it ready, once its checks have passed.`;
