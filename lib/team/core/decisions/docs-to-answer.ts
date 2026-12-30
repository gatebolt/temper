import { idsOf, isSameAs } from '../docs-criteria.ts';
import { docsAnswersIn, unansweredIn } from '../roles/docs-answers.ts';
import type { DocsCriterion, Role } from '../types.ts';
import { isStarted, roundsOf, type CardEvent, type OfTechWriter, type PlacedRound, type Progress } from './history.ts';
import { docsCriteriaThatCount, owningTasks } from './pieces.ts';

export function docsCriteriaFor(role: Role, progress: Progress): readonly DocsCriterion[] {
  return role === 'tech-writer' ? docsCriteriaThatCount(progress) : [];
}

// Those that the plan gives them now, and those that they had answered before QA, unless a task for it had begun by then.
// A decision can move a failed criterion to a new task, and its old failure is still not for the Engineer.
export function criteriaOfTechWriter(progress: Progress): OfTechWriter {
  const { events } = progress;
  const given = idsOf(docsCriteriaThatCount(progress));
  const tasks = owningTasks(progress);
  const written = roundsOf(events, 'tech-writer', 'card');
  return (testedAt) => {
    const last = written.findLast(({ at }) => at < testedAt);
    const answered = last === undefined ? [] : idsOf(docsAnswersIn(last.round.handoff));
    const before = events.slice(0, testedAt);
    const ofTasks = tasks.filter(({ n }) => isStarted(before, n)).flatMap(({ criteria }) => criteria);
    return [...given, ...answered.filter((id) => !ofTasks.includes(id))];
  };
}

// Whether the plan gives the Tech writer more than their last report answers.
export function hasDocsToAnswer(progress: Progress, { at, round }: PlacedRound): boolean {
  const docsCriteria = docsCriteriaThatCount(progress);
  if (unansweredIn(round.handoff, docsCriteria).length > 0) return true;
  if (!progress.events.slice(at + 1).some(isRoundWithPlan)) return false;
  const answers = docsAnswersIn(round.handoff);
  return docsCriteria.some((criterion) => !answers.some(isSameAs(criterion)));
}

// Never an answer that changes the plan, as the role that asked goes on first.
function isRoundWithPlan(event: CardEvent): boolean {
  return event.kind === 'round' && event.handoff.role === 'tech-lead' && event.handoff.fields.plan !== undefined;
}
