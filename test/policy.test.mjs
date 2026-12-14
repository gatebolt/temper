// A card session and a gate run are sandboxed by one policy (sandboxPolicy), so what passes in the card
// passes at land. These pin what they share, and that the only differences are the card's: the Kaneo
// host and token, its worktrees and the repo's git dir, and the event log temper-board appends to.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { buildSettings, sandboxPolicy } from '../lib/settings.mjs';

sealProcessEnv();
let base, home, loop, origin, runHome, cache, cwd;

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'temper-policy-')));
  home = join(base, 'home');
  loop = join(base, 'loop');
  origin = join(base, 'app.git');
  runHome = join(home, '.local', 'share', 'temper', 'run-homes', 'p1', 'run-abc');
  cache = join(home, '.local', 'share', 'temper', 'cache', 'p1');
  cwd = join(home, '.claude', 'temper-auto', 'p1', 'land', 'KAN-3');
  for (const d of [home, runHome, cache, cwd, join(loop, '.claude', 'worktrees'), join(loop, 'src')]) await mkdir(d, { recursive: true });
  hermeticGit(['init', '--bare', '-q', '-b', 'main', origin]);
  hermeticGit(['init', '-q', '-b', 'main', loop]);
  await writeFile(join(loop, 'README.md'), 'hi\n');
});

const NETWORK = ['github.com:443', 'objects.githubusercontent.com:443'];
const shared = (platform) => ({ loopFolder: loop, originPath: origin, runHome, cache, networkHosts: NETWORK, home, platform, uid: 1000,
  dockerSocket: '/var/run/docker.sock', env: { PATH: '/usr/bin', SSH_AUTH_SOCK: '/tmp/ssh-x/agent.1' }, exists: () => true });
const policies = (platform) => ({
  card: sandboxPolicy({ role: 'card', ...shared(platform), gitCommonDir: join(loop, '.git'), projectId: 'p1', kaneoUrl: 'http://100.64.0.7:5173' }),
  gate: sandboxPolicy({ role: 'gate', ...shared(platform), cwd }),
});
const minus = (a, b) => a.filter((x) => !b.includes(x));

for (const platform of ['linux', 'darwin']) {
  test(`card and gate share the run home's and the cache's variables, the hosts, the Docker socket and the denies (${platform})`, () => {
    const { card, gate } = policies(platform);
    // The run home's and the cache's variables: identical, HOME included.
    assert.deepEqual(card.env.set, gate.env.set);
    assert.equal(card.env.set.HOME, runHome);
    for (const [k, v] of Object.entries({ XDG_CONFIG_HOME: '.config', XDG_DATA_HOME: '.local/share', XDG_STATE_HOME: '.local/state', DOCKER_CONFIG: '.docker' })) {
      assert.equal(card.env.set[k], join(runHome, v), k);
    }
    for (const [k, v] of Object.entries({ XDG_CACHE_HOME: 'xdg', npm_config_cache: 'npm', npm_config_store_dir: 'pnpm-store', pnpm_config_store_dir: 'pnpm-store',
      UV_CACHE_DIR: 'uv', UV_PYTHON_INSTALL_DIR: 'uv-python', PIP_CACHE_DIR: 'pip', CARGO_HOME: 'cargo', GOPATH: 'go', GOMODCACHE: 'go/pkg/mod',
      PLAYWRIGHT_BROWSERS_PATH: 'ms-playwright', COREPACK_HOME: 'corepack', GRADLE_USER_HOME: 'gradle' })) {
      assert.equal(card.env.set[k], join(cache, v), k);
    }
    for (const p of [card, gate]) assert.ok(p.filesystem.allowWrite.includes(runHome) && p.filesystem.allowWrite.includes(cache));
    // The registries and the Network: hosts, the same for both.
    assert.deepEqual(minus(card.network.allowedDomains, ['100.64.0.7:5173']), gate.network.allowedDomains);
    for (const h of ['registry.npmjs.org:443', 'pypi.org:443', 'files.pythonhosted.org:443', ...NETWORK]) assert.ok(gate.network.allowedDomains.includes(h), h);
    // The Docker socket rules, the reads and the read denies.
    const { allowedDomains: _c, ...cardDocker } = card.network;
    const { allowedDomains: _g, ...gateDocker } = gate.network;
    assert.deepEqual(cardDocker, gateDocker);
    assert.deepEqual(card.filesystem.allowRead, gate.filesystem.allowRead);
    assert.deepEqual(card.filesystem.denyRead, gate.filesystem.denyRead);
  });

  test(`the only differences are Kaneo, the card's worktrees and git dir, and the event log (${platform})`, () => {
    const { card, gate } = policies(platform);
    assert.deepEqual(minus(card.network.allowedDomains, gate.network.allowedDomains), ['100.64.0.7:5173']);
    assert.deepEqual(minus(gate.network.allowedDomains, card.network.allowedDomains), []);
    // Writes: the card adds its worktrees, the git dir and the event log; the gate only its cwd.
    assert.deepEqual(minus(card.filesystem.allowWrite, gate.filesystem.allowWrite),
      [join(loop, '.claude', 'worktrees'), join(loop, '.git'), join(home, '.claude', 'temper-auto', 'p1', 'events.log')]);
    assert.deepEqual(minus(gate.filesystem.allowWrite, card.filesystem.allowWrite), [cwd]);
    // Write denies: the bare repo for both. A land's scratch clone is outside the loop folder, so a gate
    // has the whole loop folder denied; a card has every entry of it denied but its worktrees and the git
    // dir, and of the git dir its hooks and config. A gate also has its cwd's .git file denied. Nothing else differs.
    for (const p of [card, gate]) assert.ok(p.filesystem.denyWrite.includes(origin));
    assert.ok(gate.filesystem.denyWrite.includes(loop));
    const cardOnly = minus(card.filesystem.denyWrite, gate.filesystem.denyWrite);
    for (const p of cardOnly) assert.ok(p.startsWith(`${loop}/`), `a card-only deny is inside the loop folder: ${p}`);
    for (const p of [join(loop, '.claude', 'worktrees'), join(loop, '.git')]) assert.ok(!card.filesystem.denyWrite.includes(p), p);
    assert.ok(cardOnly.includes(join(loop, '.git', 'hooks')) && cardOnly.includes(join(loop, '.git', 'config')));
    assert.deepEqual(minus(gate.filesystem.denyWrite, card.filesystem.denyWrite), [loop, join(cwd, '.git')]);
    // Environment: only the token differs, which a gate never gets.
    assert.deepEqual(minus(gate.env.unset, card.env.unset), ['TEMPER_KANEO_TOKEN']);
    assert.deepEqual(minus(card.env.unset, gate.env.unset), []);
  });

  test(`a card session's settings are the card policy (${platform})`, () => {
    const { card } = policies(platform);
    const s = buildSettings({ ...shared(platform), gitCommonDir: join(loop, '.git'), projectId: 'p1', kaneoUrl: 'http://100.64.0.7:5173', guardScript: '/g', contextFile: '/c' });
    assert.deepEqual(s.sandbox.filesystem, card.filesystem);
    assert.deepEqual(s.sandbox.network.allowedDomains, card.network.allowedDomains);
    const { allowedDomains, ...docker } = card.network;
    for (const [k, v] of Object.entries(docker)) assert.deepEqual(s.sandbox.network[k], v, k);
  });
}

test('the cache defaults to the project\'s, under the user\'s data dir, and a run home is required', () => {
  const p = sandboxPolicy({ role: 'gate', loopFolder: loop, originPath: origin, cwd, home, env: {}, projectId: 'p9', runHome });
  assert.equal(p.env.set.npm_config_cache, join(home, '.local', 'share', 'temper', 'cache', 'p9', 'npm'));
  assert.ok(p.filesystem.allowWrite.includes(join(home, '.local', 'share', 'temper', 'cache', 'p9')));
  assert.ok(!p.filesystem.allowWrite.includes(home), 'the real home is never writable');
  assert.throws(() => sandboxPolicy({ role: 'gate', loopFolder: loop, originPath: origin, cwd, home, env: {}, projectId: 'p9' }), /runHome is missing/);
});

test('a missing .git/commondir or gitdir is write-denied for cards, but on Linux only when present', () => {
  const at = (platform, exists) => sandboxPolicy({ role: 'card', ...shared(platform), exists, gitCommonDir: join(loop, '.git'), projectId: 'p1' }).filesystem.denyWrite;
  const files = [join(loop, '.git', 'commondir'), join(loop, '.git', 'gitdir')];
  for (const f of files) {
    assert.ok(at('darwin', () => false).includes(f), `darwin ${f}`);
    // srt denies a missing path by mounting /dev/null there; git dies reading a commondir it can't read.
    assert.ok(!at('linux', () => false).includes(f), `linux, missing ${f}`);
    assert.ok(at('linux', () => true).includes(f), `linux, present ${f}`);
  }
});
