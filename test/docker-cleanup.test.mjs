import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { composeProjectFor, removeComposeProject } from '../lib/docker-cleanup.mjs';

// A stand-in for spawnSync('docker', …) that records each call and lists one of each kind for the project.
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
  const removed = removeComposeProject('temper-kan-3-land', { dockerSocket: '/var/run/docker.sock', env: { PATH: '/bin', DOCKER_CONFIG: '/run-home/.docker' }, run });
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
    // Its own empty config, never a run home's, which runs can write (a planted plugin would run here), and
    // never in the temp dir, which every sandbox can write.
    assert.notEqual(c.env.DOCKER_CONFIG, '/run-home/.docker');
    assert.match(c.env.DOCKER_CONFIG, /\/temper\/private\/docker-clean-/);
    assert.ok(!c.env.DOCKER_CONFIG.startsWith(realpathSync(tmpdir())), c.env.DOCKER_CONFIG);
    assert.equal(c.env.DOCKER_HOST, 'unix:///var/run/docker.sock');
  }
});

test('does nothing without a Docker socket or with a name compose wouldn\'t make', () => {
  const { calls, run } = fakeDocker();
  assert.equal(removeComposeProject('temper-x', { run }), null);
  assert.equal(removeComposeProject('Bad Name; rm', { dockerSocket: '/s', run }), null);
  assert.equal(calls.length, 0);
});

test('compose project names are lowercase and per ticket and purpose', () => {
  assert.equal(composeProjectFor('DEMO-3', 'land'), 'temper-demo-3-land');
  assert.equal(composeProjectFor('LINK-SHORT-12'), 'temper-link-short-12-card');
});
