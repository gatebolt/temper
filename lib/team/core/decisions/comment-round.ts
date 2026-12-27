import { COMMENTS, commentAnswersIn } from '../roles/comment-answers.ts';
import type { PrComment, RequestedChange } from '../types.ts';
import { roundsOf, type CardEvent, type PlacedRound } from './history.ts';

type Events = readonly CardEvent[];
type CommentSet = { at: number; comments: readonly PrComment[]; report: PlacedRound | null };
// `at` is the place of the Tech lead's report that asks for them.
export type PlacedChanges = { at: number; changes: [RequestedChange, ...RequestedChange[]] };

// Null when the Tech lead has answered them, or when there are none.
export function commentsToRead(events: Events): readonly PrComment[] | null {
  const set = newestSet(events);
  return set !== null && set.report === null ? set.comments : null;
}

export function changesToMake(events: Events): PlacedChanges | null {
  const set = newestSet(events);
  if (set === null || set.report === null) return null;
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

// What the Tech lead's last report on comments called unclear, then the comments since that report. The set stays the
// same once they are answered.
function newestSet(events: Events): CommentSet | null {
  const at = events.findLastIndex(({ kind }) => kind === 'commented');
  if (at === -1) return null;
  const reports = roundsOf(events, 'tech-lead', 'card').filter(
    ({ round }) => round.handoff.fields[COMMENTS.key] !== undefined,
  );
  const lastReport = reports.findLast((report) => report.at < at) ?? null;
  const since = events
    .slice((lastReport?.at ?? -1) + 1, at + 1)
    .flatMap((event) => (event.kind === 'commented' ? event.comments : []));
  const comments = [...(lastReport === null ? [] : unclearIn(lastReport, events)), ...since];
  return { at, comments, report: reports.find((report) => report.at > at) ?? null };
}

function unclearIn({ at, round }: PlacedRound, events: Events): PrComment[] {
  const answered = newestSet(events.slice(0, at))?.comments ?? [];
  const unclear = commentAnswersIn(round.handoff).filter(({ kind }) => kind === 'unclear');
  return answered.filter((_, index) => unclear.some(({ n }) => n === index + 1));
}
