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
  const { lastRaised } = counters;
  return {
    ...counters,
    lastRaised: lastRaised?.loop === settled ? null : lastRaised,
    decidedLoops: counters.decidedLoops.filter((loop) => loop !== settled),
    loopDecisions: counters.loopDecisions.filter(({ loop }) => loop !== settled),
  };
}

export function decisionsFor(session: SessionPlan, { loopDecisions }: Counters): UnreadAnswer[] {
  return loopDecisions.filter(({ loop }) => concerns(loop, session)).map(({ answer }) => answer);
}

export function notYetGiven(answers: readonly UnreadAnswer[], given: readonly Restart[]): UnreadAnswer[] {
  return answers.filter((answer) => !given.some((restart) => isSameAnswer(restart, answer)));
}

// The review of a plan task concerns that task alone; every other loop is about the whole card.
function concerns(loop: LoopKey, { task }: SessionPlan): boolean {
  return loop === `review:${task}` || (task === 'card' && !loop.startsWith('review:'));
}

function isSameAnswer(restart: Restart, { from, questions, answer }: UnreadAnswer): boolean {
  return (
    restart.reason === 'answer' &&
    restart.from === from &&
    restart.answer === answer &&
    asksTheSame(restart.questions, questions)
  );
}
