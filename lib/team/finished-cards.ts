import type { BranchTip, CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import { commentsToRead } from './core/decisions/comment-round.ts';
import type { CardEvent, Progress, WorkForTeam } from './core/decisions/history.ts';
import type { PrComment } from './core/types.ts';

// A card that its build handed to landing. The watcher holds it in memory only, until its pull request is merged or
// closed. `isToFix` is on from when something breaks it, or people comment on it, until the team starts.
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

export function markToGoOn(finished: FinishedCard, work: WorkForTeam): void {
  const { plan, events } = finished.progress;
  finished.progress = { plan, events: withWork(events, work) };
  finished.isToFix = true;
}

function withWork(events: readonly CardEvent[], work: WorkForTeam): readonly CardEvent[] {
  if (work.kind === 'commented') return withNewComments(events, work.comments);
  // A last event that is a failure was never worked on, so a newer failure takes its place and does not count twice.
  const workedOn = events.at(-1)?.kind === 'landing-failed' ? events.slice(0, -1) : events;
  return [...workedOn, work];
}

// Those that are in the events already still wait for the Tech lead.
function withNewComments(events: readonly CardEvent[], comments: readonly PrComment[]): readonly CardEvent[] {
  const taken = takenComments(events);
  const [first, ...others] = comments.filter(({ id }) => !taken.includes(id));
  return first === undefined ? events : [...events, { kind: 'commented', comments: [first, ...others] }];
}

export function workToGoOn({ isToFix, progress }: FinishedCard): WorkForTeam | null {
  const last = progress.events.at(-1);
  return isToFix && (last?.kind === 'landing-failed' || last?.kind === 'commented') ? last : null;
}

export function takenComments(events: readonly CardEvent[]): string[] {
  return events.flatMap((event) => (event.kind === 'commented' ? event.comments.map(({ id }) => id) : []));
}

export function dropFix(finishedCards: Map<string, FinishedCard>, cardId: string): void {
  const finished = finishedCards.get(cardId);
  if (finished !== undefined) finished.isToFix = false;
}

export function markReadyToMerge(finished: FinishedCard): void {
  const { plan, events } = finished.progress;
  finished.isToFix = false;
  if (events.at(-1)?.kind === 'ready-to-merge' || commentsToRead(events) !== null) return;
  finished.progress = { plan, events: [...events, { kind: 'ready-to-merge' }] };
}
