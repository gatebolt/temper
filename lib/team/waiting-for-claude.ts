import type { Memo, StatusFile } from '../watch/types.ts';
import { blocked, worktreeOf, type Advance, type Build, type PhaseOf } from './build.ts';
import { goOnAfterWait } from './core/decisions/claude-trouble.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { stopped } from './core/decisions/stops.ts';
import { waitsForClaude, whyWaitsForClaude } from './core/ticket/story-changes.ts';
import { orderRole } from './order-role.ts';
import { placeOnCard } from './progress-on-card.ts';
import { soFarOf, workerOf } from './round.ts';
import { branchProblem } from './temper-steps.ts';
import { saveUnfinishedWork } from './unfinished-work.ts';

export const mayStartRole = (m: Memo): boolean => m.claudeHold === null;

type Waiting = PhaseOf<'waiting-for-claude'>;

// PROGRESS and the open round stay those of the role, so whatever stops the card meanwhile stops it as if the role were
// at work.
export async function waitForClaude(build: Build, phase: Waiting): Promise<Advance> {
  const { round, wait, isSaved } = phase;
  const isOver = isSaved && build.o.now() >= wait.until;
  if (isSaved && !isOver) {
    await tellTheCard(build, phase);
    return { phase };
  }
  const worktree = worktreeOf(build);
  const problem = branchProblem(worktree, workerOf(round));
  if (problem !== null) return blocked(stopped(problem, build.branch));
  if (isOver) return goOn(build, phase);
  const commit = saveUnfinishedWork(round, build.onTeam.slug, worktree);
  return { phase: { ...phase, isSaved: true }, changes: { isWorkSaved: build.isWorkSaved || commit !== null } };
}

export function whatItWaitsFor({ phase, card }: Pick<Build, 'phase' | 'card'>): StatusFile['waitsFor'] {
  if (phase.kind !== 'waiting-for-claude') return null;
  const { waitedFor, until } = phase.wait;
  return { what: waitedFor, until: new Date(until).toISOString(), ticket: card.ticket };
}

async function tellTheCard(build: Build, { round, wait, errorText }: Waiting): Promise<void> {
  const next = workerOf(round);
  const place = placeOnCard(build, {
    events: build.progress.events,
    now: { kind: 'role', worker: round.step, soFar: soFarOf(round) },
    because: whyWaitsForClaude(wait),
    next,
  });
  await build.ticket.tryToWrite({ ...waitsForClaude(wait, errorText), next, prUrl: build.prUrl, ...place });
}

// Files that the role may not commit are still there, and it goes on with them, as in a second try.
function goOn(build: Build, { round }: Waiting): Advance {
  const progress = goOnAfterWait(build.progress, soFarOf(round));
  const step = nextStep(progress);
  if (step.kind !== 'run') throw new Error(`${workerOf(round)} waited for Claude, but the next step is ${step.kind}`);
  const advance = orderRole(build, step);
  if (advance.phase.kind !== 'ordered') return advance;
  return { ...advance, changes: { progress, openRound: null } };
}
