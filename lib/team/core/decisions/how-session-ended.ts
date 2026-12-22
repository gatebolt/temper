import type { Handoff, Refusal } from '../types.ts';
import type { Counters, EventOf, Session, SessionEnd, Waiting } from './types.ts';
import { lastSavedCommit } from './waiting-sessions.ts';

export type SessionEnded = EventOf<'session-ended'>;
type Stopping = NonNullable<Counters['stopping']>;
export type Ending = {
  session: Session;
  event: SessionEnded;
  stopping: Stopping | null;
  how: string;
  isRefusedSplit: boolean;
  pauseCause: string | null;
};

const HOW_A_HANDOFF_ENDED: Record<Handoff['kind'], string> = {
  done: 'finished',
  stuck: 'got stuck',
  question: 'asked a question',
};

const UNFINISHED_REPORT: Record<Exclude<Handoff['kind'], 'done'>, string> = {
  stuck: 'reported being stuck',
  question: 'asked a question',
};

export function endingOf(session: Session, event: SessionEnded, stopping: Stopping | null): Ending {
  return {
    session,
    event,
    stopping,
    how: howItEnded(event, stopping),
    isRefusedSplit: false,
    pauseCause: pauseCauseOf(event.end),
  };
}

export function refusedText(why: string): string {
  return `wrote a handoff that was refused: ${why}`;
}

export function isHandoff(result: SessionEnded['result']): result is Handoff {
  return result !== null && 'kind' in result;
}

export function isRefusal(result: SessionEnded['result']): result is Refusal {
  return result !== null && 'refused' in result;
}

export function wasStopped({ event, stopping }: Pick<Ending, 'event' | 'stopping'>): boolean {
  return stopping !== null || event.end.kind === 'stopped';
}

export function waitingAfter(ending: Ending, earlierFailures: readonly string[] = []): Waiting {
  const { session, event } = ending;
  const cause = whyItStartsAgain(ending);
  const lastFailure = earlierFailures.at(-1);
  const savedCommit = event.savedCommit ?? lastSavedCommit(session);
  const because = lastFailure === undefined ? cause : `${cause}; the try before that failed: ${lastFailure}`;
  return { session, because, restartAs: 'retry', openQuestions: [], savedCommit };
}

function whyItStartsAgain(ending: Ending): string {
  if (!wasStopped(ending)) return ending.how;
  const { result } = ending.event;
  const stopped = stoppedText(ending.stopping);
  return isHandoff(result) && result.kind !== 'done'
    ? `${stopped}, after it ${UNFINISHED_REPORT[result.kind]}`
    : stopped;
}

function stoppedText(stopping: Stopping | null): string {
  return stopping === null ? 'stopped by the watcher' : `stopped, because ${stopping.because}`;
}

function howItEnded(event: SessionEnded, stopping: Stopping | null): string {
  const { result, end } = event;
  if (isHandoff(result)) return HOW_A_HANDOFF_ENDED[result.kind];
  const pauseCause = pauseCauseOf(end);
  if (pauseCause !== null) return pauseCause;
  if (wasStopped({ event, stopping })) return stoppedText(stopping);
  if (isRefusal(result)) return refusedText(result.refused);
  return end.kind === 'died' ? `crashed: ${end.error}` : 'wrote no handoff';
}

function pauseCauseOf(end: SessionEnd): string | null {
  switch (end.kind) {
    case 'usage-limit':
      return 'hit the usage limit';
    case 'outage':
      return 'was cut off by an outage of the Claude API';
    case 'no-access':
      return `lost access to Claude: ${end.error}`;
    default:
      return null;
  }
}
