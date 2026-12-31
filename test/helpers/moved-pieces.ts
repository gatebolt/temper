import assert from 'node:assert/strict';
import type { CardEvent, PieceMoved, Progress } from '../../lib/team/core/decisions/history.ts';
import { withSplitMade } from '../../lib/team/core/decisions/pieces.ts';
import type { PlanTask } from '../../lib/team/core/plan.ts';
import { follow, planWith, type Walk } from './follow-card.ts';
import { eventsBefore, roleAfter, splitInto, taskFor } from './split-card.ts';

type NewPlans = Record<string, PlanTask[]>;

const FIRST_PLAN = [taskFor(1, 'C1')];
const SPLIT_IN_THREE = splitInto('2 points — Export — C1', '3 points — Import — C2, C3', '2 points — Print — C4');
const SPLIT_WALK = follow(FIRST_PLAN, { rounds: { 'tech-lead card r1': { fields: SPLIT_IN_THREE } } });

// A card in three pieces: Export (KAN-2) with C1, Import (KAN-3) with C2 and C3, and Print (KAN-4) with C4. Task 1 of
// Export is to be built.
export const IN_THREE: Progress = {
  plan: planWith(FIRST_PLAN),
  events: withSplitMade(eventsBefore('engineer 1 r1', SPLIT_WALK), ['KAN-2', 'KAN-3', 'KAN-4']),
};
export const IMPORT_PLANNED: NewPlans = {
  'tech-lead card r2': [...FIRST_PLAN, taskFor(2, 'C2'), taskFor(3, 'C3')],
};

export const moveOf = (ticket: string, to: PieceMoved['to'], wasBeingPlanned = false): PieceMoved => ({
  kind: 'piece-moved',
  ticket,
  to,
  wasBeingPlanned,
});

export function moved(
  { plan, events }: Progress,
  ticket: string,
  to: PieceMoved['to'],
  { wasBeingPlanned = false } = {},
): Progress {
  return { plan, events: [...events, moveOf(ticket, to, wasBeingPlanned)] };
}

export const leaveOut = (progress: Progress, ...tickets: string[]): Progress =>
  tickets.reduce((left, ticket) => moved(left, ticket, 'left-out'), progress);

// The role that is next has begun its round, and was then stopped.
export function stoppedAtWork(progress: Progress): Progress {
  const step = roleAfter(progress);
  const { role, task, round, model, reason } = step;
  const startCommit = step.soFar?.startCommit ?? `before ${role} ${task} r${round}`;
  const stopped: CardEvent = {
    kind: 'stopped',
    soFar: { startCommit, sessions: ['s1'], failedTries: [], model, reason },
  };
  return { plan: progress.plan, events: [...progress.events, stopped] };
}

export function walkOn({ plan, events }: Progress, newPlans: NewPlans = {}): Walk {
  return follow(plan ?? [], { newPlans }, events);
}

export function upTo(name: string, progress: Progress, newPlans: NewPlans = {}): Progress {
  const { order, events } = walkOn(progress, newPlans);
  const at = order.indexOf(name);
  assert.notEqual(at, -1, `${name} is not in ${order.join(', ')}`);
  const plan = order
    .slice(0, at)
    .reduce((newest, step) => (newPlans[step] ? planWith(newPlans[step]) : newest), progress.plan);
  return { plan, events: events.slice(0, progress.events.length + at) };
}

// Built with Export only: Import and Print were taken out before their turn.
export const ONLY_EXPORT = leaveOut(IN_THREE, 'KAN-3', 'KAN-4');
export const AT_LANDING = upTo('land', ONLY_EXPORT);
