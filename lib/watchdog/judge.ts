// What is wrong, from what the watcher last wrote to status.json and the time. Pure: the clock and the file are the
// caller's.
const MINUTE_MS = 60_000;

export type Issue = { kind: 'watcher-frozen' | 'quiet-session'; since: string; ticket?: string };

export type JudgedStatus = {
  lastPollAt: string | null;
  roleSession: { ticket: string; lastActivityAt: string } | null;
};

const minutesSince = (iso: string, now: number) => (now - Date.parse(iso)) / MINUTE_MS;

// The watcher is frozen when its last poll is older than `frozenMinutes`; a session is quiet from `quietMinutes` on.
// No status, no poll yet, or a time that can't be read says nothing.
export function judge({
  status,
  now,
  quietMinutes,
  frozenMinutes,
}: {
  status: JudgedStatus | null;
  now: number;
  quietMinutes: number;
  frozenMinutes: number;
}): Issue[] {
  const issues: Issue[] = [];
  if (!status) return issues;
  const { lastPollAt, roleSession } = status;
  if (lastPollAt && minutesSince(lastPollAt, now) > frozenMinutes) {
    issues.push({ kind: 'watcher-frozen', since: lastPollAt });
  }
  if (roleSession && minutesSince(roleSession.lastActivityAt, now) >= quietMinutes) {
    issues.push({ kind: 'quiet-session', since: roleSession.lastActivityAt, ticket: roleSession.ticket });
  }
  return issues;
}

// One quiet episode of one session, or one stretch of a frozen watcher: a new `since` is a new episode.
export const issueKey = (issue: Issue) => [issue.kind, issue.ticket ?? '', issue.since].join('|');

// The issues whose flag has not been raised yet, given the keys already raised.
export const newIssues = (issues: Issue[], raised: string[]): Issue[] =>
  issues.filter((issue) => !raised.includes(issueKey(issue)));
