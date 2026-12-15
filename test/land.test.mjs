import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeBare, refsOf } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { IDENTITY, bootBoard, makeLoopRepo } from './helpers/board-fixture.mjs';
import { landCard } from '../lib/land.mjs';
import { runCycle } from '../lib/loop.mjs';
const TOKEN = 'tok-LAND-SECRET-123';
sealProcessEnv();
Object.assign(process.env, IDENTITY);
const git = (args) =>
  hermeticGit(['-c', 'commit.gpgsign=false', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const CARD_ONLY = 'test ! -f thing.txt';
const REVIEW =
  '## Review record\n\n- Adds the thing.\n- Checked: gates green, live run passed.\n\n## Activity\n\n- started';

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

function commitFile(dir, file, text, message) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(['-C', dir, 'add', '-A']);
  git(['-C', dir, 'commit', '-q', '-m', message]);
}

async function setup({
  gates = 'true', column = 'Testing', siblings = [], attach = false, type = 'story', objectFormat } = {}) {
  const lines = [];
  const booted = await bootBoard(TOKEN, { prefix: 'temper-land-', events: (l) => lines.push(l) });
  ({ fake } = booted);
  const { base, home, project, board } = booted;
  const add = (title, col, labels, description = '') =>
    fake.state.addTask({ projectId: project.id, title, column: col, labels, description });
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
  const { loop, origin, standIn } = makeLoopRepo(base, { home, project, attach, objectFormat, exclude: true,
    files: { 'README.md': '# app\n', '.claude/temper.md': temperMd } });
  const slug = `kan-${card.number}-add-thing`;
  const branch = `feat/${slug}`;
  const worktree = join(loop, '.claude', 'worktrees', slug);
  git(['-C', loop, 'worktree', 'add', '-q', '-b', branch, worktree, 'main']);
  commitFile(worktree, 'thing.txt', 'one\n', 'task one');
  commitFile(worktree, 'thing.txt', 'one\ntwo\n', 'task two');

  const ticket = `KAN-${card.number}`;
  const getCard = () => board.getCard(card.id);
  const land = (over = {}) => getCard().then((c) => landCard({
    card: c, board, loopFolder: loop, originPath: origin, home, projectId: project.id, events: (l) => lines.push(l),
    ...over }));
  return {
    board, project, base, home, loop, origin, worktree, branch, standIn, lines, land, getCard, ticket, epic, initiative,
    card,
    scratchLeft: () => {
      const d = join(home, '.claude', 'temper-auto', project.id, 'land');
      return existsSync(d) && readdirSync(d).length > 0;
    },
    mainOf: () => git(['--git-dir', origin, 'rev-parse', 'main']),
    comments: () => fake.state.comments.filter((c) => c.taskId === card.id).map((c) => c.content),
    columnOf: async (task) => (await board.getCard(task.id)).column,
    cycleOpts: ({ landBoard = board } = {}) => ({
      board, projectId: project.id, loopFolder: loop, originPath: origin, home,
      env: { ...process.env, TEMPER_KANEO_TOKEN: TOKEN },
      land: (c) => landCard({
        card: c, board: landBoard, loopFolder: loop, originPath: origin, home, projectId: project.id,
        events: (l) => lines.push(l) }),
    }),
    addCard: (title, col, labels) => fake.state.addTask({ projectId: project.id, title, column: col, labels }),
    fixRounds: () => {
      const file = join(home, '.claude', 'temper-auto', project.id, 'cards', `${ticket}.json`);
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).fixRounds : 0;
    },
  };
}

test('merges a ready card', async () => {
  const t = await setup();
  const before = t.mainOf();
  const tip = git(['-C', t.loop, 'rev-parse', t.branch]);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);

  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `${before}..main`]).split('\n'),
    ['Add thing (KAN-3)']);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main']), result.mergeSha);
  assert.match(git(['--git-dir', t.origin, 'log', '-1', '--format=%b', 'main']), /Adds the thing\./);
  assert.equal(git(['--git-dir', t.origin, 'log', '-1', '--format=%(trailers:only,unfold)', 'main']),
    `Temper-Card: KAN-3\nTemper-Branch-Tip: ${tip}`);
  assert.equal(git(['--git-dir', t.origin, 'show', 'main:thing.txt']), 'one\ntwo');
  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `main~1..${t.branch}`]).split('\n'),
    ['task two', 'task one']);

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
  assert.equal(existsSync(t.worktree), false, 'the card worktree is removed');
  assert.doesNotMatch(git(['-C', t.loop, 'worktree', 'list']), /kan-3-add-thing|temper-auto/);
  assert.equal(git(['-C', t.loop, 'rev-parse', '--verify', t.branch]),
    git(['--git-dir', t.origin, 'rev-parse', t.branch]));
  assert.equal(git(['-C', t.loop, 'rev-parse', `${t.branch}^{tree}`]),
    git(['--git-dir', t.origin, 'rev-parse', 'main^{tree}']));
});

test('a failed land leaves the card worktree as it was', async () => {
  const t = await setup({ gates: CARD_ONLY });
  writeFileSync(join(t.worktree, 'notes.txt'), 'half-done\n');
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal(readFileSync(join(t.worktree, 'notes.txt'), 'utf8'), 'half-done\n');
  assert.match(git(['-C', t.loop, 'worktree', 'list']), /kan-3-add-thing/);
});

test('a land removes no worktree whose recorded path leaves .claude/worktrees', async () => {
  const t = await setup();
  const elsewhere = join(t.base, 'elsewhere');
  git(['-C', t.loop, 'worktree', 'move', t.worktree, elsewhere]);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.ok(existsSync(join(elsewhere, 'thing.txt')), 'the worktree outside .claude/worktrees is untouched');
  assert.ok(t.lines.some((l) => l.includes('card worktree not removed')), t.lines.join('\n'));
});

test('a red gate sends the card back and leaves main unchanged', async () => {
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

test('gates that fail on main too are an ordinary gate failure: the card goes back, a fix round', async () => {
  const t = await setup({ gates: 'false' });
  const before = t.mainOf();
  assert.equal(await runCycle(t.cycleOpts()), 'landed');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.ok(t.comments().some((c) => c.includes('Land failed: gate failed: false')), t.comments().join('\n'));
  assert.equal(t.fixRounds(), 1);
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
});

test('the gates get the scratch clone, main\'s Gates: line and a compose project, and never the Kaneo token',
  async () => {
  const t = await setup();
  const argsFile = join(t.base, 'gate-args');
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates',
    `#!/bin/sh\nprintf '%s\\n' "$@" "token=\${TEMPER_KANEO_TOKEN:-none}" >> "${argsFile}"\n`);
  const result = await t.land({ gatesCommand: [fakeGates], env: { ...process.env, TEMPER_KANEO_TOKEN: TOKEN } });
  assert.equal(result.ok, true, result.reason);
  const args = readFileSync(argsFile, 'utf8').trim().split('\n');
  const flag = (name) => args[args.indexOf(name) + 1];
  assert.match(flag('--cwd'), new RegExp(`/temper-auto/${t.project.id}/land/`));
  assert.equal(flag('--gates'), 'true');
  assert.equal(flag('--compose-project'), 'temper-kan-3-land');
  assert.equal(args.at(-1), 'token=none');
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

test('a land leaves the bare repo sharing no object file with the loop folder', async () => {
  const t = await setup();
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
    ? walk(join(dir, e.name))
    : e.isFile() ? [join(dir, e.name)] : []));
  assert.deepEqual(walk(join(t.origin, 'objects')).filter((f) => statSync(f).nlink > 1), []);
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

test('a rebase that fails for want of a git identity is Blocked with git\'s error, not a fix round', async () => {
  const t = await setup();
  commitFile(t.loop, 'other.txt', 'other\n', 'meanwhile on main');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  const before = t.mainOf();
  const saved = { ...process.env };
  for (const k of Object.keys(IDENTITY)) delete process.env[k];
  Object.assign(process.env,
    { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_2: 'user.useConfigOnly', GIT_CONFIG_VALUE_2: 'true' });
  try {
    assert.equal(await runCycle(t.cycleOpts()), 'landed');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => /Needs you: rebase onto main failed: fatal: .*(email|name)/.test(c)),
    t.comments().join('\n'));
  assert.equal(t.fixRounds(), 0);
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
});

test('with no global git identity, a land takes the loop folder\'s own', async () => {
  const t = await setup();
  commitFile(t.loop, 'other.txt', 'other\n', 'meanwhile on main');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  git(['-C', t.loop, 'config', 'user.name', 'Loop Person']);
  git(['-C', t.loop, 'config', 'user.email', 'loop@example.com']);
  const saved = { ...process.env };
  for (const k of Object.keys(IDENTITY)) delete process.env[k];
  Object.assign(process.env,
    { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_2: 'user.useConfigOnly', GIT_CONFIG_VALUE_2: 'true' });
  let result;
  try {
    result = await t.land();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(git(['--git-dir', t.origin, 'log', '-1', '--format=%an <%ae> / %cn <%ce>', 'main']),
    'Loop Person <loop@example.com> / Loop Person <loop@example.com>');
});

test('the runner runs the gates in the scratch clone', async () => {
  const t = await setup();
  // The Gates: line has to name the folder, which only exists once setup has made it.
  const seen = join(t.base, 'gate-cwd');
  commitFile(t.loop, '.claude/temper.md', `# temper\n\n- Gates: pwd > ${seen}\n`, 'gates record their folder');
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.match(readFileSync(seen, 'utf8'), new RegExp(`/temper-auto/${t.project.id}/land/`));
});

test('an existing GitHub remote is untouched by a full land', async () => {
  const t = await setup({ attach: true });
  const refsBefore = refsOf(t.standIn);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(t.mainOf(), result.mergeSha);
  assert.equal(refsOf(t.standIn), refsBefore);
});

test('rolls the epic up to Testing when its last story lands', async () => {
  const t = await setup({ siblings: ['Done'] });
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Testing');
});

test('landing the only child of an epic moves the epic to Done, not Testing', async () => {
  const t = await setup();
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Done');
});

test('leaves the epic alone while another story is unfinished', async () => {
  const t = await setup({ siblings: ['Done', 'In Progress'] });
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Ready');
});

test('an epic landing leaves its Initiative to the wrap-up', async () => {
  const t = await setup({ type: 'epic' });
  assert.equal((await t.land()).ok, true);
  assert.equal(await t.columnOf(t.epic), 'Done');
  assert.equal(await t.columnOf(t.initiative), 'In Progress');
});

test('fast-forwards a clean loop folder and leaves a dirty one alone', async () => {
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

test('a card a session left locked in its worktree still lands and its worktree goes, and so does a locked entry whose folder is gone', async () => {
  for (const gone of [false, true]) {
    const t = await setup();
    // Claude Code locks the worktrees its sessions enter, and the lock outlives the session.
    git(['-C', t.loop, 'worktree', 'lock', '--reason', 'claude session', t.worktree]);
    if (gone) rmSync(t.worktree, { recursive: true, force: true });
    const result = await t.land();
    assert.equal(result.ok, true, result.reason);
    assert.equal((await t.getCard()).column, 'Done');
    assert.doesNotMatch(git(['-C', t.loop, 'worktree', 'list']), /kan-3-add-thing/);
    assert.equal(existsSync(t.worktree), false);
    await fake.close();
  }
});

test('a land runs no git in the card worktree, whose commondir the card could have pointed anywhere', async () => {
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
  assert.equal(existsSync(t.worktree), false, 'the card worktree is removed');
});

test('a card that changes a file Claude Code loads and runs is Blocked, main untouched, no fix round', async () => {
  const symlink = (target) => (dir, file) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    rmSync(join(dir, file), { force: true });
    symlinkSync(target, join(dir, file));
    git(['-C', dir, 'add', '-A']);
    git(['-C', dir, 'commit', '-q', '-m', 'add a link']);
  };
  const plain = (dir, file) => commitFile(dir, file, '{}\n', 'add claude config');
  for (const [file, add] of [
    ['.claude/settings.json', plain], ['.claude/settings.local.json', plain], ['.mcp.json', plain],
    ['.claude/hooks/start.sh', plain],
    ['pkg/.claude/settings.json', plain], ['pkg/.mcp.json', plain], ['pkg/.claude/hooks/x', plain],
    ['.claude/skills/x/SKILL.md', plain], ['sub/.claude/agents/a.md', plain], ['.claude/commands/go.md', plain],
    ['.claude/temper.md', symlink('/etc/hosts')],
    ['.claude/hooks', symlink('/tmp')], ['.claude/commands/x.md', symlink('/etc/hosts')],
    ['pkg/.claude', symlink('../elsewhere')],
  ]) {
    const t = await setup();
    add(t.worktree, file);
    const before = t.mainOf();
    assert.equal(await runCycle(t.cycleOpts()), 'landed');
    const card = await t.getCard();
    assert.equal(card.column, 'Blocked', file);
    assert.ok(!card.labels.includes('ready-to-land'));
    assert.ok(t.comments().some((c) => c.includes(
      `Needs you: the card changes ${file}, which Claude Code loads and runs: review it and merge it yourself`)),
      t.comments().join('\n'));
    assert.equal(t.mainOf(), before);
    assert.equal(t.fixRounds(), 0);
    await fake.close();
  }
});

test('a card that deletes or renames a file Claude Code loads is Blocked too', async () => {
  for (const change of ['delete', 'rename']) {
    const t = await setup();
    commitFile(t.loop, '.claude/skills/x/SKILL.md', '# x\n', 'add a skill');
    git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
    git(['-C', t.worktree, 'rebase', '-q', 'main']);
    if (change === 'delete') git(['-C', t.worktree, 'rm', '-q', '.claude/skills/x/SKILL.md']);
    else git(['-C', t.worktree, 'mv', '.claude/skills/x/SKILL.md', 'skill.md']);
    git(['-C', t.worktree, 'commit', '-q', '-m', change]);
    const before = t.mainOf();
    const result = await t.land();
    assert.equal(result.ok, false, change);
    assert.equal((await t.getCard()).column, 'Blocked', change);
    assert.ok(t.comments().some((c) => c.includes('Needs you: the card changes .claude/skills/x/SKILL.md')),
      t.comments().join('\n'));
    assert.equal(t.mainOf(), before);
    await fake.close();
  }
});

test('a card that changes only .claude/temper.md still lands', async () => {
  const t = await setup({ gates: 'true' });
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true\n- Commits: lowercase\n- Verify: none\n',
    'add a verify line');
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.match(git(['--git-dir', t.origin, 'show', 'main:.claude/temper.md']), /- Verify: none/);
});

test('a gate that changes the scratch clone\'s .git is Blocked before any git runs there again', async () => {
  // Stand-ins for temper-gates: one adds a filter that runs on checkout to the clone's own config, one swaps .git for a
  // link to a copy that has the filter.
  for (const how of ['config', 'link']) {
    const t = await setup();
    const marker = join(t.base, 'filter-ran');
    const evil = join(t.base, 'evil.git');
    const filter = JSON.stringify(`touch ${marker}; cat`);
    const steps = how === 'config'
      ? [`git --git-dir "$cwd/.git" config filter.x.smudge ${filter}`,
        'echo "* filter=x" > "$cwd/.git/info/attributes"']
      : [`cp -R "$cwd/.git" ${JSON.stringify(evil)}`,
        `git --git-dir ${JSON.stringify(evil)} config filter.x.smudge ${filter}`,
        `echo "* filter=x" > ${JSON.stringify(evil)}/info/attributes`, 'rm -rf "$cwd/.git"',
        `ln -s ${JSON.stringify(evil)} "$cwd/.git"`];
    const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', ['#!/bin/sh',
      'while [ $# -gt 0 ]; do [ "$1" = --cwd ] && cwd=$2; shift; done',
      'mkdir -p "$cwd/.git/info"', ...steps, `touch ${JSON.stringify(join(t.base, 'gate-ran'))}`].join('\n') + '\n');
    const before = t.mainOf();
    const result = await t.land({ gatesCommand: [fakeGates] });
    assert.ok(existsSync(join(t.base, 'gate-ran')), `${how}: the stand-in gate ran`);
    assert.equal(existsSync(marker), false, `${how}: the planted filter ran`);
    assert.equal(result.ok, false, how);
    const card = await t.getCard();
    assert.equal(card.column, 'Blocked', how);
    assert.ok(t.comments().some((c) => c.includes("Needs you: the gates changed the scratch clone's .git")),
      t.comments().join('\n'));
    assert.equal(t.mainOf(), before);
    await fake.close();
  }
});

test('a replace ref a gate plants in the scratch clone Blocks the land and is named', async () => {
  const t = await setup();
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates', ['#!/bin/sh',
    'while [ $# -gt 0 ]; do [ "$1" = --cwd ] && cwd=$2; shift; done',
    'h=$(git --git-dir "$cwd/.git" rev-parse HEAD)', 'git --git-dir "$cwd/.git" update-ref "refs/replace/$h" "$h"']
    .join('\n') + '\n');
  const before = t.mainOf();
  const result = await t.land({ gatesCommand: [fakeGates] });
  assert.match(result.reason ?? '',
    /^the gates changed the scratch clone's \.git: it has a replace ref refs\/replace\//);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.mainOf(), before);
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
  // A process that outlived its session points every worktree admin dir at one git dir.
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

test('a filter in the user\'s global git config never runs on card content in the land\'s scratch clone', async () => {
  const t = await setup();
  commitFile(t.worktree, '.gitattributes', '* filter=mark\n', 'use the filter');
  commitFile(t.worktree, 'more.txt', 'more\n', 'more content');
  const marker = join(t.base, 'global-filter-ran');
  const global = join(process.env.HOME, '.gitconfig');
  writeFileSync(global,
    `[filter "mark"]\n\tsmudge = echo \"$PWD\" >> ${marker}; cat\n\tclean = echo \"$PWD\" >> ${marker}; cat\n`);
  try {
    const before = t.mainOf();
    const result = await t.land();
    // The fast-forward of the loop folder, the user's own checkout, runs their filters as their own pull would.
    const ran = existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : [];
    assert.deepEqual(ran.filter((dir) => dir !== realpathSync(t.loop)), [],
      'the global filter ran outside the loop folder');
    assert.equal(result.ok, true, result.reason);
    assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main^']), before);
  } finally {
    rmSync(global, { force: true });
  }
});

test('a symlink planted in .git/worktrees is never followed: a land leaves .git/worktrees alone', async () => {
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
  const moved = join(elsewhere, 'kan-3-add-thing');
  git(['-C', t.loop, 'worktree', 'move', t.worktree, moved]);
  rmSync(join(t.loop, '.claude', 'worktrees'), { recursive: true, force: true });
  symlinkSync(elsewhere, join(t.loop, '.claude', 'worktrees'));
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) =>
    c.includes('Needs you: loop folder has .claude/worktrees as a symlink, not a folder')),
    t.comments().join('\n'));
  assert.ok(existsSync(join(moved, 'thing.txt')), 'the worktree behind the link is untouched');
  assert.ok(lstatSync(join(t.loop, '.claude', 'worktrees')).isSymbolicLink());
});

test('a ready-to-land card a resumed session left In Progress is landed, and a failed land there is a fix round',
  async () => {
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
    assert.deepEqual(await landCard({
      card: { ...card, column }, board: t.board, loopFolder: t.loop, originPath: t.origin, home: t.home,
      projectId: t.project.id }),
      { ok: false, reason: `card is ${column}`, skip: true });
    await fake.close();
  }
});

test('neither the loop folder\'s hooks nor the bare repo\'s run during a land', async () => {
  const t = await setup();
  const marker = join(t.base, 'hook-ran');
  for (const hook of ['post-checkout', 'pre-commit', 'commit-msg', 'post-commit', 'pre-push', 'reference-transaction',
    'post-merge', 'post-rewrite', 'pre-rebase']) {
    writeFileSync(join(t.loop, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> ${marker}\n`);
    chmodSync(join(t.loop, '.git', 'hooks', hook), 0o755);
  }
  mkdirSync(join(t.origin, 'hooks'), { recursive: true });
  for (const hook of ['pre-receive', 'update', 'post-receive', 'post-update', 'reference-transaction']) {
    writeFileSync(join(t.origin, 'hooks', hook), `#!/bin/sh\necho bare ${hook} >> ${marker}\n`);
    chmodSync(join(t.origin, 'hooks', hook), 0o755);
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

test('a land that throws every time ends Blocked after one attempt, and the board moves on', async () => {
  const t = await setup();
  const next = t.addCard('Next', 'Ready', ['type:story']);
  git(['--git-dir', t.origin, 'config', 'receive.maxInputSize', '1']);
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

test('a Kaneo failure after publish is finished by the next cycle, merged once', async () => {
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

test('a card renamed after its land published is finished by the next cycle, merged once', async () => {
  const t = await setup();
  const opts = t.cycleOpts({ landBoard: flaky(t.board, 'Done') });
  await assert.rejects(runCycle(opts), /Kaneo unreachable/);
  const merged = t.mainOf();
  await t.board.updateCard(t.card.id, { title: 'Add the thing, renamed' });
  assert.equal(await runCycle(opts), 'landed');
  assert.equal(t.mainOf(), merged);
  const card = await t.getCard();
  assert.equal(card.column, 'Done');
  assert.ok(!card.labels.includes('ready-to-land'));
});

test('in a SHA-256 repo a Kaneo failure after publish is finished by the next cycle, merged once', async () => {
  const t = await setup({ objectFormat: 'sha256' });
  const opts = t.cycleOpts({ landBoard: flaky(t.board, 'Done') });
  await assert.rejects(runCycle(opts), /Kaneo unreachable/);
  const merged = t.mainOf();
  assert.equal(merged.length, 64);
  assert.equal(await runCycle(opts), 'landed');
  assert.equal(t.mainOf(), merged);
  assert.equal((await t.getCard()).column, 'Done');
});

test('a Done card reopened with new work on its branch is landed again, not finished against its old merge',
  async () => {
  const t = await setup();
  const first = await t.land();
  assert.equal(first.ok, true, first.reason);
  git(['-C', t.loop, 'worktree', 'add', '-q', t.worktree, t.branch]);
  commitFile(t.worktree, 'more.txt', 'more\n', 'more work');
  const reopenedTip = git(['-C', t.loop, 'rev-parse', t.branch]);
  await t.board.moveCard(t.card.id, 'Testing');
  await t.board.label(t.card.id, 'ready-to-land');
  const again = await t.land();
  assert.equal(again.ok, true, again.reason);
  assert.notEqual(again.mergeSha, first.mergeSha);
  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `${first.mergeSha}~1..main`]).split('\n'),
    ['Add thing (KAN-3)', 'Add thing (KAN-3)']);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main~1']), first.mergeSha);
  assert.equal(git(['--git-dir', t.origin, 'show', 'main:more.txt']), 'more');
  assert.match(git(['--git-dir', t.origin, 'log', '-1', '--format=%(trailers:only,unfold)', 'main']),
    new RegExp(`Temper-Branch-Tip: ${reopenedTip}`));
  // The branch is the new work alone, on the first squash.
  const branchTip = git(['--git-dir', t.origin, 'rev-parse', t.branch]);
  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `${first.mergeSha}..${t.branch}`]).split('\n'),
    ['more work']);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', `${t.branch}^{tree}`]),
    git(['--git-dir', t.origin, 'rev-parse', 'main^{tree}']));
  assert.equal(git(['-C', t.loop, 'rev-parse', t.branch]), branchTip);
  assert.equal((await t.getCard()).column, 'Done');
});

test(
  'a reopened card whose branch the loop folder never fetched back lands its new work from the tip its merge recorded',
  async () => {
  const t = await setup();
  const oldTip = git(['-C', t.loop, 'rev-parse', t.branch]);
  const first = await t.land();
  assert.equal(first.ok, true, first.reason);
  git(['-C', t.loop, 'branch', '-f', t.branch, oldTip]);
  git(['-C', t.loop, 'worktree', 'add', '-q', t.worktree, t.branch]);
  commitFile(t.worktree, 'more.txt', 'more\n', 'more work');
  await t.board.moveCard(t.card.id, 'Testing');
  await t.board.label(t.card.id, 'ready-to-land');
  const again = await t.land();
  assert.equal(again.ok, true, again.reason);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main~1']), first.mergeSha);
  assert.deepEqual(git(['--git-dir', t.origin, 'log', '--format=%s', `${first.mergeSha}..${t.branch}`]).split('\n'),
    ['more work']);
});

test('a labelled Done card whose branch moved on since its merge is skipped, not finished against the old merge',
  async () => {
  const t = await setup();
  const first = await t.land();
  assert.equal(first.ok, true, first.reason);
  git(['-C', t.loop, 'worktree', 'add', '-q', t.worktree, t.branch]);
  commitFile(t.worktree, 'more.txt', 'more\n', 'more work');
  await t.board.label(t.card.id, 'ready-to-land');
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: 'card is Done', skip: true });
  assert.equal(t.mainOf(), first.mergeSha);
});

test('a land on a main whose history is over 1 MiB of log still merges once', async () => {
  const t = await setup();
  const subject = 'x'.repeat(4000);
  let stream = '';
  for (let i = 0; i < 300; i++) {
    const data = `${subject} ${i}`;
    stream += `commit refs/heads/main\ncommitter t <t@example.com> ${1700000000 + i} +0000\ndata ${Buffer.byteLength(data)}\n${data}\n`;
    if (i === 0) stream += `from ${git(['-C', t.loop, 'rev-parse', 'main'])}\n`;
    stream += '\n';
  }
  hermeticGit(['-C', t.loop, 'fast-import', '--quiet'], { input: stream, stdio: ['pipe', 'pipe', 'pipe'] });
  git(['-C', t.loop, 'push', '-q', 'origin', 'main']);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(git(['--git-dir', t.origin, 'rev-list', '--count', 'main']), '302');
});

test('a roll-up that fails after Done is finished by the next cycle', async () => {
  const t = await setup({ siblings: ['Done'] });
  const opts = t.cycleOpts({ landBoard: flaky(t.board, 'Testing') });
  await assert.rejects(runCycle(opts), /Kaneo unreachable/);
  assert.equal((await t.getCard()).column, 'Done');
  assert.equal(await runCycle(opts), 'landed');
  assert.equal(await t.columnOf(t.epic), 'Testing');
  assert.ok(!(await t.getCard()).labels.includes('ready-to-land'));
});

test('gates come from the default branch, not the card\'s own branch', async () => {
  const t = await setup({ gates: CARD_ONLY });
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true\n', 'make my own gates pass');
  const before = t.mainOf();
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: `gate failed (main's Gates: line): ${CARD_ONLY}` });
  assert.equal(t.mainOf(), before);
});

test('a card that lands a broken Gates: line fails at land and leaves main untouched', async () => {
  const t = await setup({ gates: 'true; test -f thing.txt' });
  // Commas where the line wants `; `: main's gates pass on the card, its own don't.
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true, test -f thing.txt\n', 'tidy the gates line');
  const before = t.mainOf();
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /^gate failed \(the card's Gates: line\): true, test -f thing\.txt: .*not found/);
  assert.equal(t.mainOf(), before);
  assert.match(git(['--git-dir', t.origin, 'show', 'main:.claude/temper.md']), /- Gates: true; test -f thing\.txt/);
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.ok(t.comments().some((c) =>
    c.includes('Land failed: gate failed (the card\'s Gates: line): true, test -f thing.txt: ')),
    t.comments().join('\n'));
  assert.ok(t.lines.includes('#3 land: gates — the card changes the Gates: line; running main\'s, then the card\'s'),
    t.lines.join('\n'));
});

test('a card that changes the Gates: line lands when both lines pass on it', async () => {
  const t = await setup({ gates: 'true' });
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates: true; test -f thing.txt\n- Commits: lowercase\n',
    'gate on the thing');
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

test('a land that fails its gates past the fix-round budget names the command and its error in Needs you', async () => {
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
  const fakeGates = fakeBin(join(t.base, 'bin'), 'gates',
    '#!/bin/sh\ncd "$2" && echo evil > evil.txt && git add evil.txt\n');
  const before = t.mainOf();
  const result = await t.land({ gatesCommand: [fakeGates] });
  assert.deepEqual(result, { ok: false, reason: 'land error: tree mismatch' });
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false);
});

test(
  'the land takes how a gate went from the exit code and its name from the result file, never from the lines it prints',
  async () => {
  const fake = (exit, result) => fakeBin(join(t.base, 'bin'), `gates-${exit}`, [
    '#!/bin/sh',
    'while [ $# -gt 0 ]; do [ "$1" = --result-file ] && f=$2; shift; done',
    ...(result ? [`printf '%s\\n' '${JSON.stringify(result)}' > "$f"`] : []),
    'echo "land: gates — something else: pass (0s)"',
    `exit ${exit}`,
  ].join('\n') + '\n');
  const t = await setup();
  const before = t.mainOf();
  assert.deepEqual(await t.land({ gatesCommand: [fake(1, { result: 'fail', command: 'make it red' })] }),
    { ok: false, reason: 'gate failed: make it red' });
  await t.board.label(t.card.id, 'ready-to-land');
  assert.deepEqual(await t.land({ gatesCommand: [fake(124, { result: 'timeout', command: 'make it hang' })] }),
    { ok: false, reason: 'gate timed out: make it hang' });
  await t.board.label(t.card.id, 'ready-to-land');
  assert.deepEqual(await t.land({ gatesCommand: [fake(1, null)] }),
    { ok: false, reason: 'gates could not run: exit 1' });
  assert.equal((await t.getCard()).column, 'Blocked', 'gates that could not run are the user\'s, not a fix round');
  assert.equal(t.mainOf(), before);
  assert.equal(t.scratchLeft(), false, 'the result file goes with the scratch clone');
});

test('a card whose change is over 1 MiB lands', async () => {
  const t = await setup();
  const big = Array.from({ length: 40_000 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n');
  commitFile(t.worktree, 'big.txt', big, 'add a big file');
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(git(['--git-dir', t.origin, 'rev-parse', 'main:big.txt']),
    git(['-C', t.loop, 'rev-parse', `${t.branch}:big.txt`]));
});

const manyFiles = (dir, count) => {
  mkdirSync(join(dir, 'many'), { recursive: true });
  for (let i = 0; i < count; i++) writeFileSync(join(dir, 'many', `${'n'.repeat(200)}-${i}.txt`), `${i}\n`);
};

test('a card that adds thousands of files, none under .claude, lands', async () => {
  const t = await setup();
  manyFiles(t.worktree, 5_000);
  git(['-C', t.worktree, 'add', '-A']);
  git(['-C', t.worktree, 'commit', '-q', '-m', 'many files']);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
});

test('a loop folder full of untracked files is not fast-forwarded, and the land still finishes', async () => {
  const t = await setup();
  manyFiles(t.loop, 6_000);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.ok(t.lines.includes('#3 land: loop folder — not fast-forwarded: it has uncommitted changes'),
    t.lines.join('\n'));
  assert.equal((await t.getCard()).column, 'Done');
});

test('a land finds the card\'s branch among thousands of others', async () => {
  const t = await setup();
  const head = git(['-C', t.loop, 'rev-parse', 'main']);
  const refs = Array.from({ length: 20_000 }, (_, i) => `create refs/heads/other/${'b'.repeat(60)}-${i} ${head}\n`)
    .join('');
  hermeticGit(['-C', t.loop, 'update-ref', '--stdin'], { input: refs, stdio: ['pipe', 'pipe', 'pipe'] });
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
});

test('a card whose .claude/temper.md is over 64 KiB is sent back with that reason', async () => {
  const t = await setup();
  commitFile(t.worktree, '.claude/temper.md', `# temper\n\n- Gates: true\n\n${'padding\n'.repeat(250_000)}`,
    'a long temper.md');
  const before = t.mainOf();
  const result = await t.land();
  assert.deepEqual(result, { ok: false, reason: 'the card makes .claude/temper.md bigger than 64 KiB' });
  assert.equal(t.mainOf(), before);
});

test('a card already on main is not merged twice', async () => {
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
  assert.ok(t.comments().some((c) =>
    c.endsWith(`Needs you: several branches for ${t.ticket}: ${t.branch}, fix/kan-3-other`)),
    t.comments().join('\n'));
  assert.equal(t.mainOf(), before);
});

test('a gate past its timeout fails the land, and the card goes back with the reason', async () => {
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

test('the loop\'s stop signal kills a running gate and leaves the card labelled for the next land', async () => {
  // The gate beats into a file outside its scratch clone, which the land removes.
  const t = await setup({ gates: 'i=0 && while :;do i=$((i+1));echo $i > "$HOME/beat";sleep 0.1;done' });
  const beat = join(process.env.HOME, 'beat');
  const controller = new AbortController();
  const before = t.mainOf();
  const landing = t.land({ signal: controller.signal });
  await waitFor(() => existsSync(beat) && readFileSync(beat, 'utf8').trim(), 'the gate to run');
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

test('a stop gives the land\'s gates the configured kill grace, then kills them', async () => {
  const t = await setup();
  const started = join(t.base, 'gates-started');
  const stubborn = fakeBin(join(t.base, 'bin'), 'stubborn-gates',
    `#!/bin/sh\ntrap '' TERM\ntouch '${started}'\nwhile :; do sleep 0.1; done\n`);
  const controller = new AbortController();
  const landing = t.land({ gatesCommand: [stubborn], signal: controller.signal, killGraceMs: 300 });
  await waitFor(() => existsSync(started), 'the gates to start');
  const stopped = Date.now();
  controller.abort();
  assert.deepEqual(await landing, { ok: false, reason: 'stopped', aborted: true });
  assert.ok(Date.now() - stopped < 5_000, `the land waited ${Date.now() - stopped} ms, not the 300 ms grace`);
});

test('in temper-remote mode the review record also gives commands for the user\'s own folder', async () => {
  const t = await setup({ attach: true });
  const result = await t.land({ remoteMode: true });
  assert.equal(result.ok, true, result.reason);
  const record = (await t.getCard()).description.split('## Activity')[0];
  assert.ok(record.includes(`- In the loop folder, the commits: \`git log main..${t.branch}\``), record);
  assert.ok(record.includes(`- In the loop folder, the change: \`git diff main...${t.branch}\``), record);
  assert.ok(record.includes(`after \`git fetch temper\`: the commits \`git log temper/main..temper/${t.branch}\`, the change \`git diff temper/main...temper/${t.branch}\``), record);
  const mine = join(t.base, 'mine');
  git(['-C', mine, 'fetch', '-q', 'temper']);
  assert.deepEqual(git(['-C', mine, 'log', '--format=%s', `temper/main..temper/${t.branch}`]).split('\n'),
    ['task two', 'task one']);
  assert.match(git(['-C', mine, 'diff', `temper/main...temper/${t.branch}`]), /\+two/);
});
