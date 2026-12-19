import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStreamLine } from '../lib/relay.ts';

const assistant = (text) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });

test('a progress line gets the ticket prefix', () => {
  assert.deepEqual(parseStreamLine(assistant('check: gates — pass (41s)'), 'KAN-12'), { lines: ['KAN-12 check: gates — pass (41s)'], activity: true });
});

test('prose mixed with two progress lines gives only the two', () => {
  const text = 'Let me run the gates now.\nbuild: task 1/3 — add the table\nSome prose: with a colon but no dash.\ncheck: fixes — round 1, fixing 2 findings\nDone.';
  assert.deepEqual(parseStreamLine(assistant(text), 'KAN-7').lines, ['KAN-7 build: task 1/3 — add the table', 'KAN-7 check: fixes — round 1, fixing 2 findings']);
});

test('tool use and other events give no lines', () => {
  const toolUse = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'echo "check: gates — pass (1s)"' } }] } });
  assert.deepEqual(parseStreamLine(toolUse, 3), { lines: [], activity: true });
  const hook = { type: 'system', subtype: 'hook_started', claude_code_version: '2.1.351' };
  assert.deepEqual(parseStreamLine(JSON.stringify(hook), 3), { lines: [], activity: true });
});

const init = (fields) => parseStreamLine(JSON.stringify({ type: 'system', subtype: 'init', ...fields }), 3);

// Fields from a real claude -p init event.
test('the init event gives the versions of Claude Code and the two plugins', () => {
  const plugins = [
    { name: 'superpowers', path: '/p/superpowers/7.0.2', source: 'superpowers@claude-plugins-official', version: '7.0.2' },
    { name: 'mattpocock-skills', version: '1.3.1' }, { name: 'temper', version: '0.17.0' }];
  assert.deepEqual(init({ claude_code_version: '2.1.351', plugins }),
    { lines: [], activity: true, versions: { claude: '2.1.351', superpowers: '7.0.2', skills: '1.3.1' } });
});

test('a version the init event does not say is null, whatever is there instead', () => {
  const none = { claude: null, superpowers: null, skills: null };
  assert.deepEqual(init({}), { lines: [], activity: true, versions: none });
  assert.deepEqual(init({ claude_code_version: 2, plugins: {} }).versions, none);
  assert.deepEqual(init({ plugins: [null, 'superpowers', { name: 'superpowers' }, { name: 'mattpocock-skills', version: 1 }] })
    .versions, none);
});

test('a result event gives usage and done', () => {
  const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 1200, output_tokens: 340 } });
  assert.deepEqual(parseStreamLine(result, 4), { lines: [], activity: true, usage: { input_tokens: 1200, output_tokens: 340, cost_usd: null, models: {} }, done: { exitOk: true } });
});

test('usage counts cached input tokens as input', () => {
  const result = JSON.stringify({ type: 'result', is_error: false, usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 } });
  assert.deepEqual(parseStreamLine(result, 4).usage, { input_tokens: 1110, output_tokens: 5, cost_usd: null, models: {} });
});

// Fields from a real claude -p result event.
test('a result counts every model in modelUsage, subagents included, and the total cost', () => {
  const result = JSON.stringify({
    type: 'result', is_error: false, total_cost_usd: 0.4321,
    usage: { input_tokens: 2, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 5 },
    modelUsage: {
      'claude-opus-5-5': { inputTokens: 2, outputTokens: 5, cacheReadInputTokens: 30, cacheCreationInputTokens: 20, costUSD: 0.4 },
      'claude-haiku-5-5': { inputTokens: 100, outputTokens: 40, cacheReadInputTokens: 1000, cacheCreationInputTokens: 0, costUSD: 0.0321 },
    },
  });
  assert.deepEqual(parseStreamLine(result, 4).usage, {
    input_tokens: 1152, output_tokens: 45, cost_usd: 0.4321,
    models: { 'claude-opus-5-5': { in: 52, out: 5 }, 'claude-haiku-5-5': { in: 1100, out: 40 } },
  });
});

test('a result with no modelUsage has no models', () => {
  const result = JSON.stringify({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 2 } });
  assert.deepEqual(parseStreamLine(result, 4).usage?.models, {});
});

test('without total_cost_usd the cost is the sum of the models\' costs', () => {
  const result = JSON.stringify({ type: 'result', is_error: false, modelUsage: { a: { inputTokens: 1, outputTokens: 1, costUSD: 0.25 }, b: { costUSD: 0.5 } } });
  assert.deepEqual(parseStreamLine(result, 4).usage, {
    input_tokens: 1, output_tokens: 1, cost_usd: 0.75, models: { a: { in: 1, out: 1 }, b: { in: 0, out: 0 } },
  });
});

test('an error result is done but not ok', () => {
  const result = JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, usage: { input_tokens: 1, output_tokens: 2 } });
  assert.deepEqual(parseStreamLine(result, 4).done, { exitOk: false });
});

test('malformed JSON gives no lines', () => {
  assert.deepEqual(parseStreamLine('{not json', 1), { lines: [], activity: false });
  assert.deepEqual(parseStreamLine('', 1), { lines: [], activity: false });
  assert.deepEqual(parseStreamLine('null', 1), { lines: [], activity: false });
});

test('any JSON event is activity, and garbage is not', () => {
  const toolUse = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } });
  const toolResult = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } });
  const system = JSON.stringify({ type: 'system', subtype: 'hook_started' });
  for (const event of [toolUse, toolResult, system]) assert.equal(parseStreamLine(event, 1).activity, true);
  for (const text of ['not json', '"a string"']) assert.equal(parseStreamLine(text, 1).activity, false);
});
