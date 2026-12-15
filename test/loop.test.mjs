import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync }
  from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertInside, hermeticEnv, hermeticGit, sealProcessEnv, tempRoot } from './helpers/hermetic.mjs';
import { bootBoard, makeLoopRepo } from './helpers/board-fixture.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { alive } from './helpers/alive.mjs';
import { unstamp } from './helpers/events.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { KaneoError } from '../lib/kaneo.mjs';
import { MOVE_MARKER } from '../lib/board.mjs';
import { FIX_LINE, runCycle, runLoop, UNSANDBOXED_WARNING } from '../lib/loop.mjs';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const LOOP_BIN = join(ROOT, 'bin', 'temper-loop');
// The tests that start bin/temper-loop itself: it refuses macOS, and nothing gets round that.
const MAC = process.platform === 'darwin' ? 'temper-loop refuses macOS' : false;
const TOKEN = 'tok-LOOP-SECRET-987';
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (args, opts = {}) => String(hermeticGit(args, opts) ?? '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

sealProcessEnv();

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

async function setup({ cards = [], script = {}, limits = {}, initiative = {}, land, attach = false } = {}) {
  const booted = await bootBoard(TOKEN, { prefix: 'temper-loop-' });
  ({ fake } = booted);
  const { base, home, project, board } = booted;

  const tasks = {};
  const add = ({ key, type, column = 'Ready', labels = [], title = key, description = '' }) => {
    tasks[key] = fake.state.addTask(
      { projectId: project.id, title, column, description, labels: [`type:${type}`, ...labels] });
  };
  add({ key: 'init', type: 'initiative', column: 'In Progress', ...initiative });
  for (const c of cards) add(c);
  for (const c of cards) for (const blocker of c.blockedBy ?? [])
    fake.state.addRelation(tasks[blocker].id, tasks[c.key].id, 'blocks');

  const { loop, origin } = makeLoopRepo(base, { home, project, attach });

  const claude = fakeClaude(join(base, 'fakebin'));
  const scriptFile = join(base, 'script.json');
  writeFileSync(scriptFile, JSON.stringify(script));
  const callLog = join(base, 'claude.jsonl');
  assertInside(base, loop);
  const env = hermeticEnv(base, {
    PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), DOCKER_HOST: 'unix:///nonexistent/docker.sock',
    TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: TOKEN, FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: callLog,
  });
  const landed = [];
  const opts = {
    board, projectId: project.id, loopFolder: loop, originPath: origin,
    claude, pluginDir: ROOT, env, home,
    land: land ? async (card) => { landed.push(card.ticket); await land(card, board); } : async () => {},
    limits: { stallMs: 10_000, hardMs: 30_000, fixRounds: 3, killGraceMs: 300, tickMs: 15, ...limits },
    // Linux, the supported host: the macOS refusal has tests of its own.
    pollMs: () => 5, sleep, now: Date.now, platform: 'linux',
  };
  const stateDir = join(home, '.claude', 'temper-auto', project.id);
  return {
    opts, board, project, tasks, base, home, loop, origin, landed, env, stateDir,
    events: () => (existsSync(join(stateDir, 'events.log')) ? unstamp(readFileSync(join(stateDir, 'events.log'), 'utf8')) : ''),
    calls: () => (existsSync(callLog) ? readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []),
    ticketsRun: () => (existsSync(callLog)
      ? readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).argv[1])
      : []),
    column: async (key) => (await board.getCard(tasks[key].id)).column,
    comments: (key) => fake.state.comments.filter((c) => c.taskId === tasks[key].id).map((c) => c.content),
    cardState: (ticket) => JSON.parse(readFileSync(join(stateDir, 'cards', `${ticket}.json`), 'utf8')),
  };
}

const done = [{ move: 'Done' }, { result: { input_tokens: 1, output_tokens: 1 } }];
const count = (text, needle) => text.split(needle).length - 1;

test('relays progress lines with the card prefix into events.log', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: {
      'KAN-2': [{ emit: 'Reading the card first.\nbuild: task 1/2 — add the table' },
        { emit: 'check: gates — pass (41s)' }, ...done] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const log = t.events();
  assert.match(log, /^#2 build: task 1\/2 — add the table$/m);
  assert.match(log, /^#2 check: gates — pass \(41s\)$/m);
  assert.doesNotMatch(log, /Reading the card/);
});

test('every events.log line starts with an ISO time', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { 'KAN-2': [{ emit: 'build: task 1/2 — add the table' }, ...done] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const lines = readFileSync(join(t.stateDir, 'events.log'), 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.length > 0);
  for (const line of lines) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z #?\S/);
  assert.ok(Math.abs(Date.parse(lines[0].split(' ')[0]) - Date.now()) < 60_000);
});

test('picks cards in blocks order', async () => {
  const t = await setup({
    cards: [{ key: 'b', type: 'story', blockedBy: ['a'] }, { key: 'a', type: 'story' }],
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-3', '/temper:card KAN-2']);
});

test('waits while the loop folder is dirty and does not block the card', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  writeFileSync(join(t.loop, 'notes.txt'), 'mine\n');
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.equal(count(t.events(), 'auto: waiting — main checkout has uncommitted changes\n'), 1);
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Ready');
  rmSync(join(t.loop, 'notes.txt'));
  assert.equal(await runCycle(t.opts), 'ran');
});

test('an fsmonitor command a card session wrote into the loop config never runs, and the loop waits on it',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const marker = join(t.base, 'fsmonitor-ran');
  const hook = join(t.base, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\necho ran >> ${marker}\n`);
  chmodSync(hook, 0o755);
  git(['-C', t.loop, 'config', 'core.fsmonitor', hook]);
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.equal(existsSync(marker), false);
  assert.match(t.events(), /^auto: waiting — loop folder git config has core\.fsmonitor; remove it$/m);
  assert.equal(t.calls().length, 0);
  git(['-C', t.loop, 'config', '--unset', 'core.fsmonitor']);
  assert.equal(await runCycle(t.opts), 'ran');
});

test('a hooks path in the loop config makes the loop wait', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  git(['-C', t.loop, 'config', 'core.hooksPath', join(t.base, 'hooks')]);
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.match(t.events(), /^auto: waiting — loop folder git config has core\.hookspath; remove it$/m);
});

test('waits without touching git while the loop config names a command', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  git(['-C', t.loop, 'config', 'filter.evil.smudge', 'cat']);
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.equal(count(t.events(), 'auto: waiting — loop folder git config has filter.evil.smudge; remove it\n'), 1);
  assert.equal(t.calls().length, 0);
  git(['-C', t.loop, 'config', '--unset', 'filter.evil.smudge']);
  assert.equal(await runCycle(t.opts), 'ran');
});

test('waits while the loop folder has a grafts file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  writeFileSync(join(t.loop, '.git', 'info', 'grafts'), `${git(['-C', t.loop, 'rev-parse', 'HEAD'])}\n`);
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.match(t.events(), /^auto: waiting — loop folder has a grafts file \(\.git\/info\/grafts\); remove it$/m);
  assert.equal(t.calls().length, 0);
});

test('waits while the loop folder is off the default branch', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  git(['-C', t.loop, 'checkout', '-q', '-b', 'side']);
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.match(t.events(), /^auto: waiting — main checkout is not on main$/m);
  assert.equal(t.calls().length, 0);
});

test('untracked .claude/worktrees does not count as dirty', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  mkdirSync(join(t.loop, '.claude', 'worktrees', 'x'), { recursive: true });
  writeFileSync(join(t.loop, '.claude', 'worktrees', 'x', 'f.txt'), 'x\n');
  assert.equal(await runCycle(t.opts), 'ran');
});

test('pauses on the Paused label', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': done }, initiative: { labels: ['Paused'] } });
  assert.equal(await runCycle(t.opts), 'paused');
  assert.equal(await runCycle(t.opts), 'paused');
  assert.equal(count(t.events(), 'auto: paused — Paused label on the Initiative\n'), 1);
  assert.equal(t.calls().length, 0);
});

test('lands a card labelled ready-to-land before picking the next', async () => {
  const t = await setup({
    cards: [{ key: 'r', type: 'story', column: 'Testing', labels: ['ready-to-land'] }, { key: 's', type: 'story' }],
    script: { '*': done },
    land: async (card, board) => {
      await board.unlabel(card.id, 'ready-to-land');
      await board.moveCard(card.id, 'Done');
    },
  });
  assert.equal(await runCycle(t.opts), 'landed');
  assert.deepEqual(t.landed, ['KAN-2']);
  assert.equal(t.calls().length, 0);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-3']);
});

test('the loop gives the land its configured kill grace', async () => {
  const t = await setup({ cards: [{ key: 'r', type: 'story', column: 'Testing', labels: ['ready-to-land'] }] });
  let given;
  assert.equal(await runCycle({ ...t.opts, land: async (card, extra) => { given = extra; } }), 'landed');
  assert.deepEqual(given, { killGraceMs: 300 });
});

test('a failed land counts a fix round', async () => {
  const t = await setup({
    cards: [{ key: 'r', type: 'story', column: 'Testing', labels: ['ready-to-land'] }],
    land: async (card, board) => {
      await board.unlabel(card.id, 'ready-to-land');
      await board.moveCard(card.id, 'In Progress', 'Land failed: gate red');
    },
  });
  assert.equal(await runCycle(t.opts), 'landed');
  assert.equal(t.cardState('KAN-2').fixRounds, 1);
});

test('stall limit sends the card to Blocked with Needs you', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 20_000 }] },
    limits: { stallMs: 1e9, hardMs: 1e12 },
  });
  // The clock passes the stall limit only once the session's line is in, however slow the machine is to start it.
  const now = () => Date.now() + (t.events().includes('#2 build: task 1/1 — start') ? 2e9 : 0);
  assert.equal(await runCycle({ ...t.opts, now }), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: budget exceeded — stall')
    && c.includes('Got to: #2 build: task 1/1 — start')), t.comments('s').join('\n'));
  assert.match(t.events(), /^#2 auto: blocked — budget exceeded — stall/m);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('hard limit sends the card to Blocked', async () => {
  const keepCommitting = Array.from({ length: 40 }, (_, i) => [{ commit: `step ${i}` }, { sleep: 40 }]).flat();
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ worktree: 'KAN-2-thing' }, ...keepCommitting] },
    limits: { stallMs: 400, hardMs: 900 },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: budget exceeded — hard limit')),
    t.comments('s').join('\n'));
});

test('fix lines count as progress', async () => {
  const fixing = Array.from({ length: 30 },
    (_, i) => [{ emit: `check: fixes — round 1, finding ${i}` }, { sleep: 40 }]).flat();
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [...fixing, ...done] },
    limits: { stallMs: 400 },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Done');
});

test('the card skill words its fix lines as the loop matches them', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'card', 'SKILL.md'), 'utf8');
  const examples = [...skill.matchAll(/`([a-z][\w-]*: fixes — [^`]+)`/g)].map((m) => m[1]);
  assert.ok(examples.length, 'the skill gives a fix line');
  for (const line of examples) assert.match(`#12 ${line}`, FIX_LINE);
});

test('fourth fix round sends the card to Blocked', async () => {
  const round = [{ move: 'In Review' }, { sleep: 80 }, { move: 'In Progress' }, { sleep: 80 }];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: {
      '*': [{ move: 'In Progress' }, { sleep: 80 }, ...round, ...round, ...round, ...round, { sleep: 20_000 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: budget exceeded — 4th fix round')),
    t.comments('s').join('\n'));
  assert.equal(t.cardState('KAN-2').fixRounds, 4);
});

test('fix rounds are counted from the moves themselves, so quick bounces between ticks all count', async () => {
  const round = [{ move: 'In Review' }, { move: 'In Progress' }];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: {
      '*': [{ move: 'In Progress' }, ...round, ...round, ...round, ...round,
        { result: { input_tokens: 1, output_tokens: 1 } }] },
    // No tick falls inside the session: only its moves can tell.
    limits: { tickMs: 60_000, stallMs: 240_000, hardMs: 240_000 },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-2').fixRounds, 4);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: budget exceeded — 4th fix round')),
    t.comments('s').join('\n'));
});

test('a session\'s own comment that reads like a move is not a move, so it is no fix round', async () => {
  const fake = { board: ['card-comment', { ref: 'KAN-2', markdown: 'Moved to In Progress' }] };
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ move: 'In Review' }, fake, fake, fake, fake, ...done] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.cardState('KAN-2').fixRounds, 0);
});

test('crash without result is Blocked with the exit code', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/2 — add the table' }, { exit: 3 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) =>
    c.includes('Needs you: card session exited 3. Got to: #2 build: task 1/2 — add the table')),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^#2 auto: blocked — card session exited 3$/m);
});

test('a resume leaves the card worktree, uncommitted work and lock included, to the session, and says where it resumes from', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': done } });
  const wt = join(t.loop, '.claude', 'worktrees', 'KAN-2-thing');
  git(['-C', t.loop, 'worktree', 'add', '-q', '-b', 'feat/KAN-2-thing', wt], { stdio: 'ignore' });
  git(['-C', t.loop, 'worktree', 'lock', '--reason', 'claude session', wt]);
  writeFileSync(join(wt, 'task1.txt'), 'done\n');
  git([...ID, '-C', wt, 'add', '-A']);
  git([...ID, '-C', wt, 'commit', '-q', '-m', 'task 1']);
  const sha = git(['-C', wt, 'rev-parse', '--short', 'HEAD']);
  writeFileSync(join(wt, 'half.txt'), 'half\n');
  assert.equal(await runCycle(t.opts), 'ran');
  // The session discards it itself (skills/card): the runner never cleans a folder cards write.
  assert.equal(readFileSync(join(wt, 'half.txt'), 'utf8'), 'half\n');
  assert.match(git(['-C', t.loop, 'worktree', 'list']), /KAN-2-thing.*locked/);
  assert.equal(git(['-C', t.loop, 'rev-parse', '--short', 'feat/KAN-2-thing']), sha);
  assert.match(t.events(), new RegExp(`^#2 auto: resume — resuming from branch feat/KAN-2-thing at ${sha}$`, 'm'));
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2 resume']);
});

test('a resume never touches .git/worktrees, so a symlink planted there is never followed', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': done } });
  const wt = join(t.loop, '.claude', 'worktrees', 'KAN-2-thing');
  git(['-C', t.loop, 'worktree', 'add', '-q', '-b', 'feat/KAN-2-thing', wt], { stdio: 'ignore' });
  const victim = join(t.base, 'victim');
  mkdirSync(victim);
  writeFileSync(join(victim, 'keep.txt'), 'mine\n');
  symlinkSync(victim, join(t.loop, '.git', 'worktrees', 'evil'));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(readFileSync(join(victim, 'keep.txt'), 'utf8'), 'mine\n');
  assert.ok(lstatSync(join(t.loop, '.git', 'worktrees', 'evil')).isSymbolicLink());
  assert.match(t.events(), /^#2 auto: resume — resuming from branch feat\/KAN-2-thing at [0-9a-f]+$/m);
});

test('a .claude/worktrees that is a symlink makes the loop wait, and nothing behind it is deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': done } });
  git(['-C', t.loop, 'branch', 'feat/KAN-2-thing']);
  const elsewhere = join(t.base, 'elsewhere');
  mkdirSync(join(elsewhere, 'KAN-2-thing'), { recursive: true });
  writeFileSync(join(elsewhere, 'KAN-2-thing', 'keep.txt'), 'mine\n');
  mkdirSync(join(t.loop, '.claude'), { recursive: true });
  rmSync(join(t.loop, '.claude', 'worktrees'), { recursive: true, force: true });
  symlinkSync(elsewhere, join(t.loop, '.claude', 'worktrees'));
  assert.equal(await runCycle(t.opts), 'waiting');
  assert.match(t.events(),
    /^auto: waiting — loop folder has \.claude\/worktrees as a symlink, not a folder; remove it$/m);
  assert.equal(readFileSync(join(elsewhere, 'KAN-2-thing', 'keep.txt'), 'utf8'), 'mine\n');
  assert.ok(lstatSync(join(t.loop, '.claude', 'worktrees')).isSymbolicLink());
  assert.deepEqual(t.ticketsRun(), []);
});

test('a resume runs no git in the card worktree, whose commondir the card could have pointed anywhere', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': done } });
  const wt = join(t.loop, '.claude', 'worktrees', 'KAN-2-thing');
  git(['-C', t.loop, 'worktree', 'add', '-q', '-b', 'feat/KAN-2-thing', wt], { stdio: 'ignore' });
  const tracked = git(['-C', wt, 'ls-files']).split('\n')[0];
  writeFileSync(join(wt, tracked), 'half-edited\n');
  // A copy of the repo whose config and attributes run a program on checkout, even with hooks and
  // fsmonitor turned off.
  const planted = join(t.base, 'planted.git');
  const marker = join(t.base, 'planted-ran');
  git(['clone', '-q', '--bare', t.loop, planted], { stdio: 'ignore' });
  git(['--git-dir', planted, 'config', 'filter.evil.smudge', `touch ${marker}; cat`]);
  git(['--git-dir', planted, 'config', 'core.fsmonitor', `touch ${marker}; false`]);
  mkdirSync(join(planted, 'info'), { recursive: true });
  writeFileSync(join(planted, 'info', 'attributes'), '* filter=evil\n');
  const admin = git(['-C', wt, 'rev-parse', '--absolute-git-dir']);
  writeFileSync(join(admin, 'commondir'), `${planted}\n`);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(existsSync(marker), false, 'the planted config ran');
  assert.equal(readFileSync(join(wt, tracked), 'utf8'), 'half-edited\n', 'the runner left the worktree alone');
  assert.match(t.events(), /^#2 auto: resume — resuming from branch feat\/KAN-2-thing at [0-9a-f]+$/m);
});

test('a resume leaves a stale locked worktree entry for the session to prune', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': done } });
  const wt = join(t.loop, '.claude', 'worktrees', 'kan-2-thing');
  git(['-C', t.loop, 'worktree', 'add', '-q', '-b', 'feat/kan-2-thing', wt]);
  git(['-C', t.loop, 'worktree', 'lock', '--reason', 'claude session', wt]);
  rmSync(wt, { recursive: true, force: true });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(git(['-C', t.loop, 'worktree', 'list']), /kan-2-thing/);
  assert.match(t.events(), /^#2 auto: resume — resuming from branch feat\/kan-2-thing at [0-9a-f]+$/m);
});

test('resume from a kept branch when the worktree is gone', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': done } });
  git(['-C', t.loop, 'branch', 'feat/KAN-2-thing']);
  git(['-C', t.loop, 'branch', 'feat/KAN-22-other']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^#2 auto: resume — resuming from branch feat\/KAN-2-thing at [0-9a-f]+$/m);
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2 resume']);
});

test('a session\'s subagents count: tokens from every model in modelUsage, and the cost, on the card and in its budget',
  async () => {
  const resultEvent = {
    total_cost_usd: 1.25,
    usage: { input_tokens: 10, output_tokens: 5 },
    modelUsage: {
      'claude-opus-5-5': {
        inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 1 },
      'claude-sonnet-5-5': {
        inputTokens: 1000, outputTokens: 200, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.25 },
    },
  };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) =>
    /^🔧 temper: Duration \d+ min, tokens in 1010 \/ out 205, cost \$1\.25$/.test(c)),
    t.comments('s').join('\n'));
  const state = t.cardState('KAN-2');
  assert.deepEqual(state.tokens, { input: 1010, output: 205 });
  assert.equal(state.costUsd, 1.25);
});

test('records duration and tokens on the card', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ move: 'Done' }, { result: { input_tokens: 1200, output_tokens: 340 } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) =>
    /^🔧 temper: Duration \d+ min, tokens in 1200 \/ out 340, cost \$0\.00$/.test(c)),
    t.comments('s').join('\n'));
  const state = t.cardState('KAN-2');
  assert.deepEqual(state.tokens, { input: 1200, output: 340 });
  assert.equal(state.fixRounds, 0);
  assert.equal(typeof state.startedAt, 'string');
  assert.ok(state.elapsedMs > 0);
});

test('an epic in Testing holds up only cards it blocks', async () => {
  const t = await setup({
    cards: [
      { key: 'epic', type: 'epic', column: 'Testing' },
      { key: 'held', type: 'story', blockedBy: ['epic'] },
      { key: 'free', type: 'story' },
    ],
    script: { '*': done },
  });
  for (let i = 0; i < 3; i++) assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-4', '/temper:card KAN-2', '/temper:card KAN-3']);
});

test('wrap-up runs once every epic is Done and leaves gaps in Backlog', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Done' }, { key: 's', type: 'story', column: 'Done' }],
    script: {
      'KAN-1': [
        { board: ['card-create', { type: 'improvement', title: 'Gap: rate limiting', column: 'Backlog' }] },
        { label: 'wrapped' },
        { result: { input_tokens: 1, output_tokens: 1 } },
      ],
    },
  });
  assert.equal(await runCycle(t.opts), 'finished');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-1']);
  assert.equal(await t.column('init'), 'Done');
  const gap = (await t.board.listCards()).find((c) => c.title === 'Gap: rate limiting');
  assert.equal(gap.column, 'Backlog');
});

test('a hand-written comment on a Done card becomes one Backlog follow-up', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' },
      { key: 's', type: 'story', column: 'Done', title: 'Health endpoint' }],
  });
  fake.state.comments.push({ id: 'm_ours', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Done` });
  assert.equal(await runCycle(t.opts), 'idle');
  fake.state.comments.push({ id: 'm_hand', taskId: t.tasks.s.id, content: 'Please also handle a HEAD request' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  const cards = await t.board.listCards();
  const followUps = cards.filter((c) => c.number > 3);
  assert.equal(followUps.length, 1);
  assert.equal(followUps[0].column, 'Backlog');
  assert.match(followUps[0].description, /Please also handle a HEAD request/);
  assert.ok(followUps[0].blockedBy.includes(t.tasks.s.id), 'follow-up is linked to the original');
  const state = JSON.parse(readFileSync(join(t.stateDir, 'state.json'), 'utf8'));
  assert.deepEqual(state.handledComments, ['m_hand']);
});

test('a comment left after Moved to Done, before the loop looked, is still a follow-up', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' }, { key: 's', type: 'story', column: 'Done' }] });
  fake.state.comments.push({ id: 'm_ours', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Done` });
  fake.state.comments.push({ id: 'm_hand', taskId: t.tasks.s.id, content: 'One more thing' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal((await t.board.listCards()).filter((c) => c.number > 3).length, 1);
});

test('comments are ordered by createdAt, not by list order', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' }, { key: 's', type: 'story', column: 'Done' }] });
  fake.state.comments.push(
    { id: 'm_hand', taskId: t.tasks.s.id, content: 'After it merged', createdAt: '2026-12-14T10:05:00.000Z' });
  fake.state.comments.push(
    { id: 'm_done', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Done`,
      createdAt: '2026-12-14T10:00:00.000Z' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal((await t.board.listCards()).filter((c) => c.number > 3).length, 1);
});

test('a pre-Done answer to a Blocked note is not a follow-up', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' }, { key: 's', type: 'story', column: 'Done' }] });
  fake.state.comments.push(
    { id: 'm_note', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Blocked\n\nNeeds you: which port?` });
  fake.state.comments.push({ id: 'm_answer', taskId: t.tasks.s.id, content: 'Use 8080' });
  fake.state.comments.push({ id: 'm_done', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Done` });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal((await t.board.listCards()).filter((c) => c.number > 3).length, 0);
});

test('only Done cards new since the last scan, plus one known one, are read for comments', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' },
      ...['a', 'b', 'c', 'd'].map((key) => ({ key, type: 'story', column: 'Done' }))],
  });
  const reads = () => fake.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/api/comment/')).length;
  await runCycle(t.opts);
  assert.equal(reads(), 4);
  await runCycle(t.opts);
  assert.equal(reads(), 5);
});

test('card session gets the gh shim first on PATH and TEMPER_ORIGIN', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [call] = t.calls();
  const wrappers = join(t.stateDir, 'bin');
  assert.equal(call.env.PATH, `${wrappers}:${t.env.PATH}`);
  for (const [name, script] of [['gh', join(ROOT, 'shims', 'gh')], ['temper-board', join(ROOT, 'bin', 'temper-board')],
    ['temper-gates', join(ROOT, 'bin', 'temper-gates')], ['temper-review-plan', join(ROOT, 'bin', 'temper-review-plan')]]) {
    assert.equal(readFileSync(join(wrappers, name), 'utf8'),
      `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  }
  assert.ok(statSync(join(wrappers, 'temper-review-plan')).mode & 0o111, 'temper-review-plan is executable');
  assert.match(execFileSync(join(wrappers, 'temper-review-plan'), ['--help'], { encoding: 'utf8' }), /usage: temper-review-plan/);
  const settingsPath = join(t.stateDir, 'cards', 'KAN-2.settings.json');
  assert.equal(call.env.CLAUDE_ENV_FILE, join(t.stateDir, 'cards', 'KAN-2.settings.env.sh'));
  assert.equal(call.env.HOME, t.env.HOME);
  const envFile = readFileSync(call.env.CLAUDE_ENV_FILE, 'utf8');
  assert.doesNotMatch(envFile, /HOME/);
  assert.match(envFile, /^export COMPOSE_PROJECT_NAME="temper-kan-2-card"$/m);
  assert.doesNotMatch(envFile, /tok-/);
  assert.match(envFile, /^unset TEMPER_KANEO_TOKEN$/m);
  assert.equal(call.env.TEMPER_ORIGIN, t.origin);
  assert.equal(call.env.TEMPER_KANEO_URL, fake.url);
  assert.equal(call.env.TEMPER_KANEO_PROJECT, t.project.id);
  assert.equal(call.env.TEMPER_CARD, 'KAN-2');
  assert.equal(realpathSync(call.cwd), t.loop);
  assert.deepEqual(call.argv, ['-p', '/temper:card KAN-2', '--settings', settingsPath, '--setting-sources', 'user',
    '--strict-mcp-config', '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose',
    '--plugin-dir', ROOT]);
  assert.equal(call.env.TEMPER_REMOTE_MODE, undefined);
  assert.ok(existsSync(settingsPath), 'settings regenerated before the spawn');
});

test('the token never appears in events.log, the settings file or the fake board\'s request bodies', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: `build: task 1/1 — echoed ${TOKEN} by mistake` }, { move: 'In Progress' }, { exit: 2 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const log = t.events();
  assert.match(log, /echoed \*\*\* by mistake/);
  assert.ok(!log.includes(TOKEN));
  assert.ok(!readFileSync(join(t.stateDir, 'cards', 'KAN-2.settings.json'), 'utf8').includes(TOKEN));
  for (const r of fake.requests) assert.ok(!JSON.stringify(r.body ?? '').includes(TOKEN), `${r.method} ${r.path}`);
  assert.ok(t.comments('s').some((c) => c.includes('Got to: #2 build: task 1/1 — echoed *** by mistake')));
});

test('passes the token to the card session only through its environment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [call] = t.calls();
  assert.equal(call.env.TEMPER_KANEO_TOKEN, TOKEN);
  const { PATH, TEMPER_ORIGIN, TEMPER_KANEO_PROJECT, TEMPER_CARD, ...rest } = call.env;
  for (const [k, v] of Object.entries(t.env)) if (k !== 'PATH') assert.equal(rest[k], v, k);
  assert.ok(!call.argv.join(' ').includes(TOKEN));
});

test('heartbeat replaces the Initiative line in place, at most every 5 min', async () => {
  const t = await setup({
    initiative: { description: 'Ask: build it\nHeartbeat: 2026-01-01T00:00:00.000Z — idle\nScope: all' },
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' }] });
  let clock = Date.parse('2026-12-14T10:00:00.000Z');
  t.opts.now = () => clock;
  const description = async () => (await t.board.getCard(t.tasks.init.id)).description;
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await description(), 'Ask: build it\nHeartbeat: 2026-12-14T10:00:00.000Z — idle\nScope: all');
  clock += 60_000;
  await runCycle(t.opts);
  assert.match(await description(), /Heartbeat: 2026-12-14T10:00:00.000Z/);
  clock += 5 * 60_000;
  await runCycle(t.opts);
  assert.equal(await description(), 'Ask: build it\nHeartbeat: 2026-12-14T10:06:00.000Z — idle\nScope: all');
});

test('no heartbeat is written while the wrap-up session runs, so its description stays', async () => {
  const t = await setup({ initiative: { description: 'Ask: build it' } });
  const wrapUp = 'Ask: build it\n\n## Wrap-up\n\nAll built.';
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({ '*': [
    { sleep: 300 },
    { board: ['card-update', { ref: 'KAN-1', description: wrapUp }] },
    { sleep: 300 },
    { label: 'wrapped' }, { result: { input_tokens: 1, output_tokens: 1 } },
  ] }));
  // Every tick is past the heartbeat interval.
  let clock = Date.parse('2026-12-14T10:00:00.000Z');
  const puts = () => fake.requests.filter((r) => r.method === 'PUT'
    && r.path.endsWith(`/task/description/${t.tasks.init.id}`)).length;
  assert.equal(await runCycle({
    ...t.opts, now: () => (clock += 6 * 60_000),
    limits: { ...t.opts.limits, stallMs: 1e12, hardMs: 1e12, tickMs: 50 } }),
    'finished');
  assert.equal(puts(), 2, 'the heartbeat before the session, and the wrap-up');
  assert.equal((await t.board.getCard(t.tasks.init.id)).description, wrapUp);
});

test('a session that ends without reaching an end state sends its card to Blocked', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/2 — add the table' }, { result: { input_tokens: 1, output_tokens: 1 } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) =>
    c.includes('Needs you: card session ended at Ready. Got to: #2 build: task 1/2 — add the table')),
    t.comments('s').join('\n'));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 1);
});

test('a card left In Review without ready-to-land is Blocked, not left idle for ever', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ move: 'In Review' }, { result: { input_tokens: 1, output_tokens: 1 } }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: card session ended at In Review')));
});

test('an error result is treated like a crash', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ move: 'In Progress' }, { errorResult: { input_tokens: 5, output_tokens: 6 } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: card session exited 0 with an error result')),
    t.comments('s').join('\n'));
});

test('the hard limit is checked after the session exits too', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress' }],
    script: { '*': [{ result: { input_tokens: 1, output_tokens: 1 } }] },
    limits: { hardMs: 60_000, tickMs: 60_000 },
  });
  t.opts.sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());
  mkdirSync(join(t.stateDir, 'cards'), { recursive: true });
  writeFileSync(join(t.stateDir, 'cards', 'KAN-2.json'),
    JSON.stringify({ fixRounds: 0, startedAt: 'x', elapsedMs: 61_000, tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: budget exceeded — hard limit 1 min')),
    t.comments('s').join('\n'));
});

test('runLoop sleeps the poll interval only after a cycle with nothing to do', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { 'KAN-2': done, 'KAN-1': [{ label: 'wrapped' }, { result: { input_tokens: 1, output_tokens: 1 } }] },
  });
  const controller = new AbortController();
  const slept = [];
  const polls = () => slept.filter((s) => s.ms === 7777).length;
  await runLoop({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: (ms) => {
    slept.push({ ms, log: t.events() });
    if (polls() === 2) controller.abort();
    return sleep(ms === 7777 ? 0 : ms);
  } });
  assert.equal(polls(), 2, 'only the two idle cycles end in a poll sleep');
  const first = slept.find((s) => s.ms === 7777);
  assert.equal(count(first.log, 'auto: finished — every epic is Done, wrap-up on the Initiative\n'), 1,
    'the card run, its land and the wrap-up went by with no poll sleep');
  assert.equal(count(first.log, 'auto: idle — nothing Ready\n'), 1, 'the first poll sleep follows the first idle');
  assert.equal(await t.column('init'), 'Done');
  assert.equal(count(t.events(), 'auto: finished — every epic is Done, wrap-up on the Initiative\n'), 1);
  assert.equal(count(t.events(), 'auto: idle — nothing Ready\n'), 1, 'repeated idles are logged once');
});

test('a card Blocked without a session (two branches) is followed by the next card at once, not a hot loop',
  async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }],
    script: { '*': done },
  });
  git(['-C', t.loop, 'branch', 'feat/kan-2-thing']);
  git(['-C', t.loop, 'branch', 'fix/kan-2-other']);
  const controller = new AbortController();
  let atFirstSleep = null;
  await runLoop({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: (ms) => {
    if (ms !== 7777) return sleep(ms);
    atFirstSleep ??= { log: t.events(), sessions: t.ticketsRun() };
    controller.abort();
    return sleep(0);
  } });
  assert.equal(await t.column('a'), 'Blocked');
  assert.equal(atFirstSleep.sessions.length, 1, 'the second card got its session before the first sleep');
  assert.match(atFirstSleep.sessions[0], /^\/temper:card KAN-3/);
  const cycles = count(atFirstSleep.log, 'auto: blocked') + atFirstSleep.sessions.length
    + count(atFirstSleep.log, 'auto: idle');
  assert.ok(cycles <= 4, `${cycles} cycles before the first sleep`);
});

test('a Kaneo outage backs off from 65 s to a 10 min cap, retries past five failures, and says so once', async () => {
  const t = await setup({ initiative: { column: 'Done' } });
  const controller = new AbortController();
  let failures = 8;
  const board = { ...t.board, listCards: async () => {
    if (failures-- > 0)
      throw new KaneoError({ status: 0, code: 'NETWORK', message: 'Kaneo request failed: ECONNREFUSED' });
    return t.board.listCards();
  } };
  const slept = [];
  await runLoop({
    ...t.opts, board, signal: controller.signal, pollMs: () => 1,
    sleep: async (ms) => { slept.push(ms); if (ms === 1) controller.abort(); } });
  assert.deepEqual(slept, [65_000, 130_000, 260_000, 520_000, 600_000, 600_000, 600_000, 600_000, 1]);
  const log = t.events();
  assert.equal(count(log, 'auto: waiting — Kaneo unreachable (Kaneo request failed: ECONNREFUSED)\n'), 1);
  assert.equal(count(log, 'auto: resumed\n'), 1);
});

test('on macOS the loop refuses to start, with no way round it; on Linux it warns once that cards run unsandboxed',
  async () => {
  const t = await setup({ initiative: { column: 'Done' } });
  for (const extra of [{}, { macos: true }]) {
    await assert.rejects(runLoop({ ...t.opts, ...extra, platform: 'darwin', sleep: async () => {} }),
      { name: 'MacosRefused', message: PLATFORM_REFUSAL });
  }
  assert.deepEqual(t.calls(), []);
  assert.equal(t.events(), '');
  const controller = new AbortController();
  await runLoop({
    ...t.opts, signal: controller.signal, pollMs: () => 1, sleep: async () => controller.abort(), platform: 'linux' });
  assert.equal(count(t.events(), `${UNSANDBOXED_WARNING}\n`), 1);
  assert.equal(count(t.events(), 'auto: idle — nothing Ready\n'), 1, 'linux runs');
});

test('temper-loop refuses macOS and exits non-zero',
  { skip: process.platform === 'darwin' ? false : 'runs only on macOS' }, async () => {
  const t = await setup({ initiative: { column: 'Done' } });
  const { code, stderr } = await startLoop(t).exited;
  assert.equal(code, 1);
  assert.equal(stderr, `temper-loop: ${PLATFORM_REFUSAL}\n`);
  assert.equal(count(t.events(), `auto: stopped — ${PLATFORM_REFUSAL}\n`), 1);
  assert.deepEqual(t.calls(), []);
});

test('temper-loop on Linux warns once on stderr and in the event log that cards run unsandboxed',
  { skip: MAC }, async () => {
  const t = await setup({ initiative: { column: 'Done' } });
  const { child, exited } = startLoop(t);
  await waitFor(() => t.events().includes('auto: idle'), 'auto: idle');
  child.kill('SIGTERM');
  const { code, stderr } = await exited;
  assert.equal(code, 0, stderr);
  assert.equal(stderr, `temper-loop: ${UNSANDBOXED_WARNING.replace(/^auto: /, '')}\n`);
  assert.equal(count(t.events(), `${UNSANDBOXED_WARNING}\n`), 1);
});

test('a rejected token stops runLoop', async () => {
  const t = await setup();
  const board = { ...t.board, listCards: async () => {
    throw new KaneoError({ status: 401, code: 'UNAUTHORIZED', message: 'Kaneo rejected the token (401)' }); } };
  await assert.rejects(runLoop({ ...t.opts, board, sleep: async () => {} }), /Kaneo rejected the token/);
});

test('an epic in Testing gets three real whole-flow failures before Blocked', async () => {
  const fail = (bug) => [
    { board: ['card-create', { type: 'bug', title: `bug ${bug}`, column: 'Ready' }] },
    { board: ['card-link', { source: `#${bug}`, target: '#2', type: 'blocks' }] },
    { move: 'In Progress' },
    { result: { input_tokens: 1, output_tokens: 1 } },
  ];
  // The move back to Testing lingers past two ticks; the failing move to In Progress is the session's last act.
  const rerun = (bug) => [{ move: 'Testing' }, { sleep: 700 }, ...fail(bug)];
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }],
    script: { 'KAN-2#1': fail(3), 'KAN-2#2': rerun(4), 'KAN-2#3': rerun(5), 'KAN-2#4': rerun(6), '*': done },
    limits: { tickMs: 300 },
  });
  for (let i = 0; i < 6; i++) assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'In Progress', 'three failures leave the epic waiting on its bug');
  assert.equal(t.cardState('KAN-2').fixRounds, 3);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(t.comments('epic').some((c) => c.includes('Needs you: budget exceeded — 4th fix round')));
});

test('an attached repo with its own remote starts building without waiting on its checkout', async () => {
  const t = await setup({ attach: true, cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.doesNotMatch(t.events(), /auto: waiting/);
});

test('temper-loop stops with a message when Kaneo rejects the token', { skip: MAC }, async () => {
  const t = await setup();
  const { child, exited } = startLoop({ ...t, env: { ...t.env, TEMPER_KANEO_TOKEN: 'wrong-token' } });
  const { code, stderr } = await exited;
  assert.equal(code, 1);
  assert.match(stderr, /^temper-loop: Kaneo rejected the token$/m);
  assert.match(t.events(), /^auto: stopped — Kaneo rejected the token$/m);
  assert.ok(child.pid);
});

function startLoop(t, extra = [], envOver = {}) {
  const root = tempRoot(t.loop);
  assertInside(root, t.loop);
  const child = spawn(process.execPath, [LOOP_BIN, '--project', t.project.id, '--loop-folder', t.loop,
    '--origin', t.origin, '--plugin-dir', ROOT, ...extra], {
    cwd: root, env: hermeticEnv(root, { ...t.env, PATH: `${dirname(t.opts.claude)}:${t.env.PATH}`, ...envOver }),
    stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve({ code, stderr })));
  return { child, exited };
}

test('temper-loop keeps running once the Initiative is Done, says it is idle once, and stops on SIGTERM',
  { skip: MAC }, async () => {
  const t = await setup({ initiative: { column: 'Done' } });
  const { child, exited } = startLoop(t);
  await waitFor(() => t.events().includes('auto: idle'), 'auto: idle');
  await sleep(300);
  assert.equal(child.exitCode, null, 'still running');
  assert.equal(count(t.events(), 'auto: idle — nothing Ready\n'), 1);
  child.kill('SIGTERM');
  const { code, stderr } = await exited;
  assert.equal(code, 0, stderr);
  assert.equal(existsSync(join(t.stateDir, 'loop.pid')), false);
});

test('temper-loop refuses to start without an executable claude', { skip: MAC }, async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  for (const extra of [['--claude', join(t.base, 'no-such-claude')], ['--claude', 'claude']]) {
    const { exited } = startLoop(t, extra);
    const { code, stderr } = await exited;
    assert.equal(code, 1);
    assert.match(stderr, /claude not found/);
  }
  const { exited } = startLoop(t, [], { PATH: '/usr/bin:/bin' });
  assert.equal((await exited).code, 1);
  assert.equal(count(t.events(), 'auto: stopped — claude not found\n'), 3);
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Ready');
});

test('temper-loop runs the claude it is given by --claude', { skip: MAC }, async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const { child, exited } = startLoop(t, ['--claude', t.opts.claude], { PATH: t.env.PATH });
  await waitFor(async () => (await t.column('s')) === 'Done', 'the card Done');
  child.kill('SIGTERM');
  await exited;
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2']);
});

test('temper-loop writes loop.pid and on SIGTERM kills its card session and removes it', { skip: MAC }, async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [{ emit: 'build: task 1/1 — go' }, { sleep: 30_000 }] } });
  const { child, exited } = startLoop(t);
  await waitFor(() => t.calls().length, 'the card session');
  assert.equal(t.calls().length, 1);
  assert.equal(readFileSync(join(t.stateDir, 'loop.pid'), 'utf8').trim(), String(child.pid));
  child.kill('SIGTERM');
  const { code, stderr } = await exited;
  assert.equal(code, 0, stderr);
  assert.equal(existsSync(join(t.stateDir, 'loop.pid')), false);
  assert.equal(alive(t.calls()[0].pid), false);
  assert.match(t.events(), /^auto: stopped — SIGTERM$/m);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('a second temper-loop refuses to start while one runs, and leaves its card session and loop.pid alone',
  { skip: MAC }, async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [{ emit: 'build: task 1/1 — go' }, { sleep: 30_000 }] } });
  const pidFile = join(t.stateDir, 'loop.pid');
  const first = startLoop(t);
  await waitFor(() => t.calls().length, 'the card session');
  const second = await startLoop(t).exited;
  assert.equal(second.code, 1);
  assert.match(second.stderr,
    new RegExp(`^temper-loop: a loop is already running for this project \\(pid ${first.child.pid}\\)$`, 'm'));
  assert.equal(alive(t.calls()[0].pid), true, 'the second loop stopped the first one\'s card session');
  assert.equal(readFileSync(pidFile, 'utf8').trim(), String(first.child.pid));
  assert.equal(t.calls().length, 1);
  first.child.kill('SIGTERM');
  assert.equal((await first.exited).code, 0);
  assert.equal(existsSync(pidFile), false);
});

test('a loop.pid naming a dead loop, or a process that is no loop, does not stop a new one',
  { skip: MAC }, async () => {
  const t = await setup({ initiative: { column: 'Done' } });
  const pidFile = join(t.stateDir, 'loop.pid');
  mkdirSync(t.stateDir, { recursive: true });
  const gone = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await new Promise((r) => gone.on('exit', r));
  const other = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    for (const pid of [gone.pid, other.pid]) {
      writeFileSync(pidFile, `${pid}\n`);
      const { child, exited } = startLoop(t);
      await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, 'utf8').trim() === String(child.pid),
        'the new loop to take loop.pid');
      child.kill('SIGTERM');
      assert.equal((await exited).code, 0);
    }
  } finally {
    other.kill('SIGKILL');
  }
});

test('a Ready card whose ticket already has a branch is resumed, not started over', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  git(['-C', t.loop, 'branch', 'feat/kan-2-thing']);
  git(['-C', t.loop, 'branch', 'feat/kan-22-other']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2 resume']);
  assert.match(t.events(), /^#2 auto: resume — resuming from branch feat\/kan-2-thing at [0-9a-f]+$/m);
});

test('a card answered from Blocked back to Ready resumes from its worktree', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': done } });
  const wt = join(t.loop, '.claude', 'worktrees', 'kan-2-thing');
  git(['-C', t.loop, 'worktree', 'add', '-q', '-b', 'feat/kan-2-thing', wt], { stdio: 'ignore' });
  writeFileSync(join(wt, 'half.txt'), 'half\n');
  assert.equal(await runCycle(t.opts), 'idle');
  await t.board.moveCard(t.tasks.s.id, 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2 resume']);
  assert.equal(existsSync(join(wt, 'half.txt')), true);
});

test('a ticket with two branches is Blocked, and no session starts', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  git(['-C', t.loop, 'branch', 'feat/kan-2-thing']);
  git(['-C', t.loop, 'branch', 'fix/kan-2-other']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) =>
    c.endsWith('Needs you: several branches for KAN-2: feat/kan-2-thing, fix/kan-2-other')),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^#2 auto: blocked — several branches for KAN-2: feat\/kan-2-thing, fix\/kan-2-other$/m);
});

test('a card a hard stop left In Review is resumed from In Progress, with no fix round', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': done } });
  const wt = join(t.loop, '.claude', 'worktrees', 'kan-2-thing');
  git(['-C', t.loop, 'worktree', 'add', '-q', '-b', 'feat/kan-2-thing', wt], { stdio: 'ignore' });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2 resume']);
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)
    && c.includes('stopped at In Review')), t.comments('s').join('\n'));
  assert.equal(t.cardState('KAN-2').fixRounds, 0);
  assert.equal(await t.column('s'), 'Done');
});

test('a SIGTERM while a card is In Review leaves it for the next loop to resume', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: {
      'KAN-2#1': [{ worktree: 'kan-2-thing' }, { move: 'In Review' }, { emit: 'check: gates — running' },
        { sleep: 30_000 }],
      'KAN-2#2': done },
  });
  const controller = new AbortController();
  const first = runCycle({ ...t.opts, signal: controller.signal });
  await waitFor(async () => (await t.column('s')) === 'In Review', 'the card In Review');
  controller.abort();
  await first;
  assert.equal(await t.column('s'), 'In Review');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2', '/temper:card KAN-2 resume']);
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.cardState('KAN-2').fixRounds, 0);
});

test('a stop gives the card session its kill grace to finish before SIGKILL', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'),
    JSON.stringify({ '*': [{ onTerm: { file: cleaned, ms: 300 } }, { sleep: 30_000 }] }));
  const controller = new AbortController();
  // The loop's own sleep, which the stop signal cuts short.
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  await sleep(200);
  controller.abort();
  await running;
  assert.equal(existsSync(cleaned), true, 'the session was killed before its SIGTERM handler finished');
  assert.equal(alive(t.calls()[0].pid), false);
});

test('after the Initiative is Done, follow-ups and Ready cards still run, and idle is said once', async () => {
  const t = await setup({
    initiative: { column: 'Done' },
    cards: [{ key: 'epic', type: 'epic', column: 'Done' }, { key: 's', type: 'story', column: 'Done' }],
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'auto: idle — nothing Ready\n'), 1);
  fake.state.comments.push({ id: 'm_hand', taskId: t.tasks.s.id, content: 'One more thing' });
  assert.equal(await runCycle(t.opts), 'idle');
  const followUp = (await t.board.listCards()).find((c) => c.title.startsWith('Follow-up to KAN-3'));
  assert.equal(followUp.column, 'Backlog');
  await t.board.moveCard(followUp.id, 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), [`/temper:card KAN-${followUp.number}`]);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'auto: idle — nothing Ready\n'), 2, 'a new idle spell is said again');
});

test('the active Initiative is the newest one not Done: it is paused and wrapped up, not the old one', async () => {
  const t = await setup({
    initiative: { column: 'Done', labels: ['wrapped'] },
    cards: [{ key: 'init2', type: 'initiative', column: 'In Progress', labels: ['Paused'] },
      { key: 's', type: 'story' }],
    script: { 'KAN-2': [{ label: 'wrapped' }, { result: { input_tokens: 1, output_tokens: 1 } }], '*': done },
  });
  assert.equal(await runCycle(t.opts), 'paused');
  await t.board.unlabel(t.tasks.init2.id, 'Paused');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'finished');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-3', '/temper:card KAN-2']);
  assert.equal(await t.column('init2'), 'Done');
});

test('a Paused Initiative that is no longer the active one holds up nothing', async () => {
  const t = await setup({
    initiative: { labels: ['Paused'] },
    cards: [{ key: 'init2', type: 'initiative', column: 'In Progress' }, { key: 's', type: 'story' }],
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-3']);
});

test('an epic whose children are all Done is rolled up to Testing by the loop and built', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 'spike', type: 'spike', column: 'Done' },
      { key: 'spike2', type: 'spike', column: 'Done' }],
    script: { '*': done },
  });
  fake.state.addRelation(t.tasks.epic.id, t.tasks.spike.id, 'subtask');
  fake.state.addRelation(t.tasks.epic.id, t.tasks.spike2.id, 'subtask');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('epic').some((c) => c.startsWith(`${MOVE_MARKER} Moved to Testing`)),
    t.comments('epic').join('\n'));
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-2']);
});

test('an epic with one child goes to Done when it is Done, with no session', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 'spike', type: 'spike', column: 'Done' }],
    script: { '*': [{ label: 'wrapped' }, { result: { input_tokens: 1, output_tokens: 1 } }] },
  });
  fake.state.addRelation(t.tasks.epic.id, t.tasks.spike.id, 'subtask');
  const first = await runCycle(t.opts);
  assert.equal(await t.column('epic'), 'Done');
  assert.ok(!t.ticketsRun().includes(`/temper:card KAN-${t.tasks.epic.number}`), t.ticketsRun().join('\n'));
  assert.ok(t.comments('epic').some((c) => c.includes('one child, so no whole-flow cycle')), t.comments('epic').join('\n'));
  if (first !== 'finished') await runCycle(t.opts);
  assert.ok(t.ticketsRun().includes(`/temper:card KAN-${t.tasks.init?.number ?? 1}`), t.ticketsRun().join('\n'));
});

test('an epic goes In Progress when its first child starts, and stays unbuilt until its children are Done',
  async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 'a', type: 'story' }, { key: 'b', type: 'story' }],
    script: { '*': done },
  });
  fake.state.addRelation(t.tasks.epic.id, t.tasks.a.id, 'subtask');
  fake.state.addRelation(t.tasks.epic.id, t.tasks.b.id, 'subtask');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'In Progress');
  assert.ok(t.comments('epic').some((c) => c.includes('Rolled up: #3 has started')), t.comments('epic').join('\n'));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-3', '/temper:card KAN-4']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('epic').some((c) => c.startsWith(`${MOVE_MARKER} Moved to Testing`)),
    t.comments('epic').join('\n'));
  assert.deepEqual(t.ticketsRun().at(-1), '/temper:card KAN-2');
});

test('an epic whose child the user started by hand is rolled up to In Progress by the loop', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Backlog' }, { key: 'a', type: 'story', column: 'Blocked' },
      { key: 'b', type: 'story', column: 'Backlog' }] });
  fake.state.addRelation(t.tasks.epic.id, t.tasks.a.id, 'subtask');
  fake.state.addRelation(t.tasks.epic.id, t.tasks.b.id, 'subtask');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('epic'), 'In Progress');
});

test('moving a Blocked card out of Blocked, to any column, resets its budget, an epic\'s included', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Blocked' }, { key: 's', type: 'story', column: 'Done' },
      { key: 's2', type: 'story', column: 'Done' }],
    script: { '*': done },
  });
  fake.state.addRelation(t.tasks.epic.id, t.tasks.s.id, 'subtask');
  fake.state.addRelation(t.tasks.epic.id, t.tasks.s2.id, 'subtask');
  mkdirSync(join(t.stateDir, 'cards'), { recursive: true });
  writeFileSync(join(t.stateDir, 'cards', 'KAN-2.json'),
    JSON.stringify({ fixRounds: 4, startedAt: 'x', elapsedMs: 50_000, tokens: { input: 9, output: 9 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.cardState('KAN-2').blocked, true, 'the loop notes the card is Blocked');
  // The user answers: back to Ready. The loop rolls a Ready epic straight on to Testing, never through the
  // Ready pick that starts a fresh budget, so the reset must come from the move out of Blocked itself.
  await t.board.moveCard(t.tasks.epic.id, 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const state = t.cardState('KAN-2');
  assert.equal(state.fixRounds, 0);
  assert.equal(state.blocked, undefined);
  assert.match(t.events(), /^#2 auto: budget reset — moved out of Blocked to Ready$/m);
});

test('a state file a crash cut short is set aside and said once, and the loop carries on', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'Blocked' }, { key: 'r', type: 'story' }], script: { '*': done } });
  mkdirSync(join(t.stateDir, 'cards'), { recursive: true });
  writeFileSync(join(t.stateDir, 'state.json'), '{"handledComments": ["m');
  writeFileSync(join(t.stateDir, 'cards', 'KAN-2.json'), '');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  const log = t.events();
  assert.equal(count(log, 'auto: note — state.json was unreadable'), 1, log);
  assert.equal(count(log, 'auto: note — cards/KAN-2.json was unreadable'), 1, log);
  assert.equal(readFileSync(join(t.stateDir, 'state.json.corrupt'), 'utf8'), '{"handledComments": ["m');
  assert.ok(Array.isArray(JSON.parse(readFileSync(join(t.stateDir, 'state.json'), 'utf8')).doneCards));
  assert.equal(await t.column('r'), 'Done');
});

test('idling with Blocked cards says how many, once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', column: 'Blocked' }, { key: 'b', type: 'story', column: 'Blocked' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'auto: idle — 2 Blocked, nothing Ready\n'), 1);
});

test('a claude that cannot be run stops the loop instead of Blocking the card', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  await assert.rejects(runCycle({ ...t.opts, claude: join(t.base, 'missing', 'claude') }), /claude not found/);
  assert.equal(await t.column('s'), 'Ready');
  const notExecutable = join(t.base, 'plain-claude');
  writeFileSync(notExecutable, '#!/bin/sh\n');
  await assert.rejects(runLoop({ ...t.opts, claude: notExecutable, sleep: async () => {} }), /claude not found/);
  assert.equal(await t.column('s'), 'Ready');
  assert.equal(existsSync(join(t.stateDir, 'cards', 'KAN-2.pid')), false);
});

test('the card session\'s stderr is kept per card, and its last line is in the Blocked note', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ stderr: 'warming up' }, { stderr: `Error: bad config ${TOKEN}` }, { exit: 3 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const log = readFileSync(join(t.stateDir, 'cards', 'KAN-2.stderr.log'), 'utf8');
  assert.match(log, /warming up\nError: bad config/);
  assert.ok(t.comments('s').some((c) =>
    c.includes('Needs you: card session exited 3 — stderr: Error: bad config ***. Got to:')),
    t.comments('s').join('\n'));
  assert.ok(!t.comments('s').join('\n').includes(TOKEN));
  assert.ok(!log.includes(TOKEN), 'the token reached the stderr log');
  assert.match(log, /Error: bad config \*\*\*/);
});

test('a process the card session started outside its process group is killed when the session ends', async () => {
  const pidFile = join(tmpdir(), `temper-daemon-${process.pid}-${Date.now()}`);
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ daemon: pidFile }, ...done] } });
  try {
    assert.equal(await runCycle(t.opts), 'ran');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    assert.ok(pid > 1);
    await waitFor(() => !alive(pid), 'the detached child to die', { tries: 40 });
  } finally {
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch { /* gone */ }
    rmSync(pidFile, { force: true });
  }
});

test('a session that lingers after labelling its card ready-to-land is stopped after the grace, cleanly, and not Blocked', async () => {
  const pidFile = join(tmpdir(), `temper-daemon-${process.pid}-${Date.now()}`);
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { endGraceMs: 200 },
    script: { '*': [{ daemon: pidFile }, { label: 'ready-to-land' }, { sleep: 60_000 }] },
  });
  // A docker that only logs its calls: the card's compose project must be cleaned up after the stop.
  const dockerBin = join(t.base, 'dockerbin');
  fakeBin(dockerBin, 'docker');
  const env = { ...t.env, PATH: `${dockerBin}:${t.env.PATH}` };
  try {
    const started = Date.now();
    assert.equal(await runCycle({ ...t.opts, env }), 'ran');
    assert.ok(Date.now() - started < 10_000);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await waitFor(() => !alive(pid), 'the detached child to die', { tries: 40 });
    const card = await t.board.getCard(t.tasks.s.id);
    assert.notEqual(card.column, 'Blocked');
    assert.ok(card.labels.includes('ready-to-land'));
    assert.match(t.events(), /^#2 auto: ended — stopped the session 200 ms after the card's end state$/m);
    assert.match(readFileSync(join(dockerBin, 'docker.calls'), 'utf8'),
      /--filter label=com\.docker\.compose\.project=temper-kan-2-card/);
  } finally {
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch { /* gone */ }
    rmSync(pidFile, { force: true });
  }
});

test('a session busy after an end state the user undid is not stopped', async () => {
  const t = await setup({
    // The grace leaves room for a slow temper-board spawn; the session then stays busy well past it.
    cards: [{ key: 's', type: 'story' }], limits: { endGraceMs: 5000 },
    script: { '*': [{ label: 'ready-to-land' }, { board: ['card-unlabel', { ref: 'KAN-2', name: 'ready-to-land' }] },
      { sleep: 7000 }, ...done] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.doesNotMatch(t.events(), /auto: ended/);
  assert.equal(await t.column('s'), 'Done');
});

for (const column of ['Blocked', 'Done']) {
  test(`Blocked and Done are end states for the backstop too: ${column}`, async () => {
    const t = await setup({
      cards: [{ key: 's', type: 'story' }], limits: { endGraceMs: 200 },
      script: { '*': [{ move: column }, { sleep: 60_000 }] },
    });
    const started = Date.now();
    assert.equal(await runCycle(t.opts), 'ran');
    assert.ok(Date.now() - started < 10_000);
    assert.match(t.events(), /^#2 auto: ended — stopped the session/m);
    assert.equal(await t.column('s'), column);
  });
}

test('a session that Blocks its own card has its budget reset when the user moves it out', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress' }],
    script: { 'KAN-2#1': [{ move: 'Blocked' }, { result: { input_tokens: 1, output_tokens: 1 } }], '*': done },
  });
  mkdirSync(join(t.stateDir, 'cards'), { recursive: true });
  writeFileSync(join(t.stateDir, 'cards', 'KAN-2.json'),
    JSON.stringify({ fixRounds: 2, startedAt: 'x', elapsedMs: 1000, tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.cardState('KAN-2').blocked, true);
  await t.board.moveCard(t.tasks.s.id, 'Testing');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-2').fixRounds, 0);
  assert.match(t.events(), /^#2 auto: budget reset — moved out of Blocked to Testing$/m);
});

test('the wrap-up session is told the user\'s folder kept its own origin', async () => {
  const t = await setup({ script: {
    '*': [{ board: ['card-label', { ref: 'KAN-1', name: 'wrapped' }] },
      { result: { input_tokens: 1, output_tokens: 1 } }] } });
  assert.equal(await runCycle({ ...t.opts, remoteMode: async () => true }), 'finished');
  const [call] = t.calls();
  assert.equal(call.argv[1], '/temper:card KAN-1');
  assert.equal(call.env.TEMPER_REMOTE_MODE, '1');
});

test('the card session\'s process group is recorded, and a leftover one is stopped when a loop starts', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const first = runCycle({ ...t.opts, signal: controller.signal });
  const pidFile = join(t.stateDir, 'cards', 'KAN-2.pid');
  await waitFor(() => existsSync(pidFile) && t.calls().length, 'the card session and its pid file');
  const [call] = t.calls();
  assert.equal(readFileSync(pidFile, 'utf8').trim(), `${call.pid} ${call.env.TEMPER_RUN_ID}`);
  controller.abort();
  await first;
  assert.equal(existsSync(pidFile), false, 'a session that ended takes its pid file with it');

  // Node, not /bin/sh: macOS hides a system binary's environment from ps -E.
  const group = "require('child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); setInterval(() => {}, 1000)";
  const leftover = spawn(process.execPath, ['-e', group],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'abc123' } });
  await sleep(200);
  writeFileSync(pidFile, `${leftover.pid} abc123\n`);
  const stopped = new AbortController();
  stopped.abort();
  await runLoop({ ...t.opts, signal: stopped.signal });
  await waitFor(() => !alive(leftover.pid), 'the leftover to die', { tries: 200 });
  assert.match(t.events(), /^auto: stopped a leftover card session$/m);
  assert.equal(existsSync(pidFile), false);
});

test('a leftover session whose leader has exited is still stopped by its run id', async () => {
  const t = await setup();
  const pidFile = join(t.stateDir, 'cards', 'KAN-2.pid');
  mkdirSync(dirname(pidFile), { recursive: true });
  const childFile = join(t.base, 'child.pid');
  // The leader starts a child in its own group, then exits. Node, not /bin/sh: macOS hides a system binary's
  // environment from ps -E.
  const leader = `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    require('fs').writeFileSync(${JSON.stringify(childFile)}, String(c.pid)); c.unref(); process.exit(0)`;
  const started = spawn(process.execPath, ['-e', leader],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'abc456' } });
  await new Promise((resolve) => started.on('exit', resolve));
  const child = Number(readFileSync(childFile, 'utf8'));
  try {
    assert.equal(alive(child), true);
    writeFileSync(pidFile, `${started.pid} abc456\n`);
    const stopped = new AbortController();
    stopped.abort();
    await runLoop({ ...t.opts, signal: stopped.signal });
    await waitFor(() => !alive(child), 'the leftover child to die', { tries: 200 });
    assert.match(t.events(), /^auto: stopped a leftover card session$/m);
    assert.equal(existsSync(pidFile), false);
  } finally {
    try { process.kill(child, 'SIGKILL'); } catch { /* gone */ }
  }
});

test('a card\'s pid file whose process does not carry its run id is left running, and said', async () => {
  const t = await setup();
  const pidFile = join(t.stateDir, 'cards', 'KAN-2.pid');
  mkdirSync(dirname(pidFile), { recursive: true });
  const strangers = [];
  try {
    // One with another run's id, and one with no id at all.
    for (const form of [(pid) => `${pid} abc123`, (pid) => `${pid}`]) {
      const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
        { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'other' } });
      strangers.push(stranger.pid);
      writeFileSync(pidFile, `${form(stranger.pid)}\n`);
      const stopped = new AbortController();
      stopped.abort();
      await runLoop({ ...t.opts, signal: stopped.signal });
      await sleep(100);
      assert.equal(alive(stranger.pid), true);
      assert.equal(existsSync(pidFile), false);
      assert.match(t.events(), new RegExp(`^auto: note — cards/KAN-2\\.pid names process ${stranger.pid}, which can't be shown to be a card session; left it running$`, 'm'));
    }
    assert.doesNotMatch(t.events(), /stopped a leftover/);
  } finally {
    for (const pid of strangers) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
});

test('an Initiative moved back to Ready from Blocked goes to In Progress and is wrapped up', async () => {
  const t = await setup({
    initiative: { column: 'Ready' },
    cards: [{ key: 'epic', type: 'epic', column: 'Done' }],
    script: { 'KAN-1': [{ label: 'wrapped' }, { result: { input_tokens: 1, output_tokens: 1 } }] },
  });
  assert.equal(await runCycle(t.opts), 'finished');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-1']);
  assert.ok(t.comments('init').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)),
    t.comments('init').join('\n'));
  assert.equal(await t.column('init'), 'Done');
});

test('an Initiative in Backlog is not active: no wrap-up, no move', async () => {
  const t = await setup({ initiative: { column: 'Backlog' }, cards: [{ key: 'epic', type: 'epic', column: 'Done' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('init'), 'Backlog');
});

test('a second Initiative still in Grilling is neither wrapped up nor given a heartbeat', async () => {
  const t = await setup({
    initiative: { column: 'Done', labels: ['wrapped'] },
    cards: [{ key: 'epic', type: 'epic', column: 'Done' },
      { key: 'init2', type: 'initiative', column: 'Grilling', description: 'Ask: more' }],
  });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('init2'), 'Grilling');
  assert.equal((await t.board.getCard(t.tasks.init2.id)).description, 'Ask: more');
});

test('a card in a column temper does not know, or with no type, is never run, and does not hold up the wrap-up',
  async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Done' }, { key: 's', type: 'story', column: 'Done' }],
    script: { 'KAN-1': [{ label: 'wrapped' }, { result: { input_tokens: 1, output_tokens: 1 } }] },
  });
  fake.state.columns.push({ id: 'c_qa', projectId: t.project.id, name: 'QA', slug: 'qa', isFinal: false, position: 8 });
  const qa = fake.state.addTask(
    { projectId: t.project.id, title: 'typed, in QA', column: 'QA', labels: ['type:story'] });
  const mine = fake.state.addTask({ projectId: t.project.id, title: 'the user\'s own', column: 'In Progress' });
  const old = fake.state.addTask({ projectId: t.project.id, title: 'the user\'s own, Done', column: 'Done' });
  fake.state.comments.push({ id: 'm_user', taskId: old.id, content: 'a note the user left long ago' });
  assert.equal(await runCycle(t.opts), 'finished');
  assert.deepEqual(t.ticketsRun(), ['/temper:card KAN-1']);
  const cards = await t.board.listCards();
  assert.equal(cards.find((c) => c.id === qa.id).column, 'QA');
  assert.equal(cards.find((c) => c.id === mine.id).column, 'In Progress');
  assert.equal(cards.filter((c) => c.title.startsWith('Follow-up')).length, 0);
  assert.equal(fake.state.comments.filter((c) => [qa.id, mine.id, old.id].includes(c.taskId)).length, 1);
});

test('a card in Ready without a type label is noted once and never run', async () => {
  const t = await setup({ cards: [{ key: 'epic', type: 'epic', column: 'Backlog' }] });
  const mine = fake.state.addTask({ projectId: t.project.id, title: 'by hand', column: 'Ready' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  const line = `auto: note — card #${mine.number} is in Ready without a type: label; it won't be built\n`;
  assert.equal(count(t.events(), line), 1);
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('init'), 'In Progress');
});
