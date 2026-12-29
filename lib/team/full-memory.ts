import type { CycleOptions } from '../watch/types.ts';
import { worktreeOf, type Build, type PhaseOf } from './build.ts';
import { sizeInWords } from './core/context-size.ts';
import { lastFull, whenFull, type Filled, type WhenFull } from './core/decisions/when-full.ts';
import { say } from './quiet-look.ts';
import type { SessionEnded } from './role-session.ts';
import type { OnTeam } from './role-steps.ts';
import { resultOfRound } from './round-result.ts';
import { workerOf, type Round } from './round.ts';
import { reasonOf } from './session-result.ts';
import { hasCodeOfRoleSince, workSoFar, type WorkSoFar } from './work-so-far.ts';

// Of the session that runs now: how many full memories temper has handled, and the role's work at the last one. Null:
// it could not be read.
export type SeenMemory = { compactions: number; work: WorkSoFar | null };
export type FullSession = { at: number; tokens: number | null; did: WhenFull | 'role-had-ended' };
export type MemoryStep = { full: FullSession; seen: SeenMemory };
type NewWork = Pick<Filled, 'hasNewCommit' | 'hasNewFiles'> & Pick<SeenMemory, 'work'>;

export const NOTHING_SEEN: SeenMemory = { compactions: 0, work: null };

// Null when there is nothing new to act on. It never throws, as the role goes on whatever temper can't read.
export function lookAtMemory(build: Build, { round, session }: PhaseOf<'running'>): MemoryStep | null {
  const { o, progress, seenMemory } = build;
  const role = session.poll();
  if (o.signal?.aborted === true || role.state === 'ended') return null;
  const { compactions } = role.context;
  if (compactions.length <= seenMemory.compactions) return null;
  const { work, ...isNew } = newWorkOf(build, round);
  const timesInSession = seenMemory.compactions + 1;
  const did = whenFull(progress.events, { worker: round.step, ...isNew, timesInSession });
  const tokens = compactions.at(-1)?.tokensBefore ?? null;
  say(build, `note — the memory of ${workerOf(round)} was full, at ${sizeInWords(tokens)}: ${did}`);
  return { full: { at: o.now(), tokens, did }, seen: { compactions: compactions.length, work } };
}

function newWorkOf(build: Build, round: Round): NewWork {
  const { onTeam, progress, seenMemory } = build;
  try {
    const worktree = worktreeOf(build);
    const work = workSoFar(worktree, onTeam.slug);
    if (seenMemory.compactions === 0) {
      const from = lastFull(progress.events, round.step)?.tip ?? round.startCommit;
      return { work, hasNewCommit: hasCodeOfRoleSince(worktree, from), hasNewFiles: false };
    }
    const before = seenMemory.work;
    return { work, hasNewCommit: before?.commit !== work.commit, hasNewFiles: before?.files !== work.files };
  } catch (err) {
    say(build, `note — temper could not tell what ${workerOf(round)} has done so far: ${reasonOf(err, build.o)}`);
    return { work: null, hasNewCommit: true, hasNewFiles: true };
  }
}

// A role that has reported is done, though temper stopped it before its process ended.
export function asItEnded(o: CycleOptions, team: OnTeam, round: Round, ended: SessionEnded): SessionEnded {
  if (!ended.stoppedByWatcher) return ended;
  const byItself: SessionEnded = { ...ended, stoppedByWatcher: false, stoppedAfterReport: true, cause: null };
  const { card, progress, worktree } = team;
  try {
    worktree.removeIndexLock();
    worktree.deleteHalfWritten();
    const { result } = resultOfRound(o, card, round, byItself, progress, worktree);
    return result.kind === 'accepted' ? byItself : ended;
  } catch {
    // The settling meets the same error, and has its own stop for it.
    return ended;
  }
}

export function wasStoppedAsFull(full: FullSession | null): full is FullSession {
  return full !== null && full.did !== 'role-had-ended';
}

export function nextAfter(full: FullSession | null): 'split' | 'fresh' | null {
  return full?.did === 'split' || full?.did === 'fresh' ? full.did : null;
}
