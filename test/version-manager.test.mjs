// temper with Node from a version manager (fnm here), not /usr/bin: a watcher cycle whose PATH reaches node
// only through an fnm-style per-shell dir still runs a role, its hook and the board, and the gates of a land.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runCycle } from '../lib/watch/cycle.ts';
import { BRANCH, DONE, teamScript } from './helpers/build-rig.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { ROOT, finishCard, git, leaveToLanding, setup, story } from './helpers/watch-setup.mjs';

// The system tools (sh, git, env and the rest) without node, as links in a dir of their own: with a
// system Node in /usr/bin, a PATH holding /usr/bin would not prove the fnm dir is the one used.
function systemTools(base) {
  const dir = join(base, 'system-bin');
  mkdirSync(dir);
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  symlinkSync(git, join(dir, 'git'));
  // A set, not existsSync: where /bin links to /usr/bin, a dangling link there would be added twice.
  const linked = new Set(['git']);
  for (const from of ['/usr/bin', '/bin']) {
    for (const name of existsSync(from) ? readdirSync(from) : []) {
      if (/^node/.test(name) || linked.has(name)) continue;
      linked.add(name);
      symlinkSync(join(from, name), join(dir, name));
    }
  }
  return dir;
}

// fnm-style layout: per-shell dir links to the installation.
function fnmPath(base) {
  const installation = join(base, 'fnm', 'node-versions', 'v22', 'installation');
  mkdirSync(join(installation, 'bin'), { recursive: true });
  symlinkSync(process.execPath, join(installation, 'bin', 'node'));
  const shell = join(base, 'fnm_multishells', '123_456');
  mkdirSync(dirname(shell));
  symlinkSync(installation, shell);
  const tools = systemTools(base);
  return { shell, tools, env: { PATH: `${shell}/bin:${tools}`, FNM_DIR: join(base, 'fnm'), FNM_MULTISHELL_PATH: shell } };
}

const settingsOf = ({ argv }) => JSON.parse(readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8'));

test('a watcher cycle with node only on an fnm-style PATH runs a role, its hook and the board', async () => {
  const fnm = fnmPath(tempDir('temper-fnm-'));
  assert.throws(
    () => execFileSync('/bin/sh', ['-c', 'command -v node'], { env: { PATH: fnm.tools }, stdio: 'ignore' }),
    'no node outside the fnm dir');
  const t = await setup({ cards: [story()] });
  const [shLog, goOn] = [join(t.base, 'sh.log'), join(t.base, 'go-on')];
  Object.assign(t.opts.env, fnm.env, { FAKE_CLAUDE_SH_LOG: shLog });
  const work = { 'architect card': [
    { sh: 'command -v node' },
    { sh: `temper-board card-get --project "$TEMPER_KANEO_PROJECT" --json '{"ref":"KAN-1"}' >/dev/null && echo BOARD-OK` },
    { sh: 'git commit -q --allow-empty -m "feat: add thing"' },
    { sh: `until [ -e '${goOn}' ]; do sleep 0.05; done` }, DONE,
  ] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(teamScript('KAN-1', { work })));
  const said = () => (existsSync(shLog) ? readFileSync(shLog, 'utf8').trim().split('\n') : []);
  await waitFor(async () => (await runCycle(t.opts), said().length === 2), 'the role to use node and the board', { tries: 60 });
  assert.deepEqual(said(), [join(fnm.shell, 'bin', 'node'), 'BOARD-OK']);

  const [role] = t.calls();
  const newestCommit = () => git(['-C', role.cwd, 'log', '-1', '--format=%s']);
  await waitFor(() => newestCommit() === 'feat(KAN-1): add thing', 'the commit hook to name the ticket', { tries: 200 });
  const { command } = settingsOf(role).hooks.PreToolUse.find((e) => e.matcher !== '*').hooks[0];
  assert.ok(command.startsWith(`"${process.execPath}" "${join(ROOT, 'bin', 'temper-guard')}" --context "`), command);
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git remote add x /tmp/y' }, cwd: role.cwd });
  const out = execFileSync('/bin/sh', ['-c', command], { input, encoding: 'utf8', cwd: role.cwd, env: t.opts.env });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');
  writeFileSync(goOn, '');
  await finishCard(t.opts);
});

test('landing runs the gates through temper-gates with node only on the fnm-style PATH', async () => {
  const fnm = fnmPath(tempDir('temper-fnm-'));
  const t = await setup({ cards: [story({ column: 'Backlog' })],
    gates: `node -e 'process.exit(0)'; [ "$(command -v node)" = ${fnm.shell}/bin/node ]` });
  Object.assign(t.opts.env, fnm.env);
  assert.equal(await runCycle(t.opts), 'idle');
  await leaveToLanding(t, 's', BRANCH);
  assert.equal(await runCycle(t.opts), 'idle');

  const log = t.events();
  assert.match(log, /^KAN-1 land: gates — node -e 'process\.exit\(0\)': pass/m);
  assert.match(log, /^KAN-1 land: gates — \[ "\$\(command -v node\)" = .*: pass/m);
  assert.match(log, new RegExp(`^KAN-1 land: pushed — ${BRANCH}, PR https://github\\.com/o/app/pull/1$`, 'm'));
  assert.equal(git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%s', BRANCH]), 'feat: build it');
});
