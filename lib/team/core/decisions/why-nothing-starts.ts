import type { CardFacts, Counters } from './types.ts';

export const SESSION_IS_RUNNING = 'A session is still running on this card.';
export const DEPENDS_ON_BLOCKED = 'A card that this one depends on is Blocked.';
export const ON_HOLD = 'The card is on hold for the user.';

export function whyNothingStarts(facts: CardFacts, counters: Counters): string | null {
  if (counters.running !== null) return SESSION_IS_RUNNING;
  const whyItWaits = whyCardWaits(facts, counters);
  if (whyItWaits !== null) return whyItWaits;
  return counters.waiting.length > 0 ? 'Another session has to start again first.' : null;
}

export function whyCardWaits({ dependsOnBlocked }: CardFacts, { onHold }: Counters): string | null {
  if (onHold) return ON_HOLD;
  return dependsOnBlocked ? DEPENDS_ON_BLOCKED : null;
}
