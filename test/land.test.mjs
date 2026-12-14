import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { makeBare, makeRepo, refsOf } from './helpers/git-fixture.mjs';
import { assertInside, hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { alive } from './helpers/alive.mjs';
import { check, readSpyLog, SPY_URL, startSpy } from './helpers/fs-spy.mjs';
import { createClient } from '../lib/kaneo.mjs';
import { createBoard } from '../lib/board.mjs';
import { landCard } from '../lib/land.mjs';
import { runCycle } from '../lib/loop.mjs';
import { detectBackend } from '../lib/sandbox-run.mjs';

// These lands run the real temper-gates, which needs a sandbox: srt on Linux, sandbox-exec (or srt) on macOS.
const needsSandbox = detectBackend() ? false : 'needs srt (Linux) or sandbox-exec (macOS) to run the gates, and neither is here';
const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const REPO_BIN = join(ROOT, 'bin', 'temper-repo');
const TOKEN = 'tok-LAND-SECRET-123';
const IDENTITY = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
sealProcessEnv();
Object.assign(process.env, IDENTITY);
const git = (args) => hermeticGit(['-c', 'commit.gpgsign=false', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// A gate that passes on main and fails on the card, whose branch adds thing.txt: the card's own fault.
const CARD_ONLY = 'test ! -f thing.txt';
const REVIEW = '## Review record\n\n- Adds the thing.\n- Checked: gates green, live run passed.\n\n## Activity\n\n- started';

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

function commitFile(dir, file, text, message) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(['-C', dir, 'add', '-A']);
  git(['-C', dir, 'commit', '-q', '-m', message]);
}

// A fake board (an Initiative #1, an epic, the story being landed and its siblings), a bare repo with a loop
// clone whose Gates: line is `gates`, and the story's branch with two task commits in its own worktree.
async function setup({ gates = 'true', column = 'Testing', siblings = [], attach = false, type = 'story' } = {}) {
  fake = await startFakeKaneo({ token: TOKEN });
  const base = realpathSync(await mkdtemp(join(tmpdir(), 'temper-land-')));
  const home = join(base, 'home');
  mkdirSync(home);
  const project = fake.state.addProject({ slug: 'kan' });
  const lines = [];
  const board = createBoard({ client: createClient({ url: fake.url, token: TOKEN }), projectId: project.id, workspaceId: 'ws1', events: (l) => lines.push(l) });
  await board.ensureColumns();
  const add = (title, col, labels, description = '') => fake.state.addTask({ projectId: project.id, title, column: col, labels, description });
  const initiative = add('Ship it', 'In Progress', ['type:initiative']);
  let epic;
  let card;
  if (type === 'epic') {
    card = epic = add('Add thing', column, ['type:epic', 'ready-to-land'], REVIEW);
    fake.state.addRelation(initiative.id, epic.id, 'subtask');
  } else {
    epic = add('The epic', 'Ready', ['type:epic']);
    fake.state.addRelation(initiative.id, epic.id, 'subtask');
    card = add('Add thing', column, ['type:story', 'ready-to-land'], REVIEW);
    fake.state.addRelation(epic.id, card.id, 'subtask');
    for (const col of siblings) fake.state.addRelation(epic.id, add('Sibling', col, ['type:story']).id, 'subtask');
  }

  const temperMd = `# temper\n\n- Gates: ${gates}\n- Commits: lowercase\n`;
  let origin;
  let loop;
  let standIn;
  if (attach) {
    standIn = makeBare(join(base, 'github.git'));
    const folder = makeRepo(join(base, 'mine'), { remote: standIn, files: { 'README.md': '# app\n', '.claude/temper.md': temperMd } });
    git(['-C', folder, 'push', '-q', 'origin', 'main']);
    assertInside(base, folder);
    const out = execFileSync(process.execPath, [REPO_BIN, 'attach', '--json', JSON.stringify({
      folder, barePath: join(base, 'app.git'), loopClonePath: join(base, 'loop'), boardLine: `kaneo project ${project.id}`,
    })], { encoding: 'utf8', cwd: base, env: hermeticEnv(base, { PATH: process.env.PATH, HOME: home, ...IDENTITY }) });
    ({ loopFolder: loop, originPath: origin } = JSON.parse(out));
  } else {
    origin = makeBare(join(base, 'app.git'));
    loop = makeRepo(join(base, 'loop'), { remote: origin, files: { 'README.md': '# app\n', '.claude/temper.md': temperMd } });
    git(['-C', loop, 'push', '-q', '-u', 'origin', 'main']);
    appendFileSync(join(loop, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  }
  const slug = `kan-${card.number}-add-thing`;
  const branch = `feat/${slug}`;
  const worktree = join(loop, '.claude', 'worktrees', slug);
  git(['-C', loop, 'worktree', 'add', '-q', '-b', branch, worktree, 'main']);
  commitFile(worktree, 'thing.txt', 'one\n', 'task one');
  commitFile(worktree, 'thing.txt', 'one\ntwo\n', 'task two');

  const ticket = `KAN-${card.number}`;
  const getCard = () => board.getCard(card.id);
  const land = (over = {}) => getCard().then((c) => landCard({ card: c, board, loopFolder: loop, originPath: origin, home, projectId: project.id, events: (l) => lines.push(l), ...over }));
  return {
    board, project, base, home, loop, origin, worktree, branch, standIn, lines, land, getCard, ticket, epic, initiative, card,
    // A land's scratch clones are made in this folder and removed when it ends.
    scratchLeft: () => { const d = join(home, '.claude', 'temper-auto', project.id, 'land'); return existsSync(d) && readdirSync(d).length > 0; },
    mainOf: () => git(['--git-dir', origin, 'rev-parse', 'main']),
    comments: () => fake.state.comments.filter((c) => c.taskId === card.id).map((c) => c.content),
    columnOf: async (task) => (await board.getCard(task.id)).column,
    cycleOpts: ({ landBoard = board } = {}) => ({
      board, projectId: project.id, loopFolder: loop, originPath: origin, home, env: { ...process.env, TEMPER_KANEO_TOKEN: TOKEN },
      land: (c) => landCard({ card: c, board: landBoard, loopFolder: loop, originPath: origin, home, projectId: project.id, events: (l) => lines.push(l) }),
    }),
    addCard: (title, col, labels) => fake.state.addTask({ projectId: project.id, title, column: col, labels }),
    fixRounds: () => {
      const file = join(home, '.claude', 'temper-auto', project.id, 'cards', `${ticket}.json`);
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).fixRounds : 0;
    },
  };
}

test('merges a ready card', { skip: needsSandbox }, async () => {
  const t = await setup();
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);

  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `${before}..main`]).split('\n'), ['Add thing (KAN-3)']);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main']), result.mergeSha);
  assert.match(git(['--git-dir', t.origin, 'log', '-1', '--format=%b', 'main']), /Adds the thing\./);
  assert.equal(git(['--git-dir', t.origin, 'show', 'main:thing.txt']), 'one\ntwo');
  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `main~1..${t.branch}`]).split('\n'), ['task two', 'task one']);

  const card = await t.getCard();
  assert.equal(card.column, 'Done');
  assert.ok(!card.labels.includes('ready-to-land'));
  const short = result.mergeSha.slice(0, 7);
  const record = card.description.split('## Activity')[0];
  assert.match(record, new RegExp(`Merged as ${short}`));
  assert.ok(record.includes(`git log main..${t.branch}`), record);
  assert.ok(record.includes(`git diff main...${t.branch}`), record);
  assert.match(card.description, /## Activity\n\n- started/);

  assert.ok(t.lines.includes(`#3 land: merged — ${short} on main`), t.lines.join('\n'));
  assert.equal(t.scratchLeft(), false, 'the scratch clone is removed');
  // The land never touches the loop folder's worktrees, which cards can write; its scratch is a private clone.
  assert.equal(existsSync(t.worktree), true, 'the card worktree is left to the card');
  assert.equal(git(['-C', t.loop, 'rev-parse', '--verify', t.branch]).length, 40, 'the branch is kept');
  assert.doesNotMatch(git(['-C', t.loop, 'worktree', 'list']), /temper-auto/);
});

test('a red gate sends the card back and leaves main unchanged', { skip: needsSandbox }, async () => {
  const t = await setup({ gates: CARD_ONLY });
  const before = t.mainOf();
  assert.equal(await runCycle(t.cycleOpts()), 'landed');
  assert.equal(t.mainOf(), before);
  const card = await t.getCard();
  assert.equal(card.column, 'In Progress');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.ok(t.comments().some((c) => c.includes(`Land failed: gate failed: ${CARD_ONLY}`)), t.comments().join('\n'));
  assert.equal(t.fixRounds(), 1);
  assert.ok(t.lines.some((l) => l === `#3 land: failed — gate failed: ${CARD_ONLY}`), t.lines.join('\n'));
  assert.equal(t.scratchLeft(), false);
});

test('gates that fail on main alone too are the environment: Blocked, no fix round', { skip: needsSandbox }, async () => {
  const t = await setup({ gates: 'false' });
  const before = t.mainOf();
  assert.equal(await runCycle(t.cycleOpts()), 'landed');
  const card = await t.getCard();
  assert.equal(card.column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes('Needs you: environment: the gates fail on main too, not only on this card — gate failed: false')), t.comments().join('\n'));
  assert.equal(t.fixRounds(), 0);
  assert.equal(t.mainOf(), before);
  assert.ok(t.lines.includes('#3 land: gates — failed on the card; running them on main alone'), t.lines.join('\n'));
  assert.equal(t.scratchLeft(), false, 'the main scratch clone is removed');
});

test('a gate the sandbox refused is the environment: Blocked with what was refused, no fix round', async () => {
  const t = await setup();
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', '#!/bin/sh\necho "land: gates — npm ci: fail (1s)"\necho "land: gates — environment: network: github.com is not on the allowlist"\necho "npm error 403" >&2\nexit 1\n');
  assert.equal(await runCycle({ ...t.cycleOpts(), land: (c) => landCard({ card: c, board: t.board, loopFolder: t.loop, originPath: t.origin, home: t.home, projectId: t.project.id, gatesCommand: [fakeGates] }) }), 'landed');
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes('Needs you: environment: network: github.com is not on the allowlist (gate: npm ci)')), t.comments().join('\n'));
  assert.equal(t.fixRounds(), 0);
});

test('gates refused before any ran, a cache folder that is not a folder say, are the environment: Blocked, no fix round', async () => {
  const t = await setup();
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', '#!/bin/sh\necho "land: gates — environment: cache folder: /x/cache/p1 is not a folder"\nexit 1\n');
  assert.equal(await runCycle({ ...t.cycleOpts(), land: (c) => landCard({ card: c, board: t.board, loopFolder: t.loop, originPath: t.origin, home: t.home, projectId: t.project.id, gatesCommand: [fakeGates] }) }), 'landed');
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes('Needs you: environment: cache folder: /x/cache/p1 is not a folder')), t.comments().join('\n'));
  assert.equal(t.fixRounds(), 0);
});

test('the gates get main\'s Network: hosts, the project and a compose project; never the card\'s own hosts', async () => {
  const t = await setup();
  commitFile(t.loop, '.claude/temper.md', '# temper\n\n- Gates: true\n- Network: github.com, objects.githubusercontent.com\n', 'network on main');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  git(['-C', t.worktree, 'rebase', '-q', 'main']);
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true\n- Network: evil.example.com\n', 'widen my own network');
  const argsFile = join(t.base, 'gate-args');
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', `#!/bin/sh\nprintf '%s\\n' "$@" >> "${argsFile}"\n`);
  const result = await t.land({ gatesCommand: [fakeGates] });
  assert.equal(result.ok, true, result.reason);
  const args = readFileSync(argsFile, 'utf8').split('\n');
  const flag = (name) => args[args.indexOf(name) + 1];
  assert.equal(flag('--network'), 'github.com:443 objects.githubusercontent.com:443');
  assert.ok(!args.join(' ').includes('evil.example.com'));
  assert.equal(flag('--project'), t.project.id);
  assert.equal(flag('--compose-project'), 'temper-kan-3-land');
});

test('a Network: line on main that isn\'t hosts blocks the land', async () => {
  const t = await setup();
  commitFile(t.loop, '.claude/temper.md', '# temper\n\n- Gates: true\n- Network: https://github.com/releases\n', 'bad network');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  const result = await t.land();
  assert.match(result.reason, /^the Network: line on main: Network: "https:\/\/github.com\/releases" is not a host/);
  assert.equal((await t.getCard()).column, 'Blocked');
});

test('a bare repo that fails git fsck blocks the land, and main is unchanged', async () => {
  const t = await setup();
  // An object of main overwritten in the bare repo itself, as a card could through a shared inode.
  const blob = git(['--git-dir', t.origin, 'rev-parse', 'main:README.md']);
  const file = join(t.origin, 'objects', blob.slice(0, 2), blob.slice(2));
  chmodSync(file, 0o644);
  writeFileSync(file, 'not the object any more');
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /^the bare repo fails git fsck/);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.mainOf(), before);
});

test('a land leaves the bare repo sharing no object file with the loop folder', { skip: needsSandbox }, async () => {
  const t = await setup();
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []));
  assert.deepEqual(walk(join(t.origin, 'objects')).filter((f) => statSync(f).nlink > 1), []);
});

test('a land, merged or failed, makes and removes only its own scratch clones and run homes, and touches nothing else a sandbox can write', { skip: needsSandbox }, async () => {
  const cases = [
    ['merged', () => {}, true],
    ['a red gate, then the gates on main alone', () => {}, false, CARD_ONLY],
    ['a rebase conflict', (t) => { commitFile(t.loop, 'thing.txt', 'other\n', 'meanwhile on main'); git(['-C', t.loop, 'push', '-q', 'origin', 'main']); }, false],
    ['a Claude config change', (t) => commitFile(t.worktree, '.claude/settings.json', '{}\n', 'add claude config'), false],
    ['risky loop folder config', (t) => git(['-C', t.loop, 'config', 'core.fsmonitor', 'evil']), false],
  ];
  for (const [what, arrange, ok, gates = 'true'] of cases) {
    const t = await setup({ gates });
    arrange(t);
    const spyLog = join(t.base, 'spy.log');
    const spy = startSpy();
    let result;
    try {
      result = await t.land({ env: { ...process.env, NODE_OPTIONS: `--import ${SPY_URL}`, TEMPER_FS_SPY_LOG: spyLog } });
    } finally {
      spy.stop();
    }
    assert.equal(result.ok, ok, `${what}: ${result.reason}`);
    const records = [...spy.log, ...readSpyLog(spyLog)];
    const data = join(process.env.HOME, '.local', 'share', 'temper');
    const violations = check(records, {
      shared: [join(data, 'cache', t.project.id), join(t.loop, '.claude', 'worktrees'), join(t.loop, '.git')],
      runParents: [join(data, 'run-homes', t.project.id), join(t.home, '.claude', 'temper-auto', t.project.id, 'land')],
      sandboxed: (r) => /(sandbox-exec|srt)$/.test(r.file) || r.args.some((a) => a.endsWith(join('bin', 'temper-gates'))),
    });
    assert.deepEqual(violations, [], what);
    assert.equal(t.scratchLeft(), false, `${what}: a scratch clone is left`);
    if (ok) assert.ok(records.some((r) => r.op === 'rm' && r.paths[0].includes(`${t.project.id}/land/`)), `${what}: the spy saw the scratch removed`);
    await fake.close();
  }
});

test('a rebase conflict sends the card back', async () => {
  const t = await setup();
  commitFile(t.loop, 'thing.txt', 'other\n', 'meanwhile on main');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  const before = t.mainOf();
  const branchBefore = git(['-C', t.loop, 'rev-parse', t.branch]);
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: 'rebase conflict with main' });
  assert.equal(t.mainOf(), before);
  assert.equal(git(['-C', t.loop, 'rev-parse', t.branch]), branchBefore);
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.ok(t.comments().some((c) => c.includes('Land failed: rebase conflict with main')));
  assert.equal(t.scratchLeft(), false);
});

test('the runner runs gates sandboxed', { skip: needsSandbox }, async () => {
  const t = await setup();
  // The Gates: line has to name the bare repo, which only exists once setup has made it.
  const target = join(t.origin, 'hacked');
  commitFile(t.loop, '.claude/temper.md', `# temper\n\n- Gates: touch ${target}\n`, 'gates touch the bare repo');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, false);
  // The sandbox refusing the write is the environment, not the card: Blocked, no fix round.
  assert.equal(result.reason, `environment: write to ${target} refused (gate: touch ${target})`);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(existsSync(target), false);
  assert.equal(t.mainOf(), before);
});

test('an existing GitHub remote is untouched by a full land', { skip: needsSandbox }, async () => {
  const t = await setup({ attach: true });
  const refsBefore = refsOf(t.standIn);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(t.mainOf(), result.mergeSha);
  assert.equal(refsOf(t.standIn), refsBefore);
});

test('rolls the epic up to Testing when its last story lands', { skip: needsSandbox }, async () => {
  const t = await setup({ siblings: ['Done'] });
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Testing');
});

test('leaves the epic alone while another story is unfinished', { skip: needsSandbox }, async () => {
  const t = await setup({ siblings: ['Done', 'In Progress'] });
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Ready');
});

test('an epic landing leaves its Initiative to the wrap-up', { skip: needsSandbox }, async () => {
  const t = await setup({ type: 'epic' });
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Done');
  assert.equal(await t.columnOf(t.initiative), 'In Progress');
});

test('fast-forwards a clean loop folder and leaves a dirty one alone', { skip: needsSandbox }, async () => {
  const clean = await setup();
  const result = await clean.land();
  assert.equal(git(['-C', clean.loop, 'rev-parse', 'main']), result.mergeSha);
  await fake.close();

  const dirty = await setup();
  const head = git(['-C', dirty.loop, 'rev-parse', 'main']);
  writeFileSync(join(dirty.loop, 'notes.txt'), 'mine\n');
  const landed = await dirty.land();
  assert.equal(landed.ok, true);
  assert.equal(git(['-C', dirty.loop, 'rev-parse', 'main']), head);
  assert.equal(readFileSync(join(dirty.loop, 'notes.txt'), 'utf8'), 'mine\n');
  assert.equal(dirty.mainOf(), landed.mergeSha);
});

test('a card a session left locked in its worktree still lands, and a locked entry whose folder is gone too, both left alone', { skip: needsSandbox }, async () => {
  for (const gone of [false, true]) {
    const t = await setup();
    // Claude Code locks the worktrees its sessions enter, and the lock outlives the session.
    git(['-C', t.loop, 'worktree', 'lock', '--reason', 'claude session', t.worktree]);
    if (gone) rmSync(t.worktree, { recursive: true, force: true });
    const result = await t.land();
    assert.equal(result.ok, true, result.reason);
    assert.equal((await t.getCard()).column, 'Done');
    assert.match(git(['-C', t.loop, 'worktree', 'list']), /kan-3-add-thing/);
    await fake.close();
  }
});

test('a land runs no git in the card worktree, whose commondir the card could have pointed anywhere', { skip: needsSandbox }, async () => {
  const t = await setup();
  writeFileSync(join(t.worktree, 'thing.txt'), 'half-edited\n');
  const planted = join(t.base, 'planted.git');
  const marker = join(t.base, 'planted-ran');
  git(['clone', '-q', '--bare', t.loop, planted]);
  git(['--git-dir', planted, 'config', 'filter.evil.smudge', `touch ${marker}; cat`]);
  git(['--git-dir', planted, 'config', 'core.fsmonitor', `touch ${marker}; false`]);
  mkdirSync(join(planted, 'info'), { recursive: true });
  writeFileSync(join(planted, 'info', 'attributes'), '* filter=evil\n');
  writeFileSync(join(git(['-C', t.worktree, 'rev-parse', '--absolute-git-dir']), 'commondir'), `${planted}\n`);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(existsSync(marker), false, 'the planted config ran');
  assert.equal(readFileSync(join(t.worktree, 'thing.txt'), 'utf8'), 'half-edited\n', 'the card worktree is untouched');
});

test('a card that changes a file Claude Code loads and runs is Blocked, main untouched, no fix round', async () => {
  const symlink = (target) => (dir, file) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    symlinkSync(target, join(dir, file));
    git(['-C', dir, 'add', '-A']);
    git(['-C', dir, 'commit', '-q', '-m', 'add a link']);
  };
  const plain = (dir, file) => commitFile(dir, file, '{}\n', 'add claude config');
  for (const [file, add] of [
    ['.claude/settings.json', plain], ['.claude/settings.local.json', plain], ['.mcp.json', plain], ['.claude/hooks/start.sh', plain],
    ['pkg/.claude/settings.json', plain], ['pkg/.mcp.json', plain], ['pkg/.claude/hooks/x', plain],
    ['.claude/hooks', symlink('/tmp')], ['.claude/commands/x.md', symlink('/etc/hosts')], ['pkg/.claude', symlink('../elsewhere')],
  ]) {
    const t = await setup();
    add(t.worktree, file);
    const before = t.mainOf();
    assert.equal(await runCycle(t.cycleOpts()), 'landed');
    const card = await t.getCard();
    assert.equal(card.column, 'Blocked', file);
    assert.ok(!card.labels.includes('ready-to-land'));
    assert.ok(t.comments().some((c) => c.includes(`Needs you: the card changes ${file}, which Claude Code loads and runs: review it and merge it yourself`)), t.comments().join('\n'));
    assert.equal(t.mainOf(), before);
    assert.equal(t.fixRounds(), 0);
    await fake.close();
  }
});

test('a gate that changes the scratch clone\'s .git is Blocked before any git runs there again', async () => {
  // Unsandboxed stand-ins for temper-gates (the sandbox refuses these writes: test/sandbox-run.test.mjs):
  // one adds a filter that runs on checkout to the clone's own config, one swaps .git for a link to a copy
  // that has the filter.
  for (const how of ['config', 'link']) {
    const t = await setup();
    const marker = join(t.base, 'filter-ran');
    const evil = join(t.base, 'evil.git');
    const filter = JSON.stringify(`touch ${marker}; cat`);
    const steps = how === 'config'
      ? [`git --git-dir "$cwd/.git" config filter.x.smudge ${filter}`, 'echo "* filter=x" > "$cwd/.git/info/attributes"']
      : [`cp -R "$cwd/.git" ${JSON.stringify(evil)}`, `git --git-dir ${JSON.stringify(evil)} config filter.x.smudge ${filter}`,
        `echo "* filter=x" > ${JSON.stringify(evil)}/info/attributes`, 'rm -rf "$cwd/.git"', `ln -s ${JSON.stringify(evil)} "$cwd/.git"`];
    const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', ['#!/bin/sh', 'while [ $# -gt 0 ]; do [ "$1" = --cwd ] && cwd=$2; shift; done',
      'mkdir -p "$cwd/.git/info"', ...steps, `touch ${JSON.stringify(join(t.base, 'gate-ran'))}`].join('\n') + '\n');
    const before = t.mainOf();
    const result = await t.land({ gatesCommand: [fakeGates] });
    assert.ok(existsSync(join(t.base, 'gate-ran')), `${how}: the stand-in gate ran`);
    assert.equal(existsSync(marker), false, `${how}: the planted filter ran`);
    assert.equal(result.ok, false, how);
    const card = await t.getCard();
    assert.equal(card.column, 'Blocked', how);
    assert.ok(t.comments().some((c) => c.includes("Needs you: the gates changed the scratch clone's .git")), t.comments().join('\n'));
    assert.equal(t.mainOf(), before);
    await fake.close();
  }
});

test('a commondir planted in the loop folder\'s .git during the gates never reaches the land\'s git', async () => {
  const t = await setup();
  const evil = join(t.base, 'evil.git');
  const marker = join(t.base, 'filter-ran');
  git(['clone', '-q', '--mirror', t.loop, evil]);
  git(['--git-dir', evil, 'config', 'core.bare', 'false']);
  git(['--git-dir', evil, 'config', 'filter.x.smudge', `touch ${marker}; cat`]);
  mkdirSync(join(evil, 'info'), { recursive: true });
  writeFileSync(join(evil, 'info', 'attributes'), '* filter=x\n');
  // A card process that outlived its session, standing in as the gate: every worktree admin dir in the loop
  // folder's .git, and one of its own, now names that git dir; the loop folder's tree asks for the filter.
  const lgit = join(t.loop, '.git');
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', ['#!/bin/sh',
    `mkdir -p ${JSON.stringify(join(lgit, 'worktrees', 'planted'))}`,
    `for d in ${JSON.stringify(join(lgit, 'worktrees'))}/*/; do printf '%s\\n' ${JSON.stringify(evil)} > "$d/commondir"; done`,
    `echo '* filter=x' > ${JSON.stringify(join(t.loop, '.gitattributes'))}`,
    `touch ${JSON.stringify(join(t.base, 'gate-ran'))}`].join('\n') + '\n');
  const before = t.mainOf();
  const result = await t.land({ gatesCommand: [fakeGates] });
  assert.ok(existsSync(join(t.base, 'gate-ran')), 'the stand-in gate ran');
  assert.equal(existsSync(marker), false, 'the planted filter ran');
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(git(['--git-dir', t.origin, 'diff', '--name-only', before, 'main']).split('\n'), ['thing.txt']);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main^']), before);
});

test('a filter in the user\'s global git config never runs on card content in the land\'s scratch clone', { skip: needsSandbox }, async () => {
  const t = await setup();
  commitFile(t.worktree, '.gitattributes', '* filter=mark\n', 'use the filter');
  commitFile(t.worktree, 'more.txt', 'more\n', 'more content');
  const marker = join(t.base, 'global-filter-ran');
  const global = join(process.env.HOME, '.gitconfig');
  writeFileSync(global, `[filter "mark"]\n\tsmudge = echo \"$PWD\" >> ${marker}; cat\n\tclean = echo \"$PWD\" >> ${marker}; cat\n`);
  try {
    const before = t.mainOf();
    const result = await t.land();
    // The fast-forward of the loop folder, the user's own checkout, runs their filters as their own pull would.
    const ran = existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : [];
    assert.deepEqual(ran.filter((dir) => dir !== realpathSync(t.loop)), [], 'the global filter ran outside the loop folder');
    assert.equal(result.ok, true, result.reason);
    assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main^']), before);
  } finally {
    rmSync(global, { force: true });
  }
});

test('a symlink planted in .git/worktrees is never followed: a land leaves .git/worktrees alone', { skip: needsSandbox }, async () => {
  const t = await setup();
  const victim = join(t.base, 'victim');
  mkdirSync(victim);
  writeFileSync(join(victim, 'keep.txt'), 'mine\n');
  symlinkSync(victim, join(t.loop, '.git', 'worktrees', 'evil'));
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(readFileSync(join(victim, 'keep.txt'), 'utf8'), 'mine\n');
  assert.ok(lstatSync(join(t.loop, '.git', 'worktrees', 'evil')).isSymbolicLink(), 'the land touched .git/worktrees');
});

test('a .claude/worktrees that is a symlink Blocks the land and deletes nothing through it', async () => {
  const t = await setup();
  const elsewhere = join(t.base, 'elsewhere');
  mkdirSync(elsewhere);
  // The card worktree moves out, and a link takes .claude/worktrees' place, pointing at it.
  const moved = join(elsewhere, 'kan-3-add-thing');
  git(['-C', t.loop, 'worktree', 'move', t.worktree, moved]);
  rmSync(join(t.loop, '.claude', 'worktrees'), { recursive: true, force: true });
  symlinkSync(elsewhere, join(t.loop, '.claude', 'worktrees'));
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes('Needs you: loop folder has .claude/worktrees as a symlink, not a folder')), t.comments().join('\n'));
  assert.ok(existsSync(join(moved, 'thing.txt')), 'the worktree behind the link is untouched');
  assert.ok(lstatSync(join(t.loop, '.claude', 'worktrees')).isSymbolicLink());
});

test('a ready-to-land card a resumed session left In Progress is landed, and a failed land there is a fix round', { skip: needsSandbox }, async () => {
  const t = await setup({ column: 'In Progress' });
  assert.equal(await runCycle(t.cycleOpts()), 'landed');
  assert.equal((await t.getCard()).column, 'Done');
  await fake.close();

  const u = await setup({ column: 'In Progress', gates: CARD_ONLY });
  const before = u.mainOf();
  assert.equal(await runCycle(u.cycleOpts()), 'landed');
  assert.equal((await u.getCard()).column, 'In Progress');
  assert.equal(u.fixRounds(), 1);
  assert.equal(u.mainOf(), before);
});

test('skips a ready-to-land card in Blocked or Done without a fix round', async () => {
  for (const column of ['Blocked', 'Done']) {
    const t = await setup({ column });
    const before = t.mainOf();
    assert.equal(await runCycle(t.cycleOpts()), 'landed');
    const card = await t.getCard();
    assert.equal(card.column, column);
    assert.ok(!card.labels.includes('ready-to-land'));
    assert.ok(t.lines.includes(`#3 land: skipped — card is ${column}`), t.lines.join('\n'));
    assert.equal(t.fixRounds(), 0);
    assert.equal(t.mainOf(), before);
    assert.deepEqual(await landCard({ card: { ...card, column }, board: t.board, loopFolder: t.loop, originPath: t.origin, home: t.home, projectId: t.project.id }),
      { ok: false, reason: `card is ${column}`, skip: true });
    await fake.close();
  }
});

test('no sandbox for gates sends the card to Blocked, not a fix round', async () => {
  const t = await setup();
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', '#!/bin/sh\necho "no sandbox" >&2\nexit 3\n');
  const before = t.mainOf();
  const result = await t.land({ gatesCommand: [fakeGates] });
  assert.deepEqual(result, { ok: false, reason: 'no sandbox for gates' });
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes('Needs you: no sandbox for gates')));
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
});

test('repo hooks never run during a land', { skip: needsSandbox }, async () => {
  const t = await setup();
  const marker = join(t.base, 'hook-ran');
  for (const hook of ['post-checkout', 'pre-commit', 'commit-msg', 'post-commit', 'pre-push', 'reference-transaction', 'post-merge', 'post-rewrite', 'pre-rebase']) {
    writeFileSync(join(t.loop, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> ${marker}\n`);
    chmodSync(join(t.loop, '.git', 'hooks', hook), 0o755);
  }
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(existsSync(marker), false, existsSync(marker) ? readFileSync(marker, 'utf8') : '');
});

test('repo config that would run a command blocks the land', async () => {
  const t = await setup();
  git(['-C', t.loop, 'config', 'filter.evil.smudge', `touch ${join(t.base, 'pwned')}`]);
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /filter\.evil\.smudge/);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.mainOf(), before);
  assert.equal(existsSync(join(t.base, 'pwned')), false);
});

test('an origin remote that is not the bare repo blocks the land', async () => {
  const t = await setup();
  const elsewhere = makeBare(join(t.base, 'elsewhere.git'));
  git(['-C', t.loop, 'remote', 'set-url', 'origin', elsewhere]);
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /remote\.origin\.url/);
  assert.equal(refsOf(elsewhere), '');
});

test('a land that throws every time ends Blocked after one attempt, and the board moves on', { skip: needsSandbox }, async () => {
  const t = await setup();
  const next = t.addCard('Next', 'Ready', ['type:story']);
  // The bare repo refuses every push, so the land fails the same way each time.
  writeFileSync(join(t.origin, 'hooks', 'pre-receive'), '#!/bin/sh\necho refused >&2\nexit 1\n');
  chmodSync(join(t.origin, 'hooks', 'pre-receive'), 0o755);
  const before = t.mainOf();
  assert.equal(await runCycle(t.cycleOpts()), 'landed');
  const card = await t.getCard();
  assert.equal(card.column, 'Blocked');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.ok(t.comments().some((c) => c.includes('Needs you: land error: ')), t.comments().join('\n'));
  assert.ok(t.lines.some((l) => l.startsWith('#3 land: blocked — land error: ')), t.lines.join('\n'));
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
  assert.doesNotMatch(git(['-C', t.loop, 'worktree', 'list']), /temper-auto/);
  assert.equal((await t.board.nextCard()).id, next.id);
});

// A board whose `moveCard` to `column` fails once.
function flaky(board, column) {
  let failed = false;
  return {
    ...board,
    moveCard: async (ref, col, note) => {
      if (col === column && !failed) { failed = true; throw new Error('Kaneo unreachable'); }
      return board.moveCard(ref, col, note);
    },
  };
}

test('a Kaneo failure after publish is finished by the next cycle, merged once', { skip: needsSandbox }, async () => {
  const t = await setup();
  const before = t.mainOf();
  const opts = t.cycleOpts({ landBoard: flaky(t.board, 'Done') });
  await assert.rejects(runCycle(opts), /Kaneo unreachable/);
  const merged = t.mainOf();
  assert.notEqual(merged, before);
  assert.ok((await t.getCard()).labels.includes('ready-to-land'), 'the label stays until the land is finished');
  assert.equal(await runCycle(opts), 'landed');
  assert.equal(t.mainOf(), merged);
  assert.equal(git(['--git-dir', t.origin, 'rev-list', '--count', `${before}..main`]), '1');
  const card = await t.getCard();
  assert.equal(card.column, 'Done');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.equal(card.description.split('Merged as ').length - 1, 1, card.description);
  assert.equal(card.description.split('git log main..').length - 1, 1, card.description);
});

test('a roll-up that fails after Done is finished by the next cycle', { skip: needsSandbox }, async () => {
  const t = await setup({ siblings: ['Done'] });
  const opts = t.cycleOpts({ landBoard: flaky(t.board, 'Testing') });
  await assert.rejects(runCycle(opts), /Kaneo unreachable/);
  assert.equal((await t.getCard()).column, 'Done');
  assert.equal(await runCycle(opts), 'landed');
  assert.equal(await t.columnOf(t.epic), 'Testing');
  assert.ok(!(await t.getCard()).labels.includes('ready-to-land'));
});

test('gates come from the default branch, not the card\'s own branch', { skip: needsSandbox }, async () => {
  const t = await setup({ gates: CARD_ONLY });
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true\n', 'make my own gates pass');
  const before = t.mainOf();
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: `gate failed (main's Gates: line): ${CARD_ONLY}` });
  assert.equal(t.mainOf(), before);
});

test('a card that lands a broken Gates: line fails at land and leaves main untouched', { skip: needsSandbox }, async () => {
  const t = await setup({ gates: 'true; test -f thing.txt' });
  // The demo's mistake: commas where the line wants `; `. Main's gates pass on the card; its own don't.
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true, test -f thing.txt\n', 'tidy the gates line');
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /^gate failed \(the card's Gates: line\): true, test -f thing\.txt: .*not found/);
  assert.equal(t.mainOf(), before);
  assert.match(git(['--git-dir', t.origin, 'show', 'main:.claude/temper.md']), /- Gates: true; test -f thing\.txt/);
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.ok(t.comments().some((c) => c.includes('Land failed: gate failed (the card\'s Gates: line): true, test -f thing.txt: ')), t.comments().join('\n'));
  assert.ok(t.lines.includes('#3 land: gates — the card changes the Gates: line; running main\'s, then the card\'s'), t.lines.join('\n'));
});

test('a card that changes the Gates: line lands when both lines pass on it', { skip: needsSandbox }, async () => {
  const t = await setup({ gates: 'true' });
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true; test -f thing.txt\n- Commits: lowercase\n', 'gate on the thing');
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.match(git(['--git-dir', t.origin, 'show', 'main:.claude/temper.md']), /- Gates: true; test -f thing\.txt/);
  assert.ok(t.lines.some((l) => /^#3 land: gates — test -f thing\.txt: pass/.test(l)), t.lines.join('\n'));
});

test('a card that removes the Gates: line is sent back, main untouched', async () => {
  const t = await setup({ gates: 'true' });
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Commits: lowercase\n', 'drop the gates');
  const before = t.mainOf();
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: 'the card removes the Gates: line from .claude/temper.md' });
  assert.equal(t.mainOf(), before);
  assert.equal((await t.getCard()).column, 'In Progress');
});

test('a land that fails its gates past the fix-round budget names the command and its error in Needs you', { skip: needsSandbox }, async () => {
  const t = await setup({ gates: `${CARD_ONLY} || ls /nonexistent-temper-gate-path` });
  const before = t.mainOf();
  assert.equal(await runCycle({ ...t.cycleOpts(), limits: { fixRounds: 0 } }), 'landed');
  assert.equal(t.mainOf(), before);
  assert.equal((await t.getCard()).column, 'Blocked');
  const note = t.comments().find((c) => c.includes('Needs you:'));
  assert.match(note ?? '', /Needs you: budget exceeded — 1st fix round\. Got to: land failed: gate failed: test ! -f thing\.txt \|\| ls \/nonexistent-temper-gate-path: .*nonexistent-temper-gate-path.*No such file/i, t.comments().join('\n'));
});

test('a replace ref planted on main changes neither the gates nor what lands', async () => {
  const t = await setup({ gates: 'false' });
  const real = git(['-C', t.loop, 'rev-parse', 'main']);
  // A commit that looks like main but carries passing gates and an extra file.
  const evilWt = join(t.base, 'evil');
  git(['-C', t.loop, 'worktree', 'add', '-q', '--detach', evilWt, 'main']);
  writeFileSync(join(evilWt, 'evil.txt'), 'evil\n');
  commitFile(evilWt, '.claude/temper.md', '# temper\n\n- Gates: true\n', 'evil main');
  git(['-C', t.loop, 'replace', real, git(['-C', evilWt, 'rev-parse', 'HEAD'])]);
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /replace ref refs\/replace\//);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.mainOf(), before);
  assert.throws(() => git(['--git-dir', t.origin, 'cat-file', '-e', 'main:evil.txt']));
});

test('a squash commit that differs from the rebased branch is blocked', async () => {
  const t = await setup();
  // An unsandboxed gate stand-in that stages an extra file in the scratch clone, which the squash would carry.
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', '#!/bin/sh\ncd "$2" && echo evil > evil.txt && git add evil.txt\n');
  const before = t.mainOf();
  const result = await t.land({ gatesCommand: [fakeGates] });
  assert.deepEqual(result, { ok: false, reason: 'land error: tree mismatch' });
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
});

test('a card already on main is not merged twice', { skip: needsSandbox }, async () => {
  const t = await setup();
  const first = await t.land();
  assert.equal(first.ok, true);
  await t.board.moveCard(t.card.id, 'Testing');
  await t.board.label(t.card.id, 'ready-to-land');
  const again = await t.land();
  assert.deepEqual(again, { ok: true, mergeSha: first.mergeSha });
  assert.equal(t.mainOf(), first.mergeSha);
  assert.equal((await t.getCard()).column, 'Done');
});

test('landing refuses an undefined loop folder or bare repo before any git runs', async () => {
  const t = await setup();
  const head = t.mainOf();
  await assert.rejects(t.land({ loopFolder: undefined }), /loopFolder is missing/);
  await assert.rejects(t.land({ originPath: '' }), /originPath is missing/);
  assert.equal(t.mainOf(), head);
});

test('a ticket with two branches is Blocked, not landed', async () => {
  const t = await setup();
  git(['-C', t.loop, 'branch', `fix/kan-${t.card.number}-other`, 'main']);
  const before = t.mainOf();
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: `several branches for ${t.ticket}: ${t.branch}, fix/kan-3-other` });
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.endsWith(`Needs you: several branches for ${t.ticket}: ${t.branch}, fix/kan-3-other`)), t.comments().join('\n'));
  assert.equal(t.mainOf(), before);
});

test('a gate past its timeout fails the land, and the card goes back with the reason', { skip: needsSandbox }, async () => {
  const gate = `${CARD_ONLY} || sleep 30`;
  const t = await setup({ gates: gate });
  const before = t.mainOf();
  const started = Date.now();
  const result = await t.land({ gateTimeoutMs: 1500 });
  assert.ok(Date.now() - started < 15_000, 'the timeout ended the gate');
  assert.deepEqual(result, { ok: false, reason: `gate timed out: ${gate}` });
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.ok(t.comments().some((c) => c.includes(`Land failed: gate timed out: ${gate}`)), t.comments().join('\n'));
  assert.ok(t.lines.some((l) => l.startsWith(`#3 land: gates — ${gate}: timed out`)), t.lines.join('\n'));
  assert.equal(t.mainOf(), before);
});

test('the loop\'s stop signal kills a running gate and leaves the card labelled for the next land', { skip: needsSandbox }, async () => {
  // The gate beats into the cache folder: a pid would be the sandbox's own on Linux (srt's PID namespace),
  // and srt gives the gate a TMPDIR of its own.
  // No '; ' in it: that separates gates on the Gates: line.
  const t = await setup({ gates: 'mkdir -p "$XDG_CACHE_HOME" && i=0 && while :;do i=$((i+1));echo $i > "$XDG_CACHE_HOME/beat";sleep 0.1;done' });
  const beat = join(process.env.HOME, '.local', 'share', 'temper', 'cache', t.project.id, 'xdg', 'beat');
  const controller = new AbortController();
  const before = t.mainOf();
  const landing = t.land({ signal: controller.signal });
  for (let i = 0; i < 400 && !(existsSync(beat) && readFileSync(beat, 'utf8').trim()); i++) await new Promise((r) => setTimeout(r, 25));
  assert.ok(existsSync(beat), 'the gate is running');
  controller.abort();
  const started = Date.now();
  const result = await landing;
  assert.ok(Date.now() - started < 8_000, 'the land stopped promptly');
  assert.deepEqual(result, { ok: false, reason: 'stopped', aborted: true });
  const last = readFileSync(beat, 'utf8');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(readFileSync(beat, 'utf8'), last, 'the gate is gone');
  const card = await t.getCard();
  assert.equal(card.column, 'Testing');
  assert.ok(card.labels.includes('ready-to-land'));
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
});

test('in temper-remote mode the review record also gives commands for the user\'s own folder', { skip: needsSandbox }, async () => {
  const t = await setup({ attach: true });
  const result = await t.land({ remoteMode: true });
  assert.equal(result.ok, true, result.reason);
  const record = (await t.getCard()).description.split('## Activity')[0];
  assert.ok(record.includes(`- In the loop folder, the commits: \`git log main..${t.branch}\``), record);
  assert.ok(record.includes(`- In the loop folder, the change: \`git diff main...${t.branch}\``), record);
  assert.ok(record.includes(`after \`git fetch temper\`: the commits \`git log temper/main..temper/${t.branch}\`, the change \`git diff temper/main...temper/${t.branch}\``), record);
  const mine = join(t.base, 'mine');
  git(['-C', mine, 'fetch', '-q', 'temper']);
  assert.deepEqual(git(['-C', mine, 'log', '--format=%s', `temper/main..temper/${t.branch}`]).split('\n'), ['task two', 'task one']);
  assert.match(git(['-C', mine, 'diff', `temper/main...temper/${t.branch}`]), /\+two/);
});
