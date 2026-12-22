import type { Handoff, Refusal } from '../types.ts';
import type { Counters, EventOf, Session, SessionEnd, Waiting } from './types.ts';

export type SessionEnded = EventOf<'session-ended'>;
export type Ending = {
  session: Session;
  event: SessionEnded;
  stopping: Counters['stopping'];
  how: string;
  pauseCause: string | null;
};

const HOW_A_HANDOFF_ENDED: Record<Handoff['kind'], string> = {
  done: 'finished',
  stuck: 'got stuck',
  question: 'asked a question',
};

export function endingOf(session: Session, event: SessionEnded, stopping: Counters['stopping']): Ending {
  return { session, event, stopping, how: howItEnded(event, stopping), pauseCause: pauseCauseOf(event.end) };
}

export function isHandoff(result: SessionEnded['result']): result is Handoff {
  return result !== null && 'kind' in result;
}

export function isRefusal(result: SessionEnded['result']): result is Refusal {
  return result !== null && 'refused' in result;
}

export function isHeld({ stopping }: Ending): boolean {
  return stopping?.then === 'wait';
}

export function waitingAfter({ session, event, how }: Ending): Waiting {
  return { session, because: how, restartAs: 'retry', savedCommit: event.savedCommit };
}

function howItEnded({ result, end }: SessionEnded, stopping: Counters['stopping']): string {
  if (isHandoff(result)) return HOW_A_HANDOFF_ENDED[result.kind];
  const pauseCause = pauseCauseOf(end);
  if (pauseCause !== null) return pauseCause;
  if (stopping !== null) return `stopped, because ${stopping.because}`;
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
