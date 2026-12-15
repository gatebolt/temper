import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gateCommands, gatesValue } from '../lib/temper-md.mjs';

test('the Gates: value splits on "; " only', () => {
  assert.equal(gatesValue('# t\n\n- Gates: npm ci; npm test\n'), 'npm ci; npm test');
  assert.equal(gatesValue('- Commits: x\n'), null);
  assert.deepEqual(gateCommands('npm ci; npm test; docker compose run --rm e2e'), ['npm ci', 'npm test', 'docker compose run --rm e2e']);
  assert.deepEqual(gateCommands('a, b'), ['a, b']);
  assert.deepEqual(gateCommands('none'), []);
});
