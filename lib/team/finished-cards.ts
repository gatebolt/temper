import type { BranchTip } from './build.ts';
import type { CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import type { LandingFailure, Progress } from './core/decisions/history.ts';

// A card that its build handed to landing. The watcher holds it in memory only, until its pull request is merged or
// closed. `isToFix` is on from when something breaks it until its fix starts.
export type FinishedCard = {
  onTeam: CardOnTeam;
  names: CardNames;
  worktree: CardWorktree;
  progress: Progress;
  isToFix: boolean;
  // Tells the commits of others from those of the team.
  tipAtHandOver: BranchTip;
  wasOnGithub: boolean;
};

export function progressToGoOn({ isToFix, progress }: FinishedCard): Progress {
  if (isToFix) return progress;
  const { plan, events } = progress;
  return { plan, events: [...events, { kind: 'stopped', soFar: null }, { kind: 'retried' }] };
}

// A last event that is a failure was never worked on, so a newer failure takes its place and does not count twice.
export function markToFix(finished: FinishedCard, failure: LandingFailure): void {
  const { plan, events } = finished.progress;
  const workedOn = events.at(-1)?.kind === 'landing-failed' ? events.slice(0, -1) : events;
  finished.progress = { plan, events: [...workedOn, { kind: 'landing-failed', failure }] };
  finished.isToFix = true;
}

export function failureToFix({ isToFix, progress }: FinishedCard): LandingFailure | null {
  const last = progress.events.at(-1);
  return isToFix && last?.kind === 'landing-failed' ? last.failure : null;
}

export function dropFix(finishedCards: Map<string, FinishedCard>, cardId: string): void {
  const finished = finishedCards.get(cardId);
  if (finished !== undefined) finished.isToFix = false;
}

export function markReadyToMerge(finished: FinishedCard): void {
  const { plan, events } = finished.progress;
  finished.isToFix = false;
  if (events.at(-1)?.kind === 'ready-to-merge') return;
  finished.progress = { plan, events: [...events, { kind: 'ready-to-merge' }] };
}
