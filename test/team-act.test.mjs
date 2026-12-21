import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, test } from 'node:test';
import { createBoard } from '../lib/board.ts';
import { githubHost } from '../lib/githost/github.ts';
import { createClient } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { act } from '../lib/team/act.ts';
import { createWriteQueue } from '../lib/team/write-queue.ts';
import { readPause } from '../lib/vm/pause.ts';
import { IDENTITY } from './helpers/board-fixture.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { ROOT } from './helpers/watch-setup.mjs';

sealProcessEnv();
// Commits act makes take the identity from the environment's git config, as the watcher's own do.
Object.assign(process.env, IDENTITY);

const TOKEN = 'tok-ACT-SECRET';
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (...args) => String(hermeticGit(args) ?? '').trim();

let fake;
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

// A real board on a fake Kaneo, GitHub as a bare repo with the watcher's mirror and clone, and the card KAN-1.
async function setup() {
  fake = await startFakeKaneo({ token: TOKEN, keyRequestsPerMinute: Infinity });
  const base = tempDir('temper-act-');
  const home = join(base, 'home');
  const client = createClient({ url: fake.url, token: TOKEN, perMinute: Infinity });
  const project = fake.state.addProject({ slug: 'kan', name: 'KAN' });
  const board = createBoard({ client, projectId: project.id, workspaceId: 'ws1' });
  await board.ensureColumns();
  const task = fake.state.addTask({ projectId: project.id, title: 'The thing', column: 'In Progress',
    labels: ['type:story'] });
  const epic = fake.state.addTask({ projectId: project.id, title: 'The epic', column: 'In Progress',
    labels: ['type:epic'] });
  const remote = makeBare(join(base, 'remote.git'));
  const seed = makeRepo(join(base, 'seed'), { remote, files: { 'README.md': '# r\n', 'shared.txt': 'one\n' } });
  git('-C', seed, 'push', '-q', 'origin', 'main');
  const stateFile = join(base, 'gh.json');
  const host = githubHost({ repo: 'o/r', remote, gh: fakeGh(join(base, 'bin'), stateFile), mirror: join(base, 'mirror.git'),
    env: fakeGhEnv(stateFile, { PATH: process.env.PATH }) });
  host.fetch();
  const clone = join(base, 'clone');
  host.ensureClone(clone, 'main');
  const posted = [];
  const keys = {
    sessionKey: async ({ sessionId }) => {
      const file = join(base, 'keys', sessionId);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'key');
      return { file, record: {} };
    },
    endSession: async () => [],
    botUser: () => null,
  };
  const o = {
    paths: statePaths(home), home, pluginDir: ROOT, sandbox: 'off', kaneo: { url: fake.url }, client, keys,
    env: { PATH: process.env.PATH, HOME: home, ...IDENTITY }, limits: { killGraceMs: 300, cardCostLimitUsd: null },
    now: () => Date.now(), post: (l) => posted.push(l), noteOnce: (l) => posted.push(l), secrets: () => [TOKEN],
  };
  const m = { safetyNet: join(base, 'safety-net-pkg') };
  const card = await board.getCard(task.id);
  const ctx = { projectId: project.id, workspaceId: 'ws1', clone, main: 'main', host, board, cards: [card] };
  const q = createWriteQueue({ perMinute: 100, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    say: (l) => posted.push(l) });
  const started = [];
  const runs = { exit: null };
  const runner = {
    command: () => ({ command: 'x', args: [] }),
    model: () => 'model-x',
    // A run ends when the test sets `exit`, or once stopped.
    start: (spec) => {
      started.push(spec);
      return { ended: () => runs.exit, stop: async () => void (runs.exit = { code: null, signal: 'SIGTERM',
        lastLines: [], errorLines: [] }) };
    },
    classifyEnd: () => ({ kind: 'ok' }),
  };
  const run = (actions, running = null) => act({ o, m, ctx, card, q, running, runner }, actions);
  const worktree = join(clone, '.claude', 'worktrees', 'KAN-1-the-thing');
  const branch = 'feat/KAN-1-the-thing';
  const head = (ref = branch) => git('-C', clone, 'log', '-1', '--format=%s', ref);
  const comments = () => fake.state.comments.filter((c) => c.taskId === task.id).map((c) => c.content);
  return { runs, o, ctx, card, q, run, worktree, branch, head, posted, started, board, task, epic, comments, seed, host,
    clone, project };
}

// GitHub's main moves on, and the clone sees it, as a cycle's fetch would.
function pushToMain(s, file, text) {
  writeFileSync(join(s.seed, file), text);
  git(...ID, '-C', s.seed, 'commit', '-q', '-am', `change ${file}`);
  git('-C', s.seed, 'push', '-q', 'origin', 'main');
  s.host.fetch();
  s.host.fetchInto(s.clone);
}

function commitIn(dir, file, text, message = 'work') {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(...ID, '-C', dir, 'add', '-A');
  git(...ID, '-C', dir, 'commit', '-q', '-m', message);
}

test('act start makes the card worktree from the base and starts the role there with its note', async () => {
  const s = await setup();
  const { started } = await s.run([{ kind: 'start', role: 'engineer', task: 2, round: 1, tier: 'standard',
    reason: 'r', note: 'Use the second option.' }]);
  assert.ok(started);
  assert.equal(git('-C', s.worktree, 'branch', '--show-current'), s.branch);
  assert.equal(git('-C', s.worktree, 'rev-parse', 'HEAD'), git('-C', s.clone, 'rev-parse', 'refs/remotes/origin/main'));
  const [spec] = s.started;
  assert.equal(spec.cwd, s.worktree);
  assert.deepEqual([spec.role, spec.task, spec.round, spec.tier, spec.base], ['engineer', 2, 1, 'standard', 'main']);
  assert.equal(spec.note, join(s.o.paths.cards, `KAN-1.${spec.sessionId}.note.md`));
  assert.equal(readFileSync(spec.note, 'utf8'), 'Use the second option.\n');
});

test('act start reuses a worktree that is there', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'tech-lead', task: 'card', round: 1, tier: 'strong', reason: 'r' }]);
  commitIn(s.worktree, 'a.txt', 'a\n');
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  assert.equal(s.head(), 'work');
  assert.equal(s.started.length, 2);
});

test("act start logs the worktree's git status before the session, clean or not", async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'tech-lead', task: 'card', round: 1, tier: 'strong', reason: 'r' }]);
  assert.ok(s.posted.includes('KAN-1 watch: git status before tech-lead — clean'), s.posted.join('\n'));
  writeFileSync(join(s.worktree, 'left.txt'), 'x\n');
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  assert.ok(s.posted.includes('KAN-1 watch: git status before engineer — ?? left.txt'), s.posted.join('\n'));
});

test('act investigate starts the investigator at standard with the finding and its subject in the note', async () => {
  const s = await setup();
  const subject = { role: 'engineer', task: 2, round: 3 };
  const { started } = await s.run([{ kind: 'investigate', about: 'quiet for 20 minutes', subject }]);
  assert.ok(started);
  const [spec] = s.started;
  assert.deepEqual([spec.role, spec.task, spec.round, spec.tier], ['investigator', 2, 1, 'standard']);
  const note = readFileSync(spec.note, 'utf8');
  assert.match(note, /quiet for 20 minutes/);
  assert.match(note, /engineer.*task 2.*round 3/);
});

test('act stop stops the running session', async () => {
  const s = await setup();
  let stopped = 0;
  await s.run([{ kind: 'stop' }], { stop: async () => void stopped++ });
  await s.run([{ kind: 'stop' }], null);
  assert.equal(stopped, 1);
});

test('act wip-commit commits only when dirty', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  const before = git('-C', s.clone, 'rev-parse', s.branch);
  await s.run([{ kind: 'wip-commit' }]);
  assert.equal(git('-C', s.clone, 'rev-parse', s.branch), before);
  writeFileSync(join(s.worktree, 'half.txt'), 'half done\n');
  await s.run([{ kind: 'wip-commit' }]);
  assert.equal(s.head(), 'chore(KAN-1): wip before retry');
  assert.equal(git('-C', s.worktree, 'status', '--porcelain'), '');
});

test('act merge-base merges the base in', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  commitIn(s.worktree, 'mine.txt', 'mine\n');
  pushToMain(s, 'README.md', '# moved on\n');
  const { events } = await s.run([{ kind: 'merge-base' }]);
  assert.deepEqual(events, []);
  assert.equal(readFileSync(join(s.worktree, 'README.md'), 'utf8'), '# moved on\n');
});

test('act merge-base that conflicts aborts the merge and returns landing-conflict', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  commitIn(s.worktree, 'shared.txt', 'mine\n');
  pushToMain(s, 'shared.txt', 'theirs\n');
  const { events } = await s.run([{ kind: 'merge-base' }]);
  assert.deepEqual(events, [{ kind: 'landing-conflict' }]);
  assert.equal(git('-C', s.worktree, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(s.worktree, 'shared.txt'), 'utf8'), 'mine\n');
});

test('act ready-to-land removes .scratch before labelling', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  commitIn(s.worktree, '.scratch/the-thing/plan.md', 'plan\n');
  commitIn(s.worktree, 'feature.txt', 'done\n');
  // What the branch holds when the label is written.
  let treeAtLabel = null;
  const q = { push: (w) => s.q.push(async () => {
    treeAtLabel ??= git('-C', s.clone, 'ls-tree', '-r', '--name-only', s.branch);
    await w();
  }), flush: () => s.q.flush() };
  await act({ o: s.o, m: { safetyNet: 'x' }, ctx: s.ctx, card: s.card, q, running: null, runner: null }, [{ kind: 'ready-to-land' }]);
  await q.flush();
  assert.equal(s.head(), 'chore(KAN-1): remove scratch');
  assert.ok(!treeAtLabel.includes('.scratch/'), treeAtLabel);
  assert.ok(treeAtLabel.includes('feature.txt'));
  assert.ok(!existsSync(join(s.worktree, '.scratch', 'the-thing')));
  assert.ok((await s.board.getCard(s.task.id)).labels.includes('ready-to-land'));
});

test("act ready-to-land writes the card's review record before the label, in place of any older one", async () => {
  const s = await setup();
  await s.board.updateCard(s.task.id, { description: 'The ask.\n\n## Review record\n\nstale\n\n## Notes\n\nkept' });
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  let atLabel = null;
  const q = { push: (w) => s.q.push(async () => {
    const card = await s.board.getCard(s.task.id);
    if (!card.labels.includes('ready-to-land')) atLabel = card.description;
    await w();
  }), flush: () => s.q.flush() };
  const record = `- Check, round 1: clean\n  - minor: m1 a token ${TOKEN}`;
  await act({ o: s.o, m: { safetyNet: 'x' }, ctx: s.ctx, card: s.card, q, running: null, runner: null }, [{ kind: 'ready-to-land', record }]);
  await q.flush();
  const { description, labels } = await s.board.getCard(s.task.id);
  assert.ok(labels.includes('ready-to-land'));
  assert.equal(description,
    'The ask.\n\n## Review record\n\n- Check, round 1: clean\n  - minor: m1 a token [redacted]\n\n## Notes\n\nkept');
  assert.ok(atLabel?.includes('- Check, round 1: clean'), 'written before the label');
});

test('board writes go through the write queue, with secrets redacted', async () => {
  const s = await setup();
  const pushed = [];
  const q = { push: (w) => pushed.push(w), flush: async () => {} };
  await act({ o: s.o, m: {}, ctx: s.ctx, card: s.card, q, running: null, runner: null }, [
    { kind: 'label', name: 'role:engineer' },
    { kind: 'comment', text: `said ${TOKEN}` },
    { kind: 'move', column: 'Testing' },
    { kind: 'unlabel', name: 'role:engineer' },
  ]);
  assert.equal(pushed.length, 4);
  assert.deepEqual(s.comments(), []);
  for (const w of pushed.slice(0, 2)) await w();
  let card = await s.board.getCard(s.task.id);
  assert.ok(card.labels.includes('role:engineer'));
  assert.equal(s.comments().length, 1);
  assert.ok(!s.comments()[0].includes(TOKEN));
  for (const w of pushed.slice(2)) await w();
  card = await s.board.getCard(s.task.id);
  assert.equal(card.column, 'Testing');
  assert.ok(!card.labels.includes('role:engineer'));
});

test('act split makes the drafts in Grilling under the card, re-links its dependents and makes it an epic', async () => {
  const s = await setup();
  const dep = fake.state.addTask({ projectId: s.project.id, title: 'Later', column: 'Backlog', labels: ['type:story'] });
  await s.board.link(s.task.id, dep.id, 'blocks');
  const ctx = { ...s.ctx, cards: await s.board.listCards() };
  await act({ o: s.o, m: {}, ctx, card: s.card, q: s.q, running: null, runner: null },
    [{ kind: 'split', drafts: ['Sign up — the form and its API', 'Log in'] }]);
  await s.q.flush();
  const cards = await s.board.listCards();
  const drafts = cards.filter((c) => c.parentId === s.task.id);
  assert.deepEqual(drafts.map((c) => [c.title, c.column, c.type]), [['Sign up', 'Grilling', 'story'],
    ['Log in', 'Grilling', 'story']]);
  assert.match(drafts[0].description, /the form and its API/);
  assert.deepEqual(drafts[1].blockedBy, [drafts[0].id]);
  assert.ok(cards.find((c) => c.id === dep.id).blockedBy.includes(drafts[1].id));
  const card = cards.find((c) => c.id === s.task.id);
  assert.deepEqual([card.type, card.column], ['epic', 'Backlog']);
});

test('act block moves the card to Blocked with one note, marks it blocked and hands it back', async () => {
  const s = await setup();
  mkdirSync(s.o.paths.cards, { recursive: true });
  const stateFile = join(s.o.paths.cards, 'KAN-1.json');
  writeFileSync(stateFile, JSON.stringify({ fixRounds: 0, startedAt: 'x', elapsedMs: 0, tokens: { input: 0, output: 0 },
    sessions: [] }));
  const question = { text: 'Which way?', options: ['left', 'right'], recommendation: 'left' };
  await s.run([{ kind: 'block', questions: [question] }]);
  await s.q.flush();
  const card = await s.board.getCard(s.task.id);
  assert.equal(card.column, 'Blocked');
  assert.equal(s.comments().length, 1);
  assert.match(s.comments()[0], /Which way\?/);
  assert.match(s.comments()[0], /Recommendation: left/);
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).blocked, true);
  assert.equal(card.assigneeId, 'u_owner');
});

test('act pause until a time returns it and writes no pause file', async () => {
  const s = await setup();
  const until = '2026-12-21T15:00:00.000Z';
  const out = await s.run([{ kind: 'pause', until }]);
  assert.equal(out.pauseUntil, until);
  assert.equal(readPause(s.o.home), null);
  assert.equal(s.posted.filter((l) => l.includes('paused')).length, 1);
});

test('act pause with no time pauses the watcher as the user would', async () => {
  const s = await setup();
  const out = await s.run([{ kind: 'pause' }]);
  assert.equal(out.pauseUntil, undefined);
  assert.equal(readPause(s.o.home)?.by, 'user');
  assert.equal(s.posted.filter((l) => l.includes('paused')).length, 1);
});

test('act bug-card makes a Bug in Ready that blocks the named card', async () => {
  const s = await setup();
  await s.run([{ kind: 'bug-card', blocks: 'KAN-1', text: 'The parser drops tabs\n\nSeen in task 2.' }]);
  await s.q.flush();
  const cards = await s.board.listCards();
  const bug = cards.find((c) => c.type === 'bug');
  assert.ok(bug);
  assert.equal(bug.column, 'Ready');
  assert.equal(bug.title, 'The parser drops tabs');
  assert.match(bug.description, /Seen in task 2/);
  assert.deepEqual(cards.find((c) => c.id === s.epic.id).blockedBy, []);
  assert.deepEqual(cards.find((c) => c.id === s.task.id).blockedBy, [bug.id]);
});

test('a bug card for a project goes in the Initiative\'s tree, so it builds onto the project branch', async () => {
  const s = await setup();
  const init = fake.state.addTask({ projectId: s.project.id, title: 'Ship it', column: 'In Progress',
    labels: ['type:initiative'] });
  s.ctx.cards = await s.board.listCards();
  const initiative = s.ctx.cards.find((c) => c.id === init.id);
  await act({ o: s.o, m: {}, ctx: s.ctx, card: initiative, q: s.q, running: null, runner: null },
    [{ kind: 'bug-card', blocks: initiative.ticket, text: "the project PR's CI is red" }]);
  await s.q.flush();
  const cards = await s.board.listCards();
  const bug = cards.find((c) => c.type === 'bug');
  assert.equal(bug.parentId, init.id);
  assert.deepEqual(cards.find((c) => c.id === init.id).blockedBy, [bug.id]);
});

test('a write to a card deleted from the board is dropped, and the writes behind it run', async () => {
  const s = await setup();
  fake.state.tasks = fake.state.tasks.filter((t) => t.id !== s.task.id);
  await s.run([{ kind: 'label', name: 'role:engineer' }]);
  s.q.push(async () => s.posted.push('after'));
  await s.q.flush();
  assert.equal(s.q.failed().length, 1);
  assert.match(s.q.failed()[0].error, /no card matches/);
  assert.ok(s.posted.includes('after'));
});

test('a note has no secret in it, and only its owner can read it', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r', note: `key ${TOKEN}` }]);
  await s.run([{ kind: 'investigate', about: `saw ${TOKEN}`, subject: { role: 'engineer', task: 1, round: 1 } }]);
  for (const spec of s.started) {
    assert.ok(!readFileSync(spec.note, 'utf8').includes(TOKEN));
    assert.equal(statSync(spec.note).mode & 0o777, 0o600);
  }
});

test('a note is deleted when the poll sees its session end', async () => {
  const s = await setup();
  const { started } = await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r',
    note: 'n' }]);
  const { note } = s.started[0];
  assert.equal(started.poll(Date.now()).state, 'running');
  assert.ok(existsSync(note));
  s.runs.exit = { code: 0, signal: null, lastLines: [], errorLines: [] };
  await waitFor(() => started.poll(Date.now()).state === 'ended', 'the session to end');
  assert.ok(!existsSync(note));
});

test('a note is deleted when its session is stopped', async () => {
  const s = await setup();
  const { started } = await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r',
    note: 'n' }]);
  await s.run([{ kind: 'stop' }], started);
  assert.ok(!existsSync(s.started[0].note));
});

test('act ready-to-land commits only the scratch removal, never another staged change', async () => {
  const s = await setup();
  await s.run([{ kind: 'start', role: 'engineer', task: 1, round: 1, tier: 'basic', reason: 'r' }]);
  commitIn(s.worktree, '.scratch/the-thing/plan.md', 'plan\n');
  writeFileSync(join(s.worktree, 'staged.txt'), 'not for this commit\n');
  git('-C', s.worktree, 'add', 'staged.txt');
  await s.run([{ kind: 'ready-to-land' }]);
  await s.q.flush();
  assert.equal(s.head(), 'chore(KAN-1): remove scratch');
  assert.deepEqual(git('-C', s.clone, 'diff-tree', '--no-commit-id', '--name-only', '-r', s.branch).split('\n'),
    ['.scratch/the-thing/plan.md']);
  assert.equal(git('-C', s.worktree, 'diff', '--cached', '--name-only'), 'staged.txt');
});

test('act block says the card is blocked only once the move is made', async () => {
  const s = await setup();
  const pushed = [];
  const q = { push: (w) => pushed.push(w), flush: async () => {} };
  await act({ o: s.o, m: {}, ctx: s.ctx, card: s.card, q, running: null, runner: null },
    [{ kind: 'block', questions: [{ text: 'Q?', options: [], recommendation: '' }] }]);
  const blockedLines = () => s.posted.filter((l) => l.includes('blocked'));
  assert.deepEqual(blockedLines(), []);
  await pushed[0]();
  assert.equal(blockedLines().length, 1);
});
