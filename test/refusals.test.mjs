import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorBlock, failureKind, fixFor, reasonLine } from '../lib/githost/refusals.ts';

// What git printed when GitHub refused ROW-45's push (2026-12-20): the first line says nothing.
const ROW45 = [
  'To https://github.com/gatebolt/rowember.git',
  ' ! [remote rejected] eed759d -> main (refusing to allow a Personal Access Token to create or update workflow '
    + '`.github/workflows/ci.yml` without `workflow` scope)',
  "error: failed to push some refs to 'https://github.com/gatebolt/rowember.git'",
].join('\n');

test('the reason line is the one that says why, never git\'s To line', () => {
  assert.match(reasonLine(ROW45), /^! \[remote rejected\] .* without `workflow` scope\)$/);
  assert.equal(reasonLine('remote: Permission to o/r.git denied to bot.\nfatal: unable to access ...: 403'),
    'remote: Permission to o/r.git denied to bot.');
  assert.equal(reasonLine('To https://x\nsomething odd happened'), 'something odd happened');
  assert.equal(reasonLine('HTTP 502: Bad Gateway (https://api.github.com/graphql)'),
    'HTTP 502: Bad Gateway (https://api.github.com/graphql)');
  assert.equal(reasonLine(''), '');
});

test('only network blips and 5xx are passing; a refusal or anything unforeseen is refused', () => {
  const passing = [
    "fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com",
    "fatal: unable to access 'https://github.com/o/r.git/': Failed to connect to github.com port 443: Connection timed out",
    'fatal: unable to access ...: Recv failure: Connection reset by peer',
    'fatal: unable to access ...: Failed to connect to github.com port 443: Connection refused',
    'error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502',
    "fatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 503",
    'fatal: early EOF',
    'HTTP 502: Bad Gateway (https://api.github.com/graphql)',
    'error connecting to api.github.com',
    'Post "https://api.github.com/graphql": dial tcp: i/o timeout',
    'API rate limit exceeded for user ID 1. (HTTP 403)',
    'You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (HTTP 403)',
    'HTTP 429: Too Many Requests (https://api.github.com/graphql)',
    'pull request create failed: GraphQL: was submitted too quickly (createPullRequest)',
    'error: RPC failed; curl 18 transfer closed with outstanding read data remaining',
    'error: RPC failed; curl 92 HTTP/2 stream 5 was not closed cleanly: stream error',
    'Post "https://api.github.com/graphql": unexpected EOF',
    'Get "https://api.github.com/repos/o/r": context deadline exceeded',
    // A url or repo name holding a refusal's words is no refusal.
    "fatal: unable to access 'https://github.com/acme/api-404.git/': Could not resolve host: github.com",
    'fatal: unable to access https://github.com/acme/denied-list.git/: Connection timed out',
  ];
  for (const stderr of passing) assert.equal(failureKind(stderr), 'transient', stderr);
  const refused = [
    ROW45,
    'remote: Permission to o/r.git denied to bot.\nfatal: unable to access ...: The requested URL returned error: 403',
    'remote: Repository not found.\nfatal: repository \'https://github.com/o/r.git/\' not found',
    ' ! [remote rejected] main -> main (protected branch hook declined)',
    'GraphQL: Resource not accessible by personal access token (createPullRequest)',
    'something nobody foresaw',
    // A 403 named alongside a dropped connection is still a 403.
    'error: RPC failed; HTTP 403 curl 22 The requested URL returned error: 403\nfatal: the remote end hung up unexpectedly',
  ];
  for (const stderr of refused) assert.equal(failureKind(stderr), 'refused', stderr);
  assert.equal(failureKind(' ! [rejected] main -> main (non-fast-forward)'), 'rejected');
  assert.equal(failureKind(' ! [rejected] main -> main (fetch first)'), 'rejected');
});

test('a known refusal comes with its fix in plain words', () => {
  assert.match(fixFor(ROW45), /give the token \*\*Workflows: Read and write\*\*/);
  assert.match(fixFor(ROW45), /github\.com\/settings\/personal-access-tokens/);
  assert.match(fixFor('remote: Permission to o/r.git denied to bot.\nfatal: ... error: 403'),
    /\*\*Contents: Read and write\*\*/);
  assert.match(fixFor('GraphQL: Resource not accessible by personal access token (createPullRequest)'),
    /\*\*Pull requests: Read and write\*\*/);
  assert.match(fixFor(' ! [remote rejected] main -> main (protected branch hook declined)'), /protected/);
  assert.match(fixFor('remote: Repository not found.'), /can't see the repo/);
  assert.match(fixFor('remote: Permission to o/workflows.git denied to bot.'), /\*\*Contents: Read and write\*\*/);
  assert.match(fixFor('refusing to allow a GitHub App to create or update workflow `.github/workflows/a.yml` without '
    + '`workflows` permission'), /\*\*Workflows: Read and write\*\*/);
  assert.equal(fixFor('something nobody foresaw'), null);
});

test('the error block is the whole stderr, tokens redacted, cut to its last 40 lines', () => {
  const long = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n');
  const block = errorBlock(long, []);
  assert.match(block, /^```\n/);
  assert.match(block, /\n```$/);
  assert.ok(!block.includes('line 20\n'), 'the first lines are cut');
  assert.ok(block.includes('line 21\n') && block.includes('line 60\n'), block);
  assert.equal(errorBlock('auth ghp_SECRET failed', ['ghp_SECRET']), '```\nauth *** failed\n```');
  // A fence in git's output can't close the block early.
  assert.ok(!errorBlock('a\n```\nb', []).slice(4, -4).includes('```'));
});
