// temper with Node from a version manager (fnm here), not /usr/bin: a watcher cycle whose PATH reaches node
// only through an fnm-style per-shell dir still runs the card session, its hook and the board.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { unstamp } from './helpers/events.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { IDENTITY, bootBoard } from './helpers/board-fixture.mjs';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { createClient } from '../lib/kaneo.ts';
import { createBoard } from '../lib/board.ts';
import { githubHost } from '../lib/githost/github.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.ts';
import { SAFETY_NET_VERSION } from '../lib/safety-net.ts';
import { runCycle } from '../lib/watch/cycle.ts';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const TOKEN = 'tok-FNM-SECRET-456';
const IDENTITY_ARGS = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];

sealProcessEnv();
// The land's own git (the squash commit) runs in this process.
Object.assign(process.env, IDENTITY);

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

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
  return {
    installation, shell, tools, PATH: `${shell}/bin:${tools}`, FNM_DIR: join(base, 'fnm'), FNM_MULTISHELL_PATH: shell };
}

async function setup(script, { gates = 'none' } = {}) {
  const booted = await bootBoard(TOKEN, { prefix: 'temper-fnm-' });
  ({ fake } = booted);
  const { base, home, project } = booted;
  fake.state.projects.find((p) => p.id === project.id).description = 'GitHub: o/app';
  const card = fake.state.addTask({ projectId: project.id, title: 'thing', column: 'Ready', labels: ['type:story'] });
  mkdirSync(join(home, '.config', 'temper'), { recursive: true });
  writeFileSync(join(home, '.config', 'temper', 'kaneo'), `url=${fake.url}\nkey=${TOKEN}\n`, { mode: 0o600 });
  // The watcher acts as AI Snr Dev, with exactly the agreed rights.
  writeFileSync(join(home, '.config', 'temper', 'kaneo-bot'),
    `url=${fake.url}\nemail=ai-snr-dev@gatebolt.com\npassword=bot-pass-SECRET\n`, { mode: 0o600 });
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws1', BOT_ROLE, `${resource}:${action}`);
  }
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  // Safety Net as an install leaves it: no npm runs.
  const stateDir = join(home, '.local', 'state', 'temper-watch');
  const pkg = join(stateDir, 'safety-net', 'pkg', 'node_modules', 'cc-safety-net');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ version: SAFETY_NET_VERSION }));

  const remote = makeBare(join(base, 'github.git'));
  const seed = makeRepo(join(base, 'seed'), { remote,
    files: { 'README.md': '# app\n', '.claude/temper.md': `# app\n\n- Gates: ${gates}\n` } });
  hermeticGit(['-C', seed, 'push', '-q', 'origin', 'main'], { stdio: 'ignore' });
  const ghState = join(base, 'gh-state.json');
  const host = githubHost({ repo: 'o/app', remote, gh: fakeGh(join(base, 'ghbin'), ghState), env: fakeGhEnv(ghState) });

  const fnm = fnmPath(base);
  const scriptFile = join(base, 'script.json');
  writeFileSync(scriptFile, JSON.stringify(script));
  const shLog = join(base, 'sh.log');
  writeFileSync(shLog, '');
  const env = hermeticEnv(base, {
    PATH: fnm.PATH, FNM_DIR: fnm.FNM_DIR, FNM_MULTISHELL_PATH: fnm.FNM_MULTISHELL_PATH, HOME: home, TMPDIR: tmpdir(),
    DOCKER_HOST: 'unix:///nonexistent/docker.sock',
    FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: join(base, 'claude.jsonl'), FAKE_CLAUDE_SH_LOG: shLog,
    ...IDENTITY,
  });
  const opts = {
    client: createClient({ url: fake.url, token: TOKEN, perMinute: Infinity }), home, env,
    claude: fakeClaude(join(base, 'fakebin')), pluginDir: ROOT, hostFor: () => host, perMinute: Infinity,
    limits: { stallMs: 120_000, fixRounds: 3, killGraceMs: 300, tickMs: 15 },
    pollMs: () => 5, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now,
  };
  const board = createBoard({ client: opts.client, projectId: project.id, workspaceId: 'ws1' });
  return {
    opts, board, card, base, home, seed, remote, fnm, env, stateDir,
    clone: join(home, '.local', 'share', 'temper-watch', 'repos', 'o', 'app'),
    events: () => unstamp(readFileSync(join(stateDir, 'events.log'), 'utf8')),
    shLog: () => readFileSync(shLog, 'utf8'),
    column: async () => (await board.getCard(card.id)).column,
  };
}

const cardScript = (ticket) => [
  { emit: 'build: task 1/1 — node from fnm' },
  { sh: 'command -v node' },
  { worktree: `${ticket.toLowerCase()}-thing` },
  { commit: 'feat: add thing' },
  { sh: `temper-board card-comment --project "$TEMPER_KANEO_PROJECT" --json '{"ref":"${ticket}","markdown":"built"}' >/dev/null && temper-board card-label --project "$TEMPER_KANEO_PROJECT" --json '{"ref":"${ticket}","name":"ready-to-land"}' >/dev/null && echo BOARD-OK` },
  { result: { input_tokens: 1, output_tokens: 1 } },
];

test('a watcher cycle with node only on an fnm-style PATH runs the card, its hook and the board', async () => {
  const t = await setup({ 'KAN-1': cardScript('KAN-1') });
  assert.throws(
    () => execFileSync('/bin/sh', ['-c', 'command -v node'], { env: { PATH: t.fnm.tools }, stdio: 'ignore' }),
    'no node outside the fnm dir');
  assert.equal(await runCycle(t.opts), 'ran');

  assert.match(t.events(), /^KAN-1 build: task 1\/1 — node from fnm$/m);
  const [nodeSeen, boardOk] = t.shLog().trim().split('\n');
  assert.equal(nodeSeen, join(t.fnm.shell, 'bin', 'node'));
  assert.equal(boardOk, 'BOARD-OK');
  assert.equal(await t.column(), 'In Progress');
  assert.ok((await t.board.getCard(t.card.id)).labels.includes('ready-to-land'));

  const settings = JSON.parse(readFileSync(join(t.stateDir, 'cards', 'KAN-1.settings.json'), 'utf8'));
  const command = settings.hooks.PreToolUse.find((e) => e.matcher !== '*').hooks[0].command;
  assert.ok(command.startsWith(`"${process.execPath}" "${join(ROOT, 'bin', 'temper-guard')}" --context "`), command);
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git remote add x /tmp/y' }, cwd: t.clone });
  const out = execFileSync('/bin/sh', ['-c', command], { input, encoding: 'utf8', cwd: t.clone, env: t.env });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');
});

test('landing runs the gates through temper-gates with node only on the fnm-style PATH', async () => {
  const marker = '__SHELL__';
  const t = await setup({ 'KAN-1': cardScript('KAN-1') },
    { gates: `node -e 'process.exit(0)'; [ "$(command -v node)" = ${marker}/bin/node ]` });
  // The fnm dir is only known once setup has made it, so the Gates line on main is fixed up after.
  const text = readFileSync(join(t.seed, '.claude', 'temper.md'), 'utf8').replace(marker, t.fnm.shell);
  writeFileSync(join(t.seed, '.claude', 'temper.md'), text);
  hermeticGit([...IDENTITY_ARGS, '-C', t.seed, 'commit', '-qam', 'gates']);
  hermeticGit(['-C', t.seed, 'push', '-q', 'origin', 'main'], { stdio: 'ignore' });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');

  const log = t.events();
  assert.match(log, /^KAN-1 land: gates — node -e 'process\.exit\(0\)': pass/m);
  assert.match(log, /^KAN-1 land: gates — \[ "\$\(command -v node\)" = .*: pass/m);
  assert.match(log, /^KAN-1 land: pushed — feat\/kan-1-thing, PR https:\/\/github\.com\/o\/app\/pull\/1$/m);
  assert.equal(hermeticGit(['--git-dir', t.remote, 'log', '-1', '--format=%s', 'feat/kan-1-thing']).trim(), 'feat(KAN-1): add thing');
});
