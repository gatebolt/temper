import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOutputReader } from '../lib/team/core/session-output.ts';
import { whyEnded, type EndCause } from '../lib/team/core/why-ended.ts';

const RESETS_AT = 1_798_513_200;

const failedMessage = (error?: string, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  error,
  message: { content: [] },
});
const MESSAGE = failedMessage();
const limitEvent = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info });
const REJECTED = limitEvent({ status: 'rejected', resetsAt: RESETS_AT });
const ALLOWED = limitEvent({ status: 'allowed', resetsAt: RESETS_AT });
const GOOD_RESULT = { type: 'result', is_error: false };
const BAD_RESULT = { type: 'result', is_error: true };
const apiFailure = (status: number | null) => ({
  ...BAD_RESULT,
  terminal_reason: 'api_error',
  api_error_status: status,
});

function causeOf(events: readonly object[], { stoppedByWatcher = false } = {}): EndCause {
  const output = sessionOutputReader();
  for (const event of events) output.readLine(JSON.stringify(event));
  return whyEnded({
    endedWell: !stoppedByWatcher && output.finalReport()?.isError === false,
    stoppedByWatcher,
    apiError: output.apiError(),
    apiFailure: output.apiFailure(),
    limit: output.limit(),
  });
}

const failsWith = (error: string) => [failedMessage(error), BAD_RESULT];

for (const [what, events, expected] of [
  [
    'a usage limit gives its reset in ms',
    [REJECTED, ...failsWith('rate_limit')],
    { kind: 'limit', resetsAt: RESETS_AT * 1000 },
  ],
  [
    'a usage limit told after the message',
    [failedMessage('rate_limit'), REJECTED, BAD_RESULT],
    { kind: 'limit', resetsAt: RESETS_AT * 1000 },
  ],
  ['a limit without an event has no reset', failsWith('rate_limit'), { kind: 'limit', resetsAt: null }],
  [
    'a rejected limit that was allowed again has no reset',
    [REJECTED, ALLOWED, ...failsWith('rate_limit')],
    { kind: 'limit', resetsAt: null },
  ],
  [
    'a rejected limit without a time has no reset',
    [limitEvent({ status: 'rejected' }), ...failsWith('rate_limit')],
    { kind: 'limit', resetsAt: null },
  ],
  [
    'a rejected limit with a time that is no number has no reset',
    [limitEvent({ status: 'rejected', resetsAt: 'soon' }), ...failsWith('rate_limit')],
    { kind: 'limit', resetsAt: null },
  ],
  [
    'an event without its facts changes nothing',
    [REJECTED, { type: 'rate_limit_event' }, ...failsWith('rate_limit')],
    { kind: 'limit', resetsAt: RESETS_AT * 1000 },
  ],
  [
    'a limit that needs credits is a billing problem',
    [limitEvent({ status: 'rejected', errorCode: 'credits_required' }), ...failsWith('rate_limit')],
    { kind: 'billing' },
  ],
  ['billing_error', failsWith('billing_error'), { kind: 'billing' }],
  ['account_on_hold', failsWith('account_on_hold'), { kind: 'billing' }],
  ['authentication_failed', failsWith('authentication_failed'), { kind: 'login' }],
  ['oauth_org_not_allowed', failsWith('oauth_org_not_allowed'), { kind: 'login' }],
  ['cloud_credential_error', failsWith('cloud_credential_error'), { kind: 'login' }],
  ['overloaded', failsWith('overloaded'), { kind: 'outage' }],
  ['server_error', failsWith('server_error'), { kind: 'outage' }],
  ['unknown, and no answer from the API', [failedMessage('unknown'), apiFailure(null)], { kind: 'outage' }],
  ['unknown, and status 408', [failedMessage('unknown'), apiFailure(408)], { kind: 'outage' }],
  ['unknown, and status 429', [failedMessage('unknown'), apiFailure(429)], { kind: 'outage' }],
  ['unknown, and status 502', [failedMessage('unknown'), apiFailure(502)], { kind: 'outage' }],
  ['unknown, and status 400', [failedMessage('unknown'), apiFailure(400)], { kind: 'crash' }],
  ['unknown, and no failure of the API', failsWith('unknown'), { kind: 'crash' }],
  ['model_not_found', failsWith('model_not_found'), { kind: 'setup' }],
  ['invalid_request', failsWith('invalid_request'), { kind: 'crash' }],
  ['max_output_tokens', failsWith('max_output_tokens'), { kind: 'crash' }],
  ['an error that temper does not know', failsWith('toString'), { kind: 'crash' }],
  ['no error field at all', [MESSAGE, BAD_RESULT], { kind: 'crash' }],
  ['no final report', [MESSAGE], { kind: 'crash' }],
  ['a crash after a limit that was over', [REJECTED, failedMessage('rate_limit'), MESSAGE], { kind: 'crash' }],
  ['a limit that was over before a good end', [REJECTED, failedMessage('rate_limit'), MESSAGE, GOOD_RESULT], null],
  ['a good end in which the limit was allowed', [ALLOWED, MESSAGE, GOOD_RESULT], null],
  ["a helper's error before a good end", [MESSAGE, failedMessage('server_error', 'toolu_helper'), GOOD_RESULT], null],
  [
    "a helper's error before a crash",
    [MESSAGE, failedMessage('server_error', 'toolu_helper'), BAD_RESULT],
    { kind: 'crash' },
  ],
] satisfies [string, object[], EndCause][]) {
  test(`why a session ended: ${what}`, () => {
    assert.deepEqual(causeOf(events), expected);
  });
}

for (const error of ['rate_limit', 'authentication_failed', 'unknown']) {
  test(`a session that temper stopped has no cause, whatever its error: ${error}`, () => {
    assert.equal(causeOf(failsWith(error), { stoppedByWatcher: true }), null);
  });
}
