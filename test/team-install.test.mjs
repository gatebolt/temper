import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { statePaths } from '../lib/paths.ts';
import { startInstall } from '../lib/team/install.ts';
import { alive } from './helpers/alive.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { hermeticEnv, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SECRETS = {
  GH_TOKEN: 's1',
  GITHUB_TOKEN: 's2',
  GH_ENTERPRISE_TOKEN: 's3',
  GITHUB_ENTERPRISE_TOKEN: 's4',
  GH_HOST: 's5',
  TEMPER_KANEO_TOKEN: 's6',
  TEMPER_KANEO_URL: 's7',
  SSH_AUTH_SOCK: 's8',
  SSH_AGENT_PID: 's9',
};
const HANG = "sh -c 'sleep 600 & echo $! > child.pid && wait'";

const started = [];

before(sealProcessEnv);
after(() => Promise.all(started.map((install) => install.stop())));

function rig({ secrets = [] } = {}) {
  const base = tempDir('temper-install-');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  fakeBin(bin, 'docker');
  const paths = statePaths(home);
  const env = hermeticEnv(base, { PATH: `${bin}:${process.env.PATH}`, HOME: home, KEPT: 'kept', ...SECRETS });
  const options = { env, paths, pluginDir: ROOT, secrets: () => secrets, limits: { killGraceMs: 2000 } };
  const worktree = makeRepo(join(base, 'worktree'));
  const start = (command, more = {}) => {
    const install = startInstall(options, { ticket: 'KAN-12', command, worktree, ...more });
    started.push(install);
    return install;
  };
  const inWorktree = (name) => join(worktree, name);
  const childPid = async () => {
    await waitFor(
      () => existsSync(inWorktree('child.pid')) && readFileSync(inWorktree('child.pid'), 'utf8').trim(),
      'the install to start its child',
    );
    return Number(readFileSync(inWorktree('child.pid'), 'utf8'));
  };
  return { start, inWorktree, childPid, pidFile: join(paths.cards, 'KAN-12.install.pid') };
}

async function ended(install) {
  await waitFor(() => install.poll() !== 'running', 'the install to end');
  return install.poll();
}

test('an install runs its commands in the worktree while the caller goes on', async () => {
  const { start, inWorktree, pidFile } = rig();
  const install = start("node -e 'while (!fs.existsSync(`go`));'; touch installed");
  assert.equal(install.poll(), 'running');
  assert.equal(existsSync(pidFile), true);
  fakeBin(inWorktree('.'), 'go');
  assert.deepEqual(await ended(install), { failed: null });
  assert.equal(existsSync(inWorktree('installed')), true);
  assert.equal(existsSync(pidFile), false);
});

test("an install sees none of temper's keys and tokens, and belongs to the card's containers", async () => {
  const { start, inWorktree } = rig();
  assert.deepEqual(await ended(start('env > env.txt')), { failed: null });
  const seen = readFileSync(inWorktree('env.txt'), 'utf8');
  for (const name of Object.keys(SECRETS)) assert.doesNotMatch(seen, new RegExp(`^${name}=`, 'm'));
  assert.match(seen, /^KEPT=kept$/m);
  assert.match(seen, /^COMPOSE_PROJECT_NAME=temper-kan-12-card$/m);
});

test('an install that fails gives its first error line, with no secret in it', async () => {
  const { start } = rig({ secrets: ['pa"ss-word'] });
  const { failed } = await ended(
    start(`echo Resolving && echo ' ERR_PNPM_FETCH_401  key pa\\"ss-word refused' && false`),
  );
  assert.equal(failed, 'ERR_PNPM_FETCH_401  key *** refused');
});

test('an install that fails without a word says how it ended', async () => {
  assert.deepEqual(await ended(rig().start('exit 3')), { failed: 'it said nothing and ended with 1' });
});

test("an earlier install's error is not taken for this one's", async () => {
  const { start } = rig();
  await ended(start('echo error: the first && false'));
  assert.deepEqual(await ended(start('echo error: the second && false')), { failed: 'error: the second' });
});

test('an install past its time limit is stopped with all it started', async () => {
  const { start, childPid } = rig();
  const install = start(HANG, { timeoutMs: 1000 });
  const child = await childPid();
  assert.deepEqual(await ended(install), { failed: 'it ran out of time' });
  assert.equal(alive(child), false);
});

test('stopping an install stops all it started', async () => {
  const { start, childPid, pidFile } = rig();
  const install = start(HANG);
  const child = await childPid();
  await install.stop();
  assert.equal(alive(child), false);
  assert.equal(existsSync(pidFile), false);
  assert.notEqual(install.poll(), 'running');
});
