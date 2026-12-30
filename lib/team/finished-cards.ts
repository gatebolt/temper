import type { Card } from '../board.ts';
import type { Ctx, CycleOptions, Options } from '../watch/types.ts';
import { continueStory } from './card-ticket.ts';
import type { CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import { commentsToRead } from './core/decisions/comment-round.ts';
import type { CardEvent, PieceBack, Progress, WorkForTeam } from './core/decisions/history.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { readyToMerge } from './core/ticket/pull-request-story.ts';
import { turnInWords } from './core/ticket/story-changes.ts';
import type { CardStory } from './core/ticket/story.ts';
import type { PrComment } from './core/types.ts';
import { placeOnCard } from './progress-on-card.ts';

// A card that its build handed to landing. The watcher holds it in memory until its pull request is merged or closed,
// and reads it back from the card and its branch when it has work after a restart. `isToFix` is on from when something
// breaks it, or people comment on it, until the team starts.
export type FinishedCard = {
  onTeam: CardOnTeam;
  names: CardNames;
  worktree: CardWorktree;
  progress: Progress;
  isToFix: boolean;
  // Tells the commits of others from those of the team.
  tipAtHandOver: { commit: string };
  wasOnGithub: boolean;
  isInstalled: boolean;
  installCommand: string | null;
};

type AtHandOver = Pick<FinishedCard, 'names' | 'progress' | 'tipAtHandOver'>;

type Kind = { kind: string };
type BackIn<Event extends Kind> = Extract<Event, Pick<PieceBack, 'kind'>> & Pick<PieceBack, 'to'>;
type WorkIn<Event extends Kind> = Extract<Event, { kind: 'landing-failed' | 'commented' }> | BackIn<Event>;

const isPieceBack = <Event extends Kind>(event: Event | undefined): event is BackIn<Event> =>
  event?.kind === 'piece-moved' && 'to' in event && event.to === 'back';

export const isWork = <Event extends Kind>(event: Event | undefined): event is WorkIn<Event> =>
  event?.kind === 'landing-failed' || event?.kind === 'commented' || isPieceBack(event);

const STARTS_ON: Record<WorkForTeam['kind'], 'fix' | 'change' | 'card'> = {
  'landing-failed': 'fix',
  commented: 'change',
  'piece-moved': 'card',
};

export function placeOfFinished(
  o: Options,
  { ticket }: Pick<Card, 'ticket'>,
  { names, progress, tipAtHandOver }: AtHandOver,
): Pick<CardStory, 'progress' | 'pieces'> {
  const isReady = progress.events.at(-1)?.kind === 'ready-to-merge';
  const next = isReady ? readyToMerge().next : turnInWords(nextStep(progress));
  const now = { kind: 'done', tip: tipAtHandOver.commit } as const;
  return placeOnCard({ o, card: { ticket }, branch: names.branch }, { progress, now, next });
}

// So that a restart loses nothing of it.
export async function keepPlaceOfFinished(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  finished: FinishedCard,
): Promise<void> {
  await continueStory(o, ctx.board, card, placeOfFinished(o, card, finished));
}

// The most in one round, so that GitHub takes the replies.
export const MOST_COMMENTS = 100;

export function roomForComments(events: readonly CardEvent[]): number {
  return Math.max(0, MOST_COMMENTS - takenSinceRound(events).length);
}

// The comments that no role has had to do with yet.
export function takenSinceRound(events: readonly CardEvent[]): PrComment[] {
  const lastRound = events.findLastIndex(({ kind }) => kind === 'round');
  return events.slice(lastRound + 1).flatMap((event) => (event.kind === 'commented' ? event.comments : []));
}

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
  if (work.kind === 'piece-moved') return isWaitingBack(events, work.ticket) ? events : [...events, work];
  // A last event that is a failure was never worked on, so a newer failure takes its place and does not count twice.
  const workedOn = events.at(-1)?.kind === 'landing-failed' ? events.slice(0, -1) : events;
  return [...workedOn, work];
}

function isWaitingBack(events: readonly CardEvent[], ticket: string): boolean {
  const last = events.at(-1);
  return isPieceBack(last) && last.ticket === ticket;
}

export function notTaken(events: readonly CardEvent[], comments: readonly PrComment[]): PrComment[] {
  const taken = takenComments(events);
  return comments.filter(({ id }) => !taken.includes(id));
}

function withNewComments(events: readonly CardEvent[], comments: readonly PrComment[]): readonly CardEvent[] {
  const [first, ...others] = notTaken(events, comments);
  return first === undefined ? events : [...events, { kind: 'commented', comments: [first, ...others] }];
}

export function workToGoOn({ isToFix, progress }: FinishedCard): WorkForTeam | null {
  return isToFix ? workAtEnd(progress.events) : null;
}

// What the team starts on when it takes the card again, as the card and the pull request name it.
export function whatStarts(finished: FinishedCard): 'fix' | 'change' | 'card' {
  if (!finished.isToFix) return 'card';
  const work = workToGoOn(finished);
  return work === null ? 'fix' : STARTS_ON[work.kind];
}

// Null when the last thing that happened on the card is no work. The Architect's look at a lost place comes before the
// work, but stands after it.
export function workAtEnd<Event extends Kind>(events: readonly Event[]): WorkIn<Event> | null {
  const isLooking = events.at(-1)?.kind === 'place-unclear';
  const last = isLooking
    ? events.findLast(({ kind }) => kind !== 'place-unclear' && kind !== 'stopped')
    : events.at(-1);
  return isWork(last) ? last : null;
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
