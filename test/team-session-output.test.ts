import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readOutput, type OutputReader } from '../lib/team/core/session-output.ts';

const MAIN = 'claude-main';
const init = { type: 'system', subtype: 'init', model: MAIN, claude_code_version: '2.1.0', plugins: [] };
const prompt = (tokens: number, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: {
    content: [],
    usage: { input_tokens: 2, cache_read_input_tokens: tokens - 12, cache_creation_input_tokens: 10 },
  },
});
const compaction = { type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 190_000 } };
const result = (fields: object = {}) => ({ type: 'result', subtype: 'success', is_error: false, ...fields });
const exited = { stoppedByWatcher: false, lastErrorLine: null };

function reading(...events: object[]): OutputReader {
  const output = readOutput();
  for (const event of events) output.line(JSON.stringify(event));
  return output;
}

test('a prompt counts its uncached, cache-read and cache-creation tokens', () => {
  assert.equal(reading(prompt(30_000), prompt(61_000), prompt(40_000)).context().peakTokens, 61_000);
});

test("a helper agent's prompt does not count", () => {
  assert.equal(reading(prompt(30_000), prompt(150_000, 'toolu_helper')).context().peakTokens, 30_000);
});

for (const [when, events] of [
  ['before the result', [prompt(30_000), compaction, result()]],
  ['after the result', [prompt(30_000), result(), compaction]],
] as const) {
  test(`a compaction ${when} is recorded and lifts the peak`, () => {
    const size = reading(...events).context();
    assert.equal(size.peakTokens, 190_000);
    assert.deepEqual(size.compactions, [{ tokensBefore: 190_000 }]);
  });
}

test('with no result the window is unknown', () => {
  assert.equal(reading(init, prompt(30_000)).context().windowTokens, null);
});

test("a result naming two models gives the main model's window", () => {
  const modelUsage = { 'claude-helper': { contextWindow: 200_000 }, [MAIN]: { contextWindow: 1_000_000 } };
  assert.equal(reading(init, result({ modelUsage })).context().windowTokens, 1_000_000);
});

test('of two results the last one says whether the session failed', () => {
  const failedThenFine = reading(result({ is_error: true, api_error_status: 529, result: 'overloaded' }), result());
  assert.deepEqual(failedThenFine.end(exited), {
    stoppedByWatcher: false,
    resultIsError: false,
    errorText: '',
    apiError: null,
    apiStatus: null,
    rateLimit: null,
  });
  assert.equal(reading(result(), result({ is_error: true })).end(exited).resultIsError, true);
});

for (const [when, firstEvent] of [
  ['before it says anything', init],
  ['after a message', prompt(10)],
] as const) {
  test(`a second turn that crashes ${when} has no result, whatever the first one's was`, () => {
    const failed = result({ is_error: true, api_error_status: 529, result: 'overloaded' });
    for (const first of [result(), failed]) {
      const { resultIsError, apiStatus, errorText } = reading(init, prompt(10), first, firstEvent).end({
        stoppedByWatcher: false,
        lastErrorLine: 'it broke',
      });
      assert.deepEqual([resultIsError, apiStatus, errorText], [null, null, 'it broke']);
    }
  });
}

test("a helper agent's message after the result starts no turn", () => {
  assert.equal(reading(result(), prompt(10, 'toolu_helper')).end(exited).resultIsError, false);
});

test('with no result the error state is unknown', () => {
  assert.equal(reading(init).end(exited).resultIsError, null);
});

test('the end says whether the watcher stopped the session', () => {
  assert.equal(reading().end({ stoppedByWatcher: true, lastErrorLine: null }).stoppedByWatcher, true);
});

test('a failure carries the API error, its status and the rate limit', () => {
  const output = reading(
    {
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', resetsAt: 1798513200, errorCode: 'credits_required' },
    },
    { type: 'assistant', parent_tool_use_id: null, error: 'rate_limit', message: { content: [] } },
    result({ is_error: true, api_error_status: 429 }),
  );
  const { apiError, apiStatus, rateLimit } = output.end(exited);
  assert.deepEqual(
    { apiError, apiStatus, rateLimit },
    {
      apiError: 'rate_limit',
      apiStatus: 429,
      rateLimit: { status: 'rejected', resetsAt: 1798513200, errorCode: 'credits_required' },
    },
  );
});

const said = (error?: string, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  error,
  message: { content: [] },
});

for (const [what, events, apiError] of [
  ['followed by a good message is forgotten', [said('overloaded'), said()], null],
  ['on the latest message is reported', [said(), said('overloaded')], 'overloaded'],
  ["of a helper agent's alone does not count", [said('overloaded', 'toolu_helper')], null],
  ["outlasts a helper agent's good message", [said('overloaded'), said(undefined, 'toolu_helper')], 'overloaded'],
] as const) {
  test(`an API error ${what}`, () => {
    assert.equal(reading(...events).end(exited).apiError, apiError);
  });
}

test('a rate limit with no reset time or error code says so', () => {
  const output = reading({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } });
  assert.deepEqual(output.end(exited).rateLimit, { status: 'allowed', resetsAt: null, errorCode: null });
});

test('a line that is not JSON is no activity and is the error text when nothing better exists', () => {
  const output = readOutput();
  assert.deepEqual(output.line('Error: cannot start'), { activity: false });
  assert.deepEqual(output.line(''), { activity: false });
  assert.equal(output.end(exited).errorText, 'Error: cannot start');
});

test('an event is activity', () => {
  assert.deepEqual(readOutput().line(JSON.stringify(init)), { activity: true });
});

test('the last error line is better error text than a stray line of output', () => {
  const output = readOutput();
  output.line('a stray line');
  assert.equal(output.end({ stoppedByWatcher: false, lastErrorLine: 'spawn failed' }).errorText, 'spawn failed');
});

for (const [shape, fields] of [
  ['result text', { result: 'the API refused' }],
  ['list of errors', { subtype: 'error_during_execution', errors: ['the API refused'] }],
] as const) {
  test(`a failed result's ${shape} is better error text than the last error line`, () => {
    const output = reading(result({ is_error: true, ...fields }));
    assert.equal(output.end({ stoppedByWatcher: false, lastErrorLine: 'a warning' }).errorText, 'the API refused');
  });
}

test('usage and versions are unknown before Claude says them', () => {
  const output = readOutput();
  assert.equal(output.usage(), null);
  assert.equal(output.versions(), null);
});

test('the recorded session with two results gives its peak, window, usage and versions', () => {
  const output = readOutput();
  const recorded = readFileSync(new URL('./fixtures/team/stream-two-results.jsonl', import.meta.url), 'utf8');
  for (const line of recorded.trimEnd().split('\n')) assert.deepEqual(output.line(line), { activity: true });
  assert.deepEqual(output.context(), { peakTokens: 32_176, windowTokens: 1_000_000, compactions: [] });
  assert.deepEqual(output.usage(), {
    input_tokens: 404_371,
    output_tokens: 1157,
    cost_usd: 0.008453040000000002,
    models: { 'claude-haiku-5-5': { in: 404_371, out: 1157 } },
  });
  assert.deepEqual(output.versions(), { claude: '2.1.355', superpowers: '7.0.2', skills: '1.3.1' });
  assert.equal(output.end(exited).resultIsError, false);
});
