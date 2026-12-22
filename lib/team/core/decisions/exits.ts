import type { SessionEnd } from './types.ts';

type RateLimit = { status: string; resetsAt: number | null; errorCode: string | null };
type RejectedRateLimit = RateLimit & { status: 'rejected' };
export type ProcessEnd = {
  stoppedByWatcher: boolean;
  resultIsError: boolean | null;
  errorText: string;
  apiError: string | null;
  apiStatus: number | null;
  rateLimit: RateLimit | null;
};

const TOO_MANY_REQUESTS_STATUS = 429;
const OUTAGE_ERRORS: ReadonlySet<string | null> = new Set(['overloaded', 'server_error']);
const LOWEST_SERVER_ERROR_STATUS = 500;
const NO_ACCESS_ERRORS: ReadonlySet<string | null> = new Set([
  'authentication_failed',
  'oauth_org_not_allowed',
  'account_on_hold',
  'billing_error',
  'cloud_credential_error',
]);

export function sessionEnd(end: ProcessEnd): SessionEnd {
  if (end.resultIsError === false) return { kind: 'finished' };
  if (end.stoppedByWatcher) return { kind: 'stopped' };
  if (hitLimit(end)) return limitEnd(end);
  if (isOutage(end)) return { kind: 'outage' };
  if (NO_ACCESS_ERRORS.has(end.apiError)) return { kind: 'no-access', error: end.errorText };
  return { kind: 'died', error: end.errorText };
}

function hitLimit({ apiError, apiStatus, rateLimit }: ProcessEnd): boolean {
  return isRejected(rateLimit) || apiError === 'rate_limit' || apiStatus === TOO_MANY_REQUESTS_STATUS;
}

function limitEnd({ rateLimit, errorText }: ProcessEnd): SessionEnd {
  if (rateLimit?.errorCode === 'credits_required') return { kind: 'no-access', error: errorText };
  return { kind: 'usage-limit', resetsAt: isRejected(rateLimit) ? rateLimit.resetsAt : null };
}

function isRejected(rateLimit: RateLimit | null): rateLimit is RejectedRateLimit {
  return rateLimit?.status === 'rejected';
}

function isOutage({ apiError, apiStatus }: ProcessEnd): boolean {
  return OUTAGE_ERRORS.has(apiError) || (apiStatus !== null && apiStatus >= LOWEST_SERVER_ERROR_STATUS);
}
