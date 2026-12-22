import { needsAnswer } from '../roles/answer.ts';
import type { DoneHandoff, Party, Restart, TaskRef } from '../types.ts';
import { isBlocking } from './card-history.ts';
import type { Counters, LoopKey, SessionPlan, UnreadAnswer } from './types.ts';
import { asksTheSame } from './waiting-sessions.ts';

export function loopJudgedBy(judge: Party, task: TaskRef): LoopKey | null {
  switch (judge) {
    case 'reviewer':
      return `review:${task}`;
    case 'tech-writer':
      return 'docs';
    case 'qa':
    case 'check':
      return judge;
    default:
      return null;
  }
}

export function withDecisionKept(counters: Counters, answer: UnreadAnswer): Counters {
  const { lastRaised, loopDecisions } = counters;
  if (lastRaised === null || !asksTheSame(answer.questions, lastRaised.questions)) return counters;
  const { loop } = lastRaised;
  return { ...counters, loopDecisions: [...loopDecisions.filter((kept) => kept.loop !== loop), { loop, answer }] };
}

export function withoutSettledLoop(counters: Counters, result: DoneHandoff): Counters {
  const settled = loopJudgedBy(result.role, result.task);
  if (settled === null || isBlocking(result)) return counters;
  return {
    ...counters,
    decidedLoops: counters.decidedLoops.filter((loop) => loop !== settled),
    loopDecisions: counters.loopDecisions.filter(({ loop }) => loop !== settled),
  };
}

export function decisionsNotYetGiven(
  session: SessionPlan,
  { loopDecisions }: Counters,
  given: readonly Restart[],
): UnreadAnswer[] {
  const loops = loopsOf(session);
  return loopDecisions
    .filter(({ loop }) => loops.includes(loop))
    .map(({ answer }) => answer)
    .filter((answer) => !given.some((restart) => isSameAnswer(restart, answer)));
}

// A session belongs to the loop it judges, and to the loop whose findings its note tells it to fix.
function loopsOf({ role, task, note }: SessionPlan): (LoopKey | null)[] {
  const judged = loopJudgedBy(role, task);
  return note === null || needsAnswer(note) ? [judged] : [judged, loopJudgedBy(note.from, task)];
}

function isSameAnswer(restart: Restart, { from, questions, answer }: UnreadAnswer): boolean {
  return (
    restart.reason === 'answer' &&
    restart.from === from &&
    restart.answer === answer &&
    asksTheSame(restart.questions, questions)
  );
}
