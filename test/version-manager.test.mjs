// temper with Node from a version manager (fnm here), not /usr/bin: a loop cycle whose PATH reaches node
// only through an fnm-style per-shell dir still runs the card session, its hook and the board.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { createClient } from '../lib/kaneo.mjs';
import { createBoard } from '../lib/board.mjs';
import { appendEvent } from '../lib/events.mjs';
import { runCycle } from '../lib/loop.mjs';
import { landCard } from '../lib/land.mjs';
import { detectBackend } from '../lib/sandbox-run.mjs';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const TOKEN = 'tok-FNM-SECRET-456';
const noSandbox = detectBackend() ? false : 'no sandbox backend on this machine (neither srt nor sandbox-exec)';

sealProcessEnv();
// The land's own git (the squash commit) runs in this process.
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' });

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

// The system tools (sh, git, env and the rest) without node, as links in a dir of their own: with a
// system Node in /usr/bin, a PATH holding /usr/bin would not prove the fnm dir is the one used.
function systemTools(base) {
  const dir = join(base, 'system-bin');
  mkdirSync(dir);
  const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  symlinkSync(git, join(dir, 'git'));
  for (const from of ['/usr/bin', '/bin']) {
    for (const name of existsSync(from) ? readdirSync(from) : []) {
      if (/^node/.test(name) || existsSync(join(dir, name))) continue;
      symlinkSync(join(from, name), join(dir, name));
    }
  }
  // srt and what it runs may live elsewhere (npm's global bin, say); srt itself starts on the fnm node.
  for (const name of ['srt', 'bwrap', 'socat', 'rg']) {
    if (existsSync(join(dir, name))) continue;
    try { symlinkSync(execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), join(dir, name)); } catch { /* not installed */ }
  }
  return dir;
}

// <base>/fnm/node-versions/v22/installation/bin/node links to this Node; <base>/fnm_multishells/123_456
// links to that installation, as fnm's per-shell dir does. PATH has that dir and the system tools only.
function fnmPath(base) {
  const installation = join(base, 'fnm', 'node-versions', 'v22', 'installation');
  mkdirSync(join(installation, 'bin'), { recursive: true });
  symlinkSync(process.execPath, join(installation, 'bin', 'node'));
  const shell = join(base, 'fnm_multishells', '123_456');
  mkdirSync(dirname(shell));
  symlinkSync(installation, shell);
  const tools = systemTools(base);
  return { installation, shell, tools, PATH: `${shell}/bin:${tools}`, FNM_DIR: join(base, 'fnm'), FNM_MULTISHELL_PATH: shell };
}

async function setup(script, { gates = 'none' } = {}) {
  fake = await startFakeKaneo({ token: TOKEN });
  const base = realpathSync(await mkdtemp(join(tmpdir(), 'temper-fnm-')));
  const home = join(base, 'home');
  mkdirSync(home);
  const project = fake.state.addProject({ slug: 'kan' });
  const board = createBoard({ client: createClient({ url: fake.url, token: TOKEN }), projectId: project.id, workspaceId: 'ws1',
    events: (line) => appendEvent(project.id, line, { home, secrets: [TOKEN] }) });
  await board.ensureColumns();
  fake.state.addTask({ projectId: project.id, title: 'init', column: 'In Progress', labels: ['type:initiative'] });
  const card = fake.state.addTask({ projectId: project.id, title: 'thing', column: 'Ready', labels: ['type:story'] });

  const origin = makeBare(join(base, 'app.git'));
  const loop = makeRepo(join(base, 'loop'), { remote: origin, files: { 'README.md': '# app\n', '.claude/temper.md': `# app\n\n- Gates: ${gates}\n` } });
  hermeticGit(['-C', loop, 'push', '-q', '-u', 'origin', 'main'], { stdio: 'ignore' });
  writeFileSync(join(loop, '.git', 'info', 'exclude'), '.claude/worktrees/\n');

  const fnm = fnmPath(base);
  const scriptFile = join(base, 'script.json');
  writeFileSync(scriptFile, JSON.stringify(script));
  const shLog = join(base, 'sh.log');
  writeFileSync(shLog, '');
  const env = hermeticEnv(base, {
    PATH: fnm.PATH, FNM_DIR: fnm.FNM_DIR, FNM_MULTISHELL_PATH: fnm.FNM_MULTISHELL_PATH, HOME: home, TMPDIR: tmpdir(),
    DOCKER_HOST: 'unix:///nonexistent/docker.sock', TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: TOKEN,
    FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: join(base, 'claude.jsonl'), FAKE_CLAUDE_SH_LOG: shLog,
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  });
  const stateDir = join(home, '.claude', 'temper-auto', project.id);
  const opts = {
    board, projectId: project.id, loopFolder: loop, originPath: origin, settingsPath: join(stateDir, 'settings.json'),
    claude: fakeClaude(join(base, 'fakebin')), pluginDir: ROOT, env, home, land: async () => {},
    limits: { stallMs: 10_000, hardMs: 30_000, fixRounds: 3, killGraceMs: 300, tickMs: 15 },
    pollMs: () => 5, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now,
  };
  return {
    opts, board, card, base, home, loop, origin, fnm, env, stateDir,
    events: () => readFileSync(join(stateDir, 'events.log'), 'utf8'),
    shLog: () => readFileSync(shLog, 'utf8'),
    column: async () => (await board.getCard(card.id)).column,
  };
}

// The card session runs the board and gh by name, as the card skill does, through the loop's wrappers.
const cardScript = (ticket) => [
  { emit: 'build: task 1/1 — node from fnm' },
  { sh: 'command -v node; gh repo view --json defaultBranchRef -q .defaultBranchRef.name' },
  { worktree: `${ticket.toLowerCase()}-thing` },
  { commit: 'add thing' },
  { sh: `temper-board card-label --project "$TEMPER_KANEO_PROJECT" --json '{"ref":"${ticket}","name":"ready-to-land"}' >/dev/null && temper-board card-move --project "$TEMPER_KANEO_PROJECT" --json '{"ref":"${ticket}","column":"In Review"}' >/dev/null && echo BOARD-OK` },
  { result: { input_tokens: 1, output_tokens: 1 } },
];

test('a loop cycle with node only on an fnm-style PATH runs the card, its hook and the board', async () => {
  const t = await setup({ 'KAN-2': cardScript('KAN-2') });
  assert.throws(() => execFileSync('/bin/sh', ['-c', 'command -v node'], { env: { PATH: t.fnm.tools }, stdio: 'ignore' }), 'no node outside the fnm dir');
  assert.equal(await runCycle(t.opts), 'ran');

  assert.match(t.events(), /^#2 build: task 1\/1 — node from fnm$/m);
  const [nodeSeen, branch, boardOk] = t.shLog().trim().split('\n');
  assert.equal(nodeSeen, join(t.fnm.shell, 'bin', 'node'));
  assert.equal(branch, 'main');
  assert.equal(boardOk, 'BOARD-OK');
  assert.equal(await t.column(), 'In Review');
  assert.ok((await t.board.getCard(t.card.id)).labels.includes('ready-to-land'));

  // The hook names this Node by absolute path, and denies a push when run exactly as written, same PATH.
  const settings = JSON.parse(readFileSync(t.opts.settingsPath, 'utf8'));
  const command = settings.hooks.PreToolUse[0].hooks[0].command;
  assert.ok(command.startsWith(`"${process.execPath}" "${join(ROOT, 'bin', 'temper-guard')}" --context "`), command);
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push origin main' }, cwd: t.loop });
  const out = execFileSync('/bin/sh', ['-c', command], { input, encoding: 'utf8', cwd: t.loop, env: t.env });
  assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision, 'deny');

  // The sandbox may read the fnm dirs and may not write them.
  const fs = settings.sandbox.filesystem;
  for (const p of [t.fnm.FNM_DIR, t.fnm.shell, dirname(t.fnm.shell), t.fnm.installation]) {
    assert.ok(fs.allowRead.includes(p), `allowRead ${p}`);
    assert.ok(fs.denyWrite.includes(p), `denyWrite ${p}`);
  }
});

test('landing runs the gates through temper-gates with node only on the fnm-style PATH', { skip: noSandbox }, async () => {
  const marker = '__SHELL__';
  const t = await setup({ 'KAN-2': cardScript('KAN-2') }, { gates: `node -e 'process.exit(0)'; [ "$(command -v node)" = ${marker}/bin/node ]` });
  // The fnm dir is only known once setup has made it, so the Gates line on main is fixed up after.
  const text = readFileSync(join(t.loop, '.claude', 'temper.md'), 'utf8').replace(marker, t.fnm.shell);
  writeFileSync(join(t.loop, '.claude', 'temper.md'), text);
  hermeticGit(['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-C', t.loop, 'commit', '-qam', 'gates']);
  hermeticGit(['-C', t.loop, 'push', '-q', 'origin', 'main'], { stdio: 'ignore' });
  const lines = [];
  t.opts.land = (card) => landCard({ card, board: t.board, loopFolder: t.loop, originPath: t.origin, projectId: t.opts.projectId, home: t.home,
    env: t.env, events: (l) => { lines.push(l); appendEvent(t.opts.projectId, l, { home: t.home }); } });

  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'landed');
  assert.equal(await t.column(), 'Done', lines.join('\n'));
  assert.match(lines.join('\n'), /^#2 land: gates — node -e 'process\.exit\(0\)': pass/m);
  assert.match(lines.join('\n'), /^#2 land: gates — \[ "\$\(command -v node\)" = .*: pass/m);
  assert.match(hermeticGit(['--git-dir', t.origin, 'log', '--format=%s', 'main']), /^thing \(KAN-2\)$/m);
});
