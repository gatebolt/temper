import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, realpathSync, symlinkSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { detectBackend, runSandboxed } from '../lib/sandbox-run.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS_BIN = join(ROOT, 'bin', 'temper-settings');
const SHIM = join(ROOT, 'shims', 'gh');
const TOKEN = 'tok-SECRET-123';

const SECRETS = ['~/.ssh/**', '~/.aws/**', '~/.config/gcloud/**', '~/.azure/**', '~/.kube/**',
  '~/.docker/config.json', '~/.gnupg/**', '~/.netrc', '~/.config/gh/**'];
const BASH_DENIES = ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(git remote add *)', 'Bash(git remote set-url *)',
  'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)', 'Bash(gh repo delete *)'];

let HOME, base, loop, origin, out, stdout, settings, context;

function run(file, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [file, ...args], { cwd: base, env: hermeticEnv(base, { PATH: process.env.PATH, HOME, TMPDIR: tmpdir(), ...env }) },
      (error, so, se) => resolve({ code: error ? error.code : 0, stdout: so, stderr: se }));
  });
}

before(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'temper-settings-')));
  HOME = join(base, 'home');
  await mkdir(HOME);
  origin = join(base, 'app.git');
  loop = join(base, 'app');
  hermeticGit(['init', '--bare', '-q', '-b', 'trunk', origin]);
  hermeticGit(['clone', '-q', origin, loop], { stdio: 'ignore' });
  await mkdir(join(loop, 'src'));
  await mkdir(join(loop, '.claude'));
  await writeFile(join(loop, 'README.md'), 'hi\n');
  await writeFile(join(loop, '.claude', 'temper.md'), '- Gates: none\n');
  out = join(base, 'run', 'settings.json');
  const r = await run(SETTINGS_BIN, ['--loop-folder', loop, '--origin', origin, '--project', 'proj-1',
    '--kaneo-url', 'http://localhost:1337', '--out', out], { TEMPER_KANEO_TOKEN: TOKEN, DOCKER_HOST: 'unix:///run/fake/docker.sock' });
  assert.equal(r.code, 0, r.stderr);
  stdout = r.stdout.trim();
  settings = JSON.parse(await readFile(out, 'utf8'));
  const command = settings.hooks.PreToolUse[0].hooks[0].command;
  context = JSON.parse(command.match(/--context ("[^"]+")$/)[1]);
});

test('prints the settings path, then the session\'s fresh run home', () => {
  const [first, runHome] = stdout.split('\n');
  assert.equal(first, out);
  assert.match(runHome, new RegExp(`^${HOME}/\\.local/share/temper/run-homes/proj-1/run-[^/]+$`));
  assert.ok(existsSync(join(runHome, '.docker', 'config.json')), 'seeded before the session starts');
});

test('sandbox keys', () => {
  const s = settings.sandbox;
  assert.equal(s.enabled, true);
  assert.equal(s.autoAllowBashIfSandboxed, true);
  assert.equal(s.allowUnsandboxedCommands, false);
  assert.equal(s.failIfUnavailable, true);
  const fs = s.filesystem;
  assert.ok(fs.allowWrite.includes(join(loop, '.claude', 'worktrees')));
  assert.ok(fs.allowWrite.includes(join(loop, '.git')));
  assert.ok(fs.allowWrite.includes(realpathSync(tmpdir())), 'temp dir writable');
  assert.ok(fs.allowWrite.includes(join(HOME, '.claude', 'temper-auto', 'proj-1', 'events.log')), 'event log writable');
  assert.ok(fs.allowWrite.includes(stdout.split('\n')[1]), 'the run home writable');
  assert.ok(fs.allowWrite.includes(join(HOME, '.local', 'share', 'temper', 'cache', 'proj-1')), 'the cache writable');
  assert.equal(fs.allowWrite.length, 6);
  assert.ok(fs.allowRead.includes(dirname(process.execPath)), 'the running Node\'s dir is readable');
  // Claude Code's denyWrite beats a nested allowWrite, as a live run showed, so the loop folder is
  // write-denied entry by entry, leaving .git and .claude/worktrees writable.
  for (const p of ['README.md', 'src', '.claude/temper.md', '.git/hooks', '.git/config']) {
    assert.ok(fs.denyWrite.includes(join(loop, p)), `denyWrite ${p}`);
  }
  // Missing, as they are here: denied on macOS; on Linux srt would put /dev/null there, which git can't read.
  for (const p of ['.git/commondir', '.git/gitdir']) {
    assert.equal(fs.denyWrite.includes(join(loop, p)), process.platform !== 'linux', `denyWrite ${p}`);
  }
  for (const p of ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json', 'CLAUDE.md']) {
    assert.ok(fs.denyWrite.includes(join(loop, p)), `denyWrite ${p} even when missing`);
  }
  for (const p of [loop, join(loop, '.git'), join(loop, '.claude'), join(loop, '.claude', 'worktrees')]) {
    assert.ok(!fs.denyWrite.includes(p), `${p} must stay writable`);
  }
  for (const secret of SECRETS) {
    const path = secret.replace(/\/\*\*$/, '').replace(/^~/, HOME);
    assert.ok(fs.denyRead.includes(path), `denyRead ${path}`);
    assert.ok(s.credentials.files.some((f) => f.path === path && f.mode === 'deny'), `credentials.files ${path}`);
  }
});

test('the bare repo is write-denied and never writable', () => {
  const fs = settings.sandbox.filesystem;
  assert.ok(fs.denyWrite.includes(origin));
  // The test's bare repo sits in the temp dir; a live run showed denyWrite wins over that allowWrite.
  const tmp = realpathSync(tmpdir());
  assert.ok(!fs.allowWrite.some((p) => p === origin || p.startsWith(`${origin}/`) || (p !== tmp && origin.startsWith(`${p}/`))));
});

test('deny rules', () => {
  const deny = settings.permissions.deny;
  for (const rule of BASH_DENIES) assert.ok(deny.includes(rule), rule);
  for (const secret of SECRETS) assert.ok(deny.includes(`Read(${secret})`), `Read(${secret})`);
  assert.ok(deny.includes(`Read(/${loop}/.env)`), 'loop .env');
});

test('docker gets only its socket, named through DOCKER_HOST', () => {
  assert.deepEqual(settings.sandbox.network.allowUnixSockets, process.platform === 'linux' ? undefined : ['/run/fake/docker.sock']);
  assert.equal(settings.sandbox.network.allowAllUnixSockets, process.platform === 'linux' ? true : undefined);
  assert.equal(settings.env.DOCKER_HOST, 'unix:///run/fake/docker.sock');
  assert.equal(settings.sandbox.excludedCommands, undefined);
});

const REGISTRIES = ['registry.npmjs.org:443', 'pypi.org:443', 'files.pythonhosted.org:443'];

// Claude Code's allowedDomains takes a host or IP literal with an optional :port, IPv6 bracketed
// (settings-reference, sandbox.network.allowedDomains). The Linux sandbox reaches nothing else.
test('the network allows only Kaneo and the package registries, strictly', () => {
  const n = settings.sandbox.network;
  // A localhost Kaneo: the proxy refuses a name resolving to loopback unless the address is listed too.
  assert.deepEqual(n.allowedDomains, ['localhost:1337', '127.0.0.1:1337', ...REGISTRIES]);
  assert.equal(n.strictAllowlist, true);
  assert.equal(n.allowLocalBinding, true);
  assert.deepEqual(Object.keys(n).filter((k) => !/UnixSockets$/.test(k)).sort(), ['allowLocalBinding', 'allowedDomains', 'strictAllowlist']);
  assert.equal(settings.env.NODE_USE_ENV_PROXY, '1', 'Node fetch goes through the sandbox proxy');
});

// Linux's seccomp filter can't see socket paths, so Claude Code ignores allowUnixSockets there
// (settings-reference, sandbox.network.allowUnixSockets); allowAllUnixSockets is the only way in.
test('the Docker socket on Linux needs allowAllUnixSockets; macOS keeps the one path', async () => {
  const { buildSettings } = await import('../lib/settings.mjs');
  const network = (platform, dockerSocket) => buildSettings({ loopFolder: loop, gitCommonDir: join(loop, '.git'), originPath: origin, runHome: join(base, 'run-home'),
    home: HOME, projectId: 'p', guardScript: '/g', contextFile: '/c', dockerSocket, platform }).sandbox.network;
  const linux = network('linux', '/var/run/docker.sock');
  assert.equal(linux.allowUnixSockets, undefined, 'srt never passes a socket path list to its Linux sandbox');
  assert.equal(linux.allowAllUnixSockets, true);
  const mac = network('darwin', '/Users/u/.docker/run/docker.sock');
  assert.deepEqual(mac.allowUnixSockets, ['/Users/u/.docker/run/docker.sock']);
  assert.equal(mac.allowAllUnixSockets, undefined);
  for (const platform of ['linux', 'darwin']) {
    const none = network(platform, undefined);
    assert.equal(none.allowUnixSockets, undefined);
    assert.equal(none.allowAllUnixSockets, undefined, `no Docker socket, no Unix sockets on ${platform}`);
  }
});

test('agent and bus sockets are stripped from an environment, and nothing else', async () => {
  const { withoutAgentSockets } = await import('../lib/settings.mjs');
  const env = { PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/tmp/a', SSH_AGENT_PID: '1', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/x', GPG_AGENT_INFO: 'g' };
  assert.deepEqual(withoutAgentSockets(env), { PATH: '/bin', HOME: '/h' });
  assert.equal(env.SSH_AUTH_SOCK, '/tmp/a', 'the input is left alone');
});

// Linux needs allowAllUnixSockets for Docker, so the other sockets a command could reach are read-denied
// by exact path. /run/user/<uid> itself never is: rootless Docker's socket lives there.
test('on Linux the agent and bus sockets are read-denied, never the Docker socket', async () => {
  const { agentSocketPaths, buildSettings } = await import('../lib/settings.mjs');
  const env = { SSH_AUTH_SOCK: '/tmp/ssh-abc/agent.7' };
  const all = ['/run/user/1000/bus', '/run/user/1000/systemd', '/run/user/1000/gnupg', '/run/user/1000/keyring', '/tmp/ssh-abc/agent.7', '/run/dbus/system_bus_socket'];
  const exists = () => true;
  assert.deepEqual(agentSocketPaths({ platform: 'linux', uid: 1000, env, exists }), all);
  assert.deepEqual(agentSocketPaths({ platform: 'linux', uid: 1000, env: {}, exists }), all.filter((p) => !p.startsWith('/tmp/ssh')));
  assert.deepEqual(agentSocketPaths({ platform: 'linux', uid: 1000, env, exists: (p) => p.endsWith('/bus') }), ['/run/user/1000/bus']);
  assert.deepEqual(agentSocketPaths({ platform: 'darwin', uid: 501, env, exists }), []);
  // Rootless Docker: its socket stays reachable, and its directory is never denied whole.
  const rootless = agentSocketPaths({ platform: 'linux', uid: 1000, env, exists, dockerSocket: '/run/user/1000/docker.sock' });
  assert.deepEqual(rootless, all);
  assert.ok(!rootless.includes('/run/user/1000'));
  assert.ok(!agentSocketPaths({ platform: 'linux', uid: 1000, env: { SSH_AUTH_SOCK: '/var/run/docker.sock' }, exists, dockerSocket: '/var/run/docker.sock' })
    .includes('/var/run/docker.sock'));

  const s = buildSettings({ loopFolder: loop, gitCommonDir: join(loop, '.git'), originPath: origin, runHome: join(base, 'run-home'), home: HOME, projectId: 'p', guardScript: '/g',
    contextFile: '/c', platform: 'linux', uid: 1000, env, exists, dockerSocket: '/run/user/1000/docker.sock' });
  for (const p of all) assert.ok(s.sandbox.filesystem.denyRead.includes(p), p);
  assert.ok(!s.sandbox.filesystem.denyRead.includes('/run/user/1000/docker.sock'));
  assert.equal(s.sandbox.network.allowAllUnixSockets, true);
});

test('a Kaneo IP literal is allowed with its port, and nothing unrelated is', async () => {
  const { buildSettings } = await import('../lib/settings.mjs');
  const domains = (kaneoUrl) => buildSettings({ loopFolder: loop, gitCommonDir: join(loop, '.git'), originPath: origin, runHome: join(base, 'run-home'), home: HOME,
    projectId: 'p', guardScript: '/g', contextFile: '/c', kaneoUrl }).sandbox.network.allowedDomains;
  assert.deepEqual(domains('http://100.64.0.7:5173'), ['100.64.0.7:5173', ...REGISTRIES]);
  assert.deepEqual(domains('http://100.64.0.7:5173/'), ['100.64.0.7:5173', ...REGISTRIES]);
  assert.deepEqual(domains('https://kaneo.example.org'), ['kaneo.example.org:443', ...REGISTRIES]);
  assert.deepEqual(domains('http://kaneo.example.org'), ['kaneo.example.org:80', ...REGISTRIES]);
  assert.deepEqual(domains('http://[fd7a:115c::1]:5173'), ['[fd7a:115c::1]:5173', ...REGISTRIES]);
  assert.deepEqual(domains(undefined), REGISTRIES);
  for (const d of domains('http://100.64.0.7:5173')) assert.ok(!d.includes('*'), `no wildcard: ${d}`);
});

test('the token never reaches the allowlist, even in a URL', async () => {
  const { buildSettings } = await import('../lib/settings.mjs');
  const s = buildSettings({ loopFolder: loop, gitCommonDir: join(loop, '.git'), originPath: origin, runHome: join(base, 'run-home'), home: HOME,
    projectId: 'p', guardScript: '/g', contextFile: '/c', kaneoUrl: `http://user:${TOKEN}@100.64.0.7:5173/?t=${TOKEN}` });
  assert.ok(!JSON.stringify(s).includes(TOKEN));
  assert.deepEqual(s.sandbox.network.allowedDomains, ['100.64.0.7:5173', ...REGISTRIES]);
});

test('temper-settings refuses a Kaneo URL that does not parse', async () => {
  const r = await run(SETTINGS_BIN, ['--loop-folder', loop, '--origin', origin, '--project', 'proj-1',
    '--kaneo-url', 'not a url', '--out', join(base, 'run', 'bad.json')]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--kaneo-url is not a URL/);
});

test('hook registration', () => {
  const [entry] = settings.hooks.PreToolUse;
  assert.equal(entry.matcher, 'Bash|Read|Write|Edit|MultiEdit|NotebookEdit');
  assert.equal(entry.hooks[0].type, 'command');
  assert.equal(entry.hooks[0].command, `"${process.execPath}" "${join(realpathSync(ROOT), 'bin', 'temper-guard')}" --context "${context}"`);
});

test('the hook command runs with no node on PATH and denies a push', () => {
  const command = settings.hooks.PreToolUse[0].hooks[0].command;
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push origin main' }, cwd: loop });
  const out = execFileSync('/bin/sh', ['-c', command], { input, encoding: 'utf8', env: { PATH: '/nonexistent', HOME } });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');
});

test('the hook command quotes paths with spaces and shell characters', async () => {
  const { buildSettings } = await import('../lib/settings.mjs');
  const odd = join(base, 'odd $dir "q" `x`');
  await mkdir(odd, { recursive: true });
  const s = buildSettings({ loopFolder: loop, gitCommonDir: join(loop, '.git'), originPath: origin, runHome: join(base, 'run-home'), home: HOME, projectId: 'p',
    nodePath: join(odd, 'node'), guardScript: join(odd, 'temper-guard'), contextFile: join(odd, 'ctx.json') });
  const command = s.hooks.PreToolUse[0].hooks[0].command;
  const words = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${command}`], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(words, [join(odd, 'node'), join(odd, 'temper-guard'), '--context', join(odd, 'ctx.json')]);
});

// fnm (and nvm, volta, Homebrew) put Node outside /usr/bin. Reads are allowed by default in the sandbox;
// the tool dirs are also listed in allowRead, and no read deny or workspace-only read rule may catch them.
test('version manager dirs are readable and never write-allowed or read-denied', async () => {
  const fnmDir = join(base, 'fnm-data');
  const multishells = join(base, 'fnm_multishells');
  const installation = join(fnmDir, 'node-versions', 'v22', 'installation');
  await mkdir(join(installation, 'bin'), { recursive: true });
  await mkdir(multishells);
  symlinkSync(installation, join(multishells, '123_456'));
  for (const d of ['.local/share/fnm', '.nvm', '.volta']) await mkdir(join(HOME, d), { recursive: true });
  const fnmOut = join(base, 'run-fnm', 'settings.json');
  const r = await run(SETTINGS_BIN, ['--loop-folder', loop, '--origin', origin, '--project', 'proj-2', '--kaneo-url', 'http://localhost:1337', '--out', fnmOut],
    { FNM_DIR: fnmDir, FNM_MULTISHELL_PATH: join(multishells, '123_456') });
  assert.equal(r.code, 0, r.stderr);
  const s = JSON.parse(await readFile(fnmOut, 'utf8'));
  const fs = s.sandbox.filesystem;
  for (const p of [fnmDir, join(multishells, '123_456'), installation, multishells, join(HOME, '.local/share/fnm'), join(HOME, '.nvm'), join(HOME, '.volta'), dirname(process.execPath)]) {
    assert.ok(fs.allowRead.includes(p), `allowRead ${p}`);
  }
  const overlaps = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  for (const p of fs.allowRead) {
    assert.ok(!fs.denyRead.some((d) => overlaps(d, p)), `denyRead catches ${p}`);
    assert.ok(fs.denyWrite.includes(p), `${p} is not write-denied`);
    assert.ok(!HOME.startsWith(`${p}/`) && p !== HOME, `${p} holds home`);
  }
  assert.equal(s.permissions.blockReadsOutsideWorkingDirectories, undefined);
  assert.equal(s.sandbox.filesystem.allowManagedReadPathsOnly, undefined);
  const readDenies = s.permissions.deny.filter((rule) => rule.startsWith('Read('));
  for (const rule of readDenies) {
    const target = rule.slice(5, -1).replace(/^~/, HOME).replace(/^\/\//, '/').replace(/\/\*\*$/, '');
    assert.ok(!fs.allowRead.some((p) => overlaps(target, p)), `${rule} catches a tool dir`);
  }
});

test('context file holds the loop facts', async () => {
  const ctx = JSON.parse(await readFile(context, 'utf8'));
  assert.deepEqual(ctx, { loopFolder: loop, originPath: origin, projectId: 'proj-1', kaneoUrl: 'http://localhost:1337' });
});

test('settings never contain the token', async () => {
  assert.ok(!(await readFile(out, 'utf8')).includes(TOKEN));
  assert.ok(!(await readFile(context, 'utf8')).includes(TOKEN));
});

const envFile = () => join(dirname(out), 'settings.env.sh');

test('the env file keeps the token from the card\'s commands and never holds it', async () => {
  const text = await readFile(envFile(), 'utf8');
  assert.ok(!text.includes(TOKEN));
  assert.match(text, /^unset TEMPER_KANEO_TOKEN$/m);
  assert.match(text, /temper-board\(\) \{ TEMPER_KANEO_TOKEN="\$\{__temper_kaneo_token:-\}" command temper-board "\$@"; \}/);
});

test('sourced, the env file keeps the token out of the environment yet hands it to temper-board', async () => {
  const bin = join(base, 'fake-board-bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'temper-board'), '#!/bin/sh\necho "board sees ${TEMPER_KANEO_TOKEN:-none}"\n', { mode: 0o755 });
  // Claude Code runs the file before each command, in the shell that runs the command: twice here.
  const script = `. ${JSON.stringify(envFile())}; . ${JSON.stringify(envFile())}; env; temper-board card-get`;
  for (const shell of ['bash', 'zsh'].filter((s) => { try { execFileSync('which', [s], { stdio: 'ignore' }); return true; } catch { return false; } })) {
    const output = execFileSync(shell, ['-c', script], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME, TEMPER_KANEO_TOKEN: TOKEN } });
    const [envOut, board] = [output.split('\n').filter((l) => !l.startsWith('board sees')).join('\n'), output.match(/^board sees (.*)$/m)?.[1]];
    assert.ok(!envOut.includes(TOKEN), `${shell}: env shows the token`);
    assert.equal(board, TOKEN, `${shell}: temper-board gets the token`);
  }
  // A POSIX sh refuses the function's name: the file must still not end the shell that sources it.
  const posix = execFileSync('/bin/sh', ['-c', `. ${JSON.stringify(envFile())}; echo alive; env`], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME, TEMPER_KANEO_TOKEN: TOKEN } });
  assert.match(posix, /^alive$/m);
  assert.ok(!posix.includes(TOKEN));
});

test('gh shim answers only the default-branch query', async () => {
  const ok = await run(SHIM, ['repo', 'view', '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'], { TEMPER_ORIGIN: origin });
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.stdout, 'trunk\n');
  const no = await run(SHIM, ['pr', 'create'], { TEMPER_ORIGIN: origin });
  assert.equal(no.code, 1);
  assert.match(no.stderr, /temper plain-git mode: no GitHub/);
});

// Under the card sessions' write rules .git/config is read-only, so temper:start's `git branch -m` exits 128
// with "update of config-file failed": the card skill says to expect it, since the rename still happens.
test('under the card write rules a branch rename fails on config but still renames', { skip: detectBackend() ? false : 'no sandbox backend on this machine (neither srt nor sandbox-exec)' }, async () => {
  const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
  hermeticGit([...ID, '-C', loop, 'commit', '-q', '--allow-empty', '-m', 'init']);
  const configBefore = await readFile(join(loop, '.git', 'config'), 'utf8');
  const fs = settings.sandbox.filesystem;
  const git = `git ${ID.join(' ')}`;
  const script = `${git} worktree add -q -b temp .claude/worktrees/kan-1-x && cd .claude/worktrees/kan-1-x && ${git} commit -q --allow-empty -m work`
    + ' && { git branch -m feat/kan-1-x; echo "rename=$?"; echo "current=$(git branch --show-current)"; }';
  const env = hermeticEnv(base, { PATH: process.env.PATH, HOME, TMPDIR: tmpdir() });
  const r = await runSandboxed({ commands: [script], cwd: loop, writable: fs.allowWrite, denyWrite: fs.denyWrite, denyRead: [], env });
  const out = r.results[0].output;
  assert.match(out, /branch is renamed, but update of config-file failed/, out);
  assert.match(out, /^rename=128$/m, out);
  assert.match(out, /^current=feat\/kan-1-x$/m, out);
  assert.equal(await readFile(join(loop, '.git', 'config'), 'utf8'), configBefore, 'the repo config is unchanged');
  assert.match(hermeticGit(['-C', loop, 'branch', '--list', '--format=%(refname:short)']), /^feat\/kan-1-x$/m);
});
