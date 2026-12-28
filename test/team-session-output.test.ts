import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sessionOutputReader, type OutputReader } from '../lib/team/core/session-output.ts';

const MAIN = 'claude-main';
const init = { type: 'system', subtype: 'init', model: MAIN, claude_code_version: '2.1.0', plugins: [] };
const message = (tokens: number, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: {
    content: [],
    usage: { input_tokens: 2, cache_read_input_tokens: tokens - 12, cache_creation_input_tokens: 10 },
  },
});
const compaction = { type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 190_000 } };
const result = (fields: object = {}) => ({ type: 'result', subtype: 'success', is_error: false, ...fields });

function reading(...events: object[]): OutputReader {
  const output = sessionOutputReader();
  for (const event of events) output.readLine(JSON.stringify(event));
  return output;
}

test('the peak is the largest prompt, counting uncached, cache-read and cache-creation tokens', () => {
  const { peakTokens } = reading(message(30_000), message(61_000), message(40_000)).context();
  assert.equal(peakTokens, 61_000);
});

test("a helper agent's prompt does not count", () => {
  assert.equal(reading(message(30_000), message(150_000, 'toolu_helper')).context().peakTokens, 30_000);
});

for (const [when, events] of [
  ['before the result', [message(30_000), compaction, result()]],
  ['after the result', [message(30_000), result(), compaction]],
] as const) {
  test(`a compaction ${when} is recorded, lifts the peak and leaves the final report`, () => {
    const output = reading(...events);
    assert.deepEqual(output.context(), {
      peakTokens: 190_000,
      windowTokens: null,
      compactions: [{ tokensBefore: 190_000 }],
    });
    assert.deepEqual(output.finalReport(), { isError: false, errorText: '' });
  });
}

test('a compaction with no size is recorded and leaves the peak alone', () => {
  const output = reading(message(30_000), { type: 'system', subtype: 'compact_boundary' });
  assert.deepEqual(output.context(), { peakTokens: 30_000, windowTokens: null, compactions: [{ tokensBefore: null }] });
});

test('with no result the window and the final report are unknown', () => {
  const output = reading(init, message(30_000));
  assert.equal(output.context().windowTokens, null);
  assert.equal(output.finalReport(), null);
});

test("a result naming two models gives the main model's window", () => {
  const modelUsage = { 'claude-helper': { contextWindow: 200_000 }, [MAIN]: { contextWindow: 1_000_000 } };
  assert.equal(reading(init, result({ modelUsage })).context().windowTokens, 1_000_000);
});

test('of two results the last one is the final report', () => {
  const failed = result({ is_error: true, result: 'overloaded' });
  assert.deepEqual(reading(failed, result()).finalReport(), { isError: false, errorText: '' });
  assert.deepEqual(reading(result(), failed).finalReport(), { isError: true, errorText: 'overloaded' });
});

for (const [what, next] of [
  ['a main-session message', message(10)],
  ['a new init', init],
] as const) {
  test(`a result followed by ${what} is no longer the final report`, () => {
    assert.equal(reading(init, result(), next).finalReport(), null);
  });
}

test("a helper agent's message after the result changes nothing", () => {
  const output = reading(result(), message(10, 'toolu_helper'));
  assert.deepEqual(output.finalReport(), { isError: false, errorText: '' });
});

test("a message that names no parent is the main session's", () => {
  const unnamed = { type: 'assistant', message: { content: [], usage: { input_tokens: 70_000 } } };
  const output = reading(result(), unnamed);
  assert.equal(output.finalReport(), null);
  assert.equal(output.context().peakTokens, 70_000);
});

const userMessage = (parent: string | null) => ({ type: 'user', parent_tool_use_id: parent, message: { content: [] } });

test('a result followed by a main-session user message is no longer the final report', () => {
  assert.equal(reading(result(), userMessage(null)).finalReport(), null);
});

test("a helper agent's user message after the result changes nothing", () => {
  const output = reading(result(), userMessage('toolu_helper'));
  assert.deepEqual(output.finalReport(), { isError: false, errorText: '' });
});

test('an API error and an API failure are forgotten once Claude goes on', () => {
  const failing = { ...message(10), error: 'overloaded' };
  const failed = result({ is_error: true, terminal_reason: 'api_error', api_error_status: 529 });
  const output = reading(failing, failed);
  assert.equal(output.apiError(), 'overloaded');
  assert.deepEqual(output.apiFailure(), { status: 529 });
  output.readLine(JSON.stringify(userMessage(null)));
  assert.equal(output.apiError(), null);
  assert.equal(output.apiFailure(), null);
});

test('the newest limit counts, whatever its status, and stays when Claude goes on', () => {
  const limit = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info });
  const output = reading(limit({ status: 'rejected', resetsAt: 5 }), message(10));
  assert.deepEqual(output.limit(), { status: 'rejected', resetsAt: 5000, needsCredits: false });
  output.readLine(JSON.stringify(limit({ status: 'allowed' })));
  assert.deepEqual(output.limit(), { status: 'allowed', resetsAt: null, needsCredits: false });
});

for (const [what, size] of [
  ['an infinite', '1e999'],
  ['a negative', '-5'],
]) {
  test(`${what} size or window is unknown`, () => {
    const output = reading(init);
    output.readLine(`{"type":"system","subtype":"compact_boundary","compact_metadata":{"pre_tokens":${size}}}`);
    output.readLine(`{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":${size}}}`);
    assert.equal(output.limit()?.resetsAt, null);
    output.readLine(`{"type":"result","modelUsage":{"${MAIN}":{"contextWindow":${size}}}}`);
    assert.deepEqual(output.context(), { peakTokens: 0, windowTokens: null, compactions: [{ tokensBefore: null }] });
  });
}

test('a failed result with an empty text gives its errors as the error text', () => {
  const failed = result({ is_error: true, result: '', errors: ['no network'] });
  assert.deepEqual(reading(failed).finalReport(), { isError: true, errorText: 'no network' });
});

test("a failed result's list of errors is its error text", () => {
  const failed = result({ is_error: true, subtype: 'error_during_execution', errors: ['no network', 'gave up'] });
  assert.deepEqual(reading(failed).finalReport(), { isError: true, errorText: 'no network; gave up' });
});

for (const line of [
  'null',
  '42',
  '[]',
  '{"type":"assistant"}',
  '{"type":"assistant","message":{"content":"text"}}',
  '{"type":"result"}',
  '{"type":"assistant","message":{"content":[{"type":"text","text":{"toString":1,"valueOf":1}}]}}',
  '{"type":"assistant","message":{"content":[{"type":"text","text":[{"toString":1,"valueOf":1}]}]}}',
]) {
  test(`the line ${line} does not throw and is no stray line`, () => {
    const output = sessionOutputReader();
    output.readLine(line);
    assert.equal(output.lastStrayLine(), null);
  });
}

test('a line that is not JSON is a stray line and no activity, and a blank line does not replace it', () => {
  const output = sessionOutputReader();
  assert.deepEqual(output.readLine('Error: cannot start'), { isActivity: false });
  assert.deepEqual(output.readLine(''), { isActivity: false });
  assert.equal(output.lastStrayLine(), 'Error: cannot start');
});

test('an event is activity', () => {
  assert.deepEqual(sessionOutputReader().readLine(JSON.stringify(init)), { isActivity: true });
});

test('usage and versions are unknown before Claude says them', () => {
  const output = sessionOutputReader();
  assert.equal(output.usage(), null);
  assert.equal(output.versions(), null);
});

test('the recorded session with two results gives its peak, window, usage, versions and final report', () => {
  const output = sessionOutputReader();
  const recorded = readFileSync(new URL('./fixtures/team/stream-two-results.jsonl', import.meta.url), 'utf8');
  for (const line of recorded.trimEnd().split('\n')) assert.deepEqual(output.readLine(line), { isActivity: true });
  assert.deepEqual(output.context(), { peakTokens: 32_176, windowTokens: 1_000_000, compactions: [] });
  assert.deepEqual(output.usage(), {
    input_tokens: 404_371,
    output_tokens: 1157,
    cost_usd: 0.008453040000000002,
    models: { 'claude-haiku-5-5': { in: 404_371, out: 1157 } },
  });
  assert.deepEqual(output.versions(), { claude: '2.1.355', superpowers: '7.0.2', skills: '1.3.1' });
  assert.deepEqual(output.finalReport(), { isError: false, errorText: '' });
});

test('the recorded compaction gives the size before it', () => {
  const recorded = readFileSync(new URL('./fixtures/team/stream-compaction.jsonl', import.meta.url), 'utf8');
  const output = sessionOutputReader();
  output.readLine(recorded.trimEnd());
  assert.deepEqual(output.context(), {
    peakTokens: 33_774,
    windowTokens: null,
    compactions: [{ tokensBefore: 33_774 }],
  });
});

const toolCall = (id: string, name: string, input: object, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_use', id, name, input }] },
});
const toolResult = (id: string, parent: string | null = null) => ({
  type: 'user',
  parent_tool_use_id: parent,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] },
});
const bashCall = (id: string, command: string) => toolCall(id, 'Bash', { command });

test('no call is open before the first one, and none once each has its result', () => {
  assert.equal(reading(init, message(30_000)).openCall(), null);
  assert.equal(reading(bashCall('t1', 'pnpm test'), toolResult('t1')).openCall(), null);
});

test('the open call is the command of a Bash call, and the name of any other tool', () => {
  assert.equal(reading(bashCall('t1', 'pnpm test')).openCall(), 'pnpm test');
  assert.equal(reading(toolCall('t1', 'WebFetch', { url: 'https://nodejs.org' })).openCall(), 'WebFetch');
});

test('of the calls without a result the newest is the open one', () => {
  const both = [bashCall('t1', 'pnpm test'), bashCall('t2', 'pnpm lint')];
  assert.equal(reading(...both).openCall(), 'pnpm lint');
  assert.equal(reading(...both, toolResult('t2')).openCall(), 'pnpm test');
  assert.equal(reading(...both, toolResult('t1')).openCall(), 'pnpm lint');
});

test("a helper agent's calls are not the session's own", () => {
  const helper = [toolCall('t2', 'Bash', { command: 'ls' }, 't1')];
  assert.equal(reading(toolCall('t1', 'Agent', {}), ...helper).openCall(), 'Agent');
  assert.equal(reading(...helper).openCall(), null);
});

test('content that is no list of calls opens none', () => {
  const plain = { type: 'user', parent_tool_use_id: null, message: { content: 'go on' } };
  const odd = { type: 'assistant', parent_tool_use_id: null, message: { content: [null, { type: 'tool_use' }] } };
  assert.equal(reading(plain, odd, { type: 'assistant' }).openCall(), null);
});

test('a heartbeat of a long command is no activity', () => {
  const heartbeat = {
    type: 'tool_progress',
    tool_use_id: 't1',
    tool_name: 'Bash',
    parent_tool_use_id: null,
    elapsed_time_seconds: 30,
    heartbeat: true,
  };
  const isActivity = (event: object) => sessionOutputReader().readLine(JSON.stringify(event)).isActivity;
  assert.equal(isActivity(heartbeat), false);
  assert.equal(isActivity({ ...heartbeat, heartbeat: false }), true);
  assert.equal(isActivity({ type: 'system', subtype: 'api_retry', attempt: 1 }), true);
});
