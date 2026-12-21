// What is wrong, from what the watcher last wrote to status.json and the time. Pure: the clock and the file are the
// caller's.
import { MINUTE_MS } from '../time-cost.ts';

export type Issue = { kind: 'watcher-frozen' | 'quiet-session'; since: string; ticket?: string };

// The status.json fields the watchdog reads: the last poll, and the role session running, if any.
export type JudgedStatus = {
  lastPollAt: string | null;
  session: { ticket: string; lastActivityAt: string } | null;
};

const minutesSince = (iso: string, now: number) => (now - Date.parse(iso)) / MINUTE_MS;

// The watcher is frozen when its last poll is older than `frozenMinutes`; a session is quiet from `quietMinutes` on.
// No status, no poll yet, or a time that can't be read says nothing.
export function judge({
  status,
  now,
  quietMinutes,
  frozenMinutes,
  startedAt,
}: {
  status: JudgedStatus | null;
  now: number;
  quietMinutes: number;
  frozenMinutes: number;
  // When the watchdog started. A poll from before that is the last run's, which the watcher has not yet had the chance to
  // replace: it is not judged until `frozenMinutes` after the start.
  startedAt?: number;
}): Issue[] {
  const issues: Issue[] = [];
  if (!status) return issues;
  const { lastPollAt, session } = status;
  const isStale = startedAt !== undefined && Date.parse(lastPollAt ?? '') < startedAt;
  const isGrace = isStale && minutesSince(new Date(startedAt).toISOString(), now) <= frozenMinutes;
  if (lastPollAt && !isGrace && minutesSince(lastPollAt, now) > frozenMinutes) {
    issues.push({ kind: 'watcher-frozen', since: lastPollAt });
  }
  if (session && minutesSince(session.lastActivityAt, now) >= quietMinutes) {
    issues.push({ kind: 'quiet-session', since: session.lastActivityAt, ticket: session.ticket });
  }
  return issues;
}

// One quiet episode of one session, or one stretch of a frozen watcher: a new `since` is a new episode.
export const issueKey = (issue: Issue) => [issue.kind, issue.ticket ?? '', issue.since].join('|');

// The issues whose flag has not been raised yet, given the keys already raised.
export const newIssues = (issues: Issue[], raised: string[]): Issue[] =>
  issues.filter((issue) => !raised.includes(issueKey(issue)));
