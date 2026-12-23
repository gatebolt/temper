import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStreamLine } from '../lib/relay.ts';

const init = (fields) => parseStreamLine(JSON.stringify({ type: 'system', subtype: 'init', ...fields }));

// Fields from a real claude -p init event.
test('the init event gives the versions of Claude Code and the two plugins', () => {
  const plugins = [
    { name: 'superpowers', path: '/p/superpowers/7.0.2', source: 'superpowers@claude-plugins-official', version: '7.0.2' },
    { name: 'mattpocock-skills', version: '1.3.1' }, { name: 'temper', version: '0.17.0' }];
  assert.deepEqual(init({ claude_code_version: '2.1.351', plugins }),
    { activity: true, versions: { claude: '2.1.351', superpowers: '7.0.2', skills: '1.3.1' } });
});

test('a version the init event does not say is null, whatever is there instead', () => {
  const none = { claude: null, superpowers: null, skills: null };
  assert.deepEqual(init({}), { activity: true, versions: none });
  assert.deepEqual(init({ claude_code_version: 2, plugins: {} }).versions, none);
  assert.deepEqual(init({ plugins: [null, 'superpowers', { name: 'superpowers' }, { name: 'mattpocock-skills', version: 1 }] })
    .versions, none);
});

test('a result event gives usage', () => {
  const result = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 1200, output_tokens: 340 } });
  assert.deepEqual(parseStreamLine(result), { activity: true, usage: { input_tokens: 1200, output_tokens: 340, cost_usd: null, models: {} } });
});

test('usage counts cached input tokens as input', () => {
  const result = JSON.stringify({ type: 'result', is_error: false, usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 } });
  assert.deepEqual(parseStreamLine(result).usage, { input_tokens: 1110, output_tokens: 5, cost_usd: null, models: {} });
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
  assert.deepEqual(parseStreamLine(result).usage, {
    input_tokens: 1152, output_tokens: 45, cost_usd: 0.4321,
    models: { 'claude-opus-5-5': { in: 52, out: 5 }, 'claude-haiku-5-5': { in: 1100, out: 40 } },
  });
});

test('a result with no modelUsage has no models', () => {
  const result = JSON.stringify({ type: 'result', is_error: false, usage: { input_tokens: 1, output_tokens: 2 } });
  assert.deepEqual(parseStreamLine(result).usage?.models, {});
});

test('without total_cost_usd the cost is the sum of the models\' costs', () => {
  const result = JSON.stringify({ type: 'result', is_error: false, modelUsage: { a: { inputTokens: 1, outputTokens: 1, costUSD: 0.25 }, b: { costUSD: 0.5 } } });
  assert.deepEqual(parseStreamLine(result).usage, {
    input_tokens: 1, output_tokens: 1, cost_usd: 0.75, models: { a: { in: 1, out: 1 }, b: { in: 0, out: 0 } },
  });
});

test('malformed JSON is no activity', () => {
  assert.deepEqual(parseStreamLine('{not json'), { activity: false });
  assert.deepEqual(parseStreamLine(''), { activity: false });
  assert.deepEqual(parseStreamLine('null'), { activity: false });
});

test('any JSON event is activity, and garbage is not', () => {
  const toolUse = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } });
  const toolResult = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } });
  const system = JSON.stringify({ type: 'system', subtype: 'hook_started' });
  for (const event of [toolUse, toolResult, system]) assert.equal(parseStreamLine(event).activity, true);
  for (const text of ['not json', '"a string"']) assert.equal(parseStreamLine(text).activity, false);
});
