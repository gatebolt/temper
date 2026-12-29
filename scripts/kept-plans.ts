import { execFileSync } from 'node:child_process';
import { planPath } from '../lib/team/core/card-files.ts';
import type { Progress } from '../lib/team/core/decisions/history.ts';
import { piecesIn } from '../lib/team/core/decisions/pieces.ts';
import { piecesPlannedBy, pieceTasksProblem, splitProblem } from '../lib/team/core/decisions/split-checks.ts';
import { isOnSplitCard } from '../lib/team/core/note.ts';
import { readAcceptedPlan, readPlan, splitTaskProblem, type PlanTask } from '../lib/team/core/plan.ts';
import { splitOf } from '../lib/team/core/roles/tech-lead.ts';
import type { DoneHandoff, Refusal } from '../lib/team/core/types.ts';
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
  if (cannotSplit !== null) return cannotSplit;
  const plan = readKeptPlan(repo, handoff, evalCase);
  const problem = 'refused' in plan ? plan.refused : unlikeReport(repo, plan, handoff, evalCase);
  return problem === null ? null : `${planPath(evalCase.invocation.slug)}: ${problem}`;
}

function readKeptPlan(repo: string, handoff: DoneHandoff, { invocation, facts }: EvalCase): PlanTask[] | Refusal {
  const text = committedText(repo, 'HEAD', planPath(invocation.slug));
  if (text === null) return { refused: 'it is not committed' };
  const isForOnePiece = piecesIn(handoff) !== null || isOnSplitCard(invocation);
  const mustCover = isForOnePiece ? [] : facts.criteria;
  return readPlan(text, { cardType: invocation.cardType, ...facts, mustCover });
}

function unlikeReport(
  repo: string,
  plan: readonly PlanTask[],
  handoff: DoneHandoff,
  { invocation }: EvalCase,
): string | null {
  const split = splitOf(invocation.note, handoff.fields);
  if (split !== null) {
    const before = readAcceptedPlan(committedText(repo, EVAL_START, planPath(invocation.slug)) ?? '');
    return 'refused' in before ? `at ${EVAL_START}, ${before.refused}` : splitTaskProblem(before, plan, split);
  }
  const planned = piecesPlannedBy(handoff, invocation.note, NOTHING_BUILT);
  return planned === null ? null : pieceTasksProblem(plan, planned);
}

function committedText(repo: string, commit: string, file: string): string | null {
  try {
    return execFileSync('git', ['-C', repo, 'show', `${commit}:${file}`], { encoding: 'utf8', stdio: 'pipe' });
  } catch {
    return null;
  }
}
