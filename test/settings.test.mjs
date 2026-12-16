import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { buildSettings, writeSessionSettings } from '../lib/settings.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SHIM = join(ROOT, 'shims', 'gh');
const TOKEN = 'tok-SECRET-123';

const BASH_DENIES = ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)',
  'Bash(gh repo delete *)', 'Bash(temper-watch *)'];

let HOME, base, loop, origin, out, settings, context, stateDir, safetyNet, keyFile;

function run(file, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [file, ...args],
      { cwd: base, env: hermeticEnv(base, { PATH: process.env.PATH, HOME, TMPDIR: tmpdir(), ...env }) },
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
  stateDir = join(base, 'state');
  safetyNet = { dir: join(stateDir, 'safety-net'), pkgDir: join(stateDir, 'safety-net', 'pkg') };
  keyFile = join(HOME, '.config', 'temper', 'kaneo');
  out = join(stateDir, 'cards', 'settings.json');
  assert.equal(writeSessionSettings({ out, clone: loop, projectId: 'proj-1', kaneoUrl: 'http://localhost:1337',
    composeProject: 'temper-kan-2-card', stateDir, safetyNet, keyFile }).settingsPath, out);
  settings = JSON.parse(await readFile(out, 'utf8'));
  const command = settings.hooks.PreToolUse[1].hooks[0].command;
  context = JSON.parse(command.match(/--context ("[^"]+")$/)[1]);
});

test('the settings hold the deny rules, the guard hook and Node\'s proxy setting, and nothing else', () => {
  assert.deepEqual(Object.keys(settings).sort(), ['env', 'hooks', 'permissions']);
  assert.deepEqual(settings.env, { NODE_USE_ENV_PROXY: '1' });
});

test('deny rules', () => {
  const deny = settings.permissions.deny;
  for (const rule of BASH_DENIES) assert.ok(deny.includes(rule), rule);
});

test('the key file and safety net folder are denied', () => {
  const deny = settings.permissions.deny;
  assert.ok(deny.includes(`Read(/${keyFile})`), 'key file');
  assert.ok(deny.includes(`Edit(/${safetyNet.dir}/**)`), 'safety net folder edits');
  assert.ok(deny.includes(`Write(/${safetyNet.dir}/**)`), 'safety net folder writes');
});

test('settings hold the safety net hook before the temper guard', () => {
  const [net, guard] = settings.hooks.PreToolUse;
  assert.equal(settings.hooks.PreToolUse.length, 2);
  assert.equal(net.matcher, '*');
  assert.equal(net.hooks[0].onFailure, 'block');
  assert.match(net.hooks[0].command, /cc-safety-net\.js" hook --coding-cli$/);
  assert.ok(net.hooks[0].command.includes(`CC_SAFETY_NET_HOME="${safetyNet.dir}"`), net.hooks[0].command);
  assert.ok(net.hooks[0].command.includes(`"${join(safetyNet.pkgDir, 'node_modules', 'cc-safety-net')}`),
    net.hooks[0].command);
  assert.match(guard.hooks[0].command, /temper-guard" --context /);
});

test('session settings refuse a Kaneo URL that does not parse', () => {
  assert.throws(() => writeSessionSettings({ out: join(base, 'run', 'bad.json'), clone: loop, projectId: 'proj-1',
    kaneoUrl: 'not a url', stateDir, safetyNet, keyFile }), /the Kaneo URL is not a URL/);
});

test('hook registration', () => {
  const entry = settings.hooks.PreToolUse[1];
  assert.equal(entry.matcher, 'Bash|Monitor|PowerShell|Read|Write|Edit|MultiEdit|NotebookEdit');
  assert.equal(entry.hooks[0].type, 'command');
  assert.equal(entry.hooks[0].onFailure, 'block');
  assert.equal(entry.hooks[0].command,
    `"${process.execPath}" "${join(realpathSync(ROOT), 'bin', 'temper-guard')}" --context "${context}"`);
});

test('the hook command runs with no node on PATH and denies a gh pr call', () => {
  const command = settings.hooks.PreToolUse[1].hooks[0].command;
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr create' }, cwd: loop });
  const out = execFileSync('/bin/sh', ['-c', command],
    { input, encoding: 'utf8', env: { PATH: '/nonexistent', HOME } });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');
});

test('the hook command quotes paths with spaces and shell characters', async () => {
  const odd = join(base, 'odd $dir "q" `x`');
  await mkdir(odd, { recursive: true });
  const s = buildSettings({ nodePath: join(odd, 'node'), guardScript: join(odd, 'temper-guard'),
    contextFile: join(odd, 'ctx.json'), safetyNet, keyFile });
  const command = s.hooks.PreToolUse[1].hooks[0].command;
  const words = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${command}`], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(words, [join(odd, 'node'), join(odd, 'temper-guard'), '--context', join(odd, 'ctx.json')]);
});

test('context file holds the watcher facts', async () => {
  const ctx = JSON.parse(await readFile(context, 'utf8'));
  assert.deepEqual(ctx, { clone: loop, projectId: 'proj-1', kaneoUrl: 'http://localhost:1337', stateDir,
    safetyNetDir: safetyNet.dir });
});

test('settings never contain the token', async () => {
  assert.ok(!(await readFile(out, 'utf8')).includes(TOKEN));
  assert.ok(!(await readFile(context, 'utf8')).includes(TOKEN));
});

const envFile = () => join(dirname(out), 'settings.env.sh');

test('the env file keeps the token from the card\'s commands and never holds it', async () => {
  const text = await readFile(envFile(), 'utf8');
  assert.ok(!text.includes(TOKEN));
  assert.match(text, /^export COMPOSE_PROJECT_NAME="temper-kan-2-card"$/m);
  assert.match(text, /^unset TEMPER_KANEO_TOKEN$/m);
  assert.match(text,
    /temper-board\(\) \{ TEMPER_KANEO_TOKEN="\$\{__temper_kaneo_token:-\}" command temper-board "\$@"; \}/);
});

test('sourced, the env file keeps the token out of the environment yet hands it to temper-board', async () => {
  const bin = join(base, 'fake-board-bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'temper-board'), '#!/bin/sh\necho "board sees ${TEMPER_KANEO_TOKEN:-none}"\n',
    { mode: 0o755 });
  // Claude Code runs the file before each command, in the shell that runs the command: twice here.
  const script = `. ${JSON.stringify(envFile())}; . ${JSON.stringify(envFile())}; env; temper-board card-get`;
  for (const shell of ['bash', 'zsh'].filter((s) => {
    try { execFileSync('which', [s], { stdio: 'ignore' }); return true; } catch { return false; }
  })) {
    const output = execFileSync(shell, ['-c', script],
      { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME, TEMPER_KANEO_TOKEN: TOKEN } });
    const [envOut, board] = [output.split('\n').filter((l) => !l.startsWith('board sees')).join('\n'),
      output.match(/^board sees (.*)$/m)?.[1]];
    assert.ok(!envOut.includes(TOKEN), `${shell}: env shows the token`);
    assert.equal(board, TOKEN, `${shell}: temper-board gets the token`);
  }
  // A POSIX sh refuses the function's name: the file must still not end the shell that sources it.
  const posix = execFileSync('/bin/sh', ['-c', `. ${JSON.stringify(envFile())}; echo alive; env`],
    { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME, TEMPER_KANEO_TOKEN: TOKEN } });
  assert.match(posix, /^alive$/m);
  assert.ok(!posix.includes(TOKEN));
});

test('gh shim answers only the default-branch query', async () => {
  const ok = await run(SHIM, ['repo', 'view', '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'],
    { TEMPER_ORIGIN: origin });
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.stdout, 'trunk\n');
  const no = await run(SHIM, ['pr', 'create'], { TEMPER_ORIGIN: origin });
  assert.equal(no.code, 1);
  assert.match(no.stderr, /temper plain-git mode: no GitHub/);
});
