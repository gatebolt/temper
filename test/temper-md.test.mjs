import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardValue, gateCommands, gatesValue, githubValue, installValue, riskyPathsValue } from '../lib/temper-md.ts';

test('the Gates: value splits on "; " only', () => {
  assert.equal(gatesValue('# t\n\n- Gates: npm ci; npm test\n'), 'npm ci; npm test');
  assert.equal(gatesValue('- Commits: x\n'), null);
  assert.deepEqual(gateCommands('npm ci; npm test; docker compose run --rm e2e'), ['npm ci', 'npm test', 'docker compose run --rm e2e']);
  assert.deepEqual(gateCommands('a, b'), ['a, b']);
  assert.deepEqual(gateCommands('none'), []);
});

test('the Install: value is the text as written, or null with no such line', () => {
  assert.equal(installValue('# t\n\n- Install: npm ci; npm run build\n- Gates: npm test\n'), 'npm ci; npm run build');
  assert.equal(installValue('- Install: none\n'), 'none');
  assert.equal(installValue('- Gates: npm test\n'), null);
});

test('an empty value is empty: it never takes the next line', () => {
  const fields = { Install: installValue, Gates: gatesValue, Board: boardValue, GitHub: githubValue, 'Risky paths': riskyPathsValue };
  for (const [name, valueOf] of Object.entries(fields)) {
    for (const end of ['\n- Next: rm -rf x\n', '  \r\n\r\n- Next: x\r\n', '']) assert.equal(valueOf(`- ${name}:${end}`), '', name);
  }
  assert.equal(gateCommands(gatesValue('- Gates:\n- Verify: none\n')), null);
});

test('a Gates: value that names no command is not the same as none', () => {
  for (const value of ['', '  ', ';', '; ;', ' ; ; ']) assert.equal(gateCommands(value), null, JSON.stringify(value));
});
