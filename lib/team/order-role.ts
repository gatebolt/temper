import { existsSync } from 'node:fs';
import { findTranscript } from '../transcripts.ts';
import { costOver } from '../watch/card-state.ts';
import type { CycleOptions } from '../watch/types.ts';
import { blocked, worktreeOf, type Advance, type Build, type PhaseOf } from './build.ts';
import type { RoleStep } from './core/decisions/role-step.ts';
import { stopped, withDetails } from './core/decisions/stops.ts';
import { roleSessionFiles } from './role-command.ts';
import { orderRound, secondTry, workerOf } from './round.ts';
import { budgetOf } from './session-accounts.ts';
import { redactedAll } from './session-result.ts';
import { branchProblem } from './temper-steps.ts';
import { saveUnfinishedWork } from './unfinished-work.ts';

// These quote reports, plans, landing logs, comments and file names.
function withoutSecrets(step: RoleStep, o: CycleOptions): RoleStep {
  const { note, decision, answers, cardSplit, docsCriteria, rootCause, leftOpen } = step;
  return { ...step, ...redactedAll({ note, decision, answers, cardSplit, docsCriteria, rootCause, leftOpen }, o) };
}

export function orderRole(build: Build, step: RoleStep): Advance {
  const { o, branch, onTeam } = build;
  const problem = costProblem(build);
  if (problem !== null) return blocked(stopped(problem, branch));
  const ordered = withSessionsHere(withoutSecrets(step, o), o);
  return { phase: { kind: 'ordered', round: orderRound(onTeam, ordered, worktreeOf(build)) } };
}

// On another computer, or without its state folder, temper has no log of an earlier session to read proof from.
function withSessionsHere(step: RoleStep, o: CycleOptions): RoleStep {
  if (step.soFar === null) return step;
  const isHere = (id: string) =>
    findTranscript(o.home, id, o.env) !== null && existsSync(roleSessionFiles(o, id).snapshots);
  return { ...step, soFar: { ...step.soFar, sessions: step.soFar.sessions.filter(isHere) } };
}

// What a refused try left uncommitted stays so: the refusal can be about just that.
export function orderSecondTry(build: Build, { round, failed }: PhaseOf<'trying-again'>): Advance {
  const worktree = worktreeOf(build);
  const problem = branchProblem(worktree, workerOf(round)) ?? costProblem(build);
  if (problem !== null) return blocked(stopped(problem, build.branch));
  const commit = failed.how === 'refused' ? null : saveUnfinishedWork(round, build.onTeam.slug, worktree);
  return {
    phase: { kind: 'ordered', round: secondTry(round, failed, worktree) },
    changes: { isWorkSaved: build.isWorkSaved || commit !== null },
  };
}

function costProblem({ o, card }: Build): string | null {
  const cost = costOver(o, budgetOf(o, card));
  return cost === null ? null : withDetails('The card has reached its cost limit', [cost]);
}
