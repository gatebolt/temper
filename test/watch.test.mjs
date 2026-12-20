import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { IDENTITY } from './helpers/board-fixture.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeIncus } from './helpers/fake-incus.mjs';
import { INCUS } from './helpers/fake-vm.ts';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { alive } from './helpers/alive.mjs';
import { unstamp } from './helpers/events.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { createClient } from '../lib/kaneo.ts';
import { createBoard, MOVE_MARKER } from '../lib/board.ts';
import { withSession } from '../lib/kaneo-auth.ts';
import { keyNames } from '../lib/keys.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.ts';
import { githubHost } from '../lib/githost/github.ts';
import { isStateName, mirrorDir, statePaths } from '../lib/paths.ts';
import { SAFETY_NET_VERSION } from '../lib/safety-net.ts';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import { readVersion } from '../lib/version.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import {
  FIX_LINE, SANDBOX_NOT_BUILT, SANDBOX_UNFINISHED_WARNING, UNSANDBOXED_WARNING, readWatchSettings, runCycle, runWatcher, supervisionTick,
} from '../lib/watch.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { FIXTURE_FACTS, breakLineMidFile, installFixture } from './helpers/agent-tree-fixtures.ts';
import { temperProcess } from './helpers/temper-process.ts';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const TOKEN = 'tok-WATCH-SECRET-987';
const BOT_EMAIL = 'ai-snr-dev@gatebolt.com';
const BOT_PASSWORD = 'bot-pass-SECRET';
// Key names carry a hash of the host.
const HOST = hostname();
const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NAMES = keyNames(HOST);
const TAG = NAMES.watcher(0).split(' ')[0];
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
// The bot is AI Snr Dev, a member of ws1 with exactly the agreed rights. `appIn: 'ws2'` puts APP in a second
// workspace, where the bot is no member until the test says (`t.giveBot`).
async function setup({
  cards = [], other = [], script = {}, limits = {}, watch, gates = 'true', safetyNet = true, land, upkeep,
  appIn = 'ws1',
} = {}) {
  // The watcher's client runs unthrottled here (perMinute: Infinity) to keep the suite fast, so the fake's per-key
  // limit is lifted with it.
  fake = await startFakeKaneo({ token: TOKEN, keyRequestsPerMinute: Infinity });
  const base = tempDir('temper-watch-');
  const home = join(base, 'home');
  mkdirSync(join(home, '.config', 'temper'), { recursive: true, mode: 0o700 });
  // temper-board run by hand reads the user's key file; the watcher and its card sessions never do.
  const keyFile = join(home, '.config', 'temper', 'kaneo');
  writeFileSync(keyFile, `url=${fake.url}\nkey=${TOKEN}\n`, { mode: 0o600 });
  const botFile = join(home, '.config', 'temper', 'kaneo-bot');
  writeFileSync(botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\npassword=${BOT_PASSWORD}\n`, { mode: 0o600 });
  const giveBot = (workspaceId, rights = BOT_RIGHTS) => {
    for (const [resource, actions] of Object.entries(rights)) {
      for (const action of actions) fake.state.setRole(workspaceId, BOT_ROLE, `${resource}:${action}`);
    }
    if (!fake.state.members.some((x) => x.workspaceId === workspaceId && x.userId === 'u_bot')) {
      fake.state.addMember(workspaceId, 'u_bot', BOT_ROLE);
    }
  };
  giveBot('ws1');
  if (appIn !== 'ws1') {
    fake.state.workspaces.push({ id: appIn, name: 'Other' });
    fake.state.addMember(appIn, 'u_owner', 'owner');
  }
  if (watch !== undefined) writeFileSync(join(home, '.config', 'temper', 'watch.json'), watch);
  // The test's own reads and writes act as the owner; the watcher signs in as the bot.
  const client = createClient({ url: fake.url, token: TOKEN, perMinute: Infinity });

  const repos = {};
  const hosts = {};
  const boards = [];
  for (const [i, { slug, repo, list, workspaceId }] of [
    { slug: 'kan', repo: 'o/app', list: cards, workspaceId: 'ws1' },
    { slug: 'app', repo: 'o/other', list: other, workspaceId: appIn }].entries()) {
    const project = fake.state.addProject({ slug, name: slug.toUpperCase(), description: `GitHub: ${repo}\nNotes.`,
      workspaceId });
    const board = createBoard({ client, projectId: project.id, workspaceId });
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
        description: c.description ?? '', labels: [`type:${c.type}`, ...(c.labels ?? [])], position: c.position,
        userId: c.createdBy });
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
    home, env, claude, pluginDir: ROOT, perMinute: Infinity,
    hostFor: (repo) => hosts[repo],
    limits: { stallMs: 10_000, fixRounds: 3, killGraceMs: 300, tickMs: 15, refusalWaitMs: 5, ...limits },
    pollMs: () => 5, sleep, now: () => started + (Date.now() - started) + fakeMs(), platform: 'linux',
    ...(land ? { land } : {}), ...(upkeep ? { upkeep } : {}),
  };
  const [kan, app] = boards;
  const cardOf = (key) => fake.state.tasks.find((x) => x.id === tasks[key].id);
  const boardOf = (key) => boards.find((b) => b.project.id === tasks[key].projectId).board;
  return {
    opts, base, home, state, keyFile, botFile, tasks, repos, hosts, env, kan, app, clockFile, client, giveBot,
    clone: (repo = 'o/app') => join(home, '.local', 'share', 'temper-watch', 'repos', ...repo.split('/')),
    events: () => (existsSync(join(state, 'events.log')) ? unstamp(readFileSync(join(state, 'events.log'), 'utf8')) : ''),
    calls: () => (existsSync(callLog) ? readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []),
    prompts: () => (existsSync(callLog)
      ? readFileSync(callLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).argv[1]) : []),
    card: (key) => boardOf(key).getCard(tasks[key].id),
    column: async (key) => (await boardOf(key).getCard(tasks[key].id)).column,
    comments: (key) => fake.state.comments.filter((c) => c.taskId === cardOf(key).id).map((c) => c.content),
    move: (key, column) => boardOf(key).moveCard(tasks[key].id, column),
    // Alice, a second person in ws1, moves a card with a key of her own.
    moveAsAlice: (key, column) => {
      const aliceKey = 'kan_alice-key';
      if (!fake.state.keys.some((k) => k.key === aliceKey)) {
        fake.state.keys.push({ id: 'k_alice', userId: 'u_alice', name: 'alice', key: aliceKey,
          expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
        fake.state.addMember('ws1', 'u_alice', 'member');
        fake.state.setRole('ws1', 'member', 'task:update');
      }
      const alice = createClient({ url: fake.url, token: aliceKey, perMinute: Infinity });
      return createBoard({ client: alice, projectId: tasks[key].projectId, workspaceId: 'ws1' })
        .moveCard(tasks[key].id, column);
    },
    assignee: (key) => cardOf(key).assigneeId ?? null,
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
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.head, pr.base, pr.title], ['feat/kan-1-add-thing', 'main', 'feat(KAN-1): add thing']);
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
  // ~/.claude is the (fake) claude's own, where it keeps its transcripts.
  assert.deepEqual(readdirSync(t.home).sort(), ['.claude', '.config', '.local']);
  assert.deepEqual(readdirSync(join(t.home, '.claude')), ['projects']);
  assert.deepEqual(readdirSync(join(t.home, '.config', 'temper')).sort(), ['kaneo', 'kaneo-bot']);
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

test('status.json names each board whose clone or mirror can not be opened, with why and how to put it right', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  const skipped = async () => {
    assert.equal(await runCycle(t.opts), 'idle');
    return t.status().skipped;
  };
  const kan = (reason, fix) => [{ name: 'KAN (o/app)', reason, passes: false, fix }];
  assert.deepEqual(await skipped(), []);
  const notes = join(t.clone(), 'notes.txt');
  writeFileSync(notes, 'mine\n');
  assert.deepEqual(await skipped(), kan('clone has uncommitted changes',
    `git -C "${t.clone()}" status shows them: move them elsewhere, or undo them`));
  rmSync(notes);
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'side']);
  assert.deepEqual(await skipped(), kan('clone is not on main', `git -C "${t.clone()}" switch main`));
  git(['-C', t.clone(), 'checkout', '-q', 'main']);
  git(['-C', t.clone(), 'config', 'core.fsmonitor', '/nonexistent/hook']);
  assert.deepEqual(await skipped(), kan('clone git config has core.fsmonitor; remove it', null));
  git(['-C', t.clone(), 'config', '--unset', 'core.fsmonitor']);
  const mirror = mirrorDir(t.home, 'o/app');
  git(['--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  assert.deepEqual(await skipped(), kan(`mirror ${mirror} has config the watcher didn't write (http.proxy); `
    + 'remove the mirror and the watcher rebuilds it', null));
  git(['--git-dir', mirror, 'config', '--unset', 'http.proxy']);
  assert.deepEqual(await skipped(), []);
  fake.state.projects[0].description = 'GitHub: ../../etc';
  assert.deepEqual(await skipped(), [{ name: 'KAN (../../etc)', reason: '../../etc is not owner/repo', passes: false,
    fix: "correct the GitHub: line in the project's description in Kaneo" }]);
});

test('a repo that can not be fetched is in status.json as one that is tried again, without a secret', async () => {
  const t = await setup();
  const host = { ...t.hosts['o/app'], fetch: () => { throw new Error(`no route for ${BOT_PASSWORD}`); } };
  const hostFor = (repo) => (repo === 'o/app' ? host : t.hosts[repo]);
  assert.equal(await runCycle({ ...t.opts, hostFor }), 'idle');
  assert.deepEqual(t.status().skipped,
    [{ name: 'KAN (o/app)', reason: 'could not fetch: no route for ***', passes: true, fix: null }]);
});

test('a clone whose main has commits of its own is in status.json with how to put it right', async () => {
  const t = await setup();
  assert.equal(await runCycle(t.opts), 'idle');
  const { seed } = t.repos['o/app'];
  for (const dir of [seed, t.clone()]) git([...ID, '-C', dir, 'commit', '-q', '--allow-empty', '-m', `in ${dir}`]);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  assert.equal(await runCycle(t.opts), 'idle');
  const [{ reason, passes, fix }] = t.status().skipped;
  assert.match(reason, /^clone's main does not fast-forward to origin\/main: /);
  assert.deepEqual([passes, fix], [false, `git -C "${t.clone()}" log origin/main..main shows what only it has: save that `
    + `elsewhere, then git -C "${t.clone()}" reset --hard origin/main`]);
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

test('tool events alone keep a card alive past the stall limit', async () => {
  const toolEvent = { raw: JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }) };
  const tools = Array.from({ length: 8 }, () => [toolEvent, { sleep: 40 }, { advanceClock: 5 * MIN }]).flat();
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': [...tools, ...ready] },
    limits: { stallMs: 20 * MIN },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 40 * MIN);
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('with a stall time set, silence past it stops the session', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — budget exceeded — stall 20 min$/m);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('a quiet session gets a still running line naming the deepest running command, every 5 minutes', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 2/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, { advanceClock: 5 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still running: /.test(l));
  assert.equal(quiet.length, 2, t.events());
  for (const l of quiet) assert.match(l, /^KAN-1 build: task 2\/5 — still running: pnpm test \(\d+ min\)$/);
});

test('a session that posts its own line between quiet spells gets a fresh watcher line naming the new step', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } },
      { emit: 'build: task 1/5 — email sign-in' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 },
      { emit: 'build: task 2/5 — reset tokens' }, { sleep: 200 },
      { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const quiet = t.events().split('\n').filter((l) => / — still (running|working)/.test(l));
  assert.equal(quiet.length, 2, t.events());
  assert.match(quiet[0], /^KAN-1 build: task 1\/5 — still /);
  assert.match(quiet[1], /^KAN-1 build: task 2\/5 — still /);
});

test('a session that keeps posting gets no watcher line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const steps = Array.from({ length: 4 }, (_, i) => [{ emit: `build: task ${i + 1}/4 — go` }, { sleep: 100 }, { advanceClock: 4 * MIN }]).flat();
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...steps, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.doesNotMatch(t.events(), /still (running|working)/);
});

test('a quiet session with no transcript gets a still working line', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
});

test('a quiet session too large to read gets a still working line', async () => {
  const fixture = installFixture('running', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: null, quietMs: 5 * MIN, treeLimitBytes: 1000 },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
  assert.doesNotMatch(t.events(), /still running/);
});

test('a quiet session with a long, multi-line open command shows its first line cut to 60 characters', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  const first = `pnpm test ${'x'.repeat(80)}`;
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: `${first}\necho second line` } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file, dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const line = t.events().split('\n').find((l) => / — still running: /.test(l)) ?? '';
  const shown = /still running: (.*) \(\d+ min\)$/.exec(line)?.[1] ?? '';
  assert.match(shown, /^pnpm test x+…$/, line);
  assert.equal(shown.length, 60, line);
  assert.doesNotMatch(line, /second line/);
});

test('a quiet session whose only open call is an Agent call gets a still working line', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'build it', prompt: 'go' } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: null, quietMs: 5 * MIN },
    script: { '*': [{ tree: { file, dir } }, { advanceClock: 6 * MIN }, { sleep: 200 }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 card: session — still working \(\d+ min since last line\)$/m);
  assert.doesNotMatch(t.events(), /still running/);
});

test('watcher lines don\'t keep a stalled session alive', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    limits: { stallMs: undefined, quietMs: 5 * MIN }, watch: '{ "stallMinutes": 20 }',
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 200 },
      ...Array.from({ length: 5 }, () => [{ advanceClock: 5 * MIN }, { sleep: 200 }]).flat(), { sleep: 20_000 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /still working/);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: budget exceeded — stall 20 min. Got to: KAN-1 build: task 1/1 — start'),
    t.comments('s').join('\n'));
});

test('a stopped session records its tokens from its transcript, with cost unknown', async () => {
  const msg = (output) => JSON.stringify({ type: 'assistant', message: {
    id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, output_tokens: output } } });
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ transcript: `${msg(4)}\n${msg(50)}\n` }, { emit: 'build: task 1/1 — start' }, { sleep: 300 },
      { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => /tokens in 100 \/ out 50 · cost unknown/.test(c)), t.comments('s').join('\n'));
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens in 100 / out 50, cost unknown']);
});

test('each session adds one line to sessions.jsonl', async () => {
  const resultEvent = { total_cost_usd: 0.6, modelUsage: { 'claude-opus-5-5': { inputTokens: 10, cacheReadInputTokens: 90, outputTokens: 50 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, { label: 'ready-to-land' }, { resultEvent }] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  assert.equal(await runCycle({ ...t.opts, pluginDir }), 'ran');
  const lines = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.match(line.session, /^[0-9a-f-]{36}$/);
  assert.equal(typeof line.minutes, 'number');
  assert.match(line.at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...line, session: null, minutes: null, at: null }, { at: null, repo: 'o/app', ticket: 'KAN-1', type: 'story',
    session: null, temper: '0.17.0', minutes: null, outcome: 'ready to land', tokens: { 'claude-opus-5-5': { in: 100, out: 50 } }, costUsd: 0.6 });
});

test('a stalled session adds its line with the outcome stalled and no cost', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  const [line, ...rest] = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(rest.length, 0);
  assert.equal(line.outcome, 'stalled');
  assert.equal(line.costUsd, null);
});

test('a session log that cannot be written is only a note, and the session comment is still posted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ label: 'ready-to-land' }, result()] } });
  mkdirSync(join(t.state, 'sessions.jsonl'), { recursive: true });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^KAN-1 watch: note — session log not written: /m);
  assert.equal(t.comments('s').filter((c) => /^🔧 temper: Session /.test(c)).length, 1, t.comments('s').join('\n'));
});

test('a transcript that cannot be read leaves the tokens unknown and the card going', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: undefined }, watch: '{ "stallMinutes": 20 }',
  });
  // Once the session has written its transcript, swap the file for a directory, so reading it fails.
  const projects = join(t.opts.home, '.claude', 'projects');
  const spoil = () => {
    if (!existsSync(projects)) return;
    for (const d of readdirSync(projects)) for (const f of readdirSync(join(projects, d))) {
      const file = join(projects, d, f);
      if (f.endsWith('.jsonl') && statSync(file).isFile() && statSync(file).size > 0) { rmSync(file); mkdirSync(file); }
    }
  };
  assert.equal(await runCycle({ ...t.opts, sleep: (ms) => { spoil(); return sleep(ms); } }), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.events(), /^KAN-1 watch: note — tokens not read: /m);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
});

test('with no stall time, hours of silence do not stop the session', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { stallMs: undefined },
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { advanceClock: 5 * 60 * MIN }, { sleep: 300 }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('the supervise tick is 30 s with no stall time and a quarter of it otherwise', () => {
  assert.equal(supervisionTick(null), 30_000);
  assert.equal(supervisionTick(20 * MIN), 30_000);
  assert.equal(supervisionTick(60_000), 15_000);
});

test('a running session is supervised every 30 s when no stall time is set', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], limits: { stallMs: undefined, tickMs: undefined },
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, ...ready] },
  });
  const asked = [];
  // Ask for the real tick, wait only a moment, so the loop is seen without waiting 30 s.
  const sleepFast = (ms) => { asked.push(ms); return sleep(Math.min(ms, 20)); };
  assert.equal(await runCycle({ ...t.opts, sleep: sleepFast }), 'ran');
  assert.ok(asked.includes(30_000), `asked for ${[...new Set(asked)].join(', ')}`);
});

test('a watch.json that already sets cardCostLimitUsd keeps that limit', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }], watch: '{ "cardCostLimitUsd": 25 }',
    script: { 'KAN-1': [
      { board: ['card-create', { type: 'bug', title: 'flow breaks', column: 'Backlog' }] },
      { board: ['card-link', { source: '#2', target: '#1', type: 'blocks' }] },
      { move: 'In Progress' }, { resultEvent: { total_cost_usd: 30, usage: {} } }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(blockedNote(t, 'epic', 'Needs you: budget exceeded — cost $30.00 of $25.00'), t.comments('epic').join('\n'));
});

test('with no cost limit a card is never blocked for cost', async () => {
  const session = [{ label: 'ready-to-land' }, { resultEvent: { total_cost_usd: 1000, usage: {} } }];
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': session }, land: failingLand });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').costUsd, 2000);
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 5000,
    tokens: { input: 0, output: 0 } }));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 3);
  assert.doesNotMatch(t.events(), /budget exceeded/);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('watch.json: stallMinutes and cardCostLimitUsd are read, null is off, bad values are refused', () => {
  const base = tempDir('temper-watch-settings-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  const write = (text) => writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  write('{"stallMinutes": 30, "cardCostLimitUsd": 40}');
  const read = readWatchSettings({ home: base });
  assert.equal(read.stallMinutes, 30);
  assert.equal(read.cardCostLimitUsd, 40);
  write('{"stallMinutes": null, "cardCostLimitUsd": null}');
  assert.equal(readWatchSettings({ home: base }).stallMinutes, null);
  assert.equal(readWatchSettings({ home: base }).cardCostLimitUsd, null);
  for (const bad of ['0', '-5', '2.5', '"30"', '1e20']) {
    write(`{"stallMinutes": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /stallMinutes must be a positive whole number of minutes/, bad);
  }
  for (const bad of ['0', '-1', '"abc"', '1e999']) {
    write(`{"cardCostLimitUsd": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number of US dollars/, bad);
  }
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

test('a caller passing null for the cost limit overrides watch.json', async () => {
  const session = [{ label: 'ready-to-land' }, { resultEvent: { total_cost_usd: 5, usage: {} } }];
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': session }, land: failingLand,
    limits: { cardCostLimitUsd: null }, watch: '{ "cardCostLimitUsd": 1 }',
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').costUsd, 10);
  assert.doesNotMatch(t.events(), /budget exceeded/);
  assert.notEqual(await t.column('s'), 'Blocked');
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

test('watch.json: missing gives limits that changing does not carry to the next read', () => {
  const base = tempDir('temper-watch-settings-');
  readWatchSettings({ home: base }).sandboxLimits.cpus = 99;
  assert.equal(readWatchSettings({ home: base }).sandboxLimits.cpus, 4);
});

test('watch.json: missing gives the defaults, bad values a clear error', async () => {
  const base = tempDir('temper-watch-settings-');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: null, stallMinutes: null, uploadLimitBytes: 10 * 1024 * 1024, sandbox: 'off', watch: null,
    autoUpdate: 'on', sandboxLimits: { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 } });
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": 3 }');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: 3, stallMinutes: null, uploadLimitBytes: 10 * 1024 * 1024, sandbox: 'off', watch: null,
    autoUpdate: 'on',
    sandboxLimits: { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 } });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "watch": ["GateBolt/*"] }');
  assert.deepEqual(readWatchSettings({ home: base }).watch, ['GateBolt/*']);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "watch": [] }');
  assert.throws(() => readWatchSettings({ home: base }), /watch must list at least one entry/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ nope');
  assert.throws(() => readWatchSettings({ home: base }), /~\/\.config\/temper\/watch\.json is not valid JSON/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": -1 }');
  assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "uploadLimitBytes": 0 }');
  assert.throws(() => readWatchSettings({ home: base }), /uploadLimitBytes must be a positive number/);
  for (const type of ['off', 'incus']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), `{ "sandbox": "${type}" }`);
    assert.equal(readWatchSettings({ home: base }).sandbox, type);
  }
  for (const bad of ['true', 'false', '"on"', '"yes"', 'null']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), `{ "sandbox": ${bad} }`);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json: sandbox must be one of "off", "incus"' }, bad);
  }
  for (const notObject of ['[]', '[1]', 'null', '1', '"x"']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), notObject);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json must hold a JSON object' }, notObject);
  }
});

test('readWatchSettings reads autoUpdate: on unless set off, and takes only on or off', () => {
  const base = tempDir('temper-watch-autoupdate-');
  const file = join(base, '.config', 'temper', 'watch.json');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'on');
  writeFileSync(file, '{}');
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'on');
  writeFileSync(file, '{"autoUpdate":"off"}');
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'off');
  for (const bad of ['"yes"', 'true', '1']) {
    writeFileSync(file, `{ "autoUpdate": ${bad} }`);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json: autoUpdate must be on or off' }, bad);
  }
});

test('readWatchSettings merges sandboxLimits over the defaults, key by key', () => {
  const base = tempDir('temper-watch-limits-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "sandboxLimits": { "memory": "4GiB", "processes": 500 } }');
  assert.deepEqual(readWatchSettings({ home: base }).sandboxLimits, { memory: '4GiB', cpus: 4, disk: '40GiB', processes: 500 });
});

test('readWatchSettings refuses a bad sandboxLimits value, naming its key', () => {
  const base = tempDir('temper-watch-limits-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  for (const [given, key] of [
    ['{"sandboxLimits": {"memory": "lots"}}', 'memory'], ['{"sandboxLimits": {"disk": 40}}', 'disk'],
    ['{"sandboxLimits": {"cpus": 0}}', 'cpus'], ['{"sandboxLimits": {"cpus": 1.5}}', 'cpus'],
    ['{"sandboxLimits": {"processes": "2000"}}', 'processes'], ['{"sandboxLimits": []}', null],
    ['{"sandboxLimits": {"gpus": 1}}', 'gpus'],
  ]) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), given);
    const message = key === null ? '~/.config/temper/watch.json: sandboxLimits must be an object'
      : key === 'gpus' ? '~/.config/temper/watch.json: sandboxLimits.gpus isn\'t a limit' : null;
    assert.throws(() => readWatchSettings({ home: base }), (err) => message !== null
      ? err.message === message
      : err.message.startsWith(`~/.config/temper/watch.json: sandboxLimits.${key} must be`), given);
  }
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
    cards: project(), script: { '*': [{ worktree: 'kan-3-a' }, { commit: 'feat: add a' }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('a'), 'Done');
  assert.equal(git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%s', 'project/kan-1-ship-it']),
    'feat(KAN-3): a');
  assert.match(git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%(trailers:only,unfold)',
    'project/kan-1-ship-it']), /^Temper-Card: KAN-3\nTemper-Sessions: \S+\nTemper-Branch-Tip: [0-9a-f]+$/);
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
    script: { '*': [{ worktree: 'kan-3-gap' }, { commit: 'feat: add gap' }, ...ready] },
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
    ['project/kan-1-ship-it', 'main', 'feat(KAN-1): ship it', prs[0].body]);
  assert.match(prs[0].body, /^Shipped it all\.\n\nTemper-Card: KAN-1\nTemper-Sessions: [\w-]+\n$/);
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
  assert.deepEqual(call.argv, ['-p', '/temper:card KAN-1 base=main', '--session-id', call.env.TEMPER_SESSION_ID,
    '--settings', settingsPath,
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
  assert.ok(!JSON.stringify(call).includes(BOT_PASSWORD), 'the bot password reached the card session');
  const settings = readFileSync(settingsPath, 'utf8');
  assert.ok(!settings.includes(TOKEN));
  assert.ok(!settings.includes(BOT_PASSWORD));
  const parsed = JSON.parse(settings);
  assert.ok(parsed.permissions.deny.includes(`Read(/${t.botFile})`), 'the card session may not read the bot file');
  assert.ok(parsed.hooks.PreToolUse[0].hooks[0].command.includes(`CC_SAFETY_NET_HOME="${join(t.state, 'safety-net')}"`));
  const context = JSON.parse(readFileSync(join(cards, 'KAN-1.settings.context.json'), 'utf8'));
  assert.deepEqual(context, { clone: realpathSync(t.clone()), projectId: t.tasks.s.projectId, kaneoUrl: fake.url,
    stateDir: t.state, safetyNetDir: join(t.state, 'safety-net'),
    mirrorsDir: join(t.home, '.local', 'share', 'temper-watch', 'mirrors'),
    trashDir: join(t.home, '.local', 'share', 'temper-watch', 'pruned'),
    protectedDirs: [join(t.home, '.local', 'share', 'temper-watch', 'bin'),
      join(t.home, '.local', 'share', 'temper-watch', 'hooks')] });
  const hook = join(t.home, '.local', 'share', 'temper-watch', 'hooks', 'commit-msg');
  assert.ok(statSync(hook).mode & 0o100, 'the commit-msg hook is executable');
  assert.doesNotMatch(readFileSync(join(t.state, 'card.gitconfig'), 'utf8'), /hooksPath/);
  assert.deepEqual([call.env.GIT_CONFIG_COUNT, call.env.GIT_CONFIG_KEY_0, call.env.GIT_CONFIG_VALUE_0],
    ['1', 'core.hooksPath', join(t.home, '.local', 'share', 'temper-watch', 'hooks')]);
  assert.ok(existsSync(join(t.state, 'safety-net', 'rules', 'temper', 'rulebook.json')), 'Safety Net config written');
  assert.deepEqual(readdirSync(t.state).filter((name) => !isStateName(name)), [], 'temper uninstall would not know these');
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

// Every key the bot has used, read from the requests' bearer headers: deleted keys are gone from the fake's state.
const botKeys = () => [...new Set(fake.requests.map((r) => /^Bearer ([A-Za-z]{64})$/.exec(r.headers.authorization ?? '')?.[1])
  .filter(Boolean))];

test('no bot key or the bot password appears in events.log, the settings files or the fake board\'s request bodies',
  async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: `build: task 1/1 — echoed ${BOT_PASSWORD} and ${TOKEN} by mistake` }, { exit: 2 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /echoed \*\*\* and \*\*\* by mistake/);
  // The user's key is still redacted, though nothing the watcher starts is given it.
  const secrets = [BOT_PASSWORD, TOKEN, ...botKeys()];
  assert.ok(secrets.length > 1, 'the watcher used a key');
  for (const secret of secrets) {
    assert.ok(!t.events().includes(secret));
    for (const f of readdirSync(join(t.state, 'cards'))) {
      assert.ok(!readFileSync(join(t.state, 'cards', f), 'utf8').includes(secret), f);
    }
    assert.ok(!readFileSync(join(t.state, 'status.json'), 'utf8').includes(secret));
    for (const r of fake.requests.filter((x) => x.path !== '/api/auth/sign-in/email')) {
      assert.ok(!JSON.stringify(r.body ?? '').includes(secret), `${r.method} ${r.path}`);
    }
  }
});


test('crash without result is Blocked with the exit code and the stderr line', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/2 — add the table' }, { stderr: `Error: bad config ${BOT_PASSWORD}` }, { exit: 3 }] },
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

test('records tokens and cost in the card state and the cost in its session comment', async () => {
  const resultEvent = {
    total_cost_usd: 1.25,
    modelUsage: { a: { inputTokens: 10, outputTokens: 5, costUSD: 1 }, b: { inputTokens: 1000, outputTokens: 200 } },
  };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Session [0-9a-f-]{36} — Done\nTime \d+ min · tokens in 1010 \/ out 205 · cost \$1\.25 · fix round 0 of 3\n/.test(c)),
    t.comments('s').join('\n'));
  const state = t.cardState('KAN-1');
  assert.deepEqual(state.tokens, { input: 1010, output: 205 });
  assert.equal(state.costUsd, 1.25);
  assert.equal(state.fixRounds, 0);
});

const initEvent = { raw: JSON.stringify({ type: 'system', subtype: 'init', claude_code_version: '2.1.351',
  plugins: [{ name: 'superpowers', version: '7.0.2' }, { name: 'mattpocock-skills', version: '1.3.1' }] }) };
const sessionComment = (t, key) => t.comments(key).find((c) => c.startsWith('🔧 temper: Session ')).split('\n');
const UPDATED = '⚠ temper was updated from 0.17.0 to 0.18.0 while this session was running, so it may have used files '
  + 'from both.';
const noteOf = (t, key) => t.comments(key).find((c) => c.includes('Moved to Blocked')) ?? '';

test('the session comment says which versions the card was built with', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [initEvent, ...done] } });
  const { pluginDir } = pluginOf(t, '0.17.0');
  await runCycle({ ...t.opts, pluginDir });
  const lines = sessionComment(t, 's');
  assert.match(lines[1], /^Time \d+ min · tokens in 1 \/ out 1 · cost unknown · /);
  assert.equal(lines[2], "temper 0.17.0, Claude Code 2.1.351, Superpowers 7.0.2, Matt's skills 1.3.1");
  assert.doesNotMatch(lines.join('\n'), /⚠/);
});

test('a version that is not known is written unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const { pluginDir } = pluginOf(t, null);
  await runCycle({ ...t.opts, pluginDir });
  assert.equal(sessionComment(t, 's')[2],
    "temper unknown, Claude Code unknown, Superpowers unknown, Matt's skills unknown");
});

test('a wrap-up\'s comment has the versions too', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [initEvent, { label: 'wrapped' }, result()] },
  });
  await runCycle(t.opts);
  assert.match(sessionComment(t, 'init')[2], /, Claude Code 2\.1\.351, Superpowers 7\.0\.2, /);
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
    assert.equal(sessionComment(t, 's')[3], UPDATED, how);
    await fake.close();
  }
});

test('a temper update during a session that Blocked its own card is only in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Blocked' }, result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, '0.18.0');
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.equal(t.comments('s').filter((c) => c.includes(UPDATED)).length, 1);
  assert.equal(sessionComment(t, 's')[3], UPDATED);
});

test('a version on disk that can not be read at the end of a session is not called an update', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [result()] } });
  const plugin = pluginOf(t, '0.17.0');
  updateDuringSession(t, plugin, null);
  await runCycle({ ...t.opts, pluginDir: plugin.pluginDir });
  assert.doesNotMatch(sessionComment(t, 's').join('\n'), /⚠/);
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
    const logged = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
    assert.deepEqual(logged.map((l) => [l.ticket, l.outcome]), [['KAN-1', 'deleted']], how);
    assert.equal(t.status().current, null);
    assert.equal(await runCycle(t.opts), 'ran');
    assert.deepEqual(t.prompts().slice(1), ['/temper:card APP-1 base=main']);
    await fake.close();
  }
});

test('each session leaves one session comment with its commits, files, check, fix round and keys', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { emit: 'check: verdict — clean' },
    { label: 'ready-to-land' }, { result: { input_tokens: 1, output_tokens: 1 } }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(mine.length, 1, t.comments('s').join('\n'));
  const [text] = mine;
  const id = t.cardState('KAN-1').sessions[0];
  assert.match(text, new RegExp(`^🔧 temper: Session ${id} — ready to land\\nTime \\d+ min · tokens in 1 / out 1 · cost unknown · fix round 0 of 3\\n`));
  assert.match(text, /\nCommits:\n[0-9a-f]+ feat\(KAN-1\): one\n/);
  assert.match(text, /\nFiles changed: 1: feat-one\.txt\n/);
  assert.match(text, /\nCheck: clean\n/);
  assert.match(text, new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.match(text, new RegExp(`\\nTranscript: \\[${id}\\.jsonl\\.gz\\]\\(\\S+\\)$`));
});

test("the session comment's check comes from the verdict the session commented, with no progress line", async () => {
  const verdict = (result) => ({ board: ['card-comment', { ref: 'KAN-1',
    markdown: `## Check verdict\n\n- Result: ${result}\n- Commit: abc1234, tree clean` }] });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, verdict('not clean'), verdict('clean'),
    { label: 'ready-to-land' }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [text] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(text, /\nCheck: clean\n/);
});

test('a verdict commented before the session started is not its check; the progress line is the fallback', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { emit: 'check: verdict — not clean' },
    { label: 'ready-to-land' }] } });
  await t.kan.board.comment('KAN-1', '## Check verdict\n\n- Result: clean');
  assert.equal(await runCycle(t.opts), 'ran');
  const [text] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(text, /\nCheck: not clean\n/);
});

test("a card session's commits carry the conventional title and trailers", async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { worktree: 'kan-1-add-thing' }, { commit: 'feat: one' }, { label: 'ready-to-land' }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const msg = git(['-C', t.clone(), 'log', '-1', '--format=%B', 'refs/heads/feat/kan-1-add-thing']);
  assert.equal(msg, `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${id}`);
});

test("a clone with its own core.hooksPath still gets the card's title and trailers, and runs its own hooks",
  async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story' }] });
    const log = join(t.base, 'own-hooks.log');
    const hook = (name, line) => `printf '#!/bin/sh\\n${line} >> ${log}\\n' > .husky/${name}`;
    writeFileSync(join(t.base, 'script.json'), JSON.stringify({ '*': [
      { worktree: 'kan-1-add-thing' },
      { sh: ['mkdir -p .husky', hook('pre-commit', 'echo pre-commit'), hook('commit-msg', 'head -n 1 "$1"'),
        'chmod +x .husky/pre-commit .husky/commit-msg', 'git config core.hooksPath .husky'].join(' && ') },
      { commit: 'feat: one' }, { label: 'ready-to-land' }] }));
    assert.equal(await runCycle(t.opts), 'ran');
    const id = t.cardState('KAN-1').sessions[0];
    const msg = git(['-C', t.clone(), 'log', '-1', '--format=%B', 'refs/heads/feat/kan-1-add-thing']);
    assert.equal(msg, `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${id}`);
    assert.equal(readFileSync(log, 'utf8'), 'pre-commit\nfeat(KAN-1): one\n');
  });

const keptTranscript = (t, id) => join(t.state, 'transcripts', 'KAN-1', `${id}.jsonl`);
const sessionLine = (t) => t.comments('s').find((c) => /^🔧 temper: Session /.test(c))?.split('\n').at(-1);
const gunzipped = (uploads) => gunzipSync(Buffer.concat(uploads.map((u) => u.bytes))).toString('utf8');

test('a session\'s transcript is kept on the VM and linked from its comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ emit: 'build: one — hello' }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const kept = readFileSync(keptTranscript(t, id), 'utf8');
  assert.match(kept, /build: one — hello/);
  const uploads = fake.state.uploads;
  assert.deepEqual(uploads.map((u) => [u.taskId, u.filename, u.contentType]),
    [[t.tasks.s.id, `${id}.jsonl.gz`, 'application/gzip']]);
  assert.equal(uploads[0].headers.authorization, undefined, 'no Kaneo key went to S3');
  assert.equal(gunzipped(uploads), kept);
  assert.equal(sessionLine(t), `Transcript: [${id}.jsonl.gz](${uploads[0].url})`);
  assert.equal(await t.column('s'), 'Done');
});

const sessionComments = (t) => t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));

test('the end-of-session comment carries the session\'s agent tree', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents:\n```\n.*[✓✗⏳?] .+ · \d+ min · .+ · \d+ calls/m);
  assert.match(comment, /\n```\n(?:.*\n)?Commits: /);
  assert.ok(comment.includes(FIXTURE_FACTS.nested.agents[0].name), 'a known agent is drawn');
});

test('a session with no agents gets no Agents block, even with an open call', async () => {
  const folder = tempDir('temper-tree-');
  const file = join(folder, 'root.jsonl');
  const dir = join(folder, 'root');
  mkdirSync(dir);
  writeFileSync(file, [
    { type: 'user', timestamp: '2026-12-16T12:00:00.000Z', message: { content: 'go' } },
    { type: 'assistant', timestamp: '2026-12-16T12:01:00.000Z', message: { model: 'claude-opus-5-5',
      content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'sleep 100' } }] } },
  ].map((line) => `${JSON.stringify(line)}\n`).join(''));
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ tree: { file, dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.doesNotMatch(comment, /Agents|now: /);
  assert.match(comment, /^Commits: /m);
});

test('a session too large to draw is a note, and the comment is still posted', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { treeLimitBytes: 1000 },
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents: tree not drawn — session too large to draw \(\d+ MB\)$/m);
  assert.match(comment, /^Commits: /m);
  assert.equal(await t.column('s'), 'Done');
});

test('an unreadable tree is a note, and the comment is still posted', async () => {
  const fixture = installFixture('nested', { configDir: tempDir('temper-tree-') });
  breakLineMidFile(fixture.sessionFile, 1);
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ tree: { file: fixture.sessionFile, dir: fixture.dir } }, ...done] } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [comment] = sessionComments(t);
  assert.match(comment, /^Agents: tree not drawn — .+$/m);
  assert.match(comment, /^Commits: /m);
  assert.equal(await t.column('s'), 'Done');
});

test('a large transcript is uploaded in parts', async () => {
  const limit = 200 * 1024;
  const text = `${randomBytes(500 * 1024).toString('base64')}\n`;
  const t = await setup({ cards: [{ key: 's', type: 'story' }], watch: JSON.stringify({ uploadLimitBytes: limit }),
    script: { '*': [{ transcript: text }, ...done] } });
  fake.state.uploadLimit = limit;
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const uploads = fake.state.uploads;
  assert.ok(uploads.length > 1, `${uploads.length} parts`);
  const names = uploads.map((u, i) => `${id}.jsonl.part${i + 1}of${uploads.length}.gz`);
  assert.deepEqual(uploads.map((u) => u.filename), names);
  assert.equal(gunzipped(uploads), text);
  assert.equal(sessionLine(t), `Transcript: ${uploads.map((u) => `[${u.filename}](${u.url})`).join(', ')}`);
});

test('a failed upload is noted and the card still lands', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] } });
  fake.state.uploadFails = true;
  assert.equal(await runCycle(t.opts), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  assert.equal(sessionLine(t),
    `Transcript: not uploaded — storage unavailable; kept on the VM at ${keptTranscript(t, id)}`);
  assert.ok(existsSync(keptTranscript(t, id)));
  assert.match(t.events(), /^KAN-1 watch: note — transcript not uploaded: storage unavailable$/m);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.ghState().prs.length, 1);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('a session stopped by a watcher shutdown still leaves its comment, with the VM copy of its transcript', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  controller.abort();
  await running;
  const id = t.cardState('KAN-1').sessions[0];
  const mine = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(mine.length, 1, t.comments('s').join('\n'));
  assert.match(mine[0], new RegExp(`^🔧 temper: Session ${id} — stopped\n`));
  assert.match(mine[0], new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.equal(sessionLine(t), `Transcript: on the VM at ${keptTranscript(t, id)}`);
  assert.deepEqual(fake.state.uploads, []);
});

test('a missing transcript is noted in the session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  // Claude keeps its transcripts under CLAUDE_CONFIG_DIR when it is set; the fake writes under ~/.claude regardless.
  const env = { ...t.env, CLAUDE_CONFIG_DIR: join(t.base, 'claude-config') };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  assert.equal(sessionLine(t), 'Transcript: none found');
  assert.deepEqual(fake.state.uploads, []);
  assert.equal(await t.column('s'), 'Done');
});

test('no uploaded transcript contains a key, the bot password or the GitHub token', async () => {
  const fromGh = 'gho_FROM-GH-AUTH-555';
  const fromEnv = 'ghp_FROM-ENV-444';
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [
    { emit: `found ${BOT_PASSWORD}, ${TOKEN}, ${fromEnv} and ${fromGh}` }, { sh: 'cat "$TEMPER_KANEO_KEY_FILE"' },
    ...done] } });
  const ghDir = join(t.base, 'auth-gh');
  fakeBin(ghDir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${fromGh}\n`);
  const env = { ...t.env, PATH: `${ghDir}:${t.env.PATH}`, GH_TOKEN: fromEnv };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  const id = t.cardState('KAN-1').sessions[0];
  const sessionKey = /key=([A-Za-z]{64})/.exec(readFileSync(keptTranscript(t, id), 'utf8'))?.[1];
  assert.ok(sessionKey, 'the session read its key into its transcript');
  const uploaded = gunzipped(fake.state.uploads);
  assert.match(uploaded, /found \[redacted\], \[redacted\], \[redacted\] and \[redacted\]/);
  for (const secret of [BOT_PASSWORD, TOKEN, fromEnv, fromGh, sessionKey, ...botKeys()]) {
    assert.ok(!uploaded.includes(secret), secret);
    assert.ok(!t.events().includes(secret), secret);
  }
});

// `gh auth token` gives what `tokenFile` holds, and fails without it. `rotate` is a shell command that does what temper
// rotate does to it: a new token, and gh's own hosts.yml written.
function rotatingGh(t, first) {
  const dir = join(t.base, 'auth-gh');
  const tokenFile = join(t.base, 'gh-token');
  const hosts = join(t.home, '.config', 'gh', 'hosts.yml');
  mkdirSync(dirname(hosts), { recursive: true });
  writeFileSync(tokenFile, `${first}\n`);
  writeFileSync(hosts, 'first\n');
  fakeBin(dir, 'gh', `#!/bin/sh\n[ "$1 $2" = "auth token" ] && cat "${tokenFile}"\n`);
  return { tokenFile, opts: { ...t.opts, env: { ...t.env, PATH: `${dir}:${t.env.PATH}` } },
    rotate: (token) => `echo ${token} > "${tokenFile}"; echo "${token} rotated" > "${hosts}"` };
}
const OLD_GITHUB = 'github_pat_OLD111';
const NEW_GITHUB = 'github_pat_NEW222';
const useScript = (t, script) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(script));
const sayingTokens = [{ worktree: 'kan-1-add-thing' }, { emit: `build: one — found ${OLD_GITHUB} and ${NEW_GITHUB}` },
  { stderr: `warning: ${OLD_GITHUB} and ${NEW_GITHUB}` }, { commit: `feat: add ${OLD_GITHUB} ${NEW_GITHUB}` }, ...done];
function assertHidden(t, ticket) {
  const stderr = readFileSync(join(t.state, 'cards', `${ticket}.stderr.log`), 'utf8');
  const comment = t.comments('s').findLast((c) => /^🔧 temper: Session /.test(c));
  assert.match(gunzipped(fake.state.uploads), /found \[redacted\] and \[redacted\]/);
  assert.match(stderr, /^warning: \*\*\* and \*\*\*$/m);
  assert.ok(t.events().includes(`${ticket} build: one — found *** and ***\n`), t.events());
  assert.match(comment, /^\S+ .*add \*\*\* \*\*\*/m);
  for (const token of [OLD_GITHUB, NEW_GITHUB]) {
    for (const text of [gunzipped(fake.state.uploads), stderr, t.events(), ...t.comments('s')]) {
      assert.ok(!text.includes(token), `${token} in ${text}`);
    }
  }
}

test('a GitHub token rotated between two sessions is hidden in all that the second leaves', async () => {
  const t = await setup({ cards: [{ key: 'first', type: 'story' }, { key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  useScript(t, { 'KAN-1': done, 'KAN-2': sayingTokens.map((a) => (a.worktree ? { worktree: 'kan-2-add-thing' } : a)) });
  assert.equal(await runCycle(gh.opts), 'ran');
  fake.state.uploads = [];
  execFileSync('/bin/sh', ['-c', gh.rotate(NEW_GITHUB)]);
  assert.equal(await runCycle(gh.opts), 'ran');
  assertHidden(t, 'KAN-2');
});

test('a GitHub token rotated during a session is hidden in all that the session leaves', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  useScript(t, { '*': [{ sh: gh.rotate(NEW_GITHUB) }, ...sayingTokens] });
  assert.equal(await runCycle(gh.opts), 'ran');
  assertHidden(t, 'KAN-1');
});

test('a GitHub token rotated during a session that crashes is not in the note that Blocks its card', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  // Only gh knows of the new one: the last line was read before the watcher did.
  useScript(t, { '*': [{ sh: `echo ${NEW_GITHUB} > "${gh.tokenFile}"` }, { emit: `build: one — found ${NEW_GITHUB}` },
    { exit: 3 }] });
  assert.equal(await runCycle(gh.opts), 'ran');
  assert.ok(blockedNote(t, 's', 'Got to: KAN-1 build: one — found ***'), t.comments('s').join('\n'));
  assert.ok(!t.comments('s').join('\n').includes(NEW_GITHUB));
});

test('a GitHub token rotated while the watcher lands a card is hidden in what it posts of that', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  const land = async () => {
    execFileSync('/bin/sh', ['-c', gh.rotate(NEW_GITHUB)]);
    throw new Error(`rejected ${OLD_GITHUB} and ${NEW_GITHUB}`);
  };
  await runCycle({ ...gh.opts, land });
  assert.match(t.events(), /^watch: note — landing KAN-1 failed: rejected \*\*\* and \*\*\*$/m);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: rejected [redacted] and [redacted]']);
});

test('a GitHub token that can not be read again keeps the ones known hidden, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const gh = rotatingGh(t, OLD_GITHUB);
  useScript(t, { '*': [{ sh: `rm "${gh.tokenFile}"` }, { emit: `build: one — found ${OLD_GITHUB}` }, ...done] });
  assert.equal(await runCycle(gh.opts), 'ran');
  assert.equal(await runCycle(gh.opts), 'idle');
  assert.equal(await t.column('s'), 'Done');
  assert.match(gunzipped(fake.state.uploads), /found \[redacted\]/);
  assert.match(t.events(), /^KAN-1 build: one — found \*\*\*$/m);
});

test('a crashed session still gets its session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ exit: 3 }] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('s').some((c) => /^🔧 temper: Session \S+ — crashed — 3\n/.test(c)), t.comments('s').join('\n'));
});

test('the old Duration comment is gone: tokens and cost are on the one session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, result()] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(!t.comments('s').some((c) => /Duration \d+ min/.test(c)), t.comments('s').join('\n'));
  assert.equal(t.comments('s').filter((c) => /tokens (in|unknown)/.test(c)).length, 1, t.comments('s').join('\n'));
});

test('a session that lingers after labelling its card ready-to-land is stopped after the grace, and not Blocked',
  async () => {
  const pidFile = join(tempDir('temper-daemon-'), 'pid');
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

const ownerToken = (r) => r.headers.authorization === `Bearer ${TOKEN}`;
const watcherKeys = () => fake.state.keysOf('u_bot').filter((k) => k.name.startsWith(`${TAG} watcher `));
const KEY_LINE = /^watch: key — created (temper-\S+ watcher \S+) \(id (\S+), starts (\S+)\), expires (\S+)$/m;

test('the watcher acts as AI Snr Dev: every request after start is made with a bot key', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': [{ label: 'ready-to-land' }, result()] } });
  const made = keepKeys();
  const from = fake.requests.length;
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = fake.requests.slice(from);
  assert.ok(mine.length > 10, `${mine.length} requests`);
  assert.equal(mine.filter(ownerToken).length, 0, 'a request used the user\'s key');
  for (const r of mine.filter((x) => x.path !== '/api/auth/sign-in/email')) {
    assert.equal(r.userId, 'u_bot', `${r.method} ${r.path}`);
  }
  // The board calls use the watcher's key or the card session's own, never a sign-in session's token.
  const [key] = watcherKeys();
  const session = made.find((k) => k.name === NAMES.session('KAN-1', sessionIdOf(t.calls()[0])));
  const rest = mine.filter((r) => !r.path.startsWith('/api/auth/'));
  assert.ok(rest.length > 0);
  for (const r of rest) assert.ok([key.key, session.key].includes(bearerOf(r)), `${r.method} ${r.path}`);
  assert.ok(rest.some((r) => bearerOf(r) === session.key), 'the session made its own board calls');
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)));
  assert.equal(fake.state.comments.find((c) => c.taskId === t.tasks.s.id).userId, 'u_bot');
});

test('the first events-log lines say acting as AI Snr Dev and log the watcher key, never the key itself', async () => {
  const t = await setup();
  assert.equal(await runCycle(t.opts), 'idle');
  const lines = t.events().split('\n');
  assert.equal(lines[0], 'watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)');
  const [, name, id, start, expires] = KEY_LINE.exec(lines[1]) ?? [];
  const [key] = watcherKeys();
  assert.deepEqual([name, id, start, expires], [key.name, key.id, key.start, key.expiresAt], lines[1]);
  assert.match(name, new RegExp(`^${TAG} watcher \\d{10}$`));
  assert.ok(!t.events().includes(key.key));
  assert.deepEqual(t.status().actingAs, { name: 'AI Snr Dev', email: 'ai-snr-dev@gatebolt.com' });
  assert.deepEqual(t.status().skipped, []);
});

for (const [problem, spoil, said] of [
  ['a missing', (t) => rmSync(t.botFile), /~\/\.config\/temper\/kaneo-bot, and it is missing/],
  ['a too-open', (t) => chmodSync(t.botFile, 0o644), /chmod 600 ~\/\.config\/temper\/kaneo-bot/],
  ['an incomplete', (t) => writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\n`),
    /kaneo-bot has no password= line/],
]) {
  test(`${problem} kaneo-bot file refuses to start, waits, and never uses the user's key`, async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story' }] });
    spoil(t);
    const from = fake.requests.length;
    const slept = [];
    await assert.rejects(runWatcher({ ...t.opts, sleep: (ms) => { slept.push(ms); return sleep(ms); } }), said);
    assert.deepEqual(slept, [5]);
    assert.match(t.events(), /^watch: refused — /m);
    assert.match(t.events(), said);
    assert.ok(!t.events().includes(BOT_PASSWORD));
    assert.equal(fake.requests.slice(from).filter(ownerToken).length, 0);
    assert.equal(t.calls().length, 0);
    assert.equal(existsSync(join(t.state, 'watch.pid')), false);
  });
}

test('a bot url Kaneo does not trust as an origin refuses to start, naming the url, not the password', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const other = fake.url.replace('127.0.0.1', 'localhost');
  writeFileSync(t.botFile, `url=${other}\nemail=${BOT_EMAIL}\npassword=bot-pass\n`);
  await assert.rejects(runWatcher({ ...t.opts, sleep: () => sleep(1) }),
    /INVALID_ORIGIN.*must be the address Kaneo is set up with/);
  assert.doesNotMatch(t.events(), /Check the email and password/);
});

test('a wrong bot password refuses to start', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\npassword=wrong-pass-SECRET\n`);
  const from = fake.requests.length;
  const slept = [];
  await assert.rejects(runWatcher({ ...t.opts, sleep: (ms) => { slept.push(ms); return sleep(ms); } }),
    /could not sign in as ai-snr-dev@gatebolt\.com/);
  assert.deepEqual(slept, [5]);
  assert.match(t.events(), /^watch: refused — could not sign in as ai-snr-dev@gatebolt\.com: .*kaneo-bot/m);
  assert.ok(!t.events().includes('wrong-pass-SECRET'));
  assert.equal(fake.requests.slice(from).filter(ownerToken).length, 0);
  assert.equal(await t.column('s'), 'Ready');
});

test('ai-snr-dev invites are accepted at start; an invite with another role is not', async () => {
  const t = await setup();
  for (const ws of ['ws2', 'ws3']) fake.state.workspaces.push({ id: ws, name: ws });
  fake.state.invitations.push(
    { id: 'inv_a', organizationId: 'ws2', email: BOT_EMAIL, role: BOT_ROLE, status: 'pending' },
    { id: 'inv_b', organizationId: 'ws3', email: BOT_EMAIL, role: 'admin', status: 'pending' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.ok(fake.state.members.some((m) => m.workspaceId === 'ws2' && m.userId === 'u_bot' && m.role === BOT_ROLE));
  assert.ok(!fake.state.members.some((m) => m.workspaceId === 'ws3' && m.userId === 'u_bot'));
  assert.equal(fake.state.invitations.find((i) => i.id === 'inv_b').status, 'pending');
  assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
  assert.doesNotMatch(t.events(), /ws3/);
});

test("this host's leftover keys and key files are deleted at startup; any other key is left", async () => {
  const t = await setup();
  const login = { url: fake.url, email: BOT_EMAIL, password: BOT_PASSWORD };
  const sid = '0b1c2d3e-1234-4abc-8def-0123456789ab';
  const elsewhere = keyNames(`${HOST}-2`);
  const kept = ['other', 'temper KAN-1 s1', 'temper notes', elsewhere.watcher(0), elsewhere.session('KAN-1', sid),
    `${NAMES.session('KAN-1', sid)} copy`, `${TAG} KAN-1 s1`];
  const made = await withSession(login, async (s) => {
    const all = [];
    for (const name of [NAMES.session('KAN-1', sid), NAMES.watcher(0), ...kept]) {
      all.push(await s.createKey(name));
    }
    return all;
  });
  const keysDir = join(t.state, 'keys');
  mkdirSync(keysDir, { recursive: true });
  writeFileSync(join(keysDir, sid), `url=${fake.url}\nkey=${made[0].key}\n`, { mode: 0o600 });
  assert.equal(await runCycle(t.opts), 'idle');
  const left = fake.state.keysOf('u_bot');
  assert.deepEqual(left.filter((k) => kept.includes(k.name)).map((k) => k.name).sort(), [...kept].sort());
  assert.equal(watcherKeys().length, 1);
  assert.ok(!left.some((k) => [made[0].id, made[1].id].includes(k.id)));
  assert.equal(left.length, kept.length + 1);
  assert.deepEqual(readdirSync(keysDir), []);
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(NAMES.session('KAN-1', sid))} \\(id ${made[0].id}, starts ${made[0].start}\\)$`, 'm'));
});

const skipLine = (reason) => `watch: skipped — APP (o/other): ${reason}\n`;

test('a board where the bot has an extra right is skipped and named; the other board builds', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.equal(await t.column('o'), 'Ready');
  assert.equal(count(t.events(), skipLine('AI Snr Dev has extra right task:delete')), 1, t.events());
  assert.deepEqual(t.status().skipped, [{ name: 'APP (o/other)', reason: 'AI Snr Dev has extra right task:delete', passes: false }]);
});

test('a board where the bot is missing a right is skipped and named', async () => {
  const t = await setup({ appIn: 'ws2', other: [{ key: 'o', type: 'story' }], script: { '*': done } });
  t.giveBot('ws2', { ...BOT_RIGHTS, label: ['create', 'read'] });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.calls().length, 0);
  assert.ok(t.events().includes(skipLine('AI Snr Dev is missing right label:update')), t.events());
});

const inviteBot = (workspaceId) => fake.state.invitations.push({ id: `inv_${workspaceId}`, organizationId: workspaceId,
  email: BOT_EMAIL, role: BOT_ROLE, status: 'pending' });

test('an invite that arrives mid-run is accepted at the next sign-in, and its board builds without a restart',
  async () => {
    const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }],
      other: [{ key: 'o', type: 'story' }], script: { '*': done } });
    t.giveBot('ws2', { ...BOT_RIGHTS, label: ['create', 'read'] });
    assert.equal(await runCycle(t.opts), 'ran');
    assert.ok(t.events().includes(skipLine('AI Snr Dev is missing right label:update')), t.events());
    // The owner fixes the role, takes the bot out and invites it back.
    fake.state.members = fake.state.members.filter((x) => !(x.workspaceId === 'ws2' && x.userId === 'u_bot'));
    fake.state.setRole('ws2', BOT_ROLE, 'label:update');
    inviteBot('ws2');
    // KAN-2's session key is the next sign-in; it joins ws2, and ws2's failed check is forgotten.
    assert.equal(await runCycle(t.opts), 'ran');
    assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
    assert.equal(await runCycle(t.opts), 'ran');
    assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card KAN-2 base=main',
      '/temper:card APP-1 base=main']);
  });

test('an idle watcher signs in every few minutes to accept invites', async () => {
  const t = await setup({ appIn: 'ws2', other: [{ key: 'o', type: 'story' }], script: { '*': done } });
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws2', BOT_ROLE, `${resource}:${action}`);
  }
  assert.equal(await runCycle(t.opts), 'idle', 'a workspace the bot isn\'t in is not seen');
  inviteBot('ws2');
  assert.equal(await runCycle(t.opts), 'idle');
  writeFileSync(t.clockFile, String(6 * MIN));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^watch: joined workspace ws2 as ai-snr-dev$/m);
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
});

test('a skipped board builds once its role is fixed, without a restart', async () => {
  const t = await setup({ appIn: 'ws2', other: [{ key: 'o', type: 'story' }], script: { '*': done } });
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  assert.equal(await runCycle(t.opts), 'idle');
  fake.state.roles = fake.state.roles.filter((r) => !(r.workspaceId === 'ws2' && r.permission === 'task:delete'));
  // A skipped board's rights are asked again a few minutes on, not every cycle.
  writeFileSync(t.clockFile, String(6 * MIN));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.deepEqual(t.status().skipped, []);
});

test('a passed rights check is made again when the watcher key is swapped', async () => {
  const t = await setup({ appIn: 'ws2',
    other: [{ key: 'o', type: 'story' }, { key: 'p', type: 'story' }, { key: 'q', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  assert.equal(await runCycle(t.opts), 'ran');
  fake.state.setRole('ws2', BOT_ROLE, 'task:delete');
  assert.equal(await runCycle(t.opts), 'ran', 'before the swap the passed check stands');
  writeFileSync(t.clockFile, String(23 * 60 * MIN));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.ok(t.events().includes(skipLine('AI Snr Dev has extra right task:delete')), t.events());
});

test('a 403 from Kaneo on one board skips it for the cycle; the other board builds', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  let refuse = true;
  const fetch = (url, init) => {
    if (refuse && String(url).includes(`/api/task/tasks/${t.app.project.id}`)) {
      refuse = false;
      return Promise.resolve(new Response(JSON.stringify({ message: 'no', code: 'MISSING_PERMISSION' }), { status: 403 }));
    }
    return globalThis.fetch(url, init);
  };
  const opts = { ...t.opts, fetch };
  assert.equal(await runCycle(opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
  assert.match(t.events(), /^watch: skipped — APP \(o\/other\): Kaneo refused a request \(403\)/m);
  const asked = () => fake.requests.filter((r) => r.path === '/api/auth/organization/has-permission'
    && r.body.organizationId === 'ws2').length;
  const before = asked();
  assert.equal(await runCycle(opts), 'ran');
  assert.ok(asked() > before, 'the workspace\'s rights were checked again');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card APP-1 base=main']);
});

const refusing = (when) => (url, init) => (when(String(url), init)
  ? Promise.resolve(new Response(JSON.stringify({ message: 'no', code: 'MISSING_PERMISSION' }), { status: 403 }))
  : globalThis.fetch(url, init));

test('a 403 during a card run skips that board for the cycle, re-checks its rights, and the other board builds',
  async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  // The watcher's end-of-session comment on KAN-1, made with the bot key after the session, is refused once.
  let refuse = true;
  const fetch = refusing((url, init) => {
    const hit = refuse && init?.method === 'POST' && url.includes(`/api/comment/${t.tasks.k.id}`)
      && String(init.body).includes('Session ');
    if (hit) refuse = false;
    return hit;
  });
  const opts = { ...t.opts, fetch };
  const asked = (ws) => fake.requests.filter((r) => r.path === '/api/auth/organization/has-permission'
    && r.body.organizationId === ws).length;
  await runCycle(opts);
  assert.equal(refuse, false, 'the comment was refused');
  assert.match(t.events(), /^watch: skipped — KAN \(o\/app\): Kaneo refused a request \(403\)/m);
  assert.doesNotMatch(t.events(), /Kaneo unreachable/);
  const before = asked('ws1');
  assert.equal(await runCycle(opts), 'ran');
  assert.ok(asked('ws1') > before, 'ws1\'s rights were checked again');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card APP-1 base=main']);
  assert.deepEqual(t.status().skipped, []);
});

test('a 403 in a per-board step skips each refused board under its own name', async () => {
  const t = await setup({ cards: [{ key: 'kd', type: 'story', column: 'Done' }],
    other: [{ key: 'od', type: 'story', column: 'Done' }] });
  // The follow-up scan reads each Done card's comments: both are refused.
  const fetch = refusing((url, init) => (init?.method ?? 'GET') === 'GET'
    && [t.tasks.kd.id, t.tasks.od.id].some((id) => url.endsWith(`/api/comment/${id}`)));
  assert.equal(await runCycle({ ...t.opts, fetch }), 'idle');
  const reason = 'Kaneo refused a request (403); checking AI Snr Dev\'s rights again next cycle';
  assert.equal(count(t.events(), `watch: skipped — KAN (o/app): ${reason}\n`), 1, t.events());
  assert.equal(count(t.events(), `watch: skipped — APP (o/other): ${reason}\n`), 1, t.events());
  assert.deepEqual(t.status().skipped.map((x) => [x.name, x.passes]).sort(), [['APP (o/other)', true], ['KAN (o/app)', true]]);
});

test('the watcher key is deleted when runWatcher stops', async () => {
  const t = await setup();
  const controller = new AbortController();
  let during;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 1, sleep: async () => {
    during ??= watcherKeys().map((k) => k.id);
    controller.abort();
  } });
  assert.equal(during.length, 1);
  assert.deepEqual(watcherKeys(), []);
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${TAG} watcher \\S+ \\(id ${during[0]}, starts \\S+\\)`, 'm'));
  assert.deepEqual(t.events().split('\n').slice(0, 3), [`watch: started — temper ${readVersion(ROOT)}`,
    UNSANDBOXED_WARNING, 'watch: acting as AI Snr Dev (ai-snr-dev@gatebolt.com)']);
});

test('the watcher swaps its own key after 22 hours of fake time', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': [{ emit: 'build: task 1/1 — x' }, { advanceClock: 22 * 60 * MIN }, { sleep: 300 }, ...done] } });
  assert.equal(await runCycle(t.opts), 'idle');
  const [first] = watcherKeys();
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const keys = watcherKeys();
  assert.equal(keys.length, 1);
  assert.notEqual(keys[0].id, first.id);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id));
  assert.match(t.events(), new RegExp(`^watch: key — swapped ${keys[0].name} \\(id ${keys[0].id}, starts ${keys[0].start}\\), `
    + 'expires \\S+$', 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${first.name} \\(id ${first.id}, starts \\S+\\)`, 'm'));
  assert.equal(await t.column('s'), 'Done');
});

// Every key the fake makes, kept after it is deleted. `edit` changes each as it is made.
function keepKeys(edit = () => {}) {
  const all = [];
  const push = fake.state.keys.push;
  fake.state.keys.push = (...made) => {
    for (const k of made) edit(k);
    all.push(...made);
    return push.apply(fake.state.keys, made);
  };
  return all;
}
const sessionIdOf = (call) => call.argv[call.argv.indexOf('--session-id') + 1];
const bearerOf = (r) => /^Bearer (.+)$/.exec(r.headers.authorization ?? '')?.[1];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sessionKeysLeft = () => fake.state.keysOf('u_bot')
  .filter((k) => new RegExp(`^${TAG} [A-Z]+-\\d+ `).test(k.name));

test('a card session\'s temper-board reads its session key file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  rmSync(t.keyFile);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Testing');
});

test('each session gets its own key, named temper <ticket> <session id>, and its board moves are made with it',
  async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Testing' }, ...ready] } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  const id = sessionIdOf(t.calls()[0]);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(key, made.map((k) => k.name).join(', '));
  const [watcher] = watcherKeys();
  assert.notEqual(key.id, watcher.id);
  const move = fake.requests.find((r) => r.method === 'PUT' && r.path === `/api/task/status/${t.tasks.s.id}`
    && r.body.status === 'testing');
  assert.ok(move, 'the session moved its card');
  assert.equal(move.userId, 'u_bot');
  assert.equal(bearerOf(move), key.key, 'the move was made with the session key');
  assert.match(t.events(), new RegExp(`^watch: key — created ${esc(NAMES.session('KAN-1', id))} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.match(t.events(), new RegExp(`^watch: key — deleted ${esc(NAMES.session('KAN-1', id))} \\(id ${key.id}, starts ${key.start}\\)`, 'm'));
  assert.ok(!t.events().includes(key.key));
});

test('the session\'s argv carries --session-id <uuid> and its env names the key file, never a key', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const shLog = join(t.base, 'sh.log');
  const script = { '*': [{ sh: 'ls -l "$TEMPER_KANEO_KEY_FILE"; cat "$TEMPER_KANEO_KEY_FILE"' }, ...done] };
  writeFileSync(join(t.base, 'script.json'), JSON.stringify(script));
  const made = keepKeys();
  assert.equal(await runCycle({ ...t.opts, env: { ...t.env, FAKE_CLAUDE_SH_LOG: shLog } }), 'ran');
  const [call] = t.calls();
  const id = sessionIdOf(call);
  assert.match(id, UUID);
  assert.deepEqual(call.argv.slice(0, 4), ['-p', '/temper:card KAN-1 base=main', '--session-id', id]);
  assert.equal(call.env.TEMPER_SESSION_ID, id);
  assert.equal(call.env.TEMPER_KANEO_KEY_FILE, join(t.state, 'keys', id));
  assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
  for (const k of made) assert.ok(!JSON.stringify(call).includes(k.key), `${k.name} reached the session's env`);
  const key = made.find((k) => k.name === NAMES.session('KAN-1', id));
  const shown = readFileSync(shLog, 'utf8');
  // macOS marks a file that has attributes with an @.
  assert.match(shown, /^-rw-------[ @]/m);
  assert.ok(shown.includes(`url=${fake.url}\nkey=${key.key}\n`), shown);
  assert.deepEqual(t.cardState('KAN-1').sessions, [id]);
});

test('the session key and its file are gone after the session, after a crash, and after a stall stop', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }, { key: 'c', type: 'story' }],
    script: { 'KAN-1': done, 'KAN-2': [{ exit: 2 }], 'KAN-3': [{ advanceClock: 11_000 }, { sleep: 30_000 }] },
  });
  const made = keepKeys();
  const keysDir = join(t.state, 'keys');
  for (const [i, ticket] of ['KAN-1', 'KAN-2', 'KAN-3'].entries()) {
    assert.equal(await runCycle(t.opts), 'ran');
    const call = t.calls()[i];
    assert.equal(call.argv[1].split(' ')[1], ticket);
    const id = sessionIdOf(call);
    assert.ok(made.some((k) => k.name === NAMES.session(ticket, id)), ticket);
    assert.deepEqual(sessionKeysLeft(), [], ticket);
    assert.deepEqual(readdirSync(keysDir), [], ticket);
  }
  assert.equal(await t.column('b'), 'Blocked');
  assert.equal(await t.column('c'), 'Blocked');
});

test('a stopped watcher deletes its session\'s key and file', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runCycle({ ...t.opts, sleep: undefined, signal: controller.signal });
  await waitFor(() => t.calls().length, 'the card session');
  assert.equal(sessionKeysLeft().length, 1);
  controller.abort();
  await running;
  assert.deepEqual(sessionKeysLeft(), []);
  assert.deepEqual(readdirSync(join(t.state, 'keys')), []);
});

test('two sessions of one card use two different keys', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { 'KAN-1#1': [{ exit: 2 }], 'KAN-1#2': done } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  const ids = t.calls().map(sessionIdOf);
  assert.equal(new Set(ids).size, 2);
  const keys = ids.map((id) => made.find((k) => k.name === NAMES.session('KAN-1', id)));
  assert.ok(keys.every(Boolean));
  assert.notEqual(keys[0].id, keys[1].id);
  assert.deepEqual(t.cardState('KAN-1').sessions, ids);
});

const SWAP_SCRIPT = [{ emit: 'build: task 1/1 — x' }, { advanceClock: 22 * 60 * MIN }, { sleep: 300 },
  { move: 'Testing' }, ...ready];

test('a session past 22 hours of fake time gets a new key in the same file without being stopped', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': SWAP_SCRIPT } });
  const made = keepKeys();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('s'), 'Testing');
  const id = sessionIdOf(t.calls()[0]);
  const [first, second, ...more] = made.filter((k) => k.name === NAMES.session('KAN-1', id));
  assert.ok(second, 'the session key was swapped');
  assert.deepEqual(more, []);
  const move = fake.requests.find((r) => r.method === 'PUT' && r.path === `/api/task/status/${t.tasks.s.id}`
    && r.body.status === 'testing');
  assert.equal(bearerOf(move), second.key, 'the move after the swap used the new key, read from the same file');
  const swapped = t.comments('s').find((c) => c.includes('Key swapped'));
  assert.equal(swapped, `🔧 temper: Key swapped — ${NAMES.session('KAN-1', id)} (${first.id}, starts ${first.start}) → `
    + `${second.id}, starts ${second.start}`);
  assert.ok(!fake.state.keys.some((k) => k.id === first.id), 'the old key is gone');
  assert.deepEqual(sessionKeysLeft(), []);
});

test('a key swap uses the watcher\'s clock', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stallMs: 100 * 3_600_000 },
    script: { '*': SWAP_SCRIPT } });
  const made = keepKeys((k) => { k.expiresAt = '2100-01-01T00:00:00.000Z'; });
  assert.equal(await runCycle(t.opts), 'ran');
  const id = sessionIdOf(t.calls()[0]);
  assert.equal(made.filter((k) => k.name === NAMES.session('KAN-1', id)).length, 2);
  assert.ok(t.comments('s').some((c) => c.includes('Key swapped')));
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

// A PATH of only this folder keeps a real docker or incus on the developer's machine out of the run.
function sandboxedOn(t, incus) {
  const bin = join(t.base, 'sandbox-bin');
  fakeBin(bin, 'incus', incus);
  return { ...t.opts, sandbox: 'incus', sleep: async () => {}, env: { ...t.env, PATH: bin } };
}

test('runWatcher with the sandbox set to incus and Incus not ready refuses, and builds nothing', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  await assert.rejects(runWatcher(sandboxedOn(t, '#!/bin/sh\nexit 127\n')), { name: 'WatchRefused' });
  assert.ok(t.events().includes("watch: refused — the sandbox is set to incus but isn't ready: Incus isn't installed. temper status says how to fix it"), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.deepEqual(t.calls(), []);
});

const NOT_BUILT = "the sandbox is set to incus, but the network wall and login proxy (TEMPER-1 step 3) aren't built yet: run temper sandbox off to run cards on the VM";

test('SANDBOX_NOT_BUILT names step 3', () => assert.equal(SANDBOX_NOT_BUILT, NOT_BUILT));

// Incus's socket exists and its queries answer as on a ready VM.
function incusReady(t, extra = {}) {
  const socket = join(t.base, 'incus.socket');
  writeFileSync(socket, '', { mode: 0o600 });
  const bin = join(t.base, 'sandbox-bin');
  fakeIncus(bin, { claude: fakeClaude(join(t.base, 'unused-claude')), ...extra });
  return { ...t.opts, sandbox: 'incus', sleep: async () => {}, env: { ...t.env, PATH: bin, INCUS_SOCKET: socket }, bin };
}

test('runWatcher with the sandbox set to incus and Incus ready still refuses: not built yet', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  for (const value of [undefined, 'true', 'yes', '', ' 1']) {
    const opts = incusReady(t);
    if (value !== undefined) opts.env.TEMPER_SANDBOX_UNFINISHED = value;
    await assert.rejects(runWatcher(opts), { name: 'WatchRefused' });
  }
  assert.equal(count(t.events(), `watch: refused — ${NOT_BUILT}`), 5, t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.equal(t.events().includes(SANDBOX_UNFINISHED_WARNING), false);
  assert.deepEqual(t.calls(), []);
});

const LISTED = [{ name: 'temper-kan-1-aaaa', config: { 'user.temper.card': 'KAN-1' } }, { name: 'someone-elses', config: {} }];

async function startedInContainerMode(t, opts) {
  const controller = new AbortController();
  opts.signal = controller.signal;
  opts.pollMs = () => 1;
  opts.sleep = async () => controller.abort();
  opts.env.TEMPER_SANDBOX_UNFINISHED = '1';
  await runWatcher(opts);
}
const incusCalls = (bin) => readFileSync(join(bin, 'incus.calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('runWatcher with incus and the switch deletes tagged leftovers, warns, and never warns unsandboxed', async () => {
  const t = await setup();
  const opts = incusReady(t);
  // No claude on the VM: the watcher must not stop for it.
  delete opts.claude;
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(LISTED));
  await startedInContainerMode(t, opts);
  assert.equal(count(t.events(), `${SANDBOX_UNFINISHED_WARNING}\n`), 1);
  assert.equal(SANDBOX_UNFINISHED_WARNING, 'watch: warning \u2014 TEMPER_SANDBOX_UNFINISHED is set: cards run in containers with no network wall and no login proxy; for the step-2 live check only');
  assert.ok(t.events().includes('watch: deleted 1 card container that a killed watcher left\n'), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.equal(t.events().includes('ClaudeMissing'), false);
  const deletes = incusCalls(opts.bin).filter((c) => c[0] === 'delete');
  assert.deepEqual(deletes, [['delete', '--force', 'temper-kan-1-aaaa']]);
});

test('runWatcher in container mode says containers for more than one leftover', async () => {
  const t = await setup();
  const opts = incusReady(t);
  const more = [...LISTED, { name: 'temper-kan-2-bbbb', config: { 'user.temper.card': 'KAN-2' } }];
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(more));
  await startedInContainerMode(t, opts);
  assert.ok(t.events().includes('watch: deleted 2 card containers that a killed watcher left\n'), t.events());
});

test('runWatcher in container mode notes a container it could not delete and still starts', async () => {
  const t = await setup();
  const opts = incusReady(t, { fail: { delete: 'Error: busy' } });
  writeFileSync(join(opts.bin, 'incus.list.json'), JSON.stringify(LISTED));
  await startedInContainerMode(t, opts);
  assert.ok(t.events().includes('watch: note — could not delete the card container temper-kan-1-aaaa: delete failed: Error: busy\n'), t.events());
  assert.equal(t.events().includes('deleted 1 card container'), false);
});

test('runWatcher refuses a sandbox type it doesn\'t know, naming the allowed ones, and builds nothing', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  // Given straight to runWatcher, so watch.json's own check never sees them.
  for (const sandbox of ['proxmox', true]) {
    await assert.rejects(runWatcher({ ...t.opts, sleep: async () => {}, sandbox }), { name: 'WatchRefused' });
  }
  const said = `watch: refused — the sandbox is set to "proxmox", which isn't one of "off", "incus"`;
  assert.ok(t.events().includes(said), t.events());
  assert.ok(t.events().includes('watch: refused — the sandbox is set to true, which isn\'t one of "off", "incus"'), t.events());
  assert.equal(t.events().includes(UNSANDBOXED_WARNING), false);
  assert.deepEqual(t.calls(), []);
});

// No claude given: in container mode the watcher must never start the VM's own.
function inContainer(t, extra = {}) {
  const opts = incusReady(t, { claude: t.opts.claude, ...extra });
  delete opts.claude;
  opts.sleep = t.opts.sleep;
  opts.env.TEMPER_SANDBOX_UNFINISHED = '1';
  return opts;
}
const CONTAINER = /^temper-kan-1-[0-9a-f]{8}$/;
const containerOf = (calls) => calls.find((c) => c[0] === 'launch')[2];
const emitOnly = { '*': [{ emit: 'build: task 1/1 — x' }, result()] };

test('a card in container mode runs its session in its own container, and the container is deleted after', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  const calls = incusCalls(opts.bin);
  const name = containerOf(calls);
  assert.match(name, CONTAINER);
  const launchAt = calls.findIndex((c) => c[0] === 'launch');
  assert.ok(calls.slice(0, launchAt).length > 0 && calls.slice(0, launchAt).every((c) => c[0] === 'query'), JSON.stringify(calls));
  assert.deepEqual(calls[launchAt], ['launch', 'temper-card', name, '-s', 'temper-cards', '-c', 'security.nesting=true',
    '-c', 'limits.memory=8GiB', '-c', 'limits.cpu=4', '-c', 'limits.processes=2000', '-d', 'root,size=40GiB',
    '-c', 'user.temper.card=KAN-1']);
  assert.deepEqual(calls[launchAt + 1], ['exec', name, '--', 'true']);
  assert.deepEqual(calls[launchAt + 2], ['file', 'push', '-r', ROOT, `${name}/opt/`]);
  const bundleAt = calls.findIndex((c) => c[0] === 'file' && c[c.length - 1] === `${name}/tmp/repo.bundle`);
  const execAt = calls.findIndex((c) => c[0] === 'exec' && c.includes('claude'));
  assert.ok(launchAt + 2 < bundleAt && bundleAt < execAt, JSON.stringify(calls));
  const exec = calls[execAt];
  const claudeArgs = exec.slice(exec.indexOf('--') + 2);
  assert.deepEqual(claudeArgs.slice(0, 2), ['-p', '/temper:card KAN-1 base=main']);
  assert.equal(claudeArgs[claudeArgs.indexOf('--plugin-dir') + 1], '/opt/temper');
  assert.equal(claudeArgs.includes('--settings'), false);
  assert.deepEqual(calls.at(-1), ['delete', '--force', name]);
  const [call] = t.calls();
  assert.equal(call.env.CLAUDE_CODE_OAUTH_TOKEN, 'temper-placeholder-login');
  assert.equal(call.env.TEMPER_CARD, 'KAN-1');
  for (const key of ['TEMPER_KANEO_KEY_FILE', 'GH_TOKEN', 'CLAUDE_ENV_FILE']) assert.equal(key in call.env, false, key);
  // With no Kaneo key in the container the session can't move its card.
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: card session ended at In Progress. Got to: KAN-1 build: task 1/1 — x'),
    t.comments('s').join('\n'));
});

test('a card container takes its limits from watch.json', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly,
    watch: '{"sandbox":"incus","sandboxLimits":{"memory":"2GiB"}}' });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  const launched = incusCalls(opts.bin).find((c) => c[0] === 'launch');
  assert.deepEqual(launched.filter((a) => a.startsWith('limits.') || a.startsWith('root,')),
    ['limits.memory=2GiB', 'limits.cpu=4', 'limits.processes=2000', 'root,size=40GiB']);
});

test('no secret the watcher holds is in any incus call for a card container', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t);
  opts.env.GH_TOKEN = 'gh-SECRET-in-the-env';
  assert.equal(await runCycle(opts), 'ran');
  const calls = readFileSync(join(opts.bin, 'incus.calls'), 'utf8');
  assert.ok(calls.includes('"exec"'), calls);
  const keys = fake.state.keys.map((k) => k.key);
  assert.ok(keys.length > 0);
  for (const secret of [TOKEN, BOT_PASSWORD, 'gh-SECRET-in-the-env', ...keys]) {
    assert.equal(calls.includes(secret), false, secret);
  }
});

test('a card in container mode says it runs unfinished, in the events and in its session comment', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  assert.equal(await runCycle(inContainer(t)), 'ran');
  assert.ok(t.events().includes(`KAN-1 ${SANDBOX_UNFINISHED_WARNING}\n`), t.events());
  assert.ok(sessionComment(t, 's').join('\n').includes(SANDBOX_UNFINISHED_WARNING), t.comments('s').join('\n'));
});

test('a card in container mode is not started when Incus is no longer ready', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { queries: { ...INCUS, 'query /1.0': 'exit 127' } });
  await assert.rejects(runCycle(opts), { name: 'WatchRefused',
    message: "the sandbox is set to incus but isn't ready: Incus isn't installed. temper status says how to fix it" });
  assert.equal(await t.column('s'), 'Ready');
  assert.deepEqual(t.comments('s'), []);
  assert.equal(incusCalls(opts.bin).some((c) => c[0] === 'launch'), false);
  assert.deepEqual(t.calls(), []);
});

test('a project card in container mode with Incus no longer ready leaves its epic and project branch alone', async () => {
  const t = await setup({ cards: project(), script: emitOnly });
  const opts = inContainer(t, { queries: { ...INCUS, 'query /1.0': 'exit 127' } });
  await assert.rejects(runCycle(opts), { name: 'WatchRefused' });
  assert.equal(await t.column('epic'), 'Ready');
  assert.equal(await t.column('a'), 'Ready');
  assert.equal(t.onRemote('refs/heads/project/kan-1-ship-it'), null);
  assert.equal(incusCalls(opts.bin).some((c) => c[0] === 'launch'), false);
});

test('a card container is deleted after its session crashes', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ exit: 3 }] } });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.match(t.events(), /^KAN-1 watch: blocked — card session exited 3$/m);
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container is deleted after its session stalls', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/1 — start' }, { sleep: 300 }, { advanceClock: 21 * MIN }, { sleep: 20_000 }] },
    limits: { stallMs: 20 * MIN },
  });
  const opts = inContainer(t);
  assert.equal(await runCycle(opts), 'ran');
  assert.match(t.events(), /^KAN-1 watch: blocked — budget exceeded — stall 20 min$/m);
  assert.equal(alive(t.calls()[0].pid), false);
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container is deleted when the watcher stops mid-session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ sleep: 30_000 }] } });
  const controller = new AbortController();
  const opts = { ...inContainer(t), sleep: undefined, signal: controller.signal };
  const running = runCycle(opts);
  await waitFor(() => t.calls().length, 'the card session');
  controller.abort();
  await running;
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  assert.equal(alive(t.calls()[0].pid), false);
  assert.equal(await t.column('s'), 'In Progress');
});

test('a watcher stop while a card container launches leaves the card for the next watcher and deletes it', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const controller = new AbortController();
  const opts = { ...inContainer(t, { slow: { launch: 1_000 } }), sleep: undefined, signal: controller.signal };
  const running = runCycle(opts);
  await waitFor(() => existsSync(join(opts.bin, 'incus.calls')) && incusCalls(opts.bin).some((c) => c[0] === 'launch'),
    'the launch');
  controller.abort();
  await running;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.events().includes('watch: blocked'), false, t.events());
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  // No session was started, so none was stopped and commented on.
  assert.equal(t.comments('s').some((c) => c.startsWith('🔧 temper: Session ')), false, t.comments('s').join('\n'));
});

test('a watcher stop that kills a card container\'s launch leaves the card for the next watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const controller = new AbortController();
  // The launch fails as it would with its incus client killed by the stop.
  const opts = { ...inContainer(t, { slow: { launch: 1_000 }, fail: { launch: 'Error: interrupted' } }), sleep: undefined,
    signal: controller.signal };
  const running = runCycle(opts);
  await waitFor(() => existsSync(join(opts.bin, 'incus.calls')) && incusCalls(opts.bin).some((c) => c[0] === 'launch'),
    'the launch');
  controller.abort();
  await running;
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.events().includes('watch: blocked'), false, t.events());
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container that fails to launch Blocks its card and is still deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { launch: 'Error: no space' } });
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: launch failed: Error: no space'), t.comments('s').join('\n'));
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  assert.equal(calls.some((c) => c[0] === 'exec'), false);
  assert.deepEqual(t.calls(), []);
});

test('a card container whose push fails Blocks its card and is still deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { file: 'Error: no space' } });
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: file push failed: Error: no space'), t.comments('s').join('\n'));
  const calls = incusCalls(opts.bin);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
});

test('a card container that never can run a command Blocks its card and is still deleted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { exec: 'Error: not running' } });
  assert.equal(await runCycle(opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Needs you: launch failed: the container never became ready'), t.comments('s').join('\n'));
  const calls = incusCalls(opts.bin);
  assert.equal(calls.filter((c) => c[0] === 'exec').length, 30);
  assert.equal(calls.some((c) => c[0] === 'file'), false);
  assert.deepEqual(calls.at(-1), ['delete', '--force', containerOf(calls)]);
  assert.deepEqual(t.calls(), []);
});

test('a card container that cannot be deleted is noted', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: emitOnly });
  const opts = inContainer(t, { fail: { delete: 'Error: busy' } });
  assert.equal(await runCycle(opts), 'ran');
  const name = containerOf(incusCalls(opts.bin));
  assert.ok(t.events().includes(`KAN-1 watch: note — could not delete the container ${name}: delete failed: Error: busy\n`),
    t.events());
});

test('a card with the sandbox off runs as before and makes no incus call', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  const bin = join(t.base, 'sandbox-bin');
  fakeIncus(bin, { claude: t.opts.claude });
  const opts = { ...t.opts, sandbox: 'off', env: { ...t.env, PATH: `${bin}:${t.env.PATH}`, TEMPER_SANDBOX_UNFINISHED: '1' } };
  assert.equal(await runCycle(opts), 'ran');
  assert.ok((await t.card('s')).labels.includes('ready-to-land'));
  assert.equal(existsSync(join(bin, 'incus.calls')), false);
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

const DOWN = () => { throw new TypeError('ECONNREFUSED'); };
const REFUSED = () => new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 });
// A fetch whose every board call is answered by `answer` while `failing()` holds; signing in works.
const failingFetch = (answer, failing = () => true) => async (url, init) => (
  !String(url).includes('/api/auth/') && failing() ? answer() : globalThis.fetch(url, init));

test('a Kaneo outage backs off from 65 s to a 10 min cap and says so once', async () => {
  const t = await setup();
  const controller = new AbortController();
  let slept = 0;
  const waits = [];
  const fetch = failingFetch(DOWN, () => {
    if (waits.length === 7) return false;
    waits.push(slept);
    slept = 0;
    return waits.length < 7;
  });
  await runWatcher({ ...t.opts, fetch, signal: controller.signal, pollMs: () => 45_000, sleep: async (ms) => {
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
  const down = failingFetch(DOWN);
  const fetch = (...args) => { atFirstRequest ??= t.status(); return down(...args); };
  await runWatcher({ ...t.opts, fetch, signal: controller.signal, sleep: async () => controller.abort() });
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
  await assert.rejects(runWatcher({ ...t.opts, fetch: failingFetch(REFUSED), sleep: async () => {} }),
    /Kaneo rejected the watcher's key, and the new one made for it too/);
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
  ['a rejected key', (failing) => ({ fetch: failingFetch(REFUSED, failing) }), () => {},
    /Kaneo rejected the watcher's key, and the new one made for it too/],
  ['a rejected key and a refused sign-in', (failing) => ({ fetch: failingFetch(REFUSED, failing) }),
    () => { fake.state.users.find((u) => u.id === 'u_bot').password = 'changed'; },
    /Kaneo rejected the watcher's key, and a new one could not be made: /],
  ['a missing claude', () => ({}), () => rmSync(t.opts.claude), { name: 'ClaudeMissing' }],
];

test('a pause written after the start is acknowledged before the watcher exits', async () => {
  for (const i of [0, 1, 2]) {
    const t = await setup();
    const [how, opts, breakIt, expected] = leaving(t)[i];
    let pause;
    await exitAfterChange(t, opts, () => { pause = writePause(t.home, 'rotate'); breakIt(); }, expected);
    assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true }, how);
    await fake.close();
  }
});

test('a pause cleared after it was acknowledged is not left in the status when the watcher exits', async () => {
  for (const i of [0, 1, 2]) {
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
  await runWatcher({ ...t.opts, fetch: failingFetch(DOWN, () => { if (down) tries += 1; return down; }),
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
    const fetch = failingFetch(DOWN, () => {
      tries += 1;
      if (!sleepsBefore) plugin.set('0.18.0');
      return true;
    });
    await assert.rejects(runWatcher({ ...t.opts, fetch, pluginDir: plugin.pluginDir, pollMs: () => 45_000,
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

// The watcher as it starts with a password Kaneo refuses, then waits: `nap(n)` runs at the nth sleep of that wait.
const refusedStart = (t, nap, opts = {}) => {
  writeFileSync(t.botFile, `url=${fake.url}\nemail=${BOT_EMAIL}\npassword=wrong\n`, { mode: 0o600 });
  let naps = 0;
  return runWatcher({ ...t.opts, limits: { ...t.opts.limits, refusalWaitMs: 300_000 }, pollMs: () => 45_000,
    signal: AbortSignal.timeout(20_000), ...opts, sleep: async () => { naps += 1; nap(naps); } });
};

test('a pause written while the watcher waits out a refused sign-in is acknowledged within a poll', async () => {
  const t = await setup();
  leaveStatus(t);
  const controller = new AbortController();
  let pause;
  let seen;
  await refusedStart(t, (n) => {
    if (n === 1) pause = writePause(t.home, 'update');
    else { seen = t.status(); controller.abort(); }
  }, { signal: controller.signal });
  assert.deepEqual(seen.watcherPaused, { since: pause.since, idle: true });
  assert.deepEqual(listsOf(seen), LISTS);
  assert.equal(seen.actingAs, null);
  assert.doesNotMatch(t.events(), /waiting/, 'told to stop, it stops without another word');
});

test('a pause written or cleared in the last of that wait is right in the status when the watcher exits', async () => {
  for (const left of [true, false]) {
    const t = await setup();
    if (!left) writePause(t.home, 'update');
    await assert.rejects(refusedStart(t, () => (left ? writePause(t.home, 'update') : clearPause(t.home)),
      { pollMs: () => 300_000 }), { name: 'WatchRefused' });
    assert.equal(!!t.status().watcherPaused, left);
    await fake.close();
  }
});

test('a watcher told to stop while it waits out a refused sign-in installs no Safety Net', async () => {
  const t = await setup({ safetyNet: false });
  const ran = join(t.base, 'npm-ran');
  const npm = fakeBin(join(t.base, 'npmbin'), 'npm', `#!/bin/sh\ntouch '${ran}'\nexit 1\n`);
  const controller = new AbortController();
  await refusedStart(t, () => controller.abort(), { signal: controller.signal, npm });
  assert.equal(existsSync(ran), false);
});

test('status.json says who the watcher acts as once it is signed in, before any board is read', async () => {
  const t = await setup();
  leaveStatus(t);
  const left = JSON.parse(readFileSync(join(t.state, 'status.json'), 'utf8'));
  writeFileSync(join(t.state, 'status.json'), JSON.stringify({ ...left, skipped: [{ name: 'OLD', reason: 'gone' }] }));
  const controller = new AbortController();
  let first;
  const fetch = (url, init) => {
    if (!String(url).includes('/api/auth/')) { first ??= t.status(); controller.abort(); }
    return globalThis.fetch(url, init);
  };
  await runWatcher({ ...t.opts, fetch, signal: controller.signal });
  assert.deepEqual(first.actingAs, { name: 'AI Snr Dev', email: BOT_EMAIL });
  assert.deepEqual(first.skipped, []);
  assert.deepEqual(listsOf(first), LISTS);
});

// Kaneo takes every request and answers none, from when `isSilent` says so.
const silentFetch = (isSilent) => (url, init) => (isSilent(String(url), init) ? new Promise((_, reject) => {
  if (init.signal?.aborted) reject(init.signal.reason);
  init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
}) : globalThis.fetch(url, init));

test('a stop ends within its limit though Kaneo answers nothing any more', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stopMs: 1000 },
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, sleep: undefined, pollMs: () => 60_000, signal: controller.signal,
    fetch: silentFetch(() => controller.signal.aborted) });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  const began = Date.now();
  controller.abort();
  await running;
  const took = Date.now() - began;
  assert.ok(took < 6000, `${took} ms`);
  assert.match(t.events(), /could not post the session comment/);
  assert.equal(alive(t.calls()[0].pid), false);
});

test('a stop ends within its limit though Kaneo has told the watcher to wait for longer', async () => {
  const t = await setup({ limits: { stopMs: 500 } });
  const controller = new AbortController();
  let told = 0;
  const fetch = failingFetch(() => { told += 1; return new Response('', { status: 429, headers: { 'retry-after': '20' } }); });
  const running = runWatcher({ ...t.opts, signal: controller.signal, fetch });
  await waitFor(() => told, 'Kaneo\'s first 429');
  const began = Date.now();
  controller.abort();
  await running;
  const took = Date.now() - began;
  assert.ok(took < 10_000, `${took} ms`);
  assert.equal(told, 1, 'it was still waiting when the stop came');
});

test('a stop deletes the session\'s key and posts its comment before anything else it tells Kaneo', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], limits: { stopMs: 1500 },
    script: { '*': [{ emit: 'build: one — hello' }, { sleep: 30_000 }] } });
  const controller = new AbortController();
  const asked = [];
  const answers = silentFetch((url) => controller.signal.aborted && url.includes('/time-entry'));
  const fetch = (url, init) => {
    if (controller.signal.aborted) asked.push(`${init.method} ${String(url).split('/api/')[1].split('/').slice(0, 3).join('/')}`);
    return answers(url, init);
  };
  const running = runWatcher({ ...t.opts, sleep: undefined, pollMs: () => 60_000, signal: controller.signal, fetch });
  await waitFor(() => t.events().includes('build: one — hello'), 'the session\'s first line');
  controller.abort();
  await running;
  const id = t.cardState('KAN-1').sessions[0];
  const [comment] = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.match(comment, new RegExp(`\\nKeys: ${esc(NAMES.session('KAN-1', id))} \\(id \\S+, starts \\S+\\) \\S+ → \\S+\\n`));
  assert.match(t.events(), /time entry for KAN-1 failed/);
  const at = (what) => asked.findIndex((a) => a.startsWith(what));
  assert.ok(at('POST auth/api-key/delete') < at('POST comment/'), asked.join('\n'));
  assert.ok(at('POST comment/') > 0 && at('POST comment/') < at('POST time-entry'), asked.join('\n'));
});

test('a watcher told to stop while it makes a new key ends as one that was told to stop', async () => {
  const t = await setup();
  const controller = new AbortController();
  let signIns = 0;
  const fetch = async (url, init) => {
    if (String(url).endsWith('/sign-in/email') && ++signIns === 2) {
      controller.abort();
      throw new TypeError('ECONNRESET');
    }
    return failingFetch(REFUSED)(url, init);
  };
  await runWatcher({ ...t.opts, fetch, signal: controller.signal });
  assert.equal(signIns >= 2, true);
});

test('a new version on disk restarts the watcher while it waits out a refused sign-in', async () => {
  const t = await setup();
  const plugin = pluginOf(t, '0.17.0');
  let naps;
  await assert.rejects(refusedStart(t, (n) => { naps = n; plugin.set('0.18.0'); },
    { pluginDir: plugin.pluginDir }), { name: 'VersionChanged' });
  assert.equal(naps, 1);
});

test('a watcher key Kaneo stops taking is replaced once, and the watcher goes on', async () => {
  const t = await setup();
  const controller = new AbortController();
  let polls = 0;
  await runWatcher({ ...t.opts, signal: controller.signal, pollMs: () => 7777, sleep: async (ms) => {
    if (ms !== 7777) return;
    polls += 1;
    if (polls === 1) fake.state.keys = fake.state.keys.filter((k) => !k.name.includes(' watcher '));
    else controller.abort();
  } });
  assert.equal(polls, 2);
  assert.equal(count(t.events(), "watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one\n"), 1);
  assert.equal(t.events().match(/^watch: key — created temper-\S+ watcher /gm).length, 2, t.events());
  assert.doesNotMatch(t.events(), /refused|waiting/);
});

test('a rejected token or a missing claude stops runWatcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }] });
  const fetch = async (url, init) => (String(url).includes('/api/auth/') ? globalThis.fetch(url, init)
    : new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 }));
  await assert.rejects(runWatcher({ ...t.opts, fetch, sleep: async () => {} }),
    /Kaneo rejected the watcher's key, and the new one made for it too/);
  assert.equal(count(t.events(), "watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one\n"), 1);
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

// What a watcher that was killed while it worked leaves, and what only looks like it.
function scratchIn(t) {
  const share = join(t.home, '.local', 'share', 'temper-watch');
  const put = (...parts) => {
    const dir = join(...parts);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file'), 'x');
    return dir;
  };
  const left = [
    put(t.state, 'land', 'KAN-1-aB3_x9'), put(t.state, 'upkeep', 'pr-7-Zz09ab'),
    put(share, 'repos', 'o', 'lib.new-Ab12_z'),
  ];
  return { share, put, left };
}
const start = (t) => {
  const stopped = new AbortController();
  stopped.abort();
  return runWatcher({ ...t.opts, signal: stopped.signal });
};

test('the scratch clones of a killed watcher are deleted at the next start, and no clone in use', async () => {
  const t = await setup();
  const { share, put, left } = scratchIn(t);
  // Every repo with a clone has a mirror, this oddly named one too.
  put(share, 'mirrors', 'o', 'tool.new-abcdef.git');
  const kept = [
    put(share, 'repos', 'o', 'app'), put(share, 'repos', 'o', 'tool.new-abcdef'), put(share, 'repos', 'o', 'app.new-abc'),
    put(share, 'repos', 'o', 'app', 'x.new-abcdef'), put(t.state, 'cards'),
    // Copied by hand: the watcher makes a clone only while there is none.
    put(share, 'repos', 'o', 'app.new-backup'),
  ];
  await start(t);
  assert.deepEqual(left.map(existsSync), [false, false, false]);
  assert.deepEqual(kept.map((dir) => existsSync(join(dir, 'file'))), kept.map(() => true));
  assert.match(t.events(), /^watch: deleted 3 scratch clones that a killed watcher left$/m);
  await start(t);
  assert.equal(count(t.events(), 'scratch clone'), 1);
});

test('no link is followed to a scratch clone', async () => {
  const t = await setup();
  const { share, put, left } = scratchIn(t);
  const outside = put(t.base, 'outside');
  const others = [
    put(outside, 'land', 'KAN-2-abcdef'), put(outside, 'owner', 'app.new-abcdef'), put(outside, 'clone'),
  ];
  symlinkSync(join(outside, 'clone'), join(left[0], 'inside'));
  symlinkSync(join(outside, 'clone'), join(t.state, 'land', 'KAN-3-abcdef'));
  symlinkSync(join(outside, 'owner'), join(share, 'repos', 'linked'));
  renameSync(join(t.state, 'upkeep'), join(outside, 'upkeep'));
  symlinkSync(join(outside, 'upkeep'), join(t.state, 'upkeep'));
  await start(t);
  assert.equal(existsSync(left[0]), false);
  for (const dir of [...others, join(outside, 'upkeep', 'pr-7-Zz09ab')]) assert.ok(existsSync(join(dir, 'file')), dir);
});

test('a second watcher touches nothing of the one that runs', async (ctx) => {
  const t = await setup();
  const { left } = scratchIn(t);
  const other = await temperProcess(ctx, 'run');
  writeFileSync(join(t.state, 'watch.pid'), `${other.pid}\n`);
  await assert.rejects(start(t), /a watcher is already running/);
  assert.deepEqual(left.map(existsSync), [true, true, true]);
});

test("a scratch clone that can't be deleted is said, and the watcher starts", { skip: process.getuid() === 0 }, async () => {
  const t = await setup();
  const { left } = scratchIn(t);
  chmodSync(left[0], 0o500);
  await start(t);
  assert.deepEqual(left.map(existsSync), [true, false, false]);
  assert.match(t.events(), /^watch: note — could not delete ~\/\.local\/state\/temper-watch\/land\/KAN-1-aB3_x9: EACCES/m);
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

const crash = { '*': [{ exit: 3 }] };

test('a claimed card is assigned to AI Snr Dev', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.assignee('s'), 'u_bot');
});

test('a card sent to Blocked is handed to whoever moved it to Ready', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', createdBy: 'u_alice' }],
    script: crash });
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_owner');
});

test('a card nobody moved to Ready goes to its creator, else the workspace owner', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', createdBy: 'u_alice', position: 1 },
      { key: 'b', type: 'story', createdBy: 'u_bot', position: 2 }],
    script: crash });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual([await t.column('a'), await t.column('b')], ['Blocked', 'Blocked']);
  assert.equal(t.assignee('a'), 'u_alice');
  assert.equal(t.assignee('b'), 'u_owner');
});

test('a card session that Blocks its own card is handed back after the session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }],
    script: { '*': [{ move: 'Blocked' }, result()] } });
  await t.moveAsAlice('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a card moving to In Review is handed back the same way', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', title: 'Add thing' }],
    script: { '*': [{ worktree: 'kan-1-add-thing' }, { commit: 'feat: add thing' }, ...ready] } });
  await t.moveAsAlice('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.assignee('s'), 'u_bot');
  assert.equal(await runCycle(t.opts), 'idle');
  const gh = t.ghState();
  gh.prs[0].checks = ['pass'];
  writeFileSync(t.repos['o/app'].stateFile, JSON.stringify(gh));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Review');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a project card goes back to whoever said go on the project', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it', createdBy: 'u_owner' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot' },
    ],
    script: crash });
  await t.moveAsAlice('init', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('a'), 'Blocked');
  assert.equal(t.assignee('a'), 'u_alice');
});

test('a project card landed to Done is handed back to whoever said go', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot', title: 'a' },
    ],
    script: { '*': [{ worktree: 'kan-2-a' }, { commit: 'feat: add a' }, ...ready] } });
  await t.moveAsAlice('init', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.assignee('a'), 'u_bot');
  await runCycle(t.opts);
  assert.equal(await t.column('a'), 'Done');
  assert.equal(t.assignee('a'), 'u_alice');
});

test('a session that moves its card to Done leaves it with whoever said go', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'spike', column: 'Backlog' }], script: { '*': done } });
  await t.moveAsAlice('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.assignee('s'), 'u_alice');
  const assigns = () => fake.requests.filter((r) => r.path.startsWith('/api/task/assignee/')).length;
  const before = assigns();
  await runCycle(t.opts);
  assert.equal(assigns(), before, 'a card already handed back is not assigned again');
});

const entriesOf = (t, key, prefix = 'temper: ') => fake.state.timeEntries
  .filter((e) => e.taskId === t.tasks[key].id && e.description.startsWith(prefix));
const landingCard = { key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] };
const landing = (land) => setup({ cards: [landingCard], script: { '*': ready }, land });

// GitHub refusing the permission check's test push for want of Workflows, from a hook on the stand-in repo.
function refuseWorkflows(t, repo = 'o/app') {
  writeFileSync(join(t.repos[repo].remote, 'hooks', 'pre-receive'), '#!/bin/sh\nwhile read old new ref; do\n'
    + '  case "$ref" in refs/temper/*) echo "refusing to allow a Personal Access Token to create or update workflow '
    + '\\`.github/workflows/x.yml\\` without \\`workflow\\` scope" >&2; exit 1;; esac\ndone\n', { mode: 0o755 });
}
const allowWorkflows = (t, repo = 'o/app') => rmSync(join(t.repos[repo].remote, 'hooks', 'pre-receive'));

test('a token missing a permission: the repo claims nothing, says so once, and carries on by itself once it is added',
  async () => {
    const t = await setup({ cards: [{ key: 'a', type: 'story' }], other: [{ key: 'b', type: 'story' }],
      script: { '*': done } });
    refuseWorkflows(t);
    await runCycle(t.opts);
    await runCycle(t.opts);
    assert.deepEqual(t.prompts().map((p) => p.match(/APP-\d+|KAN-\d+/)[0]), ['APP-1'], 'the other repo carries on');
    assert.equal(await t.column('a'), 'Ready');
    const skips = t.events().split('\n').filter((l) => l.startsWith('watch: skipped — KAN (o/app): '));
    assert.equal(skips.length, 1, t.events());
    assert.match(skips[0], /missing Workflows on o\/app/);
    assert.match(skips[0], /without `workflow` scope/);
    const notes = t.comments('a').filter((c) => c.includes('Not started: '));
    assert.equal(notes.length, 1, 'one comment, not one a cycle');
    assert.match(notes[0], /Workflows: Read and write/);
    assert.match(notes[0], /https:\/\/github\.com\/settings\/personal-access-tokens/);
    const [kan] = t.status().permissions.filter((p) => p.repo === 'o/app');
    assert.deepEqual(kan.missing.map((x) => x.permission), ['Workflows']);
    assert.ok(t.status().skipped.some((s) => s.permissions && /Workflows/.test(s.fix)));

    allowWorkflows(t);
    await runCycle(t.opts);
    assert.match(t.events(), /^watch: GitHub permissions ok — o\/app$/m);
    assert.ok(t.prompts().some((p) => p.includes('KAN-1')), 'built once the permission is there');
    assert.deepEqual(t.status().permissions.find((p) => p.repo === 'o/app').missing, []);
  });

test('a refusal naming the file each check pushes is still said once', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: { '*': done } });
  writeFileSync(join(t.repos['o/app'].remote, 'hooks', 'pre-receive'), '#!/bin/sh\nwhile read old new ref; do\n'
    + '  case "$ref" in refs/temper/*) echo "refusing to allow a Personal Access Token to create or update workflow '
    + '\\`.github/workflows/temper-permission-check-$new.yml\\` without \\`workflow\\` scope" >&2; exit 1;; esac\n'
    + 'done\n', { mode: 0o755 });
  await runCycle(t.opts);
  await runCycle(t.opts);
  const skips = t.events().split('\n').filter((l) => l.startsWith('watch: skipped — KAN (o/app): '));
  assert.equal(skips.length, 1, t.events());
  assert.equal(t.comments('a').filter((c) => c.includes('Not started: ')).length, 1);
});

test('a permission lost while the watcher runs is caught before the next claim', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'c', type: 'story' }], script: { '*': done } });
  await runCycle(t.opts);
  assert.equal(t.prompts().length, 1);
  refuseWorkflows(t);
  await runCycle(t.opts);
  assert.equal(t.prompts().length, 1, 'nothing more is claimed');
  const next = (await t.column('a')) === 'Ready' ? 'a' : 'c';
  assert.equal(await t.column(next), 'Ready');
  assert.equal(t.comments(next).filter((c) => c.includes('Not started: ')).length, 1);
});

test('a land that keeps waiting goes to Blocked after five tries over 15 minutes, naming the last error', async () => {
  const tries = [];
  let reason = 'HTTP 502: Bad Gateway';
  const t = await landing(async ({ card }) => { tries.push(card.ticket); return { ok: false, skip: true, waiting: true, reason }; });
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  for (const min of [0, 1, 2, 3, 4]) await at(min);
  assert.equal(await t.column('s'), 'In Progress', 'five tries in under 15 minutes is not enough');
  reason = "fatal: unable to access 'https://github.com/o/app.git/': Could not resolve host: github.com";
  await at(16);
  assert.equal(await t.column('s'), 'Blocked');
  const card = await t.card('s');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.ok(t.comments('s').some((c) => c.includes('Needs you: landing waited 6 times over 16 minutes; the last try: '
    + "fatal: unable to access 'https://github.com/o/app.git/': Could not resolve host: github.com.")),
  t.comments('s').join('\n'));
  assert.match(t.events(), /^KAN-1 watch: blocked — landing waited 6 times over 16 minutes$/m);
  await at(17);
  assert.equal(tries.length, 6, 'no more tries once Blocked');
});

test('a land that stops waiting starts the count again', async () => {
  let waiting = true;
  const t = await landing(async ({ card, board }) => {
    if (waiting) return { ok: false, skip: true, waiting: true, reason: 'HTTP 502' };
    await board.unlabel(card.id, 'ready-to-land');
    return { ok: true };
  });
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  for (const min of [0, 1, 2, 3]) await at(min);
  assert.equal(t.cardState('KAN-1').landWaits.count, 4);
  waiting = false;
  await at(20);
  assert.equal(t.cardState('KAN-1').landWaits, undefined);
});

test('a wait long after the last one starts the count again', async () => {
  const t = await landing(async () => ({ ok: false, skip: true, waiting: true, reason: 'HTTP 502' }));
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  for (const min of [0, 1, 2, 3, 4]) await at(min);
  await at(3 * 24 * 60);
  assert.equal(await t.column('s'), 'In Progress', 'days-old waits are not counted');
  assert.equal(t.cardState('KAN-1').landWaits.count, 1);
});

test('a card session logs one time entry with its tokens and cost', async () => {
  const resultEvent = { total_cost_usd: 1.25, modelUsage: { a: { inputTokens: 1010, outputTokens: 205 } } };
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }, { resultEvent }] } });
  await runCycle(t.opts);
  const [entry, ...rest] = entriesOf(t, 's');
  assert.equal(rest.length, 0);
  assert.equal(entry.description, 'temper: card session — tokens in 1010 / out 205, $1.25');
  assert.ok(Date.parse(entry.startTime) <= Date.parse(entry.endTime));
  assert.equal(entry.userId, 'u_bot', 'written as AI Snr Dev');
  const sessions = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^Time \d+ min · tokens in 1010 \/ out 205 · cost \$1\.25 · fix round /m);
  assert.ok(!t.comments('s').some((c) => /Duration \d+ min/.test(c)), 'no second comment with the duration and cost');
});

test('a session with no result still logs its time, with its figures unknown', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': [{ move: 'Done' }] } });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's').map((e) => e.description), ['temper: card session — tokens unknown, cost unknown']);
  const sessions = t.comments('s').filter((c) => /^🔧 temper: Session /.test(c));
  assert.equal(sessions.length, 1);
  assert.match(sessions[0], /^Time \d+ min · tokens unknown · cost unknown · fix round /m);
  assert.doesNotMatch(sessions[0], /\$0\.00/);
});

test('a refused time entry is a note, and the card goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  fake.state.refuseTimeEntries = true;
  await runCycle(t.opts);
  assert.match(t.events(), /watch: note — time entry for KAN-1 failed: /);
  assert.equal(await t.column('s'), 'Done');
  assert.equal(t.comments('s').filter((c) => /^🔧 temper: Session /.test(c)).length, 1);
});

test('a land logs one landing entry', async () => {
  const t = await landing(async ({ card, board }) => { await board.unlabel(card.id, 'ready-to-land'); return { ok: true }; });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description), ['temper: landing — landed']);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.userId), ['u_bot']);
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

test('a landing time entry never carries a secret', async () => {
  const t = await landing(async () => { throw new Error(`rejected ${TOKEN}`); });
  await runCycle(t.opts);
  assert.deepEqual(entriesOf(t, 's', 'temper: landing').map((e) => e.description),
    ['temper: landing — failed: rejected [redacted]']);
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
  const timeAndCost = fake.requests.filter((r) => r.path.startsWith('/api/time-entry')
    || r.path === `/api/task/description/${t.tasks.init.id}`);
  assert.ok(timeAndCost.some((r) => r.method === 'GET') && timeAndCost.some((r) => r.method === 'PUT'));
  assert.deepEqual([...new Set(timeAndCost.map((r) => r.userId))], ['u_bot']);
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

const watchFile = (t, body) => writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), JSON.stringify(body));
const badEntry = (problem) => `watch: bad entry — ${problem}\n`;

test('a watch list keeps the watcher off other boards', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done }, watch: JSON.stringify({ watch: ['Other/app'] }) });
  t.giveBot('ws2');
  const from = fake.requests.length;
  assert.equal(await runCycle(t.opts), 'ran');
  const mine = fake.requests.slice(from);
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.equal(await t.column('k'), 'Ready');
  const homeId = fake.state.projects.find((p) => p.slug === 'kan').id;
  assert.ok(mine.some((r) => r.body?.organizationId === 'ws2'), 'ws2 was checked');
  assert.ok(!mine.some((r) => r.body?.organizationId === 'ws1'), 'a rights check for ws1');
  for (const r of mine) {
    assert.ok(!r.path.includes(homeId), `${r.method} ${r.path}`);
    assert.ok(!r.path.includes('workspaceId=ws1') || r.path.startsWith('/api/project'), `${r.method} ${r.path}`);
  }
});

test('no watch key builds every board as today', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: { '*': done } });
  t.giveBot('ws2');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts().sort(), ['/temper:card APP-1 base=main', '/temper:card KAN-1 base=main']);
});

test('a bad entry stops the watcher at start-up', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/NOPE', 'Nowhere/*'] }) });
  await assert.rejects(runWatcher(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/NOPE: no board NOPE in Home')), t.events());
  assert.ok(t.events().includes(badEntry("Nowhere/*: the bot hasn't joined a workspace named Nowhere")), t.events());
  assert.match(t.events(), /^watch: refused — the watch list in ~\/\.config\/temper\/watch\.json has 2 bad entries; fix it with temper boards$/m);
  assert.deepEqual(t.calls(), []);
  assert.equal(await t.column('k'), 'Ready');
});

test('an entry that stops matching mid-run stops the watcher after the current card', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  const moved = await t.column('k');
  assert.notEqual(moved, 'Ready');
  fake.state.projects.find((p) => p.slug === 'kan').slug = 'renamed';
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/kan: no board kan in Home')), t.events());
  assert.equal(await t.column('k'), moved);
  assert.equal(await t.column('l'), 'Ready');
  assert.equal(t.prompts().length, 1);
});

test('a watch list made malformed mid-run stops the watcher', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  watchFile(t, { watch: [] });
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused', message: /watch must list at least one entry/ });
  assert.equal(t.prompts().length, 1);
  assert.equal(await t.column('l'), 'Ready');
});
