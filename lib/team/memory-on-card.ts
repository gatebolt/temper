import type { CycleOptions } from '../watch/types.ts';
import type { Build } from './build.ts';
import type { ContextSize } from './core/context-size.ts';
import { droppedTasks, finishedTasks } from './core/decisions/history.ts';
import { percentOf, warnsAt } from './core/memory-limit.ts';
import { atLineStart } from './core/parties.ts';
import type { PlanTask } from './core/plan.ts';
import { splitOf } from './core/roles/tech-lead.ts';
import { estimatesInWords } from './core/task-estimate.ts';
import {
  resultAtEnd,
  wasFullInWords,
  withFullMemory,
  withResults,
  type FullMemory,
} from './core/ticket/full-memory.ts';
import { whereRoleWorks } from './core/ticket/split-story.ts';
import { alsoTold } from './core/ticket/story-changes.ts';
import type { CardStory } from './core/ticket/story.ts';
import { nextAfter, type FullSession } from './full-memory.ts';
import type { EndedRole, OnTeam, RoleWork } from './role-steps.ts';
import { workerOf, type Round } from './round.ts';
import { reasonOf } from './session-result.ts';

type InSession = { at: number; worker: string; sessionId: string; context: ContextSize; limit: number };
type HowItWentOn = Pick<FullMemory, 'saved' | 'did' | 'result'>;

// The steps stay as they are when there is nothing to warn of, or when the session has its warning.
export function nearlyFull({ steps }: CardStory, session: InSession): Pick<CardStory, 'steps'> {
  const { at, worker, sessionId, context, limit } = session;
  const { peakTokens, compactions } = context;
  const isNearlyFull = peakTokens >= warnsAt(limit) && compactions.length === 0;
  if (!isNearlyFull || steps.some((step) => step.nearlyFull === sessionId)) return { steps };
  const size = `${percentOf(limit, peakTokens)}% of its memory: ${peakTokens} of ${limit} tokens`;
  const text = `${atLineStart(worker)} has filled ${size}`;
  return { steps: [...steps, { at, text, cost: 'none', nearlyFull: sessionId }] };
}

// It never throws, as the role goes on whatever Kaneo takes: the next write brings what this one could not.
export async function tellGoesOn({ o, ticket }: Build, round: Round, full: FullSession): Promise<void> {
  const block = blockOf(o, round, full, { saved: null, did: 'carry-on', result: null });
  const told = [wasFullInWords(workerOf(round), 'carry-on')];
  try {
    const isWritten = await ticket.tryToWrite(
      whereRoleWorks(ticket.story(), (before) => ({
        ...alsoTold(before, full.at, told),
        fullMemory: withFullMemory(before.fullMemory, block),
      })),
    );
    if (!isWritten) ticket.keepUnwritten();
  } catch {
    ticket.keepUnwritten();
  }
}

export function memoryAtEnd(
  o: CycleOptions,
  role: EndedRole,
  story: CardStory,
): Pick<CardStory, 'steps' | 'fullMemory'> {
  const { round, ended, full, estimates } = role;
  const before = withResultOf(role, story.fullMemory);
  const fullMemory = full === null ? before : withFullMemory(before, blockOf(o, round, full, howItWentOn(role, full)));
  const wasFull = full?.did === 'role-had-ended' ? wasFullInWords(workerOf(round), 'role-had-ended') : null;
  const told = [wasFull, estimates].filter((text) => text !== null);
  return { ...alsoTold(story, ended.endedAt, told), fullMemory };
}

function withResultOf({ round, accepted }: EndedRole, before: FullMemory[]): FullMemory[] {
  if (accepted === null) return before;
  const { role, task, note } = round.step;
  return withResults(before, { role, task, split: splitOf(note, accepted.handoff.fields) });
}

function howItWentOn({ round, ended, result, filled, savedAt }: EndedRole, full: FullSession): HowItWentOn {
  if (full.did === 'role-had-ended') {
    const did = ended.stoppedByWatcher ? 'role-was-stopped' : full.did;
    return { saved: savedAt, did, result: resultAtEnd(round.step.role, result) };
  }
  // Without its work saved, neither the Tech lead nor a fresh role goes on: the card stops.
  const isStopped = nextAfter(full) !== null && filled === null;
  return { saved: savedAt, did: isStopped ? 'ask-user' : full.did, result: null };
}

function blockOf(
  { limits }: CycleOptions,
  { step }: Round,
  { at, tokens }: FullSession,
  wentOn: HowItWentOn,
): FullMemory {
  return { at, role: step.role, task: step.task, tokens, limit: limits.contextTokens, ...wentOn };
}

// Null without a new plan. It never throws, as an estimate stops no work.
export function estimatesFor(
  { o, card }: RoleWork,
  { progress, worktree }: OnTeam,
  plan: readonly PlanTask[] | undefined,
): string | null {
  if (plan === undefined) return null;
  try {
    const { events } = progress;
    const finished = finishedTasks({ plan, events });
    const dropped = droppedTasks(events);
    const toBuild = plan.filter((task) => !finished.includes(task) && !dropped.has(task.n));
    return estimatesInWords(toBuild, worktree.fileSizesAt('HEAD'), o.limits.contextTokens);
  } catch (err) {
    o.post(`${card.ticket} watch: note — the size of its tasks is not on the card: ${reasonOf(err, o)}`);
    return null;
  }
}
