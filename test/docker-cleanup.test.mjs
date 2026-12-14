import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeProjectFor, removeComposeProject } from '../lib/docker-cleanup.mjs';

function fakeDocker() {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    const listing = ['ps', 'ls'].includes(args[0]) || args[1] === 'ls';
    return { status: 0, stdout: listing ? `${args[0]}-id-1\n${args[0]}-id-1\n` : '' };
  };
  return { calls, run };
}

test('removes the project\'s containers, networks, volumes and images, by label, with plain docker commands', () => {
  const { calls, run } = fakeDocker();
  const env = { PATH: '/bin', DOCKER_HOST: 'unix:///var/run/docker.sock' };
  const removed = removeComposeProject('temper-kan-3-land', { env, run });
  assert.deepEqual(removed, { containers: 1, networks: 1, volumes: 1, images: 1 });
  const argv = calls.map((c) => c.args.join(' '));
  assert.deepEqual(argv, [
    'ps -aq --filter label=com.docker.compose.project=temper-kan-3-land', 'rm -f -v ps-id-1',
    'network ls -q --filter label=com.docker.compose.project=temper-kan-3-land', 'network rm network-id-1',
    'volume ls -q --filter label=com.docker.compose.project=temper-kan-3-land', 'volume rm -f volume-id-1',
    'image ls -q --filter label=com.docker.compose.project=temper-kan-3-land', 'image rm -f image-id-1',
  ]);
  for (const c of calls) {
    assert.equal(c.cmd, 'docker');
    assert.ok(!/compose|buildx/.test(c.args[0]), 'never a cli-plugin');
    assert.equal(c.env, env, 'the caller\'s environment');
  }
});

test('does nothing with a name compose wouldn\'t make, and finds nothing when docker fails', () => {
  const { calls, run } = fakeDocker();
  assert.equal(removeComposeProject('Bad Name; rm', { run }), null);
  assert.equal(removeComposeProject(undefined, { run }), null);
  assert.equal(calls.length, 0);
  const missing = () => ({ error: new Error('spawn docker ENOENT') });
  assert.deepEqual(removeComposeProject('temper-x', { run: missing }), { containers: 0, networks: 0, volumes: 0, images: 0 });
});

test('compose project names are lowercase and per ticket and purpose', () => {
  assert.equal(composeProjectFor('DEMO-3', 'land'), 'temper-demo-3-land');
  assert.equal(composeProjectFor('LINK-SHORT-12'), 'temper-link-short-12-card');
});
