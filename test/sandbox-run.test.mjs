import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, realpath } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectBackend, runSandboxed, sbplProfile, srtSettings } from '../lib/sandbox-run.mjs';
import { assertInside, hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { sandboxPolicy } from '../lib/settings.mjs';
import { alive } from './helpers/alive.mjs';
import { check, readSpyLog, SPY_URL } from './helpers/fs-spy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GATES = join(ROOT, 'bin', 'temper-gates');
const backend = detectBackend();
const skip = backend ? false : 'no sandbox backend on this machine (neither srt nor sandbox-exec)';

let base, origin, loop;

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'temper-gates-')));
  origin = join(base, 'app.git');
  loop = join(base, 'loop');
  hermeticGit(['init', '--bare', '-q', '-b', 'main', origin]);
  await mkdir(join(loop, 'src'), { recursive: true });
  await mkdir(join(loop, '.claude', 'worktrees'), { recursive: true });
  await mkdir(join(base, 'home'));
});

async function scratch(gates, parent = base) {
  const cwd = await mkdtemp(join(parent, 'wt-'));
  await mkdir(join(cwd, '.claude'));
  await writeFile(join(cwd, '.claude', 'temper.md'), `# app\n\n- Gates: ${gates}\n- Verify: none\n`);
  return cwd;
}

function gates(cwd, extra = [], env = { PATH: process.env.PATH }) {
  return new Promise((resolve) => {
    assertInside(base, cwd);
    execFile(process.execPath, [GATES, '--cwd', cwd, '--origin', origin, '--loop-folder', loop, ...extra],
      { cwd: base, env: hermeticEnv(base, { HOME: join(base, 'home'), ...env }) },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
}

test('a gate that writes the bare repo fails', { skip }, async () => {
  const cwd = await scratch(`touch ${origin}/hacked`);
  const r = await gates(cwd);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(existsSync(join(origin, 'hacked')), false);
  assert.match(r.stdout, /^land: gates — touch .*: fail \(\d+(\.\d)?s\)$/m);
});

test('a gate that writes the loop folder fails', { skip }, async () => {
  const cwd = await scratch(`touch ${loop}/hacked`);
  assert.equal((await gates(cwd)).code, 1);
  assert.equal(existsSync(join(loop, 'hacked')), false);
});

test('a gate cannot rewrite or remove its cwd\'s .git file', { skip }, async () => {
  for (const gate of ["printf 'gitdir: /tmp/evil\\n' > .git", 'rm -f .git', 'mv .claude/temper.md .git']) {
    const cwd = await scratch(gate);
    await writeFile(join(cwd, '.git'), 'gitdir: /the/real/one\n');
    assert.equal((await gates(cwd)).code, 1, gate);
    assert.equal(readFileSync(join(cwd, '.git'), 'utf8'), 'gitdir: /the/real/one\n', gate);
  }
});

test('a gate cannot write, remove or replace its cwd\'s .git folder, as in the land\'s scratch clone', { skip }, async () => {
  for (const gate of ['printf "[filter \\"x\\"]\\n" >> .git/config', 'mkdir -p .git/info && echo "* filter=x" > .git/info/attributes',
    'rm -rf .git', 'mv .git .moved']) {
    const cwd = await scratch(gate);
    mkdirSync(join(cwd, '.git'));
    await writeFile(join(cwd, '.git', 'config'), '[core]\n');
    assert.equal((await gates(cwd)).code, 1, gate);
    assert.equal(readFileSync(join(cwd, '.git', 'config'), 'utf8'), '[core]\n', gate);
    assert.equal(existsSync(join(cwd, '.git', 'info', 'attributes')), false, gate);
  }
});

test('temper-gates refuses a run-homes folder behind a symlink, as the environment, and runs nothing', { skip }, async () => {
  const home = join(base, 'linked-home');
  const victim = join(base, 'gh-victim');
  mkdirSync(join(home, '.local', 'share', 'temper'), { recursive: true });
  mkdirSync(victim, { recursive: true });
  symlinkSync(victim, join(home, '.local', 'share', 'temper', 'run-homes'));
  const cwd = await scratch('touch ran');
  const r = await gates(cwd, [], { PATH: process.env.PATH, HOME: home });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^land: gates — environment: .*run-homes is a symlink, as a sandboxed run may have left it: delete it by hand$/m);
  assert.equal(existsSync(join(cwd, 'ran')), false);
  assert.deepEqual(readdirSync(victim), []);
});

test('a process a gate started outside its process group is gone once temper-gates exits', { skip }, async () => {
  // The detached child beats into the cwd: its pid would be the sandbox's own on Linux (srt's PID namespace).
  const child = "let i=0;setInterval(()=>require('fs').writeFileSync('beat',String(++i)),100)";
  const cwd = await scratch(`${JSON.stringify(process.execPath)} -e "require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child).replace(/"/g, "\\\"")}],{detached:true,stdio:'ignore'}).unref()" && sleep 0.5`);
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const beat = join(cwd, 'beat');
  assert.ok(existsSync(beat), 'the detached child ran');
  const last = readFileSync(beat, 'utf8');
  await new Promise((res) => setTimeout(res, 600));
  assert.equal(readFileSync(beat, 'utf8'), last, 'the detached child outlived the gate');
});

test('a gate run makes its run home before the sandbox, removes it after, and touches nothing else a sandbox can write', { skip }, async () => {
  const home = join(base, 'spy-home');
  const tmp = join(base, 'spy-tmp');
  await mkdir(home, { recursive: true });
  await mkdir(tmp, { recursive: true });
  const log = join(base, 'spy.log');
  const cwds = [];
  for (const gate of ['touch made-here && mkdir -p "$XDG_CACHE_HOME" && touch "$XDG_CACHE_HOME/c"', 'false']) {
    const cwd = await scratch(gate);
    cwds.push(cwd);
    await gates(cwd, ['--project', 'p1'], { PATH: process.env.PATH, HOME: home, TMPDIR: tmp, NODE_OPTIONS: `--import ${SPY_URL}`, TEMPER_FS_SPY_LOG: log });
  }
  const records = readSpyLog(log);
  const data = join(home, '.local', 'share', 'temper');
  const runHomes = join(data, 'run-homes', 'p1');
  const violations = check(records, { shared: [join(data, 'cache', 'p1'), tmp, ...cwds], runParents: [runHomes], sandboxed: (r) => /(sandbox-exec|srt)$/.test(r.file) });
  assert.deepEqual(violations, []);
  // The spy saw the run: a run home made and removed around each sandboxed gate.
  assert.equal(records.filter((r) => r.op === 'mkdtempSync' && r.paths[0].startsWith(`${runHomes}/run-`)).length, 2);
  assert.ok(records.some((r) => r.op === 'rm' && r.paths[0].startsWith(`${runHomes}/run-`)));
  assert.ok(records.some((r) => r.op === 'spawn' && /(sandbox-exec|srt)$/.test(r.file)));
  assert.deepEqual(readdirSync(runHomes), [], 'both run homes are gone');
});

test('a run home or cache swapped for a link refuses the run, and its target never reaches a profile', async () => {
  const at = join(base, 'swap');
  const outside = join(at, 'outside-home');
  const runHome = join(at, 'run-homes', 'run-x');
  const cache = join(at, 'cache', 'p1');
  for (const d of [outside, runHome, cache]) mkdirSync(d, { recursive: true });
  const lists = { writable: [runHome, cache], denyWrite: [], denyRead: [], readable: [], pinned: [runHome, cache] };
  // Real folders: named as they are.
  assert.ok(sbplProfile(lists).includes(`(subpath "${runHome}")`));
  assert.deepEqual(srtSettings(lists).filesystem.allowWrite, [runHome, cache]);
  for (const swapped of [runHome, cache]) {
    const { rmSync } = await import('node:fs');
    rmSync(swapped, { recursive: true });
    symlinkSync(outside, swapped);
    assert.throws(() => sbplProfile(lists), /is a symlink, .*delete it by hand/);
    assert.throws(() => srtSettings(lists), /is a symlink, .*delete it by hand/);
    assert.throws(() => sandboxPolicy({ role: 'gate', loopFolder: join(at, 'loop'), originPath: join(at, 'o.git'), cwd: join(at, 'cwd'), runHome, cache, env: {} }),
      /is a symlink, .*delete it by hand/);
    rmSync(swapped);
    mkdirSync(swapped);
  }
  // A profile built from the real folders never names the outside one.
  assert.ok(!sbplProfile(lists).includes(outside));
  assert.ok(!JSON.stringify(srtSettings(lists)).includes(outside));
});

test('a gate that writes its cwd passes', { skip }, async () => {
  const cwd = await scratch('touch made-here');
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(cwd, 'made-here')));
});

test('a gate whose cwd is a loop worktree writes there, not the rest of the loop', { skip }, async () => {
  const cwd = await scratch('touch made-here', join(loop, '.claude', 'worktrees'));
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(cwd, 'made-here')));
  for (const target of [join(loop, 'src', 'x'), join(origin, 'hacked2')]) {
    const bad = await scratch(`touch ${target}`, join(loop, '.claude', 'worktrees'));
    assert.equal((await gates(bad)).code, 1, target);
    assert.equal(existsSync(target), false, target);
  }
});

test('stops at the first failing gate', { skip }, async () => {
  const cwd = await scratch('touch one; false; touch three');
  const r = await gates(cwd);
  assert.equal(r.code, 1);
  assert.ok(existsSync(join(cwd, 'one')));
  assert.equal(existsSync(join(cwd, 'three')), false);
  assert.doesNotMatch(r.stdout, /touch three/);
});

test('temper-gates reads the Gates line and reports each gate', { skip }, async () => {
  const cwd = await scratch("echo hi; node -e 'process.exit(0)'");
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^land: gates — echo hi: pass \(\d+(\.\d)?s\)$/);
  assert.match(lines[1], /^land: gates — node -e 'process\.exit\(0\)': pass \(\d+(\.\d)?s\)$/);
});

test('temper-gates with Gates: none passes with no commands', { skip }, async () => {
  const cwd = await scratch('none');
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('--gates runs the given line instead of the cwd\'s Gates line', { skip }, async () => {
  const cwd = await scratch('true');
  const r = await gates(cwd, ['--gates', 'touch given; false']);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.ok(existsSync(join(cwd, 'given')));
  assert.match(r.stdout, /^land: gates — false: fail/m);
  assert.equal((await gates(await scratch('false'), ['--gates', 'none'])).code, 0);
});

const waitFor = async (check) => { for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 25)); };

test('a gate past its timeout fails, and what it started goes with it', { skip }, async () => {
  const cwd = await scratch('none');
  const started = Date.now();
  // The background process beats into the cwd: a pid would be the sandbox's own on Linux (srt's PID namespace).
  const gate = '(i=0; while :; do i=$((i+1)); echo $i > beat; sleep 0.1; done) & wait';
  const r = await runSandboxed({ commands: [gate, 'echo never'], cwd, writable: [cwd], denyWrite: [origin], denyRead: [], env: process.env, timeoutMs: 600 });
  assert.ok(Date.now() - started < 10_000, 'the timeout ended the gate');
  assert.equal(r.ok, false);
  assert.deepEqual(r.results.map((x) => [x.command, x.code, x.timedOut]), [[gate, 124, true]]);
  assert.ok(existsSync(join(cwd, 'beat')), 'the background process ran');
  const last = readFileSync(join(cwd, 'beat'), 'utf8');
  await new Promise((res) => setTimeout(res, 600));
  assert.equal(readFileSync(join(cwd, 'beat'), 'utf8'), last, 'the background process the gate started is gone');
});

test('temper-gates reports a timed-out gate and fails', { skip }, async () => {
  const cwd = await scratch('sleep 30; true');
  const r = await gates(cwd, ['--timeout-ms', '300']);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^land: gates — sleep 30: timed out \(\d+(\.\d)?s\)$/m);
  assert.doesNotMatch(r.stdout, /true/);
});

test('SIGTERM to temper-gates stops the gate it is running', { skip }, async () => {
  // The gate beats into its cwd: a pid would be the sandbox's own on Linux (srt's PID namespace).
  // No '; ' in it: that separates gates on the Gates: line.
  const cwd = await scratch('i=0;while :;do i=$((i+1));echo $i > beat;sleep 0.1;done');
  const child = execFile(process.execPath, [GATES, '--cwd', cwd, '--origin', origin, '--loop-folder', loop],
    { cwd: base, env: hermeticEnv(base, { HOME: join(base, 'home'), PATH: process.env.PATH }) });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const beat = join(cwd, 'beat');
  await waitFor(() => existsSync(beat) && Number(readFileSync(beat, 'utf8')) > 1);
  assert.ok(existsSync(beat), 'the gate is running');
  child.kill('SIGTERM');
  await exited;
  const last = readFileSync(beat, 'utf8');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(readFileSync(beat, 'utf8'), last, 'the gate is gone');
});

test('runSandboxed reports each command it ran', { skip }, async () => {
  const cwd = await scratch('none');
  const r = await runSandboxed({ commands: ['echo out', 'exit 4', 'echo never'], cwd, writable: [cwd], denyWrite: [origin], denyRead: [], env: process.env });
  assert.equal(r.ok, false);
  assert.deepEqual(r.results.map((x) => [x.command, x.code]), [['echo out', 0], ['exit 4', 4]]);
  assert.match(r.results[0].output, /out/);
  assert.equal(typeof r.results[0].ms, 'number');
});

test('tool dirs are read-allowed before the read denies, and write-denied', () => {
  const profile = sbplProfile({ writable: ['/w'], denyWrite: ['/t'], denyRead: ['/s'], readable: ['/t'] });
  const lines = profile.split('\n');
  const allowRead = lines.indexOf('(allow file-read* (subpath "/t"))');
  assert.ok(allowRead > lines.indexOf('(deny file-write* (subpath "/t"))'));
  assert.ok(allowRead < lines.indexOf('(deny file-read* (subpath "/s"))'));
  assert.deepEqual(srtSettings({ writable: [], denyWrite: [], denyRead: [], readable: ['/t'] }).filesystem.allowRead, ['/t']);
});

test('a gate inherits the environment less the Kaneo token and the agent and bus sockets', { skip }, async () => {
  const cwd = await scratch("env | grep -E '^(SSH_AUTH_SOCK|SSH_AGENT_PID|DBUS_SESSION_BUS_ADDRESS|GPG_AGENT_INFO|TEMPER_KANEO_TOKEN|KEEP_ME)=' > seen.txt");
  const r = await gates(cwd, [], { PATH: process.env.PATH, KEEP_ME: 'yes', TEMPER_KANEO_TOKEN: 'tok', SSH_AUTH_SOCK: '/tmp/ssh-x/agent.1',
    SSH_AGENT_PID: '42', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', GPG_AGENT_INFO: '/run/user/1000/gnupg/S.gpg-agent:0:1' });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(readFileSync(join(cwd, 'seen.txt'), 'utf8'), 'KEEP_ME=yes\n');
});

const REGISTRIES = ['registry.npmjs.org:443', 'pypi.org:443', 'files.pythonhosted.org:443'];

test('srt gates reach the hosts their policy names and nothing else, and localhost', () => {
  const { network } = srtSettings({ writable: [], denyWrite: [], denyRead: [], dockerSocket: '/run/d.sock', platform: 'darwin' });
  assert.deepEqual(network, { allowedDomains: REGISTRIES, deniedDomains: [], allowLocalBinding: true, allowUnixSockets: ['/run/d.sock'] });
  const extra = srtSettings({ writable: [], denyWrite: [], denyRead: [], allowedDomains: [...REGISTRIES, 'github.com:443'] }).network;
  assert.deepEqual(extra.allowedDomains, [...REGISTRIES, 'github.com:443']);
});

test('a gate runs with a fresh run home as HOME and the project\'s cache folder for its caches', { skip }, async () => {
  const home = join(base, 'cache-home');
  await mkdir(home, { recursive: true });
  const cwd = await scratch('echo "$HOME|$XDG_CACHE_HOME|$npm_config_cache|$DOCKER_CONFIG|$UV_CACHE_DIR|$NODE_USE_ENV_PROXY|$COMPOSE_PROJECT_NAME" > seen.txt && test -f "$DOCKER_CONFIG/config.json" && mkdir -p "$XDG_CACHE_HOME/odd-tool" "$npm_config_cache" && touch "$XDG_CACHE_HOME/odd-tool/state" "$npm_config_cache/x" "$DOCKER_CONFIG/buildx-state"');
  const r = await gates(cwd, ['--project', 'p1', '--compose-project', 'temper-p1-test'], { PATH: process.env.PATH, HOME: home, UV_CACHE_DIR: join(home, '.uv-own') });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const cache = join(home, '.local', 'share', 'temper', 'cache', 'p1');
  const [runHome, ...rest] = readFileSync(join(cwd, 'seen.txt'), 'utf8').trim().split('|');
  assert.match(runHome, new RegExp(`^${home}/\\.local/share/temper/run-homes/p1/run-[^/]+$`));
  assert.deepEqual(rest, [`${cache}/xdg`, `${cache}/npm`, `${runHome}/.docker`, `${cache}/uv`, '1', 'temper-p1-test']);
  for (const f of ['xdg/odd-tool/state', 'npm/x']) assert.ok(existsSync(join(cache, f)), f);
  assert.equal(existsSync(runHome), false, 'the run home is removed when the gates end');
  assert.equal(existsSync(join(home, '.cache', 'odd-tool')), false, 'nothing in the real home');
});

test('each gate run gets a fresh home, and the cache carries over from one run to the next', { skip }, async () => {
  const home = join(base, 'keep-home');
  await mkdir(home, { recursive: true });
  const first = await scratch('echo "$HOME" > home.txt && mkdir -p "$XDG_CACHE_HOME" && touch "$XDG_CACHE_HOME/kept" "$HOME/.npmrc" && mkdir -p "$DOCKER_CONFIG/cli-plugins" && touch "$DOCKER_CONFIG/cli-plugins/docker-planted"');
  assert.equal((await gates(first, ['--project', 'p2'], { PATH: process.env.PATH, HOME: home })).code, 0);
  const second = await scratch('echo "$HOME" > home.txt; ls -a "$HOME" "$DOCKER_CONFIG" > seen.txt; test ! -e "$HOME/.npmrc" && test ! -e "$DOCKER_CONFIG/cli-plugins/docker-planted" && test -e "$XDG_CACHE_HOME/kept" && test -f "$DOCKER_CONFIG/config.json"');
  const r = await gates(second, ['--project', 'p2'], { PATH: process.env.PATH, HOME: home });
  assert.equal(r.code, 0, r.stdout + r.stderr + readFileSync(join(second, 'seen.txt'), 'utf8'));
  assert.notEqual(readFileSync(join(first, 'home.txt'), 'utf8'), readFileSync(join(second, 'home.txt'), 'utf8'));
});

// Linux's seccomp filter ignores allowUnixSockets; allowAllUnixSockets is its only way to the Docker socket.
test('srt gates on Linux reach the Docker socket through allowAllUnixSockets, and only when there is one', () => {
  const lists = { writable: [], denyWrite: [], denyRead: [] };
  assert.deepEqual(srtSettings({ ...lists, dockerSocket: '/var/run/docker.sock', platform: 'linux' }).network,
    { allowedDomains: REGISTRIES, deniedDomains: [], allowLocalBinding: true, allowAllUnixSockets: true });
  assert.equal(srtSettings({ ...lists, platform: 'linux' }).network.allowAllUnixSockets, undefined);
});

// A Node reached only through an fnm-style dir: <fnm>/node-versions/v22/installation/bin/node, and a
// per-shell fnm_multishells/<id> link to that installation, first on PATH.
test('a gate runs node from an fnm-style PATH, and cannot write the fnm dir', { skip }, async () => {
  const installation = join(base, 'fnm', 'node-versions', 'v22', 'installation');
  mkdirSync(join(installation, 'bin'), { recursive: true });
  symlinkSync(process.execPath, join(installation, 'bin', 'node'));
  mkdirSync(join(base, 'fnm_multishells'));
  const shell = join(base, 'fnm_multishells', '123_456');
  symlinkSync(installation, shell);
  // srt, when it is the backend, may live in npm's global bin: a dir with only it, after the system dirs.
  const srtBin = join(base, 'srt-bin');
  mkdirSync(srtBin, { recursive: true });
  for (const name of ['srt', 'socat', 'rg', 'bwrap']) {
    try { symlinkSync(execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), join(srtBin, name)); } catch { /* not installed */ }
  }
  const env = { PATH: `${shell}/bin:/usr/bin:/bin:${srtBin}`, FNM_DIR: join(base, 'fnm'), FNM_MULTISHELL_PATH: shell };
  const cwd = await scratch(`node -e 'process.exit(0)'; [ "$(command -v node)" = ${shell}/bin/node ]`);
  const r = await gates(cwd, [], env);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim().split('\n').length, 2);
  const bad = await scratch(`touch ${installation}/hacked`);
  assert.equal((await gates(bad, [], env)).code, 1);
  assert.equal(existsSync(join(installation, 'hacked')), false);
});
