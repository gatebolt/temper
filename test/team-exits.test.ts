import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionEnd, type ProcessEnd } from '../lib/team/core/decisions/exits.ts';
import type { SessionEnd } from '../lib/team/core/decisions/types.ts';

const ERROR_TEXT = 'the last lines of the error output';
const RESETS_AT = 1_798_000_000;
const FAILED: ProcessEnd = {
  stoppedByWatcher: false,
  resultIsError: true,
  errorText: ERROR_TEXT,
  apiError: null,
  apiStatus: null,
  rateLimit: null,
};
const REJECTED = { status: 'rejected', resetsAt: RESETS_AT, errorCode: null };
const NO_CREDITS = { ...REJECTED, errorCode: 'credits_required' };

const FINISHED: SessionEnd = { kind: 'finished' };
const STOPPED: SessionEnd = { kind: 'stopped' };
const OUTAGE: SessionEnd = { kind: 'outage' };
const DIED: SessionEnd = { kind: 'died', error: ERROR_TEXT };
const NO_ACCESS: SessionEnd = { kind: 'no-access', error: ERROR_TEXT };

const cases: [string, Partial<ProcessEnd>, SessionEnd][] = [
  ['a good result', { resultIsError: false }, FINISHED],
  ['a good result after a rejected event', { resultIsError: false, rateLimit: REJECTED }, FINISHED],
  ['a good result as the watcher stopped it', { resultIsError: false, stoppedByWatcher: true }, FINISHED],
  ['stopped by the watcher with no result', { stoppedByWatcher: true, resultIsError: null }, STOPPED],
  ['stopped by the watcher after a rejected event', { stoppedByWatcher: true, rateLimit: REJECTED }, STOPPED],
  ['a rejected event', { rateLimit: REJECTED }, { kind: 'usage-limit', resetsAt: RESETS_AT }],
  [
    'a rejected event with no reset time',
    { rateLimit: { ...REJECTED, resetsAt: null } },
    { kind: 'usage-limit', resetsAt: null },
  ],
  ['a rate_limit error with no event', { apiError: 'rate_limit' }, { kind: 'usage-limit', resetsAt: null }],
  [
    'a rejected event before a server error',
    { rateLimit: REJECTED, apiStatus: 500 },
    { kind: 'usage-limit', resetsAt: RESETS_AT },
  ],
  ['a status of 429 with no typed error or event', { apiStatus: 429 }, { kind: 'usage-limit', resetsAt: null }],
  [
    'a status of 429 with an event for a window that was not hit',
    { apiStatus: 429, rateLimit: { ...REJECTED, status: 'allowed_warning' } },
    { kind: 'usage-limit', resetsAt: null },
  ],
  [
    'a status of 429 with a rejected event',
    { apiStatus: 429, rateLimit: REJECTED },
    { kind: 'usage-limit', resetsAt: RESETS_AT },
  ],
  ['a status of 429 that needs credits', { apiStatus: 429, rateLimit: NO_CREDITS }, NO_ACCESS],
  ['a rejection that needs credits', { rateLimit: NO_CREDITS }, NO_ACCESS],
  ['a rate_limit error that needs credits', { apiError: 'rate_limit', rateLimit: NO_CREDITS }, NO_ACCESS],
  ['an overloaded error', { apiError: 'overloaded' }, OUTAGE],
  ['a server_error', { apiError: 'server_error' }, OUTAGE],
  ['a status of 500', { apiStatus: 500 }, OUTAGE],
  ['a status of 529', { apiStatus: 529 }, OUTAGE],
  ['an authentication_failed error', { apiError: 'authentication_failed' }, NO_ACCESS],
  ['an oauth_org_not_allowed error', { apiError: 'oauth_org_not_allowed' }, NO_ACCESS],
  ['an account_on_hold error', { apiError: 'account_on_hold' }, NO_ACCESS],
  ['a billing_error', { apiError: 'billing_error' }, NO_ACCESS],
  ['a cloud_credential_error', { apiError: 'cloud_credential_error' }, NO_ACCESS],
  ['no result', { resultIsError: null }, DIED],
  ['an error result with nothing else', {}, DIED],
  ['another API error', { apiError: 'invalid_request' }, DIED],
  ['a status of 499', { apiStatus: 499 }, DIED],
  ['a usage warning', { rateLimit: { ...REJECTED, status: 'allowed_warning' } }, DIED],
  [
    'an error text that says "rate limit" with no typed field',
    { errorText: 'rate limit' },
    { kind: 'died', error: 'rate limit' },
  ],
];

for (const [what, end, expected] of cases) {
  test(`sessionEnd: ${what} is ${expected.kind}`, () => {
    assert.deepEqual(sessionEnd({ ...FAILED, ...end }), expected);
  });
}
