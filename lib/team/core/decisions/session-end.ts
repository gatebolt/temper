import { SPLIT } from '../roles/tech-lead.ts';
import type { DoneHandoff } from '../types.ts';
import { precededBy, wait } from './build-decision.ts';
import { isBlocking } from './card-history.ts';
import { progressLabels, roleAtWork, roleComment } from './display.ts';
import { blockWithNoRule, nextAction } from './next-action.ts';
import type { CardFacts, Counters, Decision, EventOf, EventSituation, Session } from './types.ts';

type SessionEnded = EventOf<'session-ended'>;
type Result = SessionEnded['result'];

export function endSession({ facts, counters, event }: EventSituation<SessionEnded>): Decision {
  const { running, looking } = counters;
  if (running?.sessionId === event.sessionId)
    return endRunning(facts, { ...counters, running: null }, { session: running, event });
  if (looking?.sessionId === event.sessionId)
    return blockUnknownEnd(facts, { ...counters, looking: null }, looking, 'ended a look at a quiet session');
  return wait(counters, `Session ${event.sessionId} is not at work on this card, so its end changes nothing.`);
}

function endRunning(
  facts: CardFacts,
  counters: Counters,
  { session, event }: { session: Session; event: SessionEnded },
): Decision {
  const { result, costUsd } = event;
  const how = howItEnded(result);
  const end = { costUsd, summary: summaryOf(result), how };
  const comment = { kind: 'comment', text: roleComment(session, end, facts.costUsd) } as const;
  return precededBy([comment], afterEnd(facts, counters, { session, result, how }));
}

function afterEnd(
  facts: CardFacts,
  counters: Counters,
  { session, result, how }: { session: Session; result: Result; how: string },
): Decision {
  if (!isDone(result)) return blockUnknownEnd(facts, counters, session, how);
  if (result.fields[SPLIT.key] !== undefined) return blockUnknownEnd(facts, counters, session, 'split the card');
  const withResult = { ...facts, handoffs: handoffsWith(facts, result) };
  return precededBy(progressLabels(withResult), nextAction(withResult, withoutReviewedCardFix(counters, result)));
}

// Main may be merged in before the next card fix, so that fix needs a start of its own.
function withoutReviewedCardFix(counters: Counters, result: DoneHandoff): Counters {
  const isFixReviewed = result.role === 'reviewer' && result.task === 'card' && !isBlocking(result);
  if (!isFixReviewed) return counters;
  const openStarts = Object.entries(counters.taskStarts).filter(([task]) => task !== result.task);
  return { ...counters, taskStarts: Object.fromEntries(openStarts) };
}

function blockUnknownEnd(facts: CardFacts, counters: Counters, session: Session, how: string): Decision {
  const { role, task, round } = session;
  const why = `${roleAtWork(session)} ${how}`;
  return blockWithNoRule(facts, counters, { event: 'session-ended', why, about: { role, task, round } });
}

function handoffsWith({ handoffs }: CardFacts, result: DoneHandoff): CardFacts['handoffs'] {
  const isAdded = handoffs.some(({ sessionId }) => sessionId === result.sessionId);
  return isAdded ? handoffs : [...handoffs, result];
}

function isDone(result: Result): result is DoneHandoff {
  return result !== null && 'kind' in result && result.kind === 'done';
}

function summaryOf(result: Result): string | null {
  return result !== null && 'summary' in result ? result.summary : null;
}

function howItEnded(result: Result): string {
  if (result === null) return 'wrote no handoff';
  if ('refused' in result) return `wrote a handoff that was refused: ${result.refused}`;
  switch (result.kind) {
    case 'done':
      return 'finished';
    case 'stuck':
      return 'got stuck';
    case 'question':
      return 'asked a question';
  }
}
