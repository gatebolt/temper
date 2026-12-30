import { runGit } from '../lib/safe-git.ts';
import { planPath } from '../lib/team/core/card-files.ts';
import type { Progress } from '../lib/team/core/decisions/history.ts';
import { piecesIn } from '../lib/team/core/decisions/pieces.ts';
import {
  piecesPlannedBy,
  pieceTasksProblems,
  refusedPlan,
  splitProblem,
} from '../lib/team/core/decisions/split-checks.ts';
import { isOnSplitCard } from '../lib/team/core/note.ts';
import { planProblems, readAcceptedPlan, readPlanLines, splitTaskProblem, type Plan } from '../lib/team/core/plan.ts';
import { splitOf } from '../lib/team/core/roles/tech-lead.ts';
import type { DoneHandoff, Invocation } from '../lib/team/core/types.ts';
import type { EvalCase } from './eval-case.ts';

export const EVAL_START = 'eval-start';
// No case splits a card on which something is built already.
const NOTHING_BUILT: Progress = { plan: null, events: [] };

// Null when the report has no plan, or one that matches it.
export function keptPlanProblem(repo: string, handoff: DoneHandoff, evalCase: EvalCase): string | null {
  if (handoff.role !== 'tech-lead' || handoff.fields.plan === undefined) return null;
  const { criteria } = evalCase.facts;
  const pieces = piecesIn(handoff);
  const cannotSplit = pieces === null ? null : splitProblem(pieces, { criteria, progress: NOTHING_BUILT });
  const problems = keptPlanProblems(repo, handoff, evalCase, cannotSplit !== null);
  if (cannotSplit === null && problems.length === 0) return null;
  return refusedPlan(planPath(evalCase.invocation.slug), cannotSplit, problems).refused;
}

function keptPlanProblems(
  repo: string,
  handoff: DoneHandoff,
  { invocation, facts }: EvalCase,
  isSplitWrong: boolean,
): readonly string[] {
  const text = committedText(repo, 'HEAD', planPath(invocation.slug));
  if (text === null) return ['it is not committed'];
  const plan = readPlanLines(text);
  if ('unreadable' in plan) return plan.unreadable;
  const isForOnePiece = piecesIn(handoff) !== null || isOnSplitCard(invocation);
  const mustCover = isForOnePiece ? [] : facts.criteria;
  const planned = isSplitWrong ? null : piecesPlannedBy(handoff, invocation.note, NOTHING_BUILT);
  return [
    ...planProblems(plan, { cardType: invocation.cardType, ...facts, mustCover }),
    ...splitTaskProblems(repo, plan, handoff, invocation),
    ...(planned === null ? [] : pieceTasksProblems(plan.tasks, planned)),
  ];
}

function splitTaskProblems(repo: string, plan: Plan, handoff: DoneHandoff, invocation: Invocation): string[] {
  const split = splitOf(invocation.note, handoff.fields);
  if (split === null) return [];
  const before = readAcceptedPlan(committedText(repo, EVAL_START, planPath(invocation.slug)) ?? '');
  if ('refused' in before) return [`at ${EVAL_START}, ${before.refused}`];
  const problem = splitTaskProblem(before.tasks, plan.tasks, split);
  return problem === null ? [] : [problem];
}

function committedText(repo: string, commit: string, file: string): string | null {
  try {
    return runGit(['-C', repo, 'show', `${commit}:${file}`]);
  } catch {
    return null;
  }
}
