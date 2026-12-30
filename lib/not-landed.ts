// Why a card did not land, and whether that is for the next land, the team or the user.
import type { GitHost } from './githost/github.ts';
import { HostError } from './githost/host-error.ts';
import { MirrorRefusal } from './githost/mirror.ts';
import { distrustedConfig } from './safe-git.ts';
import { Aborted } from './scratch-gates.ts';
import type { LandingFailure } from './team/core/decisions/history.ts';
import { leftToUser, othersPushed, othersPushedAndLeftToUser, stopped } from './team/core/decisions/stops.ts';
import { pullRequestEnded } from './team/core/ticket/pull-request-story.ts';
import { waitsFor } from './team/core/ticket/story-changes.ts';
import type { CardStory } from './team/core/ticket/story.ts';
import { failureForTheWatcher, waitingInWords } from './team/failures.ts';
import { firstLine } from './watch/text.ts';

// `whatToDo` and `whatToDoAlone` are for a card that has a branch, the second when temper no longer holds the card.
// `failure` is what the team can fix, or null.
export class Refusal extends Error {
  declare whatToDo: typeof stopped;
  declare whatToDoAlone: typeof leftToUser;
  declare failure: LandingFailure | null;
  constructor(
    reason: string, whatToDo = stopped, failure: LandingFailure | null = null, whatToDoAlone = leftToUser,
  ) {
    super(reason);
    this.name = 'Refusal';
    this.whatToDo = whatToDo;
    this.whatToDoAlone = whatToDoAlone;
    this.failure = failure;
  }
}

export class PullRequestEnded extends Error {
  declare state: 'merged' | 'closed';
  constructor(state: 'merged' | 'closed') {
    super(`its pull request was ${state}, and the next poll moves the card`);
    this.name = 'PullRequestEnded';
    this.state = state;
  }
}

export class MovedAway extends Error {
  declare column: string;
  constructor(column: string) {
    super(`card is ${column}`);
    this.name = 'MovedAway';
    this.column = column;
  }
}

export function configRefusal(cwd: string, host: GitHost) {
  const why = distrustedConfig(cwd, host.remote);
  return why ? new Refusal(`clone ${why}`) : null;
}

export type Waiting = { kind: 'waiting'; reason: string; inWords: (reason: string) => Partial<CardStory> };
export type NotLanded =
  | { kind: 'aborted' }
  | { kind: 'moved-away'; column: string }
  | { kind: 'refused'; refusal: Refusal }
  | Waiting;

export function whyNotLanded(err: unknown, worktree: string | null): NotLanded {
  if (err instanceof Aborted) return { kind: 'aborted' };
  if (err instanceof MovedAway) return { kind: 'moved-away', column: err.column };
  if (err instanceof Refusal) return { kind: 'refused', refusal: err };
  return waitingAfter(err) ?? { kind: 'refused', refusal: refusalAfter(err, worktree) };
}

// GitHub, Kaneo or the network having a bad moment, or a mirror the watcher must rebuild: the card stays labelled and
// the next cycle tries again. A card whose pull request has ended stays labelled too, for upkeep to move it.
function waitingAfter(err: unknown): Waiting | null {
  // The next cycle's fetch says it on the board too, and lands nothing until the mirror is rebuilt.
  if (err instanceof MirrorRefusal) {
    const inWords = (reason: string) => ({ now: waitsFor('its mirror to be repaired', reason) });
    return { kind: 'waiting', reason: err.message, inWords };
  }
  if (err instanceof PullRequestEnded) {
    return { kind: 'waiting', reason: err.message, inWords: () => pullRequestEnded(err.state) };
  }
  const failure = failureForTheWatcher(err);
  if (failure === null) return null;
  const inWords = (reason: string) => ({ now: waitingInWords(failure, reason) });
  return { kind: 'waiting', reason: firstLine(err), inWords };
}

// A push GitHub refuses won't go through on a retry, and any other error would recur every cycle and hold up the whole
// board, so both go to the user.
function refusalAfter(err: unknown, worktree: string | null): Refusal {
  if (!(err instanceof HostError)) return new Refusal(`land error: ${firstLine(err)}`);
  if (err.kind === 'declined') return new Refusal(`land error: ${err.message}`);
  const keepThem = (happened: string, branch: string) => othersPushed(happened, branch, worktree);
  const keepThemAlone = (happened: string, branch: string, projectBranch: string | null) =>
    othersPushedAndLeftToUser(happened, branch, worktree, projectBranch);
  const reason = 'the branch on GitHub has commits that temper does not have';
  return new Refusal(reason, keepThem, null, keepThemAlone);
}
