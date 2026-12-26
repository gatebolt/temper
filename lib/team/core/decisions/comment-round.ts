import { COMMENTS } from '../roles/comment-answers.ts';
import type { PrComment, RequestedChange } from '../types.ts';
import { roundsOf, type CardEvent, type PlacedRound } from './history.ts';

type Events = readonly CardEvent[];
type CommentSet = { at: number; comments: readonly PrComment[]; report: PlacedRound | null };

// Null when the Tech lead has answered them, or when there are none.
export function commentsToRead(events: Events): readonly PrComment[] | null {
  const set = newestSet(events);
  return set !== null && set.report === null ? set.comments : null;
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

// The comments since the Tech lead's last report on comments. The set stays the same once they are answered.
function newestSet(events: Events): CommentSet | null {
  const at = events.findLastIndex(({ kind }) => kind === 'commented');
  if (at === -1) return null;
  const reports = roundsOf(events, 'tech-lead', 'card').filter(
    ({ round }) => round.handoff.fields[COMMENTS.key] !== undefined,
  );
  const answeredBefore = reports.findLast((report) => report.at < at)?.at ?? -1;
  const comments = events
    .slice(answeredBefore + 1, at + 1)
    .flatMap((event) => (event.kind === 'commented' ? event.comments : []));
  return { at, comments, report: reports.find((report) => report.at > at) ?? null };
}
