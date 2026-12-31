import { roleAtWork } from '../parties.ts';
import { newCardIn, type NewCard } from '../roles/architect.ts';
import { strayCommitProblem } from '../roles/field-checks.ts';
import type { Now } from '../ticket/progress.ts';
import type { RecordedPlace } from '../ticket/read-progress.ts';
import type { BranchReports } from './branch-texts.ts';
import { pausedRound, type CardEvent, type RoundSoFar } from './history.ts';
import { nextStep, nextStepIfKnown } from './next-step.ts';
import type { Walk } from './walk-the-chain.ts';

type Events = readonly CardEvent[];

// Whatever was at work when temper ended has stopped with it.
export function withStop(place: RecordedPlace): RecordedPlace {
  const { events, now } = place;
  if (now.kind === 'stopped') return place;
  return { ...place, events: [...events, { kind: 'stopped', soFar: now.kind === 'role' ? now.soFar : null }] };
}

export function eventsToGoOnFrom(walk: Walk, now: Now): Events {
  const { events } = walk.progress;
  if (walk.unclear !== null) return withLook(events, walk, walk.unclear);
  if (now.kind !== 'role' || isNext(now.worker, walk)) return events;
  // Without its stop, whose round belongs to no step.
  return withLook(
    events.slice(0, -1),
    walk,
    `${roleAtWork(now.worker)} was at work, but it is not the step that comes next`,
  );
}

function withLook(events: Events, walk: Walk, what: string): Events {
  return [...events, stopAtProof(walk, events), { kind: 'place-unclear', what }];
}

// The merge of the base that a stopped Check waits for comes before the Check itself.
function isNext({ role, task, round }: Extract<Now, { kind: 'role' }>['worker'], { progress }: Walk): boolean {
  const first = nextStep(progress);
  const merged: Events = [...progress.events, { kind: 'base-merged' }];
  const step = first.kind === 'merge-base' ? nextStep({ ...progress, events: merged }) : first;
  return step.kind === 'run' && step.role === role && step.task === task && step.round === round;
}

// A role that has begun goes on from its own start: the code from before its question would else be in no review.
function stopAtProof({ progress: { plan }, provenUpTo }: Walk, events: Events): CardEvent {
  const step = nextStep({ plan, events });
  if (step.kind !== 'run' || step.soFar !== null) return { kind: 'stopped', soFar: null };
  const { model, reason } = step;
  const soFar: RoundSoFar = { startCommit: provenUpTo, sessions: [], failedTries: [], model, reason };
  return { kind: 'stopped', soFar };
}

type KnownTips = { recorded: string | null; noted: string | null };

// What came after it is taken for the work of others.
export function commitAtStop(
  { recorded, noted }: KnownTips,
  { progress, provenUpTo }: Walk,
  { tip, fullCommit, filesSince }: Pick<BranchReports, 'tip' | 'fullCommit' | 'filesSince'>,
): string {
  const known = (recorded === null ? null : fullCommit(recorded)) ?? noted;
  if (known !== null) return known;
  const files = filesSince(provenUpTo);
  const step = nextStepIfKnown(progress);
  const isOfTeam = files.length === 0 || (step?.kind === 'run' && strayCommitProblem(step.role, files) === null);
  return isOfTeam ? tip : provenUpTo;
}

export function newCardToMake(events: Events, now: Now): NewCard | null {
  const askedAt = events.findLastIndex((event) => 'handoff' in event);
  const asked = events[askedAt];
  const hasRoleStarted = events.slice(askedAt + 1).some((event) => pausedRound(event) !== null);
  if (asked?.kind !== 'round' || now.kind === 'role' || hasRoleStarted) return null;
  return events.at(-1)?.kind === 'place-unclear' ? null : newCardIn(asked.handoff);
}
