import type { CardFacts, Counters } from './types.ts';

export const SESSION_IS_RUNNING = 'A session is still running on this card.';
export const DEPENDS_ON_BLOCKED = 'A card that this one depends on is Blocked.';
export const ON_HOLD = 'The card is on hold for the user.';

export function whyNothingStarts({ dependsOnBlocked }: CardFacts, counters: Counters): string | null {
  if (counters.running !== null) return SESSION_IS_RUNNING;
  if (counters.onHold) return ON_HOLD;
  if (dependsOnBlocked) return DEPENDS_ON_BLOCKED;
  return counters.waiting.length > 0 ? 'Another session has to start again first.' : null;
}
