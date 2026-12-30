import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { buildSettings, writeSessionSettings } from '../lib/settings.ts';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'tok-SECRET-123';

const BASH_DENIES = ['Bash(git push *)', 'Bash(git -C * push *)', 'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)',
  'Bash(gh repo delete *)', 'Bash(temper *)'];

let HOME, base, loop, origin, out, settings, context, stateDir, safetyNet, keyFile;

function run(file, args, env = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [file, ...args],
      { cwd: base, env: hermeticEnv(base, { PATH: process.env.PATH, HOME, TMPDIR: tmpdir(), ...env }) },
      (error, so, se) => resolve({ code: error ? error.code : 0, stdout: so, stderr: se }));
  });
}

const SNAPSHOTS = { worktree: '/work/card', file: '/state/session.snapshots.jsonl' };

before(async () => {
  base = tempDir('temper-settings-');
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
  const made = writeSessionSettings({ out, clone: loop, projectId: 'proj-1',
    kaneoUrl: 'http://localhost:1337', composeProject: 'temper-kan-2-card', stateDir, mirrorsDir: join(base, 'mirrors'), safetyNet, keyFile, contextTokens: 150_000, snapshots: SNAPSHOTS });
  assert.equal(made.settingsPath, out);
  settings = JSON.parse(await readFile(out, 'utf8'));
  const command = settings.hooks.PreToolUse[1].hooks[0].command;
  context = JSON.parse(command.match(/--context ("[^"]+")$/)[1]);
});

test('the settings hold the deny rules, the guard hook, Node\'s proxy setting and the context limit, and nothing else', () => {
  assert.deepEqual(Object.keys(settings).sort(), ['env', 'hooks', 'permissions']);
  assert.deepEqual(settings.env, { NODE_USE_ENV_PROXY: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '150000' });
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

test('card settings deny reading the bot login file', async () => {
  const botFile = join(HOME, '.config', 'temper', 'kaneo-bot');
  const file = join(base, 'bot-settings.json');
  writeSessionSettings({ out: file, clone: loop, projectId: 'p',
    kaneoUrl: 'http://localhost:1337', composeProject: 'temper-kan-2-card', stateDir, mirrorsDir: join(base, 'mirrors'), safetyNet, keyFile, botFile, contextTokens: 200_000, snapshots: SNAPSHOTS });
  const { deny } = JSON.parse(await readFile(file, 'utf8')).permissions;
  for (const secret of [botFile, `${botFile}.tmp`]) assert.ok(deny.includes(`Read(/${secret})`), secret);
});

test('settings hold the safety net hook before the temper guard', () => {
  const [net, guard] = settings.hooks.PreToolUse;
  assert.equal(settings.hooks.PreToolUse.length, 3);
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
    kaneoUrl: 'not a url', stateDir, safetyNet, keyFile, contextTokens: 200_000, snapshots: SNAPSHOTS }), /the Kaneo URL is not a URL/);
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
    contextFile: join(odd, 'ctx.json'), safetyNet, keyFile, contextTokens: 200_000, snapshots: SNAPSHOTS });
  const command = s.hooks.PreToolUse[1].hooks[0].command;
  const words = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${command}`], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(words, [join(odd, 'node'), join(odd, 'temper-guard'), '--context', join(odd, 'ctx.json')]);
});

test('a third hook saves the files before each shell command and each file edit, its paths quoted for the shell', () => {
  const snapshots = { worktree: join(base, 'odd $dir "q" `x`'), file: join(base, 'a b.snapshots.jsonl') };
  const s = buildSettings({
    guardScript: 'temper-guard', contextFile: 'ctx.json', safetyNet, keyFile, contextTokens: 200_000, snapshots,
  });
  assert.equal(s.hooks.PreToolUse.length, 3);
  const { matcher, hooks: [{ type, command }] } = s.hooks.PreToolUse[2];
  assert.deepEqual([matcher, type], ['Bash|Monitor|PowerShell|Write|Edit|MultiEdit|NotebookEdit', 'command']);
  const words = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${command}`], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(words, [process.execPath, join(realpathSync(ROOT), 'bin', 'temper-worktree-snapshot'),
    '--worktree', snapshots.worktree, '--file', snapshots.file]);
});

test('context file holds the watcher facts', async () => {
  const ctx = JSON.parse(await readFile(context, 'utf8'));
  assert.deepEqual(ctx, { clone: loop, projectId: 'proj-1', kaneoUrl: 'http://localhost:1337',
    stateDir, safetyNetDir: safetyNet.dir, mirrorsDir: join(base, 'mirrors') });
});

test('the context file says when test commands run alone', async () => {
  const file = join(base, 'alone-settings.json');
  const made = writeSessionSettings({ out: file, clone: loop, projectId: 'p', kaneoUrl: 'http://localhost:1337',
    stateDir, mirrorsDir: join(base, 'mirrors'), safetyNet, keyFile, contextTokens: 200_000, snapshots: SNAPSHOTS,
    testsRunAlone: true });
  assert.equal(JSON.parse(await readFile(made.contextFile, 'utf8')).testsRunAlone, true);
});

test('settings never contain the token', async () => {
  assert.ok(!(await readFile(out, 'utf8')).includes(TOKEN));
  assert.ok(!(await readFile(context, 'utf8')).includes(TOKEN));
});

const envFile = () => join(dirname(out), 'settings.env.sh');

test('the env file names the compose project and nothing of the token', async () => {
  const text = await readFile(envFile(), 'utf8');
  assert.equal(text, 'export COMPOSE_PROJECT_NAME="temper-kan-2-card"\n');
});
