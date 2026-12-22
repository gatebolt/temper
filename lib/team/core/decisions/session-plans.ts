import type { PlanTask } from '../plan.ts';
import type { About, DoneHandoff, Model, TaskRef } from '../types.ts';
import { nextRound } from './card-history.ts';
import { CARD_FIX_MODEL, engineerModel, reviewerModel, ROLE_MODEL } from './models.ts';
import type { NoteForRound } from './step-notes.ts';
import type { CardFacts, SessionPlan } from './types.ts';

// A task that has left the plan is known by its number alone.
export type Work = PlanTask | TaskRef;

export function taskOf(work: Work): TaskRef {
  return isPlanned(work) ? work.n : work;
}

export function aboutSession({ role, task, round }: SessionPlan): About {
  return { role, task, round };
}

export function planSession(
  { handoffs }: CardFacts,
  role: keyof typeof ROLE_MODEL,
  noteFor: NoteForRound,
  reason: string,
): SessionPlan {
  const round = nextRound(handoffs, role, 'card');
  return session({ role, task: 'card', round, model: ROLE_MODEL[role], reason }, noteFor);
}

export function planEngineer({ handoffs }: CardFacts, work: Work, noteFor: NoteForRound, reason: string): SessionPlan {
  const task = taskOf(work);
  const round = nextRound(handoffs, 'engineer', task);
  const model = engineerModel(firstModel(work), round);
  const reasonWithModel = isPlanned(work) ? `${reason} ${engineerModelReason(work, round, model)}` : reason;
  return session({ role: 'engineer', task, round, model, reason: reasonWithModel }, noteFor);
}

function engineerModelReason({ model: planned, reason }: PlanTask, round: number, model: Model): string {
  if (round === 1) return `The plan chose ${planned}: ${reason.replace(/\.$/, '')}.`;
  return model === planned
    ? `The plan chose ${planned}, which is already the strongest.`
    : `The plan chose ${planned}, and this later round steps up to ${model}.`;
}

export function planReviewer(
  { headCommit }: CardFacts,
  work: Work,
  { build, startCommit }: { build: DoneHandoff; startCommit: string },
  noteFor: NoteForRound,
  reason: string,
): SessionPlan {
  const { task, round } = build;
  const engineer = engineerModel(firstModel(work), round);
  const model = reviewerModel(engineer);
  const reasonWithModel = isPlanned(work) ? `${reason} ${reviewerModelReason(engineer, model)}` : reason;
  return {
    ...session({ role: 'reviewer', task, round, model, reason: reasonWithModel }, noteFor),
    reviewRange: `${startCommit}..${headCommit}`,
  };
}

function reviewerModelReason(engineer: Model, model: Model): string {
  return model === engineer
    ? `The Engineer ran on ${engineer}, which is already the strongest.`
    : `A Reviewer is one step stronger than the Engineer, who ran on ${engineer}.`;
}

function firstModel(work: Work): Model {
  return isPlanned(work) ? work.model : CARD_FIX_MODEL;
}

function isPlanned(work: Work): work is PlanTask {
  return typeof work === 'object';
}

function session(work: Omit<SessionPlan, 'note' | 'restarts' | 'reviewRange'>, noteFor: NoteForRound): SessionPlan {
  return { ...work, note: noteFor(work.round), restarts: [], reviewRange: null };
}
