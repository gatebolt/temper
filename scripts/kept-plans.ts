import { runGit } from '../lib/safe-git.ts';
import { planPath } from '../lib/team/core/card-files.ts';
import { docsOwnerProblems } from '../lib/team/core/decisions/docs-owner-checks.ts';
import type { Progress } from '../lib/team/core/decisions/history.ts';
import { piecesIn } from '../lib/team/core/decisions/pieces.ts';
import {
  piecesPlannedBy,
  pieceTasksProblems,
  refusedPlan,
  splitProblems,
} from '../lib/team/core/decisions/split-checks.ts';
import { isOnSplitCard } from '../lib/team/core/note.ts';
import { planProblems, readAcceptedPlan, readPlanLines, splitTaskProblems, type Plan } from '../lib/team/core/plan.ts';
import { splitOf } from '../lib/team/core/roles/tech-lead.ts';
import type { DoneHandoff, Note, Refusal } from '../lib/team/core/types.ts';
import type { EvalCase } from './eval-case.ts';

export const EVAL_START = 'eval-start';
// No case splits a card on which something is built already.
const NOTHING_BUILT: Progress = { plan: null, events: [] };

// Null when the report has no plan, or one that matches it.
export function keptPlanProblem(repo: string, handoff: DoneHandoff, evalCase: EvalCase): string | null {
  if (handoff.role !== 'tech-lead' || handoff.fields.plan === undefined) return null;
  const { criteria } = evalCase.facts;
  const pieces = piecesIn(handoff);
  const ofSplit = pieces === null ? [] : splitProblems(pieces, { criteria, progress: NOTHING_BUILT });
  const problems = keptPlanProblems(repo, handoff, evalCase, ofSplit.length > 0);
  if (ofSplit.length + problems.length === 0) return null;
  return refusedPlan(planPath(evalCase.invocation.slug), ofSplit, problems).refused;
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
  const { note } = invocation;
  const before = readAcceptedPlan(committedText(repo, EVAL_START, planPath(invocation.slug)) ?? '');
  const progress = { ...NOTHING_BUILT, plan: 'refused' in before ? null : before };
  const pieces = piecesPlannedBy(handoff, note, progress);
  return [
    ...planProblems(plan, { cardType: invocation.cardType, ...facts, mustCover, note }),
    ...taskSplitProblems(before, plan, handoff, note),
    ...docsOwnerProblems(plan, { known: facts.criteria, note, pieces, isSplitWrong, progress }),
    ...(pieces === null || isSplitWrong ? [] : pieceTasksProblems(plan, pieces, note)),
  ];
}

function taskSplitProblems(before: Plan | Refusal, plan: Plan, handoff: DoneHandoff, note: Note | null): string[] {
  const split = splitOf(note, handoff.fields);
  if (split === null) return [];
  if ('refused' in before) return [`at ${EVAL_START}, ${before.refused}`];
  return splitTaskProblems(before.tasks, plan.tasks, split);
}

function committedText(repo: string, commit: string, file: string): string | null {
  try {
    return runGit(['-C', repo, 'show', `${commit}:${file}`]);
  } catch {
    return null;
  }
}
