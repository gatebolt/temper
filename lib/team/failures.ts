import { HostError } from '../githost/host-error.ts';
import { ClaudeMissing } from '../watch/refusals.ts';
import { waitsFor } from './core/ticket/story-changes.ts';
import { RoleNotStarted } from './role-session.ts';
import { isKaneoFailure, refusedForGood } from './ticket-writer.ts';

// The watcher waits for Kaneo, GitHub and the program claude to come back. Null is a failure that would
// come back at every poll, until a person puts it right: it stops the card.
export function failureForTheWatcher(err: unknown): unknown {
  const failure = err instanceof RoleNotStarted ? err.cause : err;
  return isOutOfReach(failure) || failure instanceof ClaudeMissing ? failure : null;
}

function isOutOfReach(err: unknown): boolean {
  if (isKaneoFailure(err)) return !refusedForGood(err);
  return err instanceof HostError && err.kind === 'transient';
}

export function waitingInWords(failure: unknown, reason: string): string {
  if (failure instanceof ClaudeMissing) return 'temper waits for the program claude, which is missing now';
  return waitsFor(isKaneoFailure(failure) ? 'Kaneo' : 'GitHub', reason);
}
