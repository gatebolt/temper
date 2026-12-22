import type { PlanTask } from '../plan.ts';
import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import type { DoneHandoff, Role, TaskRef } from '../types.ts';
import type { CardFacts } from './types.ts';

export type PlacedHandoff = { at: number; handoff: DoneHandoff };

// These roles also answer questions and look into failures, which completes no step.
const KEY_OF_A_COMPLETED_STEP: Partial<Record<Role, string>> = {
  architect: 'design',
  'tech-lead': 'plan',
  investigator: 'reproduce',
};

const ROLES_THAT_BUILD_OR_JUDGE: readonly Role[] = ['engineer', 'reviewer', 'tech-writer', 'qa', 'check'];

export function lastOf(handoffs: readonly DoneHandoff[], role: Role, task: TaskRef): PlacedHandoff | null {
  const at = handoffs.findLastIndex((handoff) => isBy(handoff, role, task));
  return at === -1 ? null : { at, handoff: handoffs[at] };
}

export function lastCompletedStep(handoffs: readonly DoneHandoff[], role: Role): DoneHandoff | undefined {
  return handoffs.findLast((handoff) => handoff.role === role && completesStep(handoff));
}

// The other roles answer, plan or look into things, also while a result waits to be acted on.
export function lastBuildOrJudgement(handoffs: readonly DoneHandoff[]): DoneHandoff | undefined {
  return handoffs.findLast(({ role }) => ROLES_THAT_BUILD_OR_JUDGE.includes(role));
}

export function nextRound(handoffs: readonly DoneHandoff[], role: Role, task: TaskRef): number {
  return handoffs.filter((handoff) => isBy(handoff, role, task) && completesStep(handoff)).length + 1;
}

function handoffsSince(handoffs: readonly DoneHandoff[], { at }: PlacedHandoff): readonly DoneHandoff[] {
  return handoffs.slice(at + 1);
}

export function hasWorkedSince(
  handoffs: readonly DoneHandoff[],
  since: PlacedHandoff,
  roles: readonly Role[],
): boolean {
  return handoffsSince(handoffs, since).some(({ role }) => roles.includes(role));
}

// A result from before the plan judged other work, such as a docs-only Chore's before its label was taken off.
export function resultToFix({ handoffs }: CardFacts, judge: Role, fixer: Role): PlacedHandoff | null {
  const result = lastOf(handoffs, judge, 'card');
  if (result === null || isFromBeforeThePlan(handoffs, result)) return null;
  const isFixed = handoffsSince(handoffs, result).some((handoff) => isBy(handoff, fixer, 'card'));
  return isFixed ? null : result;
}

function isFromBeforeThePlan(handoffs: readonly DoneHandoff[], { at }: PlacedHandoff): boolean {
  return at < handoffs.findIndex((handoff) => handoff.role === 'tech-lead' && completesStep(handoff));
}

export function areDocsOutdated({ handoffs }: CardFacts, docs: PlacedHandoff): boolean {
  return handoffsSince(handoffs, docs).some(
    ({ role, task }) => role === 'engineer' && (task !== 'card' || isBlocking(docs.handoff)),
  );
}

export function comesAfter(later: PlacedHandoff, earlier: PlacedHandoff): boolean {
  return later.at > earlier.at;
}

export function finishedTasks({ plan, handoffs }: CardFacts): PlanTask[] {
  return (plan ?? []).filter(({ n }) => isReviewedClean(handoffs, n));
}

// An Engineer's commits stay on the branch when its task leaves the plan, so they are reviewed all the same.
export function unreviewedBuildOfDroppedTask({ plan, handoffs }: CardFacts): PlacedHandoff | null {
  const planned = (plan ?? []).map(({ n }): TaskRef => n);
  const build = handoffs.find(
    ({ role, task }) =>
      role === 'engineer' && task !== 'card' && !planned.includes(task) && !isReviewedClean(handoffs, task),
  );
  return build === undefined ? null : lastOf(handoffs, 'engineer', build.task);
}

export function isReviewedClean(handoffs: readonly DoneHandoff[], task: TaskRef): boolean {
  const build = lastOf(handoffs, 'engineer', task);
  const review = lastOf(handoffs, 'reviewer', task);
  return build !== null && review !== null && comesAfter(review, build) && !isBlocking(review.handoff);
}

export function blockingRun(handoffs: readonly DoneHandoff[], role: Role, task: TaskRef, from: number): DoneHandoff[] {
  const results = handoffs.slice(from).filter((handoff) => isBy(handoff, role, task));
  return results.slice(results.findLastIndex((result) => !isBlocking(result)) + 1);
}

export function isBlocking({ role, fields, findings }: DoneHandoff): boolean {
  if (role !== 'qa') return blockingIn(findings).length > 0;
  const { product, docs } = qaFailures(fields);
  return product.length > 0 || docs.length > 0;
}

function isBy(handoff: DoneHandoff, role: Role, task: TaskRef): boolean {
  return handoff.role === role && handoff.task === task;
}

function completesStep({ role, fields }: DoneHandoff): boolean {
  const key = KEY_OF_A_COMPLETED_STEP[role];
  return key === undefined || fields[key] !== undefined;
}
