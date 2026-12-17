import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { IDENTITY } from './helpers/board-fixture.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { alive } from './helpers/alive.mjs';
import { unstamp } from './helpers/events.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { createClient, KaneoError } from '../lib/kaneo.ts';
import { createBoard, MOVE_MARKER } from '../lib/board.ts';
import { githubHost } from '../lib/githost/github.ts';
import { mirrorDir, statePaths } from '../lib/paths.ts';
import { SAFETY_NET_VERSION } from '../lib/safety-net.ts';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { readVersion } from '../lib/version.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import {
  FIX_LINE, UNSANDBOXED_WARNING, readWatchSettings, runCycle, runWatcher,
} from '../lib/watch.ts';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const TOKEN = 'tok-WATCH-SECRET-987';
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (args, opts = {}) => String(hermeticGit(args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts }) ?? '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;

sealProcessEnv();
// The land's own git (the squash commit) runs in this process.
Object.assign(process.env, IDENTITY);

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

// Two linked projects, KAN on o/app and APP on o/other, each with a bare repo standing in for GitHub and a fake gh.
// `cards` go on KAN, `other` on APP. Each card: { key, type, column, labels, title, description, parent, position }.
async function setup({
  cards = [], other = [], script = {}, limits = {}, watch, gates = 'true', safetyNet = true, land, upkeep,
} = {}) {
  fake = await startFakeKaneo({ token: TOKEN });
  const base = realpathSync(await mkdtemp(join(tmpdir(), 'temper-watch-')));
  const home = join(base, 'home');
  mkdirSync(join(home, '.config', 'temper'), { recursive: true, mode: 0o700 });
  const keyFile = join(home, '.config', 'temper', 'kaneo');
  writeFileSync(keyFile, `url=${fake.url}\nkey=${TOKEN}\n`, { mode: 0o600 });
  if (watch !== undefined) writeFileSync(join(home, '.config', 'temper', 'watch.json'), watch);
  const client = createClient({ url: fake.url, token: TOKEN, perMinute: Infinity });

  const repos = {};
  const hosts = {};
  const boards = [];
  for (const [i, { slug, repo, list }] of [
    { slug: 'kan', repo: 'o/app', list: cards }, { slug: 'app', repo: 'o/other', list: other }].entries()) {
    const project = fake.state.addProject({ slug, name: slug.toUpperCase(), description: `GitHub: ${repo}\nNotes.` });
    const board = createBoard({ client, projectId: project.id, workspaceId: 'ws1' });
    await board.ensureColumns();
    const remote = makeBare(join(base, 'github', `${repo.replace('/', '-')}.git`));
    const seed = makeRepo(join(base, 'seeds', slug), { remote,
      files: { 'README.md': `# ${repo}\n`, '.claude/temper.md': `# temper\n\n- Gates: ${gates}\n` } });
    git(['-C', seed, 'push', '-q', 'origin', 'main']);
    const stateFile = join(base, 'github', `gh-${i}.json`);
    const gh = fakeGh(join(base, 'github', `ghbin-${i}`), stateFile);
    repos[repo] = { remote, stateFile, seed };
    hosts[repo] = githubHost({ repo, remote, gh, mirror: mirrorDir(home, repo),
      env: fakeGhEnv(stateFile, { PATH: process.env.PATH }) });
    boards.push({ project, board, list });
  }

  const tasks = {};
  for (const { project, list } of boards) {
    for (const c of list) {
      tasks[c.key] = fake.state.addTask({ projectId: project.id, title: c.title ?? c.key, column: c.column ?? 'Ready',
        description: c.description ?? '', labels: [`type:${c.type}`, ...(c.labels ?? [])], position: c.position });
      tasks[c.key].projectId = project.id;
    }
    for (const c of list) {
      if (c.parent) fake.state.addRelation(tasks[c.parent].id, tasks[c.key].id, 'subtask');
      for (const blocker of c.blockedBy ?? []) fake.state.addRelation(tasks[blocker].id, tasks[c.key].id, 'blocks');
    }
  }

  // Safety Net as an install leaves it: no npm runs.
  const state = join(home, '.local', 'state', 'temper-watch');
  if (safetyNet) {
    const pkg = join(state, 'safety-net', 'pkg', 'node_modules', 'cc-safety-net');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ version: SAFETY_NET_VERSION }));
  }

  const claude = fakeClaude(join(base, 'fakebin'));
  const scriptFile = join(base, 'script.json');
  writeFileSync(scriptFile, JSON.stringify(script));
  const callLog = join(base, 'claude.jsonl');
  const clockFile = join(base, 'clock');
  const env = hermeticEnv(base, {
    PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), DOCKER_HOST: 'unix:///nonexistent/docker.sock',
    FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: callLog, FAKE_CLOCK: clockFile, ...IDENTITY,
  });
  // Real time, plus whatever the fake claude has moved the fake clock on.
  const started = Date.now();
  const fakeMs = () => (existsSync(clockFile) ? Number(readFileSync(clockFile, 'utf8') || 0) : 0);
  const opts = {
    client, home, env, claude, pluginDir: ROOT,
    hostFor: (repo) => hosts[repo],
    limits: { stallMs: 10_000, fixRounds: 3, killGraceMs: 300, tickMs: 15, ...limits },
    pollMs: () => 5, sleep, now: () => started + (Date.now() - started) + fakeMs(), platform: 'linux',
    ...(land ? { land } : {}), ...(upkeep ? { upkeep } : {}),
  };
  const [kan, app] = boards;
  const cardOf = (key) => fake.state.tasks.find((x) => x.id === tasks[key].id);
  const boardOf = (key) => boards.find((b) => b.project.id === tasks[key].projectId).board;
  return {
    opts, base, home, state, keyFile, tasks, repos, hosts, env, kan, app, clockFile,
    clone: (repo = 'o/app') => join(home, '.local', 'share', 'temper-watch', 'repos', ...repo.split('/')),
    events: () => (existsSync(join(state, 'events.log')) ? unstamp(readFileSync(join(state, 'events.log'), 'utf8')) : ''),
    calls: () => (existsSync(callLog) ? readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []),
    prompts: () => (existsSync(callLog)
      ? readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).argv[1]) : []),
    card: (key) => boardOf(key).getCard(tasks[key].id),
    column: async (key) => (await boardOf(key).getCard(tasks[key].id)).column,
    comments: (key) => fake.state.comments.filter((c) => c.taskId === cardOf(key).id).map((c) => c.content),
    move: (key, column) => boardOf(key).moveCard(tasks[key].id, column),
    cardState: (ticket) => JSON.parse(readFileSync(join(state, 'cards', `${ticket}.json`), 'utf8')),
    status: () => JSON.parse(readFileSync(join(state, 'status.json'), 'utf8')),
    ghState: (repo = 'o/app') => JSON.parse(readFileSync(repos[repo].stateFile, 'utf8')),
    onRemote: (ref, repo = 'o/app') => {
      try { return git(['--git-dir', repos[repo].remote, 'rev-parse', '--verify', '-q', ref]); } catch { return null; }
    },
  };
}

const result = (usage = { input_tokens: 1, output_tokens: 1 }) => ({ result: usage });
const ready = [{ label: 'ready-to-land' }, result()];
const done = [{ move: 'Done' }, result()];
const count = (text, needle) => text.split(needle).length - 1;
// A land that fails as a red gate does, the way landCard leaves the card; a card it can't land is skipped.
async function failingLand({ card, board }) {
  await board.unlabel(card.id, 'ready-to-land');
  if (card.column !== 'In Progress') return { ok: false, reason: `card is ${card.column}`, skip: true };
  await board.moveCard(card.id, 'In Progress', 'Land failed: gate red');
  return { ok: false, reason: 'gate red' };
}
const blockedNote = (t, key, text) => t.comments(key).some((c) => c.startsWith(`${MOVE_MARKER} Moved to Blocked`)
  && c.includes(text));

// --- Claiming and picking --------------------------------------------------------------------------------------

test('claims a Ready ticket by moving it to In Progress and starts /temper:card with base=main', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)), t.comments('s').join('\n'));
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(realpathSync(t.calls()[0].cwd), realpathSync(t.clone()));
});

test('resumes a card left In Progress after a restart', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('builds the top Ready card, then the other board\'s top card next', async () => {
  const t = await setup({
    cards: [{ key: 'low', type: 'story', position: 2 }, { key: 'top', type: 'story', position: 1 }],
    other: [{ key: 'o', type: 'story', position: 5 }],
    script: { '*': done },
  });
  for (let i = 0; i < 3; i++) assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(),
    ['/temper:card KAN-2 base=main', '/temper:card APP-1 base=main', '/temper:card KAN-1 base=main']);
});

test('one build at a time', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('b'), 'Ready');
});

test('a built ticket is landed as a PR to main in the next cycle', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', title: 'Add thing' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'add thing' }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.head, pr.base, pr.title], ['feat/kan-1-add-thing', 'main', 'Add thing (KAN-1)']);
  assert.ok(t.onRemote('refs/heads/feat/kan-1-add-thing'));
  const card = await t.card('s');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.match(card.description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.ok(t.comments('s').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('s').join('\n'));
  assert.equal(t.calls().length, 1, 'no session for a landed card');
});

test('a card answered from Blocked back to Ready resumes from its branch', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'idle');
  git(['-C', t.clone(), 'branch', 'feat/kan-1-thing']);
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
  assert.match(t.events(), /^KAN-1 watch: resume — resuming from branch feat\/kan-1-thing at [0-9a-f]+$/m);
});

test('a ticket with two branches is Blocked, and no session starts', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'idle');
  git(['-C', t.clone(), 'branch', 'feat/kan-1-thing']);
  git(['-C', t.clone(), 'branch', 'fix/kan-1-other']);
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: several branches for KAN-1: feat/kan-1-thing, fix/kan-1-other'));
});

// --- Fix rounds ------------------------------------------------------------------------------------------------

test('the card skill words its fix lines as the watcher matches them', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'card', 'SKILL.md'), 'utf8');
  const examples = [...skill.matchAll(/`([a-z][\w-]*: fixes — round[^`]*)`/g)].map((m) => m[1]);
  assert.ok(examples.length, 'the skill gives a fix line');
  for (const line of examples) assert.match(`KAN-12 ${line}`, FIX_LINE);
});

test('a fix line counts a fix round; the fourth blocks', async () => {
  const fixes = [1, 2, 3, 4].flatMap((n) => [{ emit: `check: fixes — round ${n}, fixing 1 finding` }, { sleep: 60 }]);
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [...fixes, { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — 4th fix round'), t.comments('s').join('\n'));
  assert.equal(t.cardState('KAN-1').fixRounds, 4);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('three fix lines leave the card to finish', async () => {
  const fixes = [1, 2, 3].map((n) => ({ emit: `check: fixes — round ${n}, fixing 1 finding` }));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [...fixes, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.cardState('KAN-1').fixRounds, 3);
});

test('a failed land counts a fix round, and the fourth blocks', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] }],
    script: { '*': ready },
    land: failingLand,
  });
  for (let round = 1; round <= 3; round++) {
    assert.equal(await runCycle(t.opts), 'ran');
    assert.equal(t.cardState('KAN-1').fixRounds, round);
  }
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — 4th fix round. Got to: land failed: gate red'),
    t.comments('s').join('\n'));
  assert.equal(t.calls().length, 3, 'no session after the fourth round');
});

test('a red CI sent back by upkeep counts a fix round', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async ({ rec, board, prs }) => {
      await board.moveCard(rec.cardId, 'In Progress', 'CI red: fix try 1 of 2');
      prs.update(rec.cardId, { phase: 'fixing' });
      return 'fix';
    },
  });
  const prs = join(t.state, 'prs.json');
  mkdirSync(t.state, { recursive: true });
  writeFileSync(prs, JSON.stringify([{ cardId: t.tasks.s.id, projectId: t.tasks.s.projectId, repo: 'o/app', number: 1,
    url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket', ciTries: 0, phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').fixRounds, 1);
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('an upkeep that throws is noted and the cycle goes on', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': ready },
    upkeep: async () => { throw new Error('gh: HTTP 502'); },
  });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: 'gone', projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 9, url: 'https://github.com/o/app/pull/9', branch: 'feat/x', kind: 'ticket', phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/9 failed: gh: HTTP 502$/m);
});

test('the same upkeep failure five times over 15 minutes Blocks the card once, then goes quiet', async () => {
  let message = 'gh: HTTP 403: Resource not accessible by personal access token';
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async () => { throw new Error(message); } });
  blockedPr(t, 's', 'ci');
  const rec = () => JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0];
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  const notes = () => t.events().split('\n').filter((l) => l.includes('upkeep of https://github.com/o/app/pull/1 failed:'));
  for (const min of [0, 1, 2, 3, 4]) await at(min);
  assert.equal(await t.column('s'), 'In Review', 'five tries in under 15 minutes is not enough');
  message = 'gh: HTTP 502';
  await at(5);
  assert.equal(rec().failure.count, 1, 'a different failure starts the count again');
  for (const min of [6, 7, 8, 9]) await at(min);
  assert.equal(await t.column('s'), 'In Review');
  await at(21);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('\n\nNeeds you: upkeep of https://github.com/o/app/pull/1 failed 6 '
    + 'times in a row: gh: HTTP 502.')), t.comments('s').join('\n'));
  assert.equal(rec().phase, 'blocked');
  const noted = notes().length;
  await at(22);
  await at(23);
  assert.equal(notes().length, noted, 'no note every minute once Blocked');
  assert.equal(t.comments('s').filter((c) => c.includes('Needs you: upkeep')).length, 1);
});

test('a card Blocked for failing upkeep and moved out of Blocked is followed on CI again', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready },
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; } });
  blockedPr(t, 's');
  const file = join(t.state, 'prs.json');
  const blockedFor = { message: 'gh: HTTP 403', count: 5, since: 0, blocked: true };
  writeFileSync(file, JSON.stringify([{ ...JSON.parse(readFileSync(file, 'utf8'))[0], failure: blockedFor }]));
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked']);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8'))[0].failure, blockedFor, 'kept while the card is Blocked');
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked', 'ci']);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].failure, undefined);
  assert.match(t.events(), /KAN-1 watch: following https:\/\/github\.com\/o\/app\/pull\/1 again — moved out of Blocked to In Review/);
});

const blockedPr = (t, key, phase = 'blocked') => {
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks[key].id, projectId: t.tasks[key].projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket', ciTries: 2,
    phase }]));
};

test('a card whose PR upkeep left to the user resumes once the user moves it out of Blocked to In Progress',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready },
    upkeep: async () => 'skipped' });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 1, costUsd: 1, blocked: true,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
  assert.equal(JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0].phase, 'fixing');
});

test('a card whose PR was left to the user, answered to Ready and cut short by a restart, is resumed', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], upkeep: async () => 'skipped',
    script: { 'KAN-1#1': [{ emit: 'build: task 1/1 — go' }, { sleep: 30_000 }], 'KAN-1#2': ready } });
  blockedPr(t, 's');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, blocked: true,
    tokens: { input: 0, output: 0 } }));
  await t.move('s', 'Ready');
  const controller = new AbortController();
  const first = runCycle({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await first;
  assert.equal(await t.column('s'), 'In Progress');
  // A new watcher.
  assert.equal(await runCycle({ ...t.opts }), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-1 resume base=main']);
});

test('a card gone from Kaneo right after its PR merged is noted, and the other board still builds', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done },
    upkeep: async ({ rec }) => {
      fake.state.tasks = fake.state.tasks.filter((x) => x.id !== rec.cardId);
      return 'blocked';
    },
  });
  blockedPr(t, 's', 'ci');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/1 failed: no card matches/m);
});

// --- Clones and files ------------------------------------------------------------------------------------------

test('each repo gets its own clone under ~/.local/share/temper-watch/repos and the user\'s folders are untouched',
  async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }], other: [{ key: 'b', type: 'story' }], script: { '*': done } });
  const before = readdirSync(t.base).sort();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  for (const repo of ['o/app', 'o/other']) {
    assert.equal(git(['-C', t.clone(repo), 'config', '--get', 'remote.origin.url']), t.repos[repo].remote);
  }
  assert.equal(realpathSync(t.calls()[1].cwd), realpathSync(t.clone('o/other')));
  assert.deepEqual(readdirSync(t.base).sort(), [...before, 'claude.jsonl'].sort());
  assert.deepEqual(readdirSync(t.home).sort(), ['.config', '.local']);
  assert.deepEqual(readdirSync(join(t.home, '.config', 'temper')), ['kaneo']);
  assert.deepEqual(readdirSync(join(t.home, '.local')).sort(), ['share', 'state']);
});

test('a dirty clone waits for that board only, said once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }], other: [{ key: 'b', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  writeFileSync(join(t.clone(), 'notes.txt'), 'mine\n');
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card APP-1 base=main']);
  assert.equal(count(t.events(), 'watch: waiting — KAN (o/app): clone has uncommitted changes\n'), 1);
  rmSync(join(t.clone(), 'notes.txt'));
  assert.equal(await runCycle(t.opts), 'ran');
});

test('a clone off main, or with a command in its git config, waits; the command never runs', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const marker = join(t.base, 'fsmonitor-ran');
  const hook = join(t.base, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\necho ran >> ${marker}\n`);
  chmodSync(hook, 0o755);
  git(['-C', t.clone(), 'config', 'core.fsmonitor', hook]);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(existsSync(marker), false);
  assert.match(t.events(), /^watch: waiting — KAN \(o\/app\): clone git config has core\.fsmonitor; remove it$/m);
  git(['-C', t.clone(), 'config', '--unset', 'core.fsmonitor']);
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'side']);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.match(t.events(), /^watch: waiting — KAN \(o\/app\): clone is not on main$/m);
  assert.equal(t.calls().length, 0);
});

test('a mirror with config the watcher didn\'t write waits with what to do, and is rebuilt once removed', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const mirror = mirrorDir(t.home, 'o/app');
  git(['--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  assert.equal(await runCycle(t.opts), 'idle');
  const note = `watch: waiting — KAN (o/app): mirror ${mirror} has config the watcher didn't write (http.proxy); `
    + 'remove the mirror and the watcher rebuilds it\n';
  assert.equal(count(t.events(), note), 1, t.events());
  rmSync(mirror, { recursive: true, force: true });
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.throws(() => git(['--git-dir', mirror, 'config', '--get', 'http.proxy']), 'a new mirror, without the proxy');
});

test('the clone fast-forwards its main to GitHub\'s each cycle', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const seed = t.repos['o/app'].seed;
  writeFileSync(join(seed, 'new.txt'), 'new\n');
  git([...ID, '-C', seed, 'add', '-A']);
  git([...ID, '-C', seed, 'commit', '-q', '-m', 'new']);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(git(['-C', t.clone(), 'rev-parse', 'main']), git(['-C', seed, 'rev-parse', 'main']));
});

test('a GitHub: line that is not owner/repo is noted, and other boards still build', async () => {
  const t = await setup({ other: [{ key: 'b', type: 'story' }], script: { '*': done } });
  fake.state.projects[0].description = 'GitHub: ../../etc';
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.match(t.events(), /^watch: waiting — KAN \(\.\.\/\.\.\/etc\): \.\.\/\.\.\/etc is not owner\/repo$/m);
});

// --- Status and events -----------------------------------------------------------------------------------------

test('writes status.json and timestamped events', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }, { key: 'c', type: 'story', column: 'Blocked' },
      { key: 'p', type: 'story', labels: ['Paused'] }],
    script: { '*': [{ emit: 'Reading.\nbuild: task 1/2 — add the table' }, ...done] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const status = t.status();
  assert.ok(Math.abs(Date.parse(status.updatedAt) - Date.now()) < 60_000);
  assert.equal(status.current, null);
  assert.deepEqual(status.queue, ['KAN-2']);
  assert.deepEqual(status.blocked, ['KAN-3']);
  assert.deepEqual(status.paused, ['KAN-4']);
  assert.deepEqual(status.prs, []);
  assert.equal(typeof status.kaneoRequestsLastMinute, 'number');
  const raw = readFileSync(join(t.state, 'events.log'), 'utf8').split('\n').filter(Boolean);
  for (const line of raw) assert.match(line, /^\d{4}-\d\d-\d\dT[\d:.]+Z \S/);
  assert.match(t.events(), /^KAN-1 build: task 1\/2 — add the table$/m);
  assert.doesNotMatch(t.events(), /Reading/);
});

test('status.json names the card being built, its phase and when it started, while it runs', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — go' }, { sleep: 700 }, { emit: 'check: gates — running' },
      { sleep: 1500 }, ...done] },
  });
  const phase = (name) => waitFor(() => existsSync(join(t.state, 'status.json')) && t.status().current?.phase === name,
    `the ${name} phase in status.json`);
  const before = Date.now();
  const running = runCycle(t.opts);
  await phase('build');
  const { startedAt } = t.status().current;
  assert.ok(Date.parse(startedAt) >= before && Date.parse(startedAt) <= Date.now(), startedAt);
  await phase('check');
  assert.deepEqual(t.status().current, { ticket: 'KAN-1', phase: 'check', startedAt });
  await running;
  assert.equal(t.status().current, null);
});

test('status.json lists the open PRs', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], upkeep: async () => 'waiting' });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.s.id, projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket',
    phase: 'review' }]));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.status().prs, [{ ticket: 'KAN-1', url: 'https://github.com/o/app/pull/1', phase: 'review' }]);
});

// --- Budgets ---------------------------------------------------------------------------------------------------

// The fake claude moves the fake clock on; the watcher's `now` reads it.
const every5Min = (n) => Array.from({ length: n },
  (_, i) => [{ emit: `build: task ${i + 1}/${n} — step` }, { sleep: 40 }, { advanceClock: 5 * MIN }]).flat();

test('progress lines keep a card alive past the stall limit', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...every5Min(8), ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 40 * MIN);
  assert.equal(await t.column('s'), 'In Progress');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('silence past 20 minutes stops it', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — budget exceeded — stall 20 min$/m);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('no total time limit', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...every5Min(36), ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 180 * MIN);
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('the cost ceiling blocks after summed sessions', async () => {
  const session = [{ label: 'ready-to-land' }, { resultEvent: { total_cost_usd: 0.6, usage: {} } }];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': session }, watch: '{ "cardCostLimitUsd": 1 }',
    land: failingLand,
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').costUsd, 0.6);
  assert.equal(await runCycle(t.opts), 'ran');
  // The second session left the card ready to land: over the ceiling, it may still land.
  assert.equal(t.cardState('KAN-1').costUsd, 1.2);
  assert.equal(await t.column('s'), 'In Progress');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  // Its land fails, and the next session would go over: Blocked before it starts.
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — cost $1.20 of $1.00'), t.comments('s').join('\n'));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 2, 'no third session');
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 3);
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to Ready$/m);
  assert.equal(t.cardState('KAN-1').costUsd, 0.6);
});

test('a session that leaves its card needing another session, over the ceiling, Blocks it at once', async () => {
  // The epic's whole-flow run fails: it files a bug that blocks the epic, and leaves it waiting on it.
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }], watch: '{ "cardCostLimitUsd": 0.5 }',
    script: { 'KAN-1': [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 0.6, usage: {} } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(blockedNote(t, 'epic', 'Needs you: budget exceeded — cost $0.60 of $0.50'), t.comments('epic').join('\n'));
});

test('a card already at its cost ceiling is Blocked before a session starts', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: { '*': ready },
    watch: '{ "cardCostLimitUsd": 2 }' });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 2.5,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 0);
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — cost $2.50 of $2.00'), t.comments('s').join('\n'));
});

test('watch.json: missing gives the defaults, bad JSON a clear error', async () => {
  const base = realpathSync(await mkdtemp(join(tmpdir(), 'temper-watch-settings-')));
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: 25 });
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": 3 }');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: 3 });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ nope');
  assert.throws(() => readWatchSettings({ home: base }), /~\/\.config\/temper\/watch\.json is not valid JSON/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": -1 }');
  assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number/);
});

test('moving a Blocked card out of Blocked resets its fix rounds and spend', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready } });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'),
    JSON.stringify({ fixRounds: 4, costUsd: 9, tokens: { input: 9, output: 9 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.cardState('KAN-1').blocked, true);
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  const state = t.cardState('KAN-1');
  assert.equal(state.fixRounds, 0);
  assert.equal(state.blocked, undefined);
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to In Progress$/m);
});

// --- Projects --------------------------------------------------------------------------------------------------

const project = (extra = []) => [
  { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
  { key: 'epic', type: 'epic', column: 'Ready', parent: 'init' },
  { key: 'a', type: 'story', parent: 'epic' },
  { key: 'b', type: 'story', parent: 'epic' },
  ...extra,
];

test('a project\'s first card creates and pushes the project branch from main and starts with base=project/<…>',
  async () => {
  const t = await setup({ cards: project(), script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-ship-it']);
  assert.equal(t.onRemote('refs/heads/project/kan-1-ship-it'), t.onRemote('refs/heads/main'));
  assert.equal(await t.column('epic'), 'In Progress', 'the epic rolls up as its first child starts');
});

test('the clone is fetched from the watcher\'s mirror and fast-forwarded without running a hook it holds',
  async () => {
  const t = await setup();
  await runCycle(t.opts);
  const clone = t.clone();
  const ran = join(t.base, 'hooks-ran');
  for (const dir of [join(clone, '.git', 'hooks'), join(clone, '.husky')]) {
    mkdirSync(dir, { recursive: true });
    for (const hook of ['reference-transaction', 'post-merge', 'post-checkout', 'post-rewrite']) {
      writeFileSync(join(dir, hook), `#!/bin/sh\necho ${hook} >> ${ran}\n`, { mode: 0o755 });
    }
  }
  git(['-C', clone, 'config', 'core.hooksPath', '.husky']);
  appendFileSync(join(clone, '.git', 'info', 'exclude'), '.husky/\n');
  const { seed } = t.repos['o/app'];
  git([...ID, '-C', seed, 'commit', '-q', '--allow-empty', '-m', 'main moves']);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  await runCycle(t.opts);
  assert.equal(git(['-C', clone, 'rev-parse', 'HEAD']), t.onRemote('refs/heads/main'));
  assert.equal(git(['--git-dir', mirrorDir(t.home, 'o/app'), 'rev-parse', 'refs/remotes/origin/main']),
    t.onRemote('refs/heads/main'));
  assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '');
});

test('a new project branch is made from origin\'s main, never from a local branch a card planted', async () => {
  const t = await setup({ cards: project(), script: { '*': ready } });
  const clone = t.clone();
  mkdirSync(dirname(clone), { recursive: true });
  t.hosts['o/app'].fetch();
  t.hosts['o/app'].ensureClone(clone, 'main');
  const planted = git([...ID, '-C', clone, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'planted']);
  git(['-C', clone, 'branch', 'project/kan-1-ship-it', planted]);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.onRemote('refs/heads/project/kan-1-ship-it'), t.onRemote('refs/heads/main'));
});

test('a clone config planted while the project branch is made is refused before the clone is fetched into',
  async () => {
  const t = await setup({ cards: project(), script: { '*': ready } });
  const host = t.hosts['o/app'];
  const { createBranch, fetchInto } = host;
  const intoAfter = [];
  let made = false;
  host.createBranch = (...args) => {
    createBranch(...args);
    made = true;
    git(['-C', t.clone(), 'config', 'core.fsmonitor', join(t.base, 'planted.sh')]);
  };
  host.fetchInto = (dir, ...rest) => {
    if (made) intoAfter.push(dir);
    return fetchInto(dir, ...rest);
  };
  await runCycle(t.opts);
  assert.deepEqual(intoAfter, []);
  assert.deepEqual(t.prompts(), []);
  assert.match(t.events(),
    /^watch: note — KAN-3 can't start: its base branch on o\/app: clone git config has core\.fsmonitor; remove it$/m);
});

test('a project branch already on GitHub is kept, even after the Initiative is renamed', async () => {
  const t = await setup({ cards: project(), script: { '*': ready } });
  const seed = t.repos['o/app'].seed;
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-old-name']);
  fake.state.tasks.find((x) => x.id === t.tasks.init.id).title = 'New name';
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-old-name']);
  assert.equal(t.onRemote('refs/heads/project/kan-1-new-name'), null);
});

test('several project branches for one Initiative are noted once, and the first is used', async () => {
  const t = await setup({ cards: project(), script: { '*': done } });
  const seed = t.repos['o/app'].seed;
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-b-later']);
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-a-first']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-a-first',
    '/temper:card KAN-4 base=project/kan-1-a-first']);
  assert.equal(count(t.events(), 'watch: note — KAN-1 has several project branches on o/app: '
    + 'project/kan-1-a-first, project/kan-1-b-later; using project/kan-1-a-first\n'), 1);
});

test('a project card is landed onto its project branch', async () => {
  const t = await setup({
    cards: project(), script: { '*': [{ worktree: 'kan-3-a' }, { commit: 'add a' }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('a'), 'Done');
  assert.equal(git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%s', 'project/kan-1-ship-it']),
    'a (KAN-3)');
  assert.deepEqual(t.ghState().prs, [], 'no PR per project card');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-ship-it',
    '/temper:card KAN-4 base=project/kan-1-ship-it']);
});

test('a gap card under a Done Initiative is built and landed as a ticket, with its own PR to main', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Done', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      { key: 'gap', type: 'story', parent: 'epic', title: 'gap' },
    ],
    script: { '*': [{ worktree: 'kan-3-gap' }, { commit: 'add gap' }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=main']);
  assert.equal(await runCycle(t.opts), 'idle');
  const { prs } = t.ghState();
  assert.equal(prs.length, 1);
  assert.equal(prs[0].base, 'main');
  assert.match(prs[0].head, /kan-3/);
  assert.equal(t.onRemote('refs/heads/project/kan-1-ship-it'), null, 'no project branch is made again');
});

test('a Paused initiative\'s tree is skipped; another project still builds', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'init' ? { ...c, labels: ['Paused'] } : c)),
    other: [{ key: 'o', type: 'story' }], script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.deepEqual(t.status().paused, ['KAN-1']);
});

test('a Blocked project card blocks its initiative; other tickets build', async () => {
  const t = await setup({
    cards: project([{ key: 't', type: 'bug' }]).map((c) => (c.key === 'a' ? { ...c, column: 'Blocked' } : c)),
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'Paused: #3 is Blocked'), t.comments('init').join('\n'));
  assert.deepEqual(t.prompts(), ['/temper:card KAN-5 base=main']);
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'In Progress', 'freed once nothing in its tree is Blocked');
});

test('an initiative the watcher blocked is freed after a restart, one the user blocked is not', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'a' ? { ...c, column: 'Blocked' } : c)), script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('init'), 'Blocked');
  await t.move('a', 'Ready');
  // A new watcher: a fresh options object, so nothing is remembered in memory.
  assert.equal(await runCycle({ ...t.opts }), 'ran');
  assert.equal(await t.column('init'), 'In Progress');
  await t.move('init', 'Blocked');
  assert.equal(await runCycle({ ...t.opts }), 'idle');
  assert.equal(await t.column('init'), 'Blocked');
});

test('the wrap-up runs once the tree is done, and a wrapped initiative gets one project PR', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
    ],
    script: { 'KAN-1': [
      { board: ['card-update', { ref: 'KAN-1', description: '## Wrap-up\n\nShipped it all.' }] },
      { label: 'wrapped' }, result()] },
  });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'idle');
  const { prs } = t.ghState();
  assert.equal(prs.length, 1);
  assert.deepEqual([prs[0].head, prs[0].base, prs[0].title, prs[0].body],
    ['project/kan-1-ship-it', 'main', 'Ship it (KAN-1)', 'Shipped it all.']);
  assert.match((await t.card('init')).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.ok(t.comments('init').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('init').join('\n'));
  assert.equal(t.calls().length, 1, 'one wrap-up');
});

test('a wrap-up run again after an earlier one is a resume', async () => {
  for (const how of ['section', 'state']) {
    const t = await setup({
      cards: [
        { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it',
          description: how === 'section' ? '## Wrap-up\n\nHalf written.' : '' },
        { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      ],
      script: { 'KAN-1': [{ label: 'wrapped' }, result()] },
    });
    git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
    if (how === 'state') {
      mkdirSync(join(t.state, 'cards'), { recursive: true });
      writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 1 }));
    }
    assert.equal(await runCycle(t.opts), 'ran', how);
    assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=project/kan-1-ship-it'], how);
    await fake.close();
  }
});

test('a wrap-up that ends without labelling the Initiative wrapped Blocks it', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [result()] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'the wrap-up session ended without labelling the Initiative wrapped'));
});

test('an Initiative sent back to fix its project PR is resumed on its project branch', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['wrapped'],
      description: 'PR: https://github.com/o/app/pull/1' }, { key: 'e', type: 'epic', column: 'Done', parent: 'init' }],
    script: { '*': ready },
  });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.init.id, projectId: t.tasks.init.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'project/kan-1-ship-it', kind: 'project',
    ciTries: 1, phase: 'fixing' }]));
  assert.equal(await runCycle({ ...t.opts, upkeep: async () => 'skipped' }), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=project/kan-1-ship-it']);
});

// --- Follow-ups and roll-ups -----------------------------------------------------------------------------------

test('a hand-written comment on a Done card becomes one Backlog follow-up', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Done', title: 'Health endpoint' }] });
  fake.state.comments.push({ id: 'm_ours', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Done` });
  assert.equal(await runCycle(t.opts), 'idle');
  fake.state.comments.push({ id: 'm_hand', taskId: t.tasks.s.id, content: 'Please also handle a HEAD request' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  const followUps = (await t.kan.board.listCards()).filter((c) => c.number > 1);
  assert.equal(followUps.length, 1);
  assert.equal(followUps[0].column, 'Backlog');
  assert.match(followUps[0].description, /Please also handle a HEAD request/);
  assert.ok(followUps[0].blockedBy.includes(t.tasks.s.id));
});

test('an epic whose children are all Done is rolled up to Testing and built', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 's1', type: 'spike', column: 'Done', parent: 'epic' },
      { key: 's2', type: 'spike', column: 'Done', parent: 'epic' }],
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('epic').some((c) => c.startsWith(`${MOVE_MARKER} Moved to Testing`)));
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
});

test('an epic in Testing gets three whole-flow failures before Blocked', async () => {
  const fail = [{ move: 'In Progress' }, { move: 'Testing' }, result()];
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }],
    script: { '*': [...fail.slice(0, 2), ...fail.slice(0, 2), ...fail.slice(0, 2), { move: 'In Progress' },
      { sleep: 20_000 }] },
    limits: { tickMs: 15 },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(blockedNote(t, 'epic', 'Needs you: budget exceeded — 4th fix round'), t.comments('epic').join('\n'));
});

// --- Session supervision ---------------------------------------------------------------------------------------

test('the card session gets its settings, wrappers and env, and never the Kaneo token', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [call] = t.calls();
  const cards = join(t.state, 'cards');
  const wrappers = join(t.home, '.local', 'share', 'temper-watch', 'bin');
  assert.equal(call.env.PATH, `${wrappers}:${t.env.PATH}`);
  for (const name of ['temper-board', 'temper-gates', 'temper-review-plan']) {
    assert.equal(readFileSync(join(wrappers, name), 'utf8'),
      `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'bin', name)}" "$@"\n`);
  }
  assert.equal(existsSync(join(wrappers, 'gh')), false, 'no gh shim: the watcher\'s cards use GitHub\'s gh');
  assert.ok(!wrappers.startsWith(t.state), 'Safety Net denies the state dir to card sessions');
  const settingsPath = join(cards, 'KAN-1.settings.json');
  assert.deepEqual(call.argv, ['-p', '/temper:card KAN-1 base=main', '--settings', settingsPath,
    '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode', 'bypassPermissions',
    '--output-format', 'stream-json', '--verbose', '--plugin-dir', ROOT]);
  assert.equal(call.env.CLAUDE_ENV_FILE, join(cards, 'KAN-1.settings.env.sh'));
  assert.equal(call.env.TEMPER_CARD, 'KAN-1');
  assert.equal(call.env.TEMPER_KANEO_PROJECT, t.tasks.s.projectId);
  assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
  assert.equal(call.env.TEMPER_KANEO_URL, undefined);
  assert.ok(!JSON.stringify(call).includes(TOKEN), 'the token reached the card session');
  const envFile = readFileSync(call.env.CLAUDE_ENV_FILE, 'utf8');
  assert.match(envFile, /^export COMPOSE_PROJECT_NAME="temper-kan-1-card"$/m);
  assert.ok(!envFile.includes(TOKEN));
  const settings = readFileSync(settingsPath, 'utf8');
  assert.ok(!settings.includes(TOKEN));
  const parsed = JSON.parse(settings);
  assert.ok(parsed.hooks.PreToolUse[0].hooks[0].command.includes(`CC_SAFETY_NET_HOME="${join(t.state, 'safety-net')}"`));
  const context = JSON.parse(readFileSync(join(cards, 'KAN-1.settings.context.json'), 'utf8'));
  assert.deepEqual(context, { clone: realpathSync(t.clone()), projectId: t.tasks.s.projectId, kaneoUrl: fake.url,
    stateDir: t.state, safetyNetDir: join(t.state, 'safety-net'),
    mirrorsDir: join(t.home, '.local', 'share', 'temper-watch', 'mirrors') });
  assert.ok(existsSync(join(t.state, 'safety-net', 'rules', 'temper', 'rulebook.json')), 'Safety Net config written');
});

test('the card session gets no GitHub token and a git config with only the user\'s identity', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  writeFileSync(join(t.home, '.gitconfig'),
    '[user]\n\tname = Real \\"Name\\"\n\temail = real@example.com\n[credential]\n\thelper = !gh auth git-credential\n');
  const env = { ...t.env, GH_TOKEN: 'gh-secret', GITHUB_TOKEN: 'gh-secret', GH_ENTERPRISE_TOKEN: 'gh-secret',
    GH_HOST: 'github.com' };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  const [call] = t.calls();
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_HOST']) {
    assert.equal(call.env[name], undefined, name);
  }
  assert.equal(call.env.GIT_CONFIG_NOSYSTEM, '1');
  const config = call.env.GIT_CONFIG_GLOBAL;
  assert.ok(config.startsWith(t.state), config);
  const text = readFileSync(config, 'utf8');
  assert.doesNotMatch(text, /credential/i);
  const get = (key) => git(['-C', t.base, 'config', '--file', config, '--get', key]);
  assert.equal(get('user.name'), 'Real "Name"');
  assert.equal(get('user.email'), 'real@example.com');
});

test('the token never appears in events.log, the settings files or the fake board\'s request bodies', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: `build: task 1/1 — echoed ${TOKEN} by mistake` }, { exit: 2 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /echoed \*\*\* by mistake/);
  assert.ok(!t.events().includes(TOKEN));
  for (const f of readdirSync(join(t.state, 'cards'))) {
    assert.ok(!readFileSync(join(t.state, 'cards', f), 'utf8').includes(TOKEN), f);
  }
  for (const r of fake.requests) assert.ok(!JSON.stringify(r.body ?? '').includes(TOKEN), `${r.method} ${r.path}`);
});

test('a card session\'s temper-board reads the key file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Testing');
});

test('crash without result is Blocked with the exit code and the stderr line', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/2 — add the table' }, { stderr: `Error: bad config ${TOKEN}` }, { exit: 3 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's',
    'Needs you: card session exited 3 — stderr: Error: bad config ***. Got to: KAN-1 build: task 1/2 — add the table'),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — card session exited 3 — stderr: Error: bad config \*\*\*$/m);
  assert.match(readFileSync(join(t.state, 'cards', 'KAN-1.stderr.log'), 'utf8'), /Error: bad config \*\*\*/);
});

test('an error result is treated like a crash', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [{ errorResult: { input_tokens: 5, output_tokens: 6 } }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(blockedNote(t, 's', 'Needs you: card session exited 0 with an error result'), t.comments('s').join('\n'));
});

test('a session that ends without reaching an end state sends its card to Blocked', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [result()] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(blockedNote(t, 's', 'Needs you: card session ended at In Progress'), t.comments('s').join('\n'));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 1);
});

test('records duration, tokens and cost on the card and in its state', async () => {
  const resultEvent = {
    total_cost_usd: 1.25,
    modelUsage: { a: { inputTokens: 10, outputTokens: 5, costUSD: 1 }, b: { inputTokens: 1000, outputTokens: 200 } },
  };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Duration \d+ min, tokens in 1010 \/ out 205, cost \$1\.25$/m.test(c)),
    t.comments('s').join('\n'));
  const state = t.cardState('KAN-1');
  assert.deepEqual(state.tokens, { input: 1010, output: 205 });
  assert.equal(state.costUsd, 1.25);
  assert.equal(state.fixRounds, 0);
});

const initEvent = { raw: JSON.stringify({ type: 'system', subtype: 'init', claude_code_version: '2.1.351',
  plugins: [{ name: 'superpowers', version: '7.0.2' }, { name: 'mattpocock-skills', version: '1.3.1' }] }) };
const sessionComment = (t, key) => t.comments(key).find((c) => c.includes('Duration ')).split('\n');
const UPDATED = '⚠ temper was updated from 0.17.0 to 0.18.0 while this session was running, so it may have used files '
  + 'from both.';
const noteOf = (t, key) => t.comments(key).find((c) => c.includes('Moved to Blocked')) ?? '';

test('the session comment says which versions the card was built with', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, ...done] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  await runCycle({ ...t.opts, pluginDir });
  const lines = sessionComment(t, 's');
  assert.match(lines[0], /^🔧 temper: Duration \d+ min, tokens in 1 \/ out 1, cost unknown$/);
  assert.deepEqual(lines.slice(1),
    ["temper 0.17.0, Claude Code 2.1.351, Superpowers 7.0.2, Matt's skills 1.3.1"]);
});

test('a version that is not known is written unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const { pluginDir } = pluginOf(t, null);
  await runCycle({ ...t.opts, pluginDir });
  assert.deepEqual(sessionComment(t, 's').slice(1),
    ["temper unknown, Claude Code unknown, Superpowers unknown, Matt's skills unknown"]);
});

test('a wrap-up\'s comment has the versions too', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [initEvent, { label: 'wrapped' }, result()] },
  });
  await runCycle(t.opts);
  assert.match(sessionComment(t, 'init')[1], /, Claude Code 2\.1\.351, Superpowers 7\.0\.2, /);
});

// Each way the watcher Blocks a card after its session, with temper updated while the session ran.
test('a temper update during a session whose card is then Blocked is in the Needs you: note and the comment', async () => {
  for (const [how, card, script, limits, why] of [
    ['a session that ends too early', { type: 'story' }, [result()], {}, 'card session ended at In Progress'],
    ['a session that takes its card over its cost', { type: 'epic', column: 'Testing' }, [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 9 } }],
      { cardCostLimitUsd: 5 }, 'budget exceeded — cost $9.00 of $5.00'],
    ['a wrap-up that leaves no label', { type: 'initiative', column: 'In Progress' }, [result()], {},
      'the wrap-up session ended without labelling the Initiative wrapped'],
  ]) {
    const t = await setup({ cards: [{ key: 's', ...card }, ...(card.type === 'initiative'
      ? [{ key: 'e', type: 'epic', column: 'Done', parent: 's' }] : [])], script: { '*': script }, limits });
    const plugin = pluginOf(t, '0.17.0');
    updateDuringSession(t, plugin, '0.18.0');
    assert.equal(await runCycle({ ...t.opts, pluginDir: plugin.pluginDir }), 'ran');
    assert.ok(noteOf(t, 's').includes(`Needs you: ${why}`), t.comments('s').join('\n'));
    assert.equal(noteOf(t, 's').split('\n').at(-1), UPDATED, how);
    assert.equal(sessionComment(t, 's')[2], UPDATED, how);
    await fake.close();
  }
});

test('a temper update during a session that Blocked its own card is only in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Blocked' }, result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.comments('s').filter((c) => c.includes(UPDATED)).length, 1);
  assert.equal(sessionComment(t, 's')[2], UPDATED);
});

test('a version on disk that can not be read at the end of a session is not called an update', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(sessionComment(t, 's').length, 2);
  assert.doesNotMatch(noteOf(t, 's'), /⚠/);
});

// How the session ends makes no difference: there is no card left to Block or comment on.
test('a card deleted from the board during its session is noted, and the cycle goes on', async () => {
  for (const [how, card, end, limits] of [
    ['ends well', { type: 'story' }, [result()], {}],
    ['crashes', { type: 'story' }, [{ exit: 3 }], {}],
    ['stalls', { type: 'story' }, [{ sleep: 20_000 }], { stallMs: 1000 }],
    ['wraps up an Initiative', { type: 'initiative', column: 'In Progress' }, [result()], {}],
  ]) {
    const t = await setup({ cards: [{ key: 's', ...card }, ...(card.type === 'initiative'
      ? [{ key: 'e', type: 'epic', column: 'Done', parent: 's' }] : [])], other: [{ key: 'o', type: 'story' }],
      script: { 'KAN-1': [{ sleep: 400 }, ...end], '*': done }, limits });
    const { id } = t.tasks.s;
    const running = runCycle(t.opts);
    await waitFor(() => t.calls().length, 'the card session');
    fake.state.tasks = fake.state.tasks.filter((x) => x.id !== id);
    const before = fake.state.comments.length;
    assert.equal(await running, 'ran', how);
    assert.equal(fake.state.comments.length, before, how);
    assert.equal(count(t.events(), 'KAN-1 watch: note — deleted from the board during its session; nothing to Block or '
      + 'comment on\n'), 1, t.events());
    assert.doesNotMatch(t.events(), /failed/);
    assert.equal(t.status().current, null);
    assert.equal(await runCycle(t.opts), 'ran');
    assert.deepEqual(t.prompts().slice(1), ['/temper:card APP-1 base=main']);
    await fake.close();
  }
});

test('a session that lingers after labelling its card ready-to-land is stopped after the grace, and not Blocked',
  async () => {
  const pidFile = join(tmpdir(), `temper-daemon-${process.pid}-${Date.now()}`);
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { endGraceMs: 200 },
    script: { '*': [{ daemon: pidFile }, { label: 'ready-to-land' }, { sleep: 60_000 }] },
  });
  const dockerBin = join(t.base, 'dockerbin');
  fakeBin(dockerBin, 'docker');
  try {
    assert.equal(await runCycle({ ...t.opts, env: { ...t.env, PATH: `${dockerBin}:${t.env.PATH}` } }), 'ran');
    const pid = Number(readFileSync(pidFile, 'utf8'));
    await waitFor(() => !alive(pid), 'the detached child to die', { tries: 40 });
    const card = await t.card('s');
    assert.notEqual(card.column, 'Blocked');
    assert.ok(card.labels.includes('ready-to-land'));
    assert.match(t.events(), /^KAN-1 watch: ended — stopped the session 200 ms after the card's end state$/m);
    assert.match(readFileSync(join(dockerBin, 'docker.calls'), 'utf8'),
      /--filter label=com\.docker\.compose\.project=temper-kan-1-card/);
  } finally {
    try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch { /* gone */ }
    rmSync(pidFile, { force: true });
  }
});

test('a stop gives the card session its kill grace, and leaves the card for the next watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    'KAN-1#1': [{ onTerm: { file: cleaned, ms: 300 } }, { sleep: 30_000 }], 'KAN-1#2': ready }));
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  await sleep(200);
  controller.abort();
  await running;
  assert.equal(existsSync(cleaned), true, 'the session was killed before its SIGTERM handler finished');
  assert.equal(alive(t.calls()[0].pid), false);
  assert.equal(await t.column('s'), 'In Progress');
  rmSync(cleaned);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-1 resume base=main']);
});

test('no session starts until Safety Net is installed and configured', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready }, safetyNet: false });
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\necho "registry unreachable" >&2\nexit 1\n');
  const opts = { ...t.opts, npm };
  assert.equal(await runCycle(opts), 'idle');
  assert.equal(await runCycle(opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(await t.column('s'), 'Ready');
  assert.equal(count(t.events(), 'watch: waiting — no card session can start: installing cc-safety-net@2.9.6 failed'),
    1, t.events());
});

// --- Pausing ---------------------------------------------------------------------------------------------------

test('a paused watcher starts no session, and still lands and follows PRs', async () => {
  const followed = [];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }, { key: 'pr', type: 'story', column: 'In Review' }, { ...landingCard, key: 'l' }],
    script: { '*': ready },
    land: async ({ card, board }) => {
      await board.unlabel(card.id, 'ready-to-land');
      await board.moveCard(card.id, 'In Review', 'PR open');
      return { ok: true };
    },
    upkeep: async ({ rec, board, prs }) => {
      followed.push(rec.number);
      await board.moveCard(rec.cardId, 'Done', 'PR merged');
      prs.drop(rec.cardId);
      return 'done';
    },
  });
  blockedPr(t, 'pr', 'review');
  writePause(t.home, 'user');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.deepEqual(followed, [1]);
  assert.equal(await t.column('pr'), 'Done');
  assert.equal(await t.column('l'), 'In Review');
  assert.equal(await t.column('s'), 'Ready');
});

test('a paused watcher starts no fix session for a red PR', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async ({ rec, board, prs }) => {
      if (rec.phase !== 'ci') return 'skipped';
      await board.moveCard(rec.cardId, 'In Progress', 'CI red: fix try 1 of 2');
      prs.update(rec.cardId, { phase: 'fixing' });
      return 'fix';
    },
  });
  blockedPr(t, 's', 'ci');
  writePause(t.home, 'user');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=main']);
});

test('a pause is acknowledged in the status file once idle', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }, { key: 'b', type: 'story' }],
    script: { '*': [{ emit: 'check: gates — running' }, { sleep: 1500 }, ...done] } });
  const running = runCycle(t.opts);
  await waitFor(() => existsSync(join(t.state, 'status.json')) && t.status().current?.phase === 'check',
    'the check phase in status.json');
  const pause = writePause(t.home, 'update');
  assert.equal(t.status().watcherPaused, null);
  assert.equal(await running, 'ran');
  assert.equal(t.status().watcherPaused, null, 'the cycle that ran the card never saw the pause');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
  clearPause(t.home);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().watcherPaused, null);
});

test('a resumed watcher withdraws its acknowledgement before it starts a session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'check: gates — running' }, { sleep: 1500 }, ...done] } });
  writePause(t.home, 'user');
  await runCycle(t.opts);
  clearPause(t.home);
  const running = runCycle(t.opts);
  await waitFor(() => t.status().current, 'a card in status.json');
  assert.equal(t.status().watcherPaused, null);
  await running;
});

test('a new pause straight after another is acknowledged with its own start', async () => {
  const t = await setup();
  writePause(t.home, 'user', () => Date.UTC(2026, 0, 1));
  await runCycle(t.opts);
  const second = writePause(t.home, 'rotate', () => Date.UTC(2026, 0, 2));
  await runCycle(t.opts);
  assert.equal(t.status().watcherPaused.since, second.since);
});

test('a pause is acknowledged while Safety Net can not be installed', async () => {
  const t = await setup({ safetyNet: false });
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', '#!/bin/sh\necho "registry unreachable" >&2\nexit 1\n');
  const pause = writePause(t.home, 'update');
  assert.equal(await runCycle({ ...t.opts, npm }), 'idle');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

test('a pause and its end are each said once', async () => {
  const t = await setup();
  writePause(t.home, 'user', () => Date.UTC(2026, 0, 1));
  await runCycle(t.opts);
  await runCycle(t.opts);
  clearPause(t.home);
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.equal(count(t.events(), 'watch: paused — by user since 2026-01-01T00:00:00.000Z; no card session starts\n'), 1,
    t.events());
  assert.equal(count(t.events(), 'watch: pause ended\n'), 1, t.events());
});

test('an unreadable pause file pauses the watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(statePaths(t.home).pause, '{"since": "20');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.equal(t.status().watcherPaused.idle, true);
});

// --- runWatcher ------------------------------------------------------------------------------------------------

test('runWatcher refuses macOS; on Linux it warns once that cards run unsandboxed and writes watch.pid', async () => {
  const t = await setup();
  await assert.rejects(runWatcher({ ...t.opts, platform: 'darwin', sleep: async () => {} }),
    { name: 'MacosRefused', message: PLATFORM_REFUSAL });
  assert.equal(t.events(), '');
  const controller = new AbortController();
  let pidSeen = null;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1, sleep: async () => {
    pidSeen = readFileSync(join(t.state, 'watch.pid'), 'utf8').trim();
    controller.abort();
  } });
  assert.equal(pidSeen, String(process.pid));
  assert.equal(existsSync(join(t.state, 'watch.pid')), false, 'released on the way out');
  assert.equal(count(t.events(), `${UNSANDBOXED_WARNING}\n`), 1);
  assert.equal(UNSANDBOXED_WARNING, 'watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM');
});

// A plugin folder whose version a test can change, or take away with null.
function pluginOf(t, version) {
  const pluginDir = join(t.base, 'plugin');
  const file = join(pluginDir, '.claude-plugin', 'plugin.json');
  mkdirSync(dirname(file), { recursive: true });
  const set = (v) => (v === null ? rmSync(file, { force: true }) : writeFileSync(file, JSON.stringify({ version: v })));
  set(version);
  return { pluginDir, file, set };
}
// Runs the watcher until its first poll wait, or until it stops on its own.
async function watchUntilIdle(opts) {
  const controller = new AbortController();
  await runWatcher({ ...opts, signal: controller.signal, pollMs: () => 7777, sleep: async (ms) => {
    if (ms === 7777) controller.abort();
    else await sleep(ms);
  } });
}
// Every session starts by writing the version on disk, or taking it away with null, as an npm update would.
function updateDuringSession(t, { file }, version) {
  const scriptFile = join(t.base, 'script.json');
  const sh = version === null ? `rm -f '${file}'` : `printf '{"version": "${version}"}' > '${file}'`;
  const script = Object.entries(JSON.parse(readFileSync(scriptFile, 'utf8')));
  writeFileSync(scriptFile, JSON.stringify(Object.fromEntries(script.map(([k, actions]) => [k, [{ sh }, ...actions]]))));
  t.opts.env.FAKE_CLAUDE_SH_LOG = join(t.base, 'sh.log');
}

test('each start is logged with its version', async () => {
  for (const [version, said] of [['0.17.0', '0.17.0'], [null, 'unknown']]) {
    const t = await setup();
    const { pluginDir } = pluginOf(t, version);
    await watchUntilIdle({ ...t.opts, pluginDir });
    assert.deepEqual(t.events().split('\n').slice(0, 2), [`watch: started — temper ${said}`, UNSANDBOXED_WARNING]);
    assert.equal(t.status().version, version);
    await fake.close();
  }
});

test('a new version on disk stops the watcher before the next card', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await assert.rejects(watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir }),
    { name: 'VersionChanged', from: '0.17.0', to: '0.18.0' });
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.equal(await t.column('a'), 'Done', 'the card being built finished');
  assert.equal(await t.column('b'), 'Ready');
  assert.equal(count(t.events(), 'watch: installed version changed from 0.17.0 to 0.18.0, restarting\n'), 1, t.events());
  assert.equal(existsSync(join(t.state, 'watch.pid')), false, 'the next watcher can start');
});

test('a paused watcher lands what is finished, then restarts on a new version too', async () => {
  const landed = [];
  const t = await setup({ cards: [landingCard], land: async ({ card, board }) => {
    landed.push(card.ticket);
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: true };
  } });
  const plugin = pluginOf(t, '0.17.0');
  const opts = { ...t.opts, pluginDir: plugin.pluginDir };
  const pause = writePause(t.home, 'user');
  const land = opts.land;
  opts.land = async (given) => { plugin.set('0.18.0'); return land(given); };
  await assert.rejects(watchUntilIdle(opts), { name: 'VersionChanged' });
  assert.deepEqual(landed, ['KAN-1']);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

test('an unreadable version on disk never stops the watcher', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.prompts().length, 2);
  assert.doesNotMatch(t.events(), /installed version changed/);
  assert.equal(t.status().version, '0.17.0', 'the version it runs, not the one on disk');
});

test('a watcher whose own version could not be read restarts once one can be', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: { '*': done } });
  const plugin = pluginOf(t, null);
  updateDuringSession(t, plugin, '0.18.0');
  await assert.rejects(watchUntilIdle({ ...t.opts, pluginDir: plugin.pluginDir }),
    { name: 'VersionChanged', from: 'unknown', to: '0.18.0' });
});

test('runWatcher sleeps the poll interval only after a cycle with nothing to do', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const controller = new AbortController();
  const slept = [];
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: (ms) => {
    slept.push({ ms, sessions: t.calls().length });
    if (ms === 7777) controller.abort();
    return sleep(ms === 7777 ? 0 : ms);
  } });
  assert.deepEqual(slept.filter((s) => s.ms === 7777), [{ ms: 7777, sessions: 2 }]);
});

const DOWN = { status: 0, code: 'NETWORK', message: 'Kaneo request failed: ECONNREFUSED' };
const REFUSED = { status: 401, code: 'UNAUTHORIZED', message: 'Kaneo rejected the token (401)' };
// A client whose every request fails with `error` while `failing()` holds.
const failingClient = (t, error, failing = () => true) => ({ ...t.opts.client, request: async (...args) => {
  if (failing()) throw new KaneoError(error);
  return t.opts.client.request(...args);
} });

test('a Kaneo outage backs off from 65 s to a 10 min cap and says so once', async () => {
  const t = await setup();
  const controller = new AbortController();
  let slept = 0;
  const waits = [];
  const client = failingClient(t, DOWN, () => {
    if (waits.length === 7) return false;
    waits.push(slept);
    slept = 0;
    return waits.length < 7;
  });
  await runWatcher({ ...t.opts, client, signal: controller.signal, pollMs: () => 45_000, sleep: async (ms) => {
    assert.ok(ms <= 45_000, `slept ${ms} in one go`);
    slept += ms;
    if (waits.length === 7) controller.abort();
  } });
  assert.deepEqual(waits, [0, 65_000, 130_000, 260_000, 520_000, 600_000, 600_000]);
  assert.equal(count(t.events(), 'watch: waiting — Kaneo unreachable (Kaneo request failed: ECONNREFUSED)\n'), 1);
  assert.equal(count(t.events(), 'watch: resumed\n'), 1);
});

const LISTS = { queue: ['KAN-4'], prs: [{ ticket: 'KAN-2', url: 'https://github.com/o/app/pull/9', phase: 'ci' }],
  blocked: ['KAN-1'], paused: ['KAN-5'] };
const listsOf = ({ queue, prs, blocked, paused }) => ({ queue, prs, blocked, paused });
// What a watcher killed while it built KAN-3 leaves behind.
function leaveStatus(t) {
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'status.json'), JSON.stringify({ ...LISTS, current: { ticket: 'KAN-3', phase: 'build' } }));
}

test('a pause is acknowledged at the start and kept, with the last known lists, while Kaneo is unreachable', async () => {
  const t = await setup();
  leaveStatus(t);
  const pause = writePause(t.home, 'update');
  const controller = new AbortController();
  let atFirstRequest;
  const client = failingClient(t, DOWN, () => { atFirstRequest ??= t.status(); return true; });
  await runWatcher({ ...t.opts, client, signal: controller.signal, sleep: async () => controller.abort() });
  for (const status of [atFirstRequest, t.status()]) {
    assert.deepEqual(status.watcherPaused, { since: pause.since, idle: true });
    assert.equal(status.current, null);
    assert.equal(status.version, readVersion(ROOT));
    assert.deepEqual(listsOf(status), LISTS);
  }
});

test('a pause is acknowledged before the watcher exits on a rejected key', async () => {
  const t = await setup();
  leaveStatus(t);
  const pause = writePause(t.home, 'rotate');
  await assert.rejects(runWatcher({ ...t.opts, client: failingClient(t, REFUSED), sleep: async () => {} }),
    /Kaneo rejected the token/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
  assert.deepEqual(listsOf(t.status()), LISTS);
});

// Runs the watcher for one good cycle, then `change`, then a cycle that fails for good.
async function exitAfterChange(t, opts, change, expected) {
  let changed = false;
  await assert.rejects(runWatcher({ ...t.opts, ...opts(() => changed), signal: AbortSignal.timeout(20_000),
    sleep: async () => { if (!changed) { change(); changed = true; } } }), expected);
  assert.equal(changed, true);
}
// A missing claude is noticed at the start of a cycle, so its file is enough.
const leaving = (t) => [
  ['a rejected key', (failing) => ({ client: failingClient(t, REFUSED, failing) }), () => {}, /Kaneo rejected the token/],
  ['a missing claude', () => ({}), () => rmSync(t.opts.claude), { name: 'ClaudeMissing' }],
];

test('a pause written after the start is acknowledged before the watcher exits', async () => {
  for (const i of [0, 1]) {
    const t = await setup();
    const [how, opts, breakIt, expected] = leaving(t)[i];
    let pause;
    await exitAfterChange(t, opts, () => { pause = writePause(t.home, 'rotate'); breakIt(); }, expected);
    assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true }, how);
    await fake.close();
  }
});

test('a pause cleared after it was acknowledged is not left in the status when the watcher exits', async () => {
  for (const i of [0, 1]) {
    const t = await setup();
    const [how, opts, breakIt, expected] = leaving(t)[i];
    writePause(t.home, 'rotate');
    await exitAfterChange(t, opts, () => {
      assert.ok(t.status().watcherPaused, how);
      clearPause(t.home);
      breakIt();
    }, expected);
    assert.equal(t.status().watcherPaused, null, how);
    await fake.close();
  }
});

test('a session whose clean-up fails still frees the watcher once its processes are gone', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const pidFile = join(t.state, 'cards', 'KAN-1.pid');
  t.opts.env.FAKE_CLAUDE_SH_LOG = join(t.base, 'sh.log');
  // A folder in the pid file's place can't be removed as a file.
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ sh: `rm -f '${pidFile}' && mkdir '${pidFile}'` }, result()] }));
  const controller = new AbortController();
  let pause;
  let naps = 0;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1000, sleep: async (ms) => {
    await sleep(Math.min(ms, 50));
    if (ms !== 1000) return;
    pause ??= writePause(t.home, 'update');
    naps += 1;
    if (naps === 10 || t.status().watcherPaused) controller.abort();
  } });
  assert.match(t.events(), /watch: waiting — cycle failed/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
});

test('a pause written during a back-off is acknowledged within a poll, with the lists of the last good cycle', async () => {
  const t = await setup({ cards: [{ key: 'b', type: 'story', column: 'Blocked' },
    { key: 'p', type: 'story', column: 'Backlog', labels: ['Paused'] }] });
  const controller = new AbortController();
  const ends = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
  let down = false;
  let tries = 0;
  let pause;
  await runWatcher({ ...t.opts, client: failingClient(t, DOWN, () => { if (down) tries += 1; return down; }),
    signal: ends, pollMs: () => 45_000, sleep: async () => {
      if (!down) down = true;
      else if (!pause) pause = writePause(t.home, 'update');
      else controller.abort();
    } });
  assert.equal(tries, 1, 'before Kaneo is asked again');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.deepEqual(listsOf(t.status()), { queue: [], prs: [], blocked: ['KAN-1'], paused: ['KAN-2'] });
});

test('a new version on disk restarts the watcher while Kaneo is unreachable, during a back-off too', async () => {
  for (const sleepsBefore of [0, 1]) {
    const t = await setup();
    const plugin = pluginOf(t, '0.17.0');
    let slept = 0;
    let tries = 0;
    const client = failingClient(t, DOWN, () => {
      tries += 1;
      if (!sleepsBefore) plugin.set('0.18.0');
      return true;
    });
    await assert.rejects(runWatcher({ ...t.opts, client, pluginDir: plugin.pluginDir, pollMs: () => 45_000,
      signal: AbortSignal.timeout(20_000), sleep: async () => { slept += 1; plugin.set('0.18.0'); await sleep(1); } }),
    { name: 'VersionChanged', from: '0.17.0', to: '0.18.0' });
    assert.equal(slept, sleepsBefore);
    assert.equal(tries, 1);
    await fake.close();
  }
});

test('a cycle that fails during a card session stops the session before a pause is acknowledged', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { killGraceMs: 5_000 } });
  const cleaned = join(t.base, 'cleaned');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ onTerm: { file: cleaned, ms: 400 } }, { emit: 'build: task 1/1 — go' }, { sleep: 30_000 }] }));
  const controller = new AbortController();
  let pause;
  let early = false;
  const sampler = setInterval(() => {
    if (pause && t.status().watcherPaused && !existsSync(cleaned)) early = true;
  }, 10);
  try {
    await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 45_000, sleep: async (ms) => {
      if (ms === 45_000) { controller.abort(); return; }
      await sleep(ms);
      if (pause || t.status().current?.phase !== 'build') return;
      pause = writePause(t.home, 'update');
      throw new Error('boom');
    } });
  } finally {
    clearInterval(sampler);
    for (const { pid } of t.calls()) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
  assert.equal(early, false, 'acknowledged while the session was being stopped');
  assert.equal(existsSync(cleaned), true, 'the session was stopped, with its grace');
  assert.match(t.events(), /watch: waiting — cycle failed \(boom\)/);
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
  assert.equal(t.status().current, null);
});

test('a progress line read after the session was reaped does not bring its card back to the status', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const go = join(t.base, 'go');
  writeFileSync(join(t.base, 'script.json'), JSON.stringify({
    '*': [{ lateLine: 'check: gates — late', after: go }, ...done] }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.status().current, null);
  writeFileSync(go, '');
  await waitFor(() => t.events().includes('KAN-1 check: gates — late'), 'the late line');
  assert.equal(t.status().current, null);
});

test('a rejected token or a missing claude stops runWatcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const client = { ...t.opts.client, request: async () => {
    throw new KaneoError({ status: 401, code: 'UNAUTHORIZED', message: 'Kaneo rejected the token (401)' }); } };
  await assert.rejects(runWatcher({ ...t.opts, client, sleep: async () => {} }), /Kaneo rejected the token/);
  await assert.rejects(runWatcher({ ...t.opts, claude: join(t.base, 'missing', 'claude'), sleep: async () => {} }),
    /claude not found/);
  await assert.rejects(runCycle({ ...t.opts, claude: join(t.base, 'missing', 'claude') }), /claude not found/);
  assert.equal(await t.column('s'), 'Ready');
});

test('a leftover card session is stopped when the watcher starts; one not carrying its run id is left', async () => {
  const t = await setup();
  const pidFile = join(t.state, 'cards', 'KAN-1.pid');
  mkdirSync(dirname(pidFile), { recursive: true });
  // Node, not /bin/sh: macOS hides a system binary's environment from ps -E.
  const group = "require('child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); setInterval(() => {}, 1000)";
  const leftover = spawn(process.execPath, ['-e', group],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'abc123' } });
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'other' } });
  try {
    await sleep(200);
    writeFileSync(pidFile, `${leftover.pid} abc123\n`);
    writeFileSync(join(t.state, 'cards', 'KAN-2.pid'), `${stranger.pid} abc123\n`);
    const stopped = new AbortController();
    stopped.abort();
    await runWatcher({ ...t.opts, signal: stopped.signal });
    await waitFor(() => !alive(leftover.pid), 'the leftover to die', { tries: 200 });
    assert.match(t.events(), /^watch: stopped a leftover card session$/m);
    assert.equal(alive(stranger.pid), true);
    assert.match(t.events(), new RegExp(`^watch: note — cards/KAN-2\\.pid names process ${stranger.pid}, `
      + "which can't be shown to be a card session; left it running$", 'm'));
    assert.equal(existsSync(pidFile), false);
  } finally {
    for (const pid of [leftover.pid, stranger.pid]) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
});

test('a card in Ready without a type label is noted once and never run', async () => {
  const t = await setup();
  const mine = fake.state.addTask({ projectId: t.kan.project.id, title: 'by hand', column: 'Ready' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), `watch: note — card KAN-${mine.number} is in Ready without a type: label; `
    + 'it won\'t be built\n'), 1);
  assert.equal(t.calls().length, 0);
});

test('idling says how many cards are Blocked, once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', column: 'Blocked' }], other: [{ key: 'b', type: 'story', column: 'Blocked' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(count(t.events(), 'watch: idle — 2 Blocked, nothing Ready\n'), 1);
});

const entriesOf = (t, key, prefix = 'temper: ') => fake.state.timeEntries
  .filter((e) => e.taskId === t.tasks[key].id && e.description.startsWith(prefix));
const landingCard = { key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] };
const landing = (land) => setup({ cards: [landingCard], script: { '*': ready }, land });

test('a card session logs one time entry with its tokens and cost', async () => {
  const resultEvent = { total_cost_usd: 1.25, modelUsage: { a: { inputTokens: 1010, outputTokens: 205 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  await runCycle(t.opts);
  const [entry, ...rest] = entriesOf(t, 's');
  assert.equal(rest.length, 0);
  assert.equal(entry.description, 'temper: card session — tokens in 1010 / out 205, $1.25');
  assert.ok(Date.parse(entry.startTime) <= Date.parse(entry.endTime));
  assert.ok(t.comments('s').some((c) => c.includes('Duration ')));
});

test('a session with no result still logs its time, with its figures unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }] } });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
  assert.ok(t.comments('s').some((c) => /Duration \d+ min, tokens unknown, cost unknown$/m.test(c)));
});

test('a refused time entry is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  fake.state.refuseTimeEntries = true;
  await runCycle(t.opts);
  assert.match(t.events(), /watch: note — time entry for KAN-1 failed: /);
  assert.equal(await t.column('s'), 'Done');
  assert.ok(t.comments('s').some((c) => c.includes('Duration ')));
});

test('a land logs one landing entry', async () => {
  const t = await landing(async ({ card, board }) => { await board.unlabel(card.id, 'ready-to-land'); return { ok: true }; });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description), ['temper: landing — landed']);
});

test('a failed land logs its reason', async () => {
  const t = await landing(failingLand);
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: gate red']);
});

test('a skipped land logs nothing', async () => {
  const t = await landing(async ({ card, board }) => {
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: false, skip: true, reason: 'x' };
  });
  await runCycle(t.opts);
  assert.equal(entriesOf(t, 's', 'temper: landing').length, 0);
});

test('a land that throws logs its time as failed', async () => {
  const t = await landing(async () => { throw new Error('Kaneo hiccup'); });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: Kaneo hiccup']);
});

test('a session and a land cut short by a stop log the time they took', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await running;
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
  await fake.close();

  const l = await landing(async () => ({ ok: false, reason: 'stopped', aborted: true }));
  await runCycle(l.opts);
  assert.equal(entriesOf(l, 's', 'temper: landing — stopped').length, 1);
});

const costing = (usd, ms, ...actions) => [{ advanceClock: ms }, ...actions,
  { resultEvent: { total_cost_usd: usd, usage: { input_tokens: 1000, output_tokens: 10 } } }];
const tableOf = (description) => Object.fromEntries(description.split('\n').filter((l) => /^\| (\*\*Total|KAN-)/.test(l))
  .map((l) => l.slice(2, -2).split(' | ')).map(([ticket, ...cells]) => [ticket, cells]));
async function untilIdle(opts) {
  for (let i = 0; i < 20; i++) if (await runCycle(opts) === 'idle') return;
  assert.fail('the watcher never went idle');
}

test("the Initiative's description adds up the time and cost of its whole tree", async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', description: 'The ask.\n\n## Notes\n\nKeep me.' },
      { key: 'epic', type: 'epic', column: 'Backlog', title: 'Checkout', parent: 'init' },
      { key: 'a', type: 'story', title: 'Pay', parent: 'epic' },
      { key: 'b', type: 'story', title: 'Refund', parent: 'epic' },
    ],
    script: {
      'KAN-3#1': costing(1, 60_000, { move: 'Blocked' }),
      'KAN-3#2': costing(0.5, 30_000, { label: 'ready-to-land' }),
      'KAN-4': [{ advanceClock: 120_000 }, { move: 'Done' }],
      'KAN-2': costing(0.25, 20_000, { move: 'Done' }),
      'KAN-1': costing(0.1, 10_000, { label: 'wrapped' }),
    },
    limits: { stallMs: 1e9, endGraceMs: 1e9 },
    land: async ({ card, board }) => {
      await board.moveCard(card.id, 'Done');
      await board.unlabel(card.id, 'ready-to-land');
      return { ok: true };
    },
    upkeep: async () => 'waiting',
  });
  const description = async () => (await t.card('init')).description;

  await untilIdle(t.opts);
  assert.deepEqual([await t.column('a'), await t.column('init')], ['Blocked', 'Blocked']);
  let table = tableOf(await description());
  assert.deepEqual([table['KAN-3'][2], table['KAN-3'][3], table['KAN-3'][6]], ['Blocked', '1', '$1.00']);
  assert.deepEqual(table['**Total**'].slice(3, 4), ['1']);

  await t.move('a', 'Ready');
  await untilIdle(t.opts);
  const text = await description();
  table = tableOf(text);
  const pick = (ticket) => [2, 3, 5, 6].map((i) => table[ticket][i]);
  assert.deepEqual(Object.keys(table), ['KAN-2', 'KAN-3', 'KAN-4', 'KAN-1', '**Total**']);
  assert.deepEqual(pick('KAN-3'), ['Done', '2 + 1 landing', '2,000 / 20', '$1.50']);
  assert.deepEqual(pick('KAN-4'), ['Done', '1', 'unknown', 'unknown']);
  assert.deepEqual(pick('KAN-2'), ['Done', '4 + 1 landing', '3,000 / 30 + 1 unknown', '$1.75 + 1 unknown']);
  assert.deepEqual(pick('KAN-1').slice(1), ['1', '1,000 / 10', '$0.10']);
  assert.deepEqual(table['**Total**'].slice(3, 4).concat(table['**Total**'].slice(5)),
    ['5 + 1 landing', '4,000 / 40 + 1 unknown', '$1.85 + 1 unknown']);
  const seconds = fake.state.timeEntries.reduce((sum, e) => sum + e.duration, 0);
  assert.ok(seconds >= 240);
  assert.equal(table['**Total**'][4], `${Math.floor(seconds / 60)}m ${seconds % 60}s`);

  assert.equal(count(text, '## Time and cost'), 1);
  assert.ok(text.includes('The ask.\n\n## Notes\n\nKeep me.\n\n## Time and cost\n'), text);
  assert.equal(entriesOf(t, 'init').length, 1, "only the Initiative's own session is on it");
});

test('time and cost that cannot be read is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 'init', type: 'initiative', column: 'In Progress', description: 'The ask.' },
    { key: 's', type: 'story', parent: 'init' }], script: { 'KAN-2': done } });
  fake.state.refuseTimeEntryReads = true;
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /watch: note — time and cost of KAN-1 failed: time entries are down/);
  assert.equal(await t.column('s'), 'Done');
  assert.equal((await t.card('init')).description, 'The ask.');
});

test("a move by PR upkeep shows in the section's statuses", async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Review', labels: ['wrapped'], description: 'PR: u' }],
    upkeep: async ({ rec, board, prs }) => {
      await board.moveCard(rec.cardId, 'Done');
      prs.drop(rec.cardId);
      return 'done';
    },
  });
  blockedPr(t, 'init', 'review');
  await runCycle(t.opts);
  assert.equal(tableOf((await t.card('init')).description)['KAN-1'][2], 'Done');
});
