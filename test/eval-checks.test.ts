import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loginProblem, nodeProblem } from '../scripts/eval-checks.ts';

test('an older Node than the repo needs is refused, and the message says how to change it', () => {
  assert.equal(nodeProblem('26.15.1', '>=26'), null);
  assert.equal(nodeProblem('27.0.0', '>=26'), null);
  const problem = nodeProblem('22.21.0', '>=26');
  for (const part of ['22.21.0', '26', 'fnm use']) assert.ok(problem?.includes(part), part);
});

test('only a claude.ai login with a subscription passes', () => {
  const status = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' };
  assert.equal(loginProblem(JSON.stringify(status)), null);
  const refused = [
    { ...status, loggedIn: false },
    { ...status, authMethod: 'api_key' },
    { ...status, apiProvider: 'bedrock' },
    { ...status, subscriptionType: null },
  ].map((each) => JSON.stringify(each));
  for (const text of [...refused, '', 'not json']) assert.match(loginProblem(text) ?? '', /claude auth login/, text);
});

test('the login message says that another credential may be in use', () => {
  assert.match(loginProblem('') ?? '', /another credential/);
});
