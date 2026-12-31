import type { CardOnTeam, CardWorktree } from './card-types.ts';
import { isAfterCodeFinding, mustChangeDocs } from './core/decisions/docs-only-steps.ts';
import { commitsOfOthers, type AcceptedRound, type Progress } from './core/decisions/history.ts';
import { criteriaThatCount } from './core/decisions/pieces.ts';
import type { PlanTask } from './core/plan.ts';
import type { DoneHandoff, Refusal, SessionResult, TaskRef } from './core/types.ts';
import { planningFilesProblem, readPlanning, type PlanningRead } from './planning-files.ts';
import type { SessionEnded } from './role-session.ts';
import type { Round } from './round.ts';
import {
  brokenTool,
  readSessionResult,
  redacted,
  redactedAll,
  resultOfBadEnd,
  type ResultOptions,
  type RoundFacts,
} from './session-result.ts';
import { sourceProblem } from './understand-run.ts';

type RoundResult = { result: SessionResult } & PlanningRead;

export function resultOfRound(
  options: ResultOptions,
  card: CardOnTeam,
  round: Round,
  ended: SessionEnded,
  progress: Progress,
  worktree: CardWorktree,
): RoundResult {
  const badEnd = resultOfBadEnd(ended);
  if (badEnd !== null) return { result: badEnd };
  try {
    worktree.refuseUnsafe();
    const facts = factsOf(card, round, progress, worktree);
    const result = readSessionResult(options, round.order, ended, facts);
    if (result.kind !== 'accepted' || result.handoff.kind !== 'done') return { result };
    const problem =
      problemWithComment(options, card, round, result.handoff, worktree) ??
      planningFilesProblem(card, round, result.handoff, progress, worktree);
    const planning = problem ?? readPlanning(card, round, result.handoff, progress, worktree);
    if ('refused' in planning) return { result: { kind: 'refused', refused: redacted(planning.refused, options) } };
    return { result, ...planning };
  } catch (err) {
    return { result: brokenTool(err, options) };
  }
}

// The Tech lead can say of a comment only what the user or the code says.
function problemWithComment(
  options: ResultOptions,
  { said }: CardOnTeam,
  { step }: Round,
  handoff: DoneHandoff,
  { path }: CardWorktree,
): Refusal | null {
  return step.builtAs.type === 'comment' ? sourceProblem(redactedAll(handoff, options), said, path) : null;
}

function factsOf(
  card: CardOnTeam,
  { step, startCommit, baseAtStart, earlierSessions }: Round,
  progress: Progress,
  worktree: CardWorktree,
): RoundFacts {
  const { plan, events } = progress;
  return {
    startCommit,
    base: { atStart: baseAtStart, now: worktree.baseInBranch() },
    byOthers: commitsOfOthers(events, startCommit),
    reviewed: step.reviewed === null ? null : reviewedWork(step.reviewed, worktree),
    earlierSessionIds: earlierSessions,
    criteria: criteriaThatCount(progress, card.criteria),
    designFiles: card.designFiles,
    testFiles: step.role === 'engineer' ? testFilesOf(step.task, plan?.tasks ?? null) : [],
    mustChangeDocs: mustChangeDocs(events),
    isAfterCodeFinding: isAfterCodeFinding(events),
  };
}

function reviewedWork({ startCommit: from, endCommit: to }: AcceptedRound, worktree: CardWorktree) {
  return { from, to, base: { atStart: worktree.baseInBranch(from), now: worktree.baseInBranch(to) } };
}

function testFilesOf(task: TaskRef, plan: readonly PlanTask[] | null): string[] {
  if (task === 'card') return testFilesOfEveryTask(plan);
  const planned = plan?.find(({ n }) => n === task);
  if (planned === undefined) throw new Error(`the Engineer built task ${task}, which is not in the plan`);
  return planned.tests;
}

function testFilesOfEveryTask(plan: readonly PlanTask[] | null): string[] {
  if (plan === null) throw new Error('the Engineer worked on the whole card, which has no plan');
  return [...new Set(plan.flatMap(({ tests }) => tests))];
}
