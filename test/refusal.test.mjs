import { test } from 'node:test';
import assert from 'node:assert/strict';
import { environmentRefusal } from '../lib/refusal.mjs';

const allowed = ['registry.npmjs.org:443', 'pypi.org:443', 'files.pythonhosted.org:443'];
const writable = ['/work/scratch', '/tmp', '/home/u/.local/share/temper/run-homes/p1/run-x'];
const denied = ['/home/u/git/app.git'];
const ask = (output) => environmentRefusal(output, { allowed, writable, denied });

test('srt\'s marked 403 is a network refusal, with the host when the output names one', () => {
  assert.equal(ask('npm error 403 Forbidden - GET https://github.com/org/pkg/tarball\nX-Proxy-Error: blocked-by-allowlist'), 'network: github.com is not on the allowlist');
  assert.equal(ask('Connection blocked by network allowlist'), 'network: a host not on the allowlist was refused');
});

test('a download from a host off the allowlist is a network refusal', () => {
  assert.equal(ask('error: Failed to download https://github.com/astral-sh/python-build-standalone/releases/download/x.tar.gz\n  Caused by: HTTP status client error (403 Forbidden)'),
    'network: github.com is not on the allowlist');
  assert.equal(ask('Error: getaddrinfo ENOTFOUND binaries.prisma.sh https://binaries.prisma.sh/all_commits'), 'network: binaries.prisma.sh is not on the allowlist');
});

test('a failure from an allowed host is the code\'s, not the environment\'s', () => {
  assert.equal(ask('npm error 404 Not Found - GET https://registry.npmjs.org/no-such-package'), null);
  assert.equal(ask('npm error 403 Forbidden - GET https://registry.npmjs.org/@private/pkg'), null);
  assert.equal(environmentRefusal('failed to fetch https://github.com/x', { allowed: [...allowed, 'github.com:443'], writable }), null);
  assert.equal(environmentRefusal('failed to fetch https://objects.githubusercontent.com/x', { allowed: ['*.githubusercontent.com:443'] }), null);
  assert.equal(ask('connect ECONNREFUSED http://localhost:3000/health'), null);
});

test('a write refused outside the writable dirs is the environment', () => {
  assert.equal(ask('ERROR: open /home/u/.docker/buildx/current: read-only file system'), 'write to /home/u/.docker/buildx/current refused');
  assert.equal(ask("Error: EACCES: permission denied, mkdir '/home/u/.cache/ms-playwright'"), 'write to /home/u/.cache/ms-playwright refused');
  assert.equal(ask('touch: /home/u/git/app.git/hacked: Operation not permitted'), 'write to /home/u/git/app.git/hacked refused', 'denied within a writable root');
});

test('a refusal inside the writable dirs, or no refusal at all, is the code\'s', () => {
  assert.equal(ask("Error: EACCES: permission denied, open '/work/scratch/readonly.txt'"), null);
  assert.equal(ask('AssertionError: expected 200, got 500\n    at /work/scratch/test/app.test.js:12:3'), null);
  assert.equal(ask(''), null);
});
