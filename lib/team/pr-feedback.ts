// Which feedback on a card's PR starts a fix round (spec 70). The watcher's gh is the user's own account, which
// authored the PR, and GitHub lets no author request changes on their own PR: so the user's say is any review of
// theirs with a body, and any comment of theirs on the PR since the last push. Anyone else counts only by requesting
// changes, and only with write access to the repo. Pure: gh's answers come in as data.

export type Review = { id: string; state: string; body: string; login: string };
// A PR review comment or issue comment; its id carries its kind, so it never meets a review's.
export type Comment = { id: string; body: string; login: string; at: string };

export type Feedback = {
  reviews: Review[];
  comments: Comment[];
  // The user: the login the watcher's gh acts as.
  viewer: string;
  // When the PR's head was last pushed, or null when unknown: older comments were made on code since changed.
  pushedAt: string | null;
  canWrite: (login: string) => boolean;
};

export type ChangeRequest = { id: string; text: string };

const said = (body: string) => body.trim() !== '';
const OWN_REVIEW = new Set(['CHANGES_REQUESTED', 'COMMENTED']);
// A reviewer's verdict is their latest approval, change request or dismissal; a comment changes none.
const VERDICTS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);

function ownReviews(f: Feedback): ChangeRequest[] {
  return f.reviews
    .filter((r) => r.login === f.viewer && OWN_REVIEW.has(r.state) && said(r.body))
    .map((r) => ({ id: r.id, text: r.body }));
}

function ownComments(f: Feedback): ChangeRequest[] {
  const since = f.pushedAt === null ? -Infinity : Date.parse(f.pushedAt);
  return f.comments
    .filter((c) => c.login === f.viewer && said(c.body) && Date.parse(c.at) > since)
    .map((c) => ({ id: c.id, text: c.body }));
}

function othersRequests(f: Feedback): ChangeRequest[] {
  const latest = new Map<string, Review>();
  for (const r of f.reviews) if (r.login && r.login !== f.viewer && VERDICTS.has(r.state)) latest.set(r.login, r);
  return [...latest.values()]
    .filter((r) => r.state === 'CHANGES_REQUESTED' && f.canWrite(r.login))
    .map((r) => ({ id: r.id, text: r.body }));
}

// Every piece of feedback that asks for a change, each with the id decide marks handled once its round starts.
export function changeRequests(f: Feedback): ChangeRequest[] {
  return [...ownReviews(f), ...ownComments(f), ...othersRequests(f)];
}
