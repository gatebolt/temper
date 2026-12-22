import type { Handoff, Refusal } from '../types.ts';
import type { Counters, EventOf, Session, SessionEnd, Waiting } from './types.ts';

export type SessionEnded = EventOf<'session-ended'>;
type Stopping = NonNullable<Counters['stopping']>;
export type Ending = {
  session: Session;
  event: SessionEnded;
  stopping: Stopping | null;
  how: string;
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
  return { session, event, stopping, how: howItEnded(event, stopping), pauseCause: pauseCauseOf(event.end) };
}

export function isHandoff(result: SessionEnded['result']): result is Handoff {
  return result !== null && 'kind' in result;
}

export function isRefusal(result: SessionEnded['result']): result is Refusal {
  return result !== null && 'refused' in result;
}

export function waitingAfter(ending: Ending, earlierFailures: readonly string[] = []): Waiting {
  const { session, event } = ending;
  const cause = whyItStartsAgain(ending);
  const lastFailure = earlierFailures.at(-1);
  const because = lastFailure === undefined ? cause : `${cause}; the try before that failed: ${lastFailure}`;
  return { session, because, restartAs: 'retry', openQuestions: [], savedCommit: event.savedCommit };
}

function whyItStartsAgain({ event: { result }, stopping, how }: Ending): string {
  if (stopping === null) return how;
  const stopped = stoppedText(stopping);
  return isHandoff(result) && result.kind !== 'done'
    ? `${stopped}, after it ${UNFINISHED_REPORT[result.kind]}`
    : stopped;
}

function stoppedText({ because }: Stopping): string {
  return `stopped, because ${because}`;
}

function howItEnded({ result, end }: SessionEnded, stopping: Stopping | null): string {
  if (isHandoff(result)) return HOW_A_HANDOFF_ENDED[result.kind];
  const pauseCause = pauseCauseOf(end);
  if (pauseCause !== null) return pauseCause;
  if (stopping !== null) return stoppedText(stopping);
  if (end.kind === 'stopped') return 'stopped by the watcher';
  if (isRefusal(result)) return `wrote a handoff that was refused: ${result.refused}`;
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
