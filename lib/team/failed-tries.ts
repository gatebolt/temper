import { failedTwice, stopAfter } from './core/decisions/stops.ts';
import { cutTo, type NeedsYou } from './core/ticket/needs-you.ts';
import type { SessionResult, TryAgain } from './core/types.ts';
import type { Unavailable } from './core/why-ended.ts';
import type { Round } from './round.ts';
import { isUnaccepted, whyTryAgain } from './session-result.ts';

type Verdict = { problem: NeedsYou | null; tryAgain: TryAgain | null };

const LONGEST_ERROR = 3_000;
const WHY_NO_CLAUDE: Record<Unavailable['kind'], string> = {
  limit: 'Claude takes no requests now, as a limit was reached',
  outage: 'Claude could not be reached, or did not work',
  login: 'Claude did not accept the sign-in on this machine',
  billing: "Claude can't be used because of a billing problem",
};

// `errorText` goes into a note that is committed, so it must be redacted already.
export function verdictOn(round: Round, result: SessionResult, errorText: string, branch: string): Verdict {
  if (result.kind === 'unavailable') return stopWithoutClaude(round, result.why, errorText, branch);
  if (isUnaccepted(result)) return afterFailure(round, { how: 'refused', why: whyTryAgain(result) }, branch);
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

function stopWithoutClaude({ step }: Round, { kind }: Unavailable, errorText: string, branch: string): Verdict {
  const why = [WHY_NO_CLAUDE[kind], errorText].filter((line) => line !== '').join('\n');
  return { problem: stopAfter(step, { kind: 'died', isCrash: false }, why, branch), tryAgain: null };
}
