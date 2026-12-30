import assert from 'node:assert/strict';
import { afterEach } from 'node:test';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './hermetic.mjs';
import { IDENTITY } from './board-fixture.mjs';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { gate } from './role-rig.mjs';
import { makeBare, makeRepo, keepPullHeads } from './git-fixture.mjs';
import { DESCRIPTION, FAILS, REPO_FILES, TITLE } from './build-rig.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { fakeGh, fakeGhEnv } from './fake-gh.mjs';
import { unstamp } from './events.mjs';
import { createClient } from '../../lib/kaneo.ts';
import { createBoard, MOVE_MARKER } from '../../lib/board.ts';
import { keyNames } from '../../lib/keys.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../../lib/rights.ts';
import { githubHost } from '../../lib/githost/github.ts';
import { mirrorDir, statePaths } from '../../lib/paths.ts';
import { JOURNEYS_EXAMPLE } from '../../lib/team/core/project/journeys.ts';
import { SAFETY_NET_VERSION } from '../../lib/safety-net.ts';
import { runWatcher } from '../../lib/watch.ts';
import { runCycle } from '../../lib/watch/cycle.ts';
import { reapLeftovers } from '../../lib/watch/leftovers.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { writeSafetyNetScript } from './safety-net.mjs';
import { tempDir } from './temp-dir.ts';
import { waitFor } from './wait-for.mjs';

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
const setups = new Set();
afterEach(async () => {
  for (const t of setups) await stopRoles(t);
  setups.clear();
  await fake?.close();
  fake = undefined;
});

// A test that failed never writes the file its role waits for, and `node --test` waits for the role.
const stopRoles = ({ home, opts }) => reapLeftovers({ paths: statePaths(home), limits: opts.limits, post: () => {} });

// Two linked projects, KAN on o/app and APP on o/other, each with a bare repo standing in for GitHub and a fake gh.
// `cards` go on KAN, `other` on APP. Each card: { key, type, column, labels, title, description, parent, position }.
// `tests`: the keys of the tickets that the test on a QA card names.
// The bot is AI Snr Dev, a member of ws1 with exactly the agreed rights. `appIn: 'ws2'` puts APP in a second
// workspace, where the bot is no member until the test says (`t.giveBot`). `mergesOnGithub`: the fake gh reads and merges
// pull requests in the bare repo.
export async function setup({
  cards = [], other = [], script = {}, limits = {}, watch, gates = 'true', safetyNet = true, land, upkeep,
  appIn = 'ws1', files = {}, mergesOnGithub = false,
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
      files: { ...REPO_FILES, 'README.md': `# ${repo}\n`, '.claude/temper.md': `# temper\n\n- Install: none\n- Gates: ${gates}\n`,
        ...files } });
    git(['-C', seed, 'push', '-q', 'origin', 'main']);
    const stateFile = join(base, 'github', `gh-${i}.json`);
    const gh = fakeGh(join(base, 'github', `ghbin-${i}`), stateFile, mergesOnGithub ? { remote } : {});
    repos[repo] = { remote, stateFile, seed };
    hosts[repo] = githubHost({ repo, remote, gh, mirror: mirrorDir(home, repo),
      env: fakeGhEnv(stateFile, { PATH: process.env.PATH }) });
    boards.push({ project, board, list });
  }

  const tasks = {};
  for (const { project, list } of boards) {
    const ticketOf = (key) => `${project.slug.toUpperCase()}-${list.findIndex((c) => c.key === key) + 1}`;
    for (const c of list) {
      tasks[c.key] = fake.state.addTask({ projectId: project.id, title: c.title ?? c.key, column: c.column ?? 'Ready',
        description: c.description ?? (c.tests ? testsNaming(c.tests.map(ticketOf)) : ''), labels: [`type:${c.type}`, ...(c.labels ?? [])], position: c.position,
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
    writeSafetyNetScript(join(state, 'safety-net', 'pkg'));
    const pkg = join(state, 'safety-net', 'pkg', 'node_modules', 'cc-safety-net');
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ version: SAFETY_NET_VERSION }));
  }

  const claude = fakeClaude(join(base, 'fakebin'));
  const scriptFile = join(base, 'script.json');
  writeFileSync(scriptFile, JSON.stringify(script));
  const callLog = join(base, 'claude.jsonl');
  const clockFile = join(base, 'clock');
  const env = hermeticEnv(base, {
    PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), DOCKER_HOST: 'unix:///nonexistent/docker.sock',
    FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: callLog, ...IDENTITY,
  });
  // Real time, plus whatever a test has moved the fake clock on.
  const started = Date.now();
  const fakeMs = () => (existsSync(clockFile) ? Number(readFileSync(clockFile, 'utf8') || 0) : 0);
  const opts = {
    home, env, claude, pluginDir: ROOT, perMinute: Infinity,
    hostFor: (repo) => hosts[repo],
    limits: { killGraceMs: 300, refusalWaitMs: 5, ...limits },
    pollMs: () => 5, sleep, now: () => started + (Date.now() - started) + fakeMs(), platform: 'linux',
    ...(land ? { land } : {}), ...(upkeep ? { upkeep } : {}),
  };
  const [kan, app] = boards;
  const cardOf = (key) => fake.state.tasks.find((x) => x.id === tasks[key].id);
  const boardOf = (key) => boards.find((b) => b.project.id === tasks[key].projectId).board;
  const t = {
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
    // For what has to be seen between two steps of the watcher, with no request in between.
    columnNow: (key) => fake.state.columns.find((c) => c.projectId === tasks[key].projectId && c.slug === cardOf(key).status).name,
    labelsNow: (key) => fake.state.taskLabels.filter((l) => l.taskId === tasks[key].id).map(({ name }) => name),
    comment: (key, title) => t.comments(key).filter((text) => text.includes(`**${title}**`)).join('\n'),
    say: (key, text) => client.request('POST', `/comment/${tasks[key].id}`, { content: text }),
    needsYou: (key) => t.comments(key).filter((text) => text.includes('**NEEDS YOU**')),
    setGh: (changes, repo = 'o/app') => {
      keepPullHeads(repos[repo].remote, changes.prs ?? []);
      writeFileSync(repos[repo].stateFile, JSON.stringify({ ...t.ghState(repo), ...changes }));
    },
    cardState: (ticket) => JSON.parse(readFileSync(join(state, 'cards', `${ticket}.json`), 'utf8')),
    status: () => JSON.parse(readFileSync(join(state, 'status.json'), 'utf8')),
    ghState: (repo = 'o/app') => JSON.parse(readFileSync(repos[repo].stateFile, 'utf8')),
    onRemote: (ref, repo = 'o/app') => {
      try { return git(['--git-dir', repos[repo].remote, 'rev-parse', '--verify', '-q', ref]); } catch { return null; }
    },
  };
  setups.add(t);
  return t;
}

export const count = (text, needle) => text.split(needle).length - 1;
export const blockedNote = (t, key, text) => t.comments(key).some((c) => c.startsWith(`${MOVE_MARKER} Moved to Blocked`)
  && c.includes(text));

export const blockedPr = (t, key, phase = 'blocked') => {
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks[key].id, projectId: t.tasks[key].projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket', phase }]));
};

export const SETTINGS_LIST = '(the settings are cardCostLimitUsd, stallMinutes, contextTokens, uploadLimitBytes, watch, autoUpdate)';

// The next `times` lists that the watcher gets lack the card. For a test whose `t.opts.fetch` asks `t.fetch`.
export function leaveOut(t, key, times = 1) {
  let left = times;
  t.fetch = async (url, init) => {
    const answer = await globalThis.fetch(url, init);
    if (left === 0 || !String(url).includes('/task/tasks/')) return answer;
    left -= 1;
    const page = await answer.json();
    for (const column of page.data.columns) column.tasks = column.tasks.filter(({ id }) => id !== t.tasks[key].id);
    return Response.json(page);
  };
}

// What a QA card says, with one test that names these tickets.
export const testsNaming = (tickets) => JOURNEYS_EXAMPLE.replace(/^Cards: .*$/m, `Cards: ${tickets.join(', ')}`);
// Of an Initiative whose tickets are in no Epic.
export const lastQaCard = (tickets, over = {}) =>
  ({ key: 'lastQa', type: 'qa', title: 'Test the project', parent: 'init', blockedBy: tickets, tests: tickets, ...over });

// KAN-1 to KAN-6, and `extra` from KAN-7 on.
export const project = (extra = []) => [
  { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] },
  { key: 'epic', type: 'epic', column: 'Ready', parent: 'init' },
  { key: 'a', type: 'story', parent: 'epic' },
  { key: 'b', type: 'story', parent: 'epic' },
  { key: 'qa', type: 'qa', title: 'Test the Epic', parent: 'epic', blockedBy: ['a', 'b'], tests: ['a', 'b'] },
  lastQaCard(['epic'], { tests: undefined }),
  ...extra,
];

// Every key the bot has used, read from the requests' bearer headers: deleted keys are gone from the fake's state.
export const botKeys = () => [...new Set(fake.requests.map((r) => /^Bearer ([A-Za-z]{64})$/.exec(r.headers.authorization ?? '')?.[1])
  .filter(Boolean))];

export const initEvent = { raw: JSON.stringify({ type: 'system', subtype: 'init', claude_code_version: '2.1.351',
  plugins: [{ name: 'superpowers', version: '7.0.2' }, { name: 'mattpocock-skills', version: '1.3.1' }] }) };
export const watcherKeys = () => fake.state.keysOf('u_bot').filter((k) => k.name.startsWith(`${TAG} watcher `));

// Every key the fake makes, kept after it is deleted. `edit` changes each as it is made.
export function keepKeys(edit = () => {}) {
  const all = [];
  const push = fake.state.keys.push;
  fake.state.keys.push = (...made) => {
    for (const k of made) edit(k);
    all.push(...made);
    return push.apply(fake.state.keys, made);
  };
  return all;
}
export const sessionIdOf = (call) => call.argv[call.argv.indexOf('--session-id') + 1];
export const bearerOf = (r) => /^Bearer (.+)$/.exec(r.headers.authorization ?? '')?.[1];

// A plugin folder whose version a test can change, or take away with null.
export function pluginOf(t, version) {
  const pluginDir = join(t.base, 'plugin');
  const file = join(pluginDir, '.claude-plugin', 'plugin.json');
  mkdirSync(dirname(file), { recursive: true });
  const set = (v) => (v === null ? rmSync(file, { force: true }) : writeFileSync(file, JSON.stringify({ version: v })));
  set(version);
  return { pluginDir, file, set };
}
export const start = (t) => {
  const stopped = new AbortController();
  stopped.abort();
  return runWatcher({ ...t.opts, signal: stopped.signal });
};

export const entriesOf = (t, key, prefix = 'temper: ') => fake.state.timeEntries
  .filter((e) => e.taskId === t.tasks[key].id && e.description.startsWith(prefix));
// A Story that the team can build.
export const story = (over = {}) => ({ key: 's', type: 'story', title: TITLE, description: DESCRIPTION, ...over });
export const landingCard = { key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] };

// Polls until the watcher lets its card go. A first role with no script fails, and its card goes to Blocked.
export async function finishCard(opts) {
  const isLetGo = () => memoOf(opts).build === null;
  await waitFor(async () => isLetGo() || (await runCycle(opts), isLetGo()), 'the card to be let go');
}
export async function buildNextCard(opts) {
  assert.equal(await runCycle(opts), 'ran');
  await finishCard(opts);
}
export const uploadedText = ({ contentType, bytes }) =>
  (contentType === 'application/gzip' ? gunzipSync(bytes) : bytes).toString('utf8');
export const sessionTickets = (t) => t.calls().map(({ env }) => env.TEMPER_CARD);

// `merge`: a branch that is merged into it first, where a conflict keeps the side of `from`.
export function leaveBranch(t, branch, repo = 'o/app', files = { 'built.txt': `${branch}\n` }, { from = 'main', merge } = {}) {
  const clone = t.clone(repo);
  const worktree = join(t.base, 'left-branch');
  git(['-C', clone, 'worktree', 'add', '-q', '-b', branch, worktree, `origin/${from}`]);
  if (merge) git([...ID, '-C', worktree, 'merge', '-q', '-X', 'ours', '-m', `chore: merge ${merge}`, `origin/${merge}`]);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(worktree, name)), { recursive: true });
    writeFileSync(join(worktree, name), text);
  }
  git(['-C', worktree, 'add', '-f', ...Object.keys(files)]);
  git([...ID, '-C', worktree, 'commit', '-q', '-m', 'feat: build it']);
  git(['-C', clone, 'worktree', 'remove', worktree]);
}

// As the team leaves a card that it has finished.
export async function leaveToLanding(t, key, branch, files, start) {
  leaveBranch(t, branch, 'o/app', files, start);
  await t.move(key, 'In Progress');
  await t.kan.board.assign(t.tasks[key].id, 'u_bot');
  await t.kan.board.label(t.tasks[key].id, 'ready-to-land');
}

export const everyRole = (t, actions) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify({ '*': actions }));

// A card's first role stays at work during `check`. Then it does `lastly`, and its card is let go.
export async function whileARoleWorks(t, { lastly = [], opts = t.opts }, check) {
  const { closed, open } = gate(t);
  const reached = join(t.base, 'role-at-work');
  everyRole(t, [{ sh: `touch '${reached}'` }, closed, ...lastly, FAILS]);
  try {
    await waitFor(async () => (await runCycle(opts), existsSync(reached)), 'the role to be at work');
    await check(t.calls().at(-1));
  } finally {
    open();
    await finishCard(opts);
  }
}
