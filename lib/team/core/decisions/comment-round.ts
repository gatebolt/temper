import { COMMENTS, commentAnswersIn } from '../roles/comment-answers.ts';
import type { Recorded } from '../ticket/read-progress.ts';
import type { PrComment, RequestedChange } from '../types.ts';
import { routeIn, routeStartedAt } from './built-as.ts';
import type { CardEvent, PlacedRound } from './history.ts';

type Events = readonly CardEvent[];
export type CommentReader = 'tech-lead' | 'tech-writer';
type CommentSet = { at: number; comments: readonly PrComment[]; report: PlacedRound | null };
// `at` is the place of the Tech lead's report that asks for them.
export type PlacedChanges = { at: number; changes: [RequestedChange, ...RequestedChange[]] };

export function commentReaderIn(events: Events): CommentReader {
  return routeIn(events) === 'docs-only' ? 'tech-writer' : 'tech-lead';
}

// Null when their reader has answered them, or when there are none.
export function commentsToRead(events: Events): readonly PrComment[] | null {
  const set = newestSet(events);
  return set !== null && set.report === null ? set.comments : null;
}

// By their ids, from what PROGRESS says. One that was only given to the team is not among them.
export function answeredByTeam(events: readonly Recorded[]): string[] {
  const reader = commentReaderIn(events.filter((event) => event.kind === 'built-as'));
  const lastRead = events.findLastIndex((event) => event.kind === 'round' && event.name.role === reader);
  return events.slice(0, lastRead + 1).flatMap((event) => (event.kind === 'commented' ? event.comments : []));
}

export function changesToMake(events: Events): PlacedChanges | null {
  const set = newestSet(events);
  if (set === null || set.report === null || set.report.round.handoff.role !== 'tech-lead') return null;
  // Comments from before the whole team started are part of its plan.
  if (set.at < routeStartedAt(events)) return null;
  const { at, round } = set.report;
  const [first, ...others] = commentAnswersIn(round.handoff)
    .filter(({ kind }) => kind === 'change')
    .map(({ n, words }) => requestedChange(set.comments[n - 1], { n, decided: words }));
  return first === undefined ? null : { at, changes: [first, ...others] };
}

export function openComments(events: Events): readonly PrComment[] | null {
  const set = newestSet(events);
  if (set === null || events.findLastIndex(({ kind }) => kind === 'ready-to-merge') > set.at) return null;
  return set.comments;
}

export function requestedChange(
  { author, text, place }: PrComment,
  { n, decided }: Pick<RequestedChange, 'n' | 'decided'>,
): RequestedChange {
  return { n, author, text, place, decided };
}

// What the last report on comments called unclear, then the comments since that report. The set stays the same once they
// are answered. A report that answers none, as the user is asked first, leaves it open.
function newestSet(events: Events): CommentSet | null {
  const at = events.findLastIndex(({ kind }) => kind === 'commented');
  if (at === -1) return null;
  const reports = events.flatMap((event, index) => (answersComments(event) ? [{ at: index, round: event }] : []));
  const lastReport = reports.findLast((report) => report.at < at) ?? null;
  const since = events
    .slice((lastReport?.at ?? -1) + 1, at + 1)
    .flatMap((event) => (event.kind === 'commented' ? event.comments : []));
  const comments = [...(lastReport === null ? [] : unclearIn(lastReport, events)), ...since];
  return { at, comments, report: reports.find((report) => report.at > at) ?? null };
}

function answersComments(event: CardEvent): event is Extract<CardEvent, { kind: 'round' }> {
  return event.kind === 'round' && event.handoff.fields[COMMENTS.key] !== undefined;
}

function unclearIn({ at, round }: PlacedRound, events: Events): PrComment[] {
  const answered = newestSet(events.slice(0, at))?.comments ?? [];
  const unclear = commentAnswersIn(round.handoff).filter(({ kind }) => kind === 'unclear');
  return answered.filter((_, index) => unclear.some(({ n }) => n === index + 1));
}
