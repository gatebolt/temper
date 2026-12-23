import { HostError } from '../githost/github.ts';
import { ClaudeMissing } from '../watch/refusals.ts';
import { RoleNotStarted } from './role-session.ts';
import { isKaneoFailure, refusedForGood } from './ticket-writer.ts';

// The watcher waits for Kaneo and GitHub to come back, and stops when claude is missing. Null is a failure that would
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
  if (failure instanceof ClaudeMissing) return `temper cannot go on: ${reason}`;
  const service = isKaneoFailure(failure) ? 'Kaneo' : 'GitHub';
  return `temper waits for ${service}, and tries again at every poll: ${reason}`;
}
