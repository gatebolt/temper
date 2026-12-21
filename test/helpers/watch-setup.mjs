import { afterEach } from 'node:test';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './hermetic.mjs';
import { IDENTITY } from './board-fixture.mjs';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { makeBare, makeRepo } from './git-fixture.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { fakeGh, fakeGhEnv } from './fake-gh.mjs';
import { unstamp } from './events.mjs';
import { createClient } from '../../lib/kaneo.ts';
import { createBoard, MOVE_MARKER } from '../../lib/board.ts';
import { keyNames } from '../../lib/keys.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../../lib/rights.ts';
import { githubHost } from '../../lib/githost/github.ts';
import { mirrorDir } from '../../lib/paths.ts';
import { SAFETY_NET_VERSION } from '../../lib/safety-net.ts';
import { runCycle, runWatcher } from '../../lib/watch.ts';
import { tempDir } from './temp-dir.ts';

export const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
export const TOKEN = 'tok-WATCH-SECRET-987';
export const BOT_EMAIL = 'ai-snr-dev@gatebolt.com';
export const BOT_PASSWORD = 'bot-pass-SECRET';
// Key names carry a hash of the host.
export const HOST = hostname();
export const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const NAMES = keyNames(HOST);
export const TAG = NAMES.watcher(0).split(' ')[0];
export const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
export const git = (args, opts = {}) => String(hermeticGit(args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts }) ?? '').trim();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const MIN = 60_000;

sealProcessEnv();
// The land's own git (the squash commit) runs in this process.
Object.assign(process.env, IDENTITY);

export let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

// Two linked projects, KAN on o/app and APP on o/other, each with a bare repo standing in for GitHub and a fake gh.
// `cards` go on KAN, `other` on APP. Each card: { key, type, column, labels, title, description, parent, position }.
// The bot is AI Snr Dev, a member of ws1 with exactly the agreed rights. `appIn: 'ws2'` puts APP in a second
// workspace, where the bot is no member until the test says (`t.giveBot`).
export async function setup({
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
      files: { 'README.md': `# ${repo}\n`, '.claude/temper.md': `# temper\n\n- Gates: ${gates}\n`,
        '.claude/skills/qa/SKILL.md': '# QA\n' } });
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

export const result = (usage = { input_tokens: 1, output_tokens: 1 }) => ({ result: usage });
export const ready = [{ label: 'ready-to-land' }, result()];
export const done = [{ move: 'Done' }, result()];
export const count = (text, needle) => text.split(needle).length - 1;
// A land that fails as a red gate does, the way landCard leaves the card; a card it can't land is skipped.
export async function failingLand({ card, board }) {
  await board.unlabel(card.id, 'ready-to-land');
  if (card.column !== 'In Progress') return { ok: false, reason: `card is ${card.column}`, skip: true };
  await board.moveCard(card.id, 'In Progress', 'Land failed: gate red');
  return { ok: false, reason: 'gate red' };
}
export const blockedNote = (t, key, text) => t.comments(key).some((c) => c.startsWith(`${MOVE_MARKER} Moved to Blocked`)
  && c.includes(text));

export const blockedPr = (t, key, phase = 'blocked') => {
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks[key].id, projectId: t.tasks[key].projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket', ciTries: 2,
    phase }]));
};

// The fake claude moves the fake clock on; the watcher's `now` reads it.
export const every5Min = (n) => Array.from({ length: n },
  (_, i) => [{ emit: `build: task ${i + 1}/${n} — step` }, { sleep: 40 }, { advanceClock: 5 * MIN }]).flat();

export const project = (extra = []) => [
  { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
  { key: 'epic', type: 'epic', column: 'Ready', parent: 'init' },
  { key: 'a', type: 'story', parent: 'epic' },
  { key: 'b', type: 'story', parent: 'epic' },
  ...extra,
];

// Every key the bot has used, read from the requests' bearer headers: deleted keys are gone from the fake's state.
export const botKeys = () => [...new Set(fake.requests.map((r) => /^Bearer ([A-Za-z]{64})$/.exec(r.headers.authorization ?? '')?.[1])
  .filter(Boolean))];

export const sessionComment = (t, key) => t.comments(key).find((c) => c.startsWith('🔧 temper: Session ')).split('\n');

export const gunzipped = (uploads) => gunzipSync(Buffer.concat(uploads.filter((u) => u.contentType === 'application/gzip')
  .map((u) => u.bytes))).toString('utf8');

// A plugin folder whose version a test can change, or take away with null.
export function pluginOf(t, version) {
  const pluginDir = join(t.base, 'plugin');
  const file = join(pluginDir, '.claude-plugin', 'plugin.json');
  mkdirSync(dirname(file), { recursive: true });
  const set = (v) => (v === null ? rmSync(file, { force: true }) : writeFileSync(file, JSON.stringify({ version: v })));
  set(version);
  // The role sessions' git hooks run temper's own bin.
  if (!existsSync(join(pluginDir, 'bin'))) symlinkSync(join(ROOT, 'bin'), join(pluginDir, 'bin'));
  return { pluginDir, file, set };
}

// Every session starts by writing the version on disk, or taking it away with null, as an npm update would.
export function updateDuringSession(t, { file }, version) {
  const scriptFile = join(t.base, 'script.json');
  const sh = version === null ? `rm -f '${file}'` : `printf '{"version": "${version}"}' > '${file}'`;
  const script = Object.entries(JSON.parse(readFileSync(scriptFile, 'utf8')));
  writeFileSync(scriptFile, JSON.stringify(Object.fromEntries(script.map(([k, actions]) => [k, [{ sh }, ...actions]]))));
  t.opts.env.FAKE_CLAUDE_SH_LOG = join(t.base, 'sh.log');
}

// Kaneo takes every request and answers none, from when `isSilent` says so.
export const silentFetch = (isSilent) => (url, init) => (isSilent(String(url), init) ? new Promise((_, reject) => {
  if (init.signal?.aborted) reject(init.signal.reason);
  init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
}) : globalThis.fetch(url, init));

export const start = (t) => {
  const stopped = new AbortController();
  stopped.abort();
  return runWatcher({ ...t.opts, signal: stopped.signal });
};

export const crash = { '*': [{ exit: 3 }] };

export const entriesOf = (t, key, prefix = 'temper: ') => fake.state.timeEntries
  .filter((e) => e.taskId === t.tasks[key].id && e.description.startsWith(prefix));

export const landingCard = { key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] };

export const landing = (land) => setup({ cards: [landingCard], script: { '*': ready }, land });

// One task's plan, as the tech lead writes it (contract 3).
export const PLAN = '### Task 1: the thing\n- Model: standard — words\n- Files: thing.txt\n';

// Every role doing its one job and handing off cleanly, so a card goes from claim to ready-to-land: the tech lead's
// plan, an engineer's commit, a clean review, a QA level 1 pass and a clean check. `extra` overrides a role's script;
// `cost` is what each session reports it cost.
export const team = (extra = {}, { cost, commit = 'feat: the thing' } = {}) => {
  const end = cost === undefined ? result()
    : { resultEvent: { total_cost_usd: cost, usage: { input_tokens: 1000, output_tokens: 10 } } };
  return {
    'tech-lead': [{ plan: PLAN }, { handoff: { fields: { points: 2, plan: 'plan.md' } } }, end],
    // Each session's work is its own file, so no commit or squash ever comes out empty.
    engineer: [{ sh: 'echo "$TEMPER_SESSION_ID" > "work-$TEMPER_SESSION_ID.txt"' }, { commit },
      { handoff: { fields: { commit: 'abc', tests: ['thing passes'] } } }, end],
    reviewer: [{ handoff: { fields: { verdict: 'clean', findings: ['none'] } } }, end],
    qa: [{ handoff: { fields: { level: 1, result: 'pass', criteria: ['works'], screenshots: ['none'] } } }, end],
    check: [{ handoff: { fields: { verdict: 'clean', findings: ['none'] } } }, end],
    ...extra,
  };
};

// The tech lead's prompts, which name the cards in the order they were claimed.
export const leads = (t) => roles(t).filter((p) => p.startsWith('/temper:role-tech-lead '));

// The role prompts the watcher gave, without their session ids: `/temper:role-<role> <T> task=<t> round=<r>`.
export const roles = (t) => t.prompts().map((p) => p.replace(/ session=\S+/, '').replace(/ base=\S+/, '')
  .replace(/ note=\S+/, ''));

// Cycles until one finds nothing to do: no role session running, none started or ended, nothing claimed.
export async function settle(opts, { cycles = 400, wait = 20 } = {}) {
  for (let i = 0; i < cycles; i++) {
    if (await runCycle(opts) === 'idle') return;
    await sleep(wait);
  }
  throw new Error(`still busy after ${cycles} cycles`);
}
