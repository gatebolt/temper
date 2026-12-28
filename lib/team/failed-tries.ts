import { failedTwice, stopAfter } from './core/decisions/stops.ts';
import { cutTo, type NeedsYou } from './core/ticket/needs-you.ts';
import type { SessionResult, TryAgain } from './core/types.ts';
import type { Round } from './round.ts';
import { isUnaccepted, whyTryAgain } from './session-result.ts';

type ResultOfRole = Exclude<SessionResult, { kind: 'unavailable' }>;
export type Verdict = { problem: NeedsYou | null; tryAgain: TryAgain | null };

const LONGEST_ERROR = 3_000;

// Both texts go into a note that is committed, so they must be redacted already.
export function verdictOn(
  round: Round,
  result: ResultOfRole,
  { errorText, stuckBecause }: { errorText: string; stuckBecause: string | null },
  branch: string,
): Verdict {
  if (isUnaccepted(result)) return afterFailure(round, { how: 'refused', why: whyTryAgain(result) }, branch);
  if (result.kind === 'died' && stuckBecause !== null) {
    return afterFailure(round, { how: 'stuck', why: cutTo(LONGEST_ERROR, stuckBecause) }, branch);
  }
  if (result.kind === 'died' && result.isCrash) {
    return afterFailure(round, { how: 'crashed', why: whyCrashed(errorText) }, branch);
  }
  return { problem: stopAfter(round.step, result, errorText, branch), tryAgain: null };
}

function afterFailure({ step, order, failedTries }: Round, failed: TryAgain, branch: string): Verdict {
  if (failedTries.length === 0) return { problem: null, tryAgain: failed };
  const tries = [...failedTries, { sessionId: order.invocation.sessionId, ...failed }];
  return { problem: failedTwice(step, tries, branch), tryAgain: null };
}

function whyCrashed(errorText: string): string {
  return errorText === '' ? 'it gave no error' : cutTo(LONGEST_ERROR, errorText);
}
