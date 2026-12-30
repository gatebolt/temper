import { partyInWords, taskText } from '../parties.ts';
import { blockingIn } from '../roles/field-checks.ts';
import type { TaskRef } from '../types.ts';
import { routeIn, routeStartedAt } from './built-as.ts';
import {
  newestDecisionAfter,
  isDecision,
  isFailure,
  isLater,
  isSentUp,
  roundsUntilNextFailure,
  type CardEvent,
  type FailedWork,
  type PlacedFailure,
  type PlacedRound,
} from './history.ts';

export type Judge = 'reviewer' | 'tech-writer' | 'qa' | 'check' | 'landing';
type Decider = 'architect' | 'tech-lead';
type Loop = {
  failuresBeforeDecision: 2 | 3;
  sameFindingCounts: boolean;
  decider: (last: FailedWork) => Decider;
};
// A judge's failures on one piece of work since it last passed, or since the user answered or commented, and the
// decision made about them, if there is one. `last` can be older than a comment, as it still has to be fixed.
export type Streak = {
  judge: Judge;
  task: TaskRef;
  earlier: readonly PlacedFailure[];
  last: PlacedFailure;
  decision: PlacedRound | null;
  // Engineer rounds after `last` that only sent a file up.
  sentUp: readonly PlacedRound[];
  hasDecider: boolean; // false on a docs-only chore, where the user is asked instead
};

const theTechLead = (): Decider => 'tech-lead';

export const LOOPS: Record<Judge, Loop> = {
  reviewer: { failuresBeforeDecision: 3, sameFindingCounts: true, decider: theTechLead },
  'tech-writer': { failuresBeforeDecision: 3, sameFindingCounts: true, decider: theTechLead },
  qa: { failuresBeforeDecision: 2, sameFindingCounts: false, decider: theTechLead },
  check: { failuresBeforeDecision: 2, sameFindingCounts: false, decider: whomTheCheckAsks },
  landing: { failuresBeforeDecision: 2, sameFindingCounts: false, decider: theTechLead },
};

export function whatNow(events: readonly CardEvent[], judge: Judge, task: TaskRef): 'fix' | 'decide' | 'ask-user' {
  const streak = streakOf(events, judge, task);
  const now = whatNowWithoutUser(streak);
  return now === 'ask-user' && hasSince(events, troubleAt(streak), 'retried') ? 'fix' : now;
}

function whatNowWithoutUser(streak: Streak): 'fix' | 'decide' | 'ask-user' {
  const hasFailedSinceDecision = streak.decision !== null && isLater(streak.last, streak.decision);
  if (hasFailedSinceDecision) return 'ask-user';
  if (waitsForArchitect(streak)) return streak.sentUp.length > 1 ? 'ask-user' : 'decide';
  if (streak.decision !== null) return 'fix';
  const { failuresBeforeDecision, sameFindingCounts } = LOOPS[streak.judge];
  const isStuck = sameFindingCounts && findingsStillOpen(streak).length > 0;
  if (!isStuck && failuresIn(streak) < failuresBeforeDecision) return 'fix';
  return streak.hasDecider ? 'decide' : 'ask-user';
}

export function waitsForArchitect({ sentUp, decision }: Streak): boolean {
  return isLater(sentUp.at(-1) ?? null, decision);
}

export function streakOf(events: readonly CardEvent[], judge: Judge, task: TaskRef): Streak {
  const passedAt = events.findLastIndex((event) => isVerdict(event, judge, task) && !isFailure(event));
  const startsAfter = Math.max(passedAt, routeStartedAt(events));
  const failures = events.flatMap((event, at) =>
    at > startsAfter && isVerdict(event, judge, task) && isFailure(event) ? [{ at, event }] : [],
  );
  const last = failures.at(-1);
  if (last === undefined) {
    throw new Error(`${judgeInWords(judge)} has not failed on ${taskText(task)}, so nothing is to be fixed`);
  }
  const sentUp = roundsUntilNextFailure(events, last.at).filter(
    ({ round }) => round.handoff.task === task && isSentUp(round),
  );
  const decisions = failures.flatMap(({ at }) => newestDecisionAfter(events, at) ?? []);
  const newest = troubleAt({ last, sentUp });
  const answeredAt = Math.max(
    events.findLastIndex(({ kind }) => kind === 'commented'),
    events.findLastIndex((_, at) => at < newest && isAnswerForFixer(events, at)),
  );
  const sinceAnswer = <T extends { at: number }>(placed: readonly T[]) => placed.filter(({ at }) => at > answeredAt);
  const streak: Streak = {
    judge,
    task,
    earlier: sinceAnswer(failures.slice(0, -1)),
    last,
    decision: sinceAnswer(decisions).at(-1) ?? null,
    sentUp: sinceAnswer(sentUp),
    hasDecider: routeIn(events) !== 'docs-only',
  };
  const isAnswered = whatNowWithoutUser(streak) === 'ask-user' && hasSince(events, newest, 'user-answered');
  return isAnswered ? { ...streak, earlier: [], decision: null, sentUp: [] } : streak;
}

// An answer to the role that decides leaves the failures that its decision is about.
function isAnswerForFixer(events: readonly CardEvent[], at: number): boolean {
  if (events[at].kind !== 'user-answered') return false;
  const next = events.slice(at + 1).find((event) => event.kind === 'round');
  return next === undefined || !isDecision(next.handoff);
}

function troubleAt({ last, sentUp }: Pick<Streak, 'last' | 'sentUp'>): number {
  return sentUp.at(-1)?.at ?? last.at;
}

export function hasSince(events: readonly CardEvent[], at: number, kind: CardEvent['kind']): boolean {
  return events.slice(at + 1).some((event) => event.kind === kind);
}

export function failuresIn({ earlier }: Streak): number {
  return earlier.length + 1;
}

export function findingsStillOpen({ earlier, last }: Streak): string[] {
  const before = earlier.at(-1)?.event;
  const now = last.event;
  if (before?.kind !== 'round' || now.kind !== 'round') return [];
  const blockedBefore = blockingIn(before.handoff.findings).map(({ id }) => id);
  const { findings, previous } = now.handoff;
  return blockingIn(findings)
    .map(({ id }) => id)
    .filter(
      (id) => blockedBefore.includes(id) && previous.some((answer) => answer.id === id && answer.status === 'still'),
    );
}

export function judgeOf(failed: FailedWork): Judge {
  if (failed.kind === 'landing-failed') return 'landing';
  const { role } = failed.handoff;
  switch (role) {
    case 'reviewer':
    case 'tech-writer':
    case 'qa':
    case 'check':
      return role;
    default:
      throw new Error(`the role ${role} does not judge work, but its report says that something failed`);
  }
}

export function judgeInWords(judge: Judge): string {
  return judge === 'landing' ? judge : partyInWords(judge);
}

function isVerdict(event: CardEvent, judge: Judge, task: TaskRef): boolean {
  if (judge === 'landing')
    return task === 'card' && (event.kind === 'landing-failed' || event.kind === 'ready-to-merge');
  return event.kind === 'round' && event.handoff.role === judge && event.handoff.task === task;
}

function whomTheCheckAsks(last: FailedWork): Decider {
  const ask = last.kind === 'round' ? last.handoff.fields.ask : undefined;
  if (ask === 'architect' || ask === 'tech-lead') return ask;
  throw new Error('the Check blocked, but its report does not say who decides');
}
