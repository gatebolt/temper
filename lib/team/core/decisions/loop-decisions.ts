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
  const judged = loopJudgedBy(result.role, result.task);
  if (judged === null || isBlocking(result)) return counters;
  return withoutLoops(counters, result.role === 'reviewer' ? [judged, `fault:${result.task}`] : [judged]);
}

export function withoutLoops(counters: Counters, over: readonly LoopKey[]): Counters {
  const { lastRaised } = counters;
  return {
    ...counters,
    lastRaised: lastRaised !== null && over.includes(lastRaised.loop) ? null : lastRaised,
    decidedLoops: counters.decidedLoops.filter((loop) => !over.includes(loop)),
    loopDecisions: counters.loopDecisions.filter(({ loop }) => !over.includes(loop)),
  };
}

export function decisionsFor(session: SessionPlan, { loopDecisions }: Counters): UnreadAnswer[] {
  return loopDecisions.filter(({ loop }) => concerns(loop, session)).map(({ answer }) => answer);
}

export function notYetGiven(answers: readonly UnreadAnswer[], given: readonly Restart[]): UnreadAnswer[] {
  return answers.filter((answer) => !given.some((restart) => isSameAnswer(restart, answer)));
}

// A loop that names no task is about the whole card.
function concerns(loop: LoopKey, { task }: SessionPlan): boolean {
  const [, about = 'card'] = loop.split(':');
  return about === String(task);
}

function isSameAnswer(restart: Restart, { from, questions, answer }: UnreadAnswer): boolean {
  return (
    restart.reason === 'answer' &&
    restart.from === from &&
    restart.answer === answer &&
    asksTheSame(restart.questions, questions)
  );
}
