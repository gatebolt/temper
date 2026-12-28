import type { LimitReport } from './session-output.ts';

export type Unavailable =
  | { kind: 'limit'; resetsAt: number | null } // ms since 1970
  | { kind: 'outage' }
  | { kind: 'login' }
  | { kind: 'billing' };
export type EndCause = Unavailable | { kind: 'crash' } | { kind: 'setup' } | null; // null: it ended well, or temper stopped it

type Ended = {
  endedWell: boolean;
  stoppedByWatcher: boolean;
  apiError: string | null;
  apiFailure: { status: number | null } | null;
  limit: LimitReport | null;
};

const KIND_OF_API_ERROR = new Map<string | null, 'outage' | 'login' | 'billing' | 'setup'>([
  ['authentication_failed', 'login'],
  ['oauth_org_not_allowed', 'login'],
  ['cloud_credential_error', 'login'],
  ['billing_error', 'billing'],
  ['account_on_hold', 'billing'],
  ['overloaded', 'outage'],
  ['server_error', 'outage'],
  ['model_not_found', 'setup'],
]);
const TIMED_OUT = 408;
const TOO_MANY_REQUESTS = 429;
const FIRST_SERVER_ERROR = 500;

export function whyEnded({ endedWell, stoppedByWatcher, apiError, apiFailure, limit }: Ended): EndCause {
  if (endedWell || stoppedByWatcher) return null;
  if (apiError === 'rate_limit') return whyLimited(limit);
  if (apiError === 'unknown' && apiFailure !== null && isOutage(apiFailure.status)) return { kind: 'outage' };
  return { kind: KIND_OF_API_ERROR.get(apiError) ?? 'crash' };
}

function whyLimited(limit: LimitReport | null): Unavailable {
  if (limit?.status !== 'rejected') return { kind: 'limit', resetsAt: null };
  return limit.needsCredits ? { kind: 'billing' } : { kind: 'limit', resetsAt: limit.resetsAt };
}

function isOutage(status: number | null): boolean {
  return status === null || status === TIMED_OUT || status === TOO_MANY_REQUESTS || status >= FIRST_SERVER_ERROR;
}
