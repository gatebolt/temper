import type { PrComment } from '../team/core/types.ts';
import type { GhCalls } from './gh.ts';

export type Conversation = {
  updatedAt(number: number): string;
  comments(number: number): PrComment[]; // oldest first; temper's own replies are among them
  post(number: number, text: string): void;
  // The pull requests into this branch, by number: when each was last updated.
  mergedInto(base: string): ReadonlyMap<number, string>;
};

type Author = { login: string; type: string } | null;
type Review = { id: number; user: Author; body: string | null; state: string; submitted_at: string };
type IssueComment = { id: number; user: Author; body: string; created_at: string };
type LineComment = IssueComment & {
  path: string; subject_type: 'line' | 'file'; line: number | null; original_line: number | null;
  pull_request_review_id: number | null;
};
type ClosedPullRequest = { number: number; merged_at: string | null; updated_at: string };
type Written = { user: Author; writtenAt: string; comment: Omit<PrComment, 'author'> };

const WRITE_ACCESS = ['admin', 'write'];
const NOT_FOUND = '(HTTP 404)';

const isSent = ({ state }: Review) => state !== 'PENDING';

const fromReview = ({ id, user, body, submitted_at: writtenAt }: Review): Written[] => (
  body?.trim() ? [{ user, writtenAt, comment: { id: `review-${id}`, text: body, place: null } }] : []);

const fromIssueComment = ({ id, user, body, created_at: writtenAt }: IssueComment): Written => (
  { user, writtenAt, comment: { id: `comment-${id}`, text: body, place: null } });

// GitHub says line 1 of a comment on a whole file, and no line of an outdated one.
const lineOf = ({ subject_type: subject, line, original_line: originalLine }: LineComment) => (
  subject === 'file' ? null : line ?? originalLine);

const fromLineComment = (said: LineComment): Written => (
  { user: said.user, writtenAt: said.created_at,
    comment: { id: `line-${said.id}`, text: said.body, place: { file: said.path, line: lineOf(said) } } });

const isNotFound = (err: unknown) => String((err as { stderr?: unknown } | undefined)?.stderr ?? '').includes(NOT_FOUND);

export function conversationOn(repo: string, gh: GhCalls): Conversation {
  const everyOne = <T>(route: string) => gh.everyPage<T[]>(`repos/${repo}/${route}?per_page=100`).flatMap((page) => page);

  const mayWrite = (login: string) => {
    try {
      const permission = gh.run(['api', `repos/${repo}/collaborators/${login}/permission`, '--jq', '.permission']);
      return WRITE_ACCESS.includes(permission.trim());
    } catch (err) {
      if (isNotFound(err)) return false;
      throw err;
    }
  };

  const byPeopleWhoMayWrite = (written: Written[]): PrComment[] => {
    const byPeople = written.flatMap(({ user, comment }) => (
      user === null || user.type === 'Bot' ? [] : [{ ...comment, author: user.login }]));
    const writers = new Set([...new Set(byPeople.map(({ author }) => author))].filter(mayWrite));
    return byPeople.filter(({ author }) => writers.has(author));
  };

  return {
    updatedAt: (number) => gh.run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.updated_at']).trim(),
    comments(number) {
      const sentReviews = everyOne<Review>(`pulls/${number}/reviews`).filter(isSent);
      const sentIds = new Set(sentReviews.map(({ id }) => id));
      const issueComments = everyOne<IssueComment>(`issues/${number}/comments`);
      // A line comment whose review was sent after the reviews were read waits for the next read, so that it comes with
      // the review's text.
      const lineComments = everyOne<LineComment>(`pulls/${number}/comments`)
        .filter(({ pull_request_review_id: review }) => review === null || sentIds.has(review));
      const oldestFirst = [
        ...sentReviews.flatMap(fromReview), ...issueComments.map(fromIssueComment), ...lineComments.map(fromLineComment),
      ].sort((a, b) => Date.parse(a.writtenAt) - Date.parse(b.writtenAt));
      return byPeopleWhoMayWrite(oldestFirst);
    },
    post(number, text) {
      gh.write(['api', `repos/${repo}/issues/${number}/comments`, '--method', 'POST', '--silent', '--input', '-'],
        JSON.stringify({ body: text }));
    },
    mergedInto(base) {
      const query = `state=closed&base=${encodeURIComponent(base)}&per_page=100`;
      const closed = gh.everyPage<ClosedPullRequest[]>(`repos/${repo}/pulls?${query}`).flat();
      return new Map(closed.filter((one) => one.merged_at !== null).map((one) => [one.number, one.updated_at]));
    },
  };
}
