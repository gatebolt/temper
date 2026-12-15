import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS_BIN = join(ROOT, 'bin', 'temper-settings');
const SHIM = join(ROOT, 'shims', 'gh');
const TOKEN = 'tok-SECRET-123';

const SECRETS = ['~/.ssh/**', '~/.aws/**', '~/.config/gcloud/**', '~/.azure/**', '~/.kube/**',
  '~/.docker/config.json', '~/.gnupg/**', '~/.netrc', '~/.config/gh/**'];
const BASH_DENIES = ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(git remote add *)', 'Bash(git remote set-url *)',
  'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)', 'Bash(gh repo delete *)',
  'Bash(temper-repo *)', 'Bash(temper-loop *)', 'Bash(temper-settings *)', 'Bash(temper-preflight *)'];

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
    '--kaneo-url', 'http://localhost:1337', '--out', out, '--compose-project', 'temper-kan-2-card'], { TEMPER_KANEO_TOKEN: TOKEN });
  assert.equal(r.code, 0, r.stderr);
  stdout = r.stdout.trim();
  settings = JSON.parse(await readFile(out, 'utf8'));
  const command = settings.hooks.PreToolUse[0].hooks[0].command;
  context = JSON.parse(command.match(/--context ("[^"]+")$/)[1]);
});

test('prints the settings path', () => {
  assert.equal(stdout, out);
});

test('the settings hold the deny rules, the guard hook and Node\'s proxy setting, and nothing else', () => {
  assert.deepEqual(Object.keys(settings).sort(), ['env', 'hooks', 'permissions']);
  assert.deepEqual(settings.env, { NODE_USE_ENV_PROXY: '1' });
});

test('deny rules', () => {
  const deny = settings.permissions.deny;
  for (const rule of BASH_DENIES) assert.ok(deny.includes(rule), rule);
  for (const secret of SECRETS) assert.ok(deny.includes(`Read(${secret})`), `Read(${secret})`);
  assert.ok(deny.includes(`Read(/${loop}/.env)`), 'loop .env');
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
  const s = buildSettings({ loopFolder: loop,
    nodePath: join(odd, 'node'), guardScript: join(odd, 'temper-guard'), contextFile: join(odd, 'ctx.json') });
  const command = s.hooks.PreToolUse[0].hooks[0].command;
  const words = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${command}`], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(words, [join(odd, 'node'), join(odd, 'temper-guard'), '--context', join(odd, 'ctx.json')]);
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
  assert.match(text, /^export COMPOSE_PROJECT_NAME="temper-kan-2-card"$/m);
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
