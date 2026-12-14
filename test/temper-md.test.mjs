import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gateCommands, gatesValue, networkHosts } from '../lib/temper-md.mjs';

test('the Gates: value splits on "; " only', () => {
  assert.equal(gatesValue('# t\n\n- Gates: npm ci; npm test\n'), 'npm ci; npm test');
  assert.equal(gatesValue('- Commits: x\n'), null);
  assert.deepEqual(gateCommands('npm ci; npm test; docker compose run --rm e2e'), ['npm ci', 'npm test', 'docker compose run --rm e2e']);
  assert.deepEqual(gateCommands('a, b'), ['a, b']);
  assert.deepEqual(gateCommands('none'), []);
});

test('Network: hosts, separated by commas or spaces, default to port 443', () => {
  assert.deepEqual(networkHosts('- Network: github.com, objects.githubusercontent.com binaries.prisma.sh:8443\n'),
    ['github.com:443', 'objects.githubusercontent.com:443', 'binaries.prisma.sh:8443']);
  assert.deepEqual(networkHosts('- Network: *.githubusercontent.com, 10.0.0.5:3000, [fd7a::1]:80'), ['*.githubusercontent.com:443', '10.0.0.5:3000', '[fd7a::1]:80']);
  assert.deepEqual(networkHosts('- Network: none'), []);
  assert.deepEqual(networkHosts('- Gates: none\n'), []);
  assert.deepEqual(networkHosts('- Network: a.com, a.com'), ['a.com:443']);
});

test('a Network: entry that isn\'t a host is refused, never widened into something else', () => {
  for (const bad of ['https://github.com', 'github.com/releases', '*', '*.', 'a b; rm -rf /', 'user@host.com']) {
    assert.throws(() => networkHosts(`- Network: ${bad}`), /is not a host/, bad);
  }
});
