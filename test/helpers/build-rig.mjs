import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { githubHost } from '../../lib/githost/github.ts';
import { createBoard } from '../../lib/board.ts';
import { createClient } from '../../lib/kaneo.ts';
import { keyManager } from '../../lib/keys.ts';
import { statePaths } from '../../lib/paths.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../../lib/rights.ts';
import { claimCard } from '../../lib/team/claim.ts';
import { designPath, planPath } from '../../lib/team/core/card-files.ts';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { blockIfCutOff } from '../../lib/watch/cut-off-cards.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { cardsOn } from '../../lib/watch/sub-tickets.ts';
import { IDENTITY } from './board-fixture.mjs';
import { cardRepo, git, write } from './card-repo.mjs';
import { fakeBin } from './fake-bin.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { fakeGh, fakeGhEnv } from './fake-gh.mjs';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { hermeticEnv, sealProcessEnv } from './hermetic.mjs';
import { ROOT } from './role-rig.mjs';
import { fakeSafetyNet } from './safety-net.mjs';
import { tempDir } from './temp-dir.ts';
import { waitFor } from './wait-for.mjs';

export const SECRET = 'hunter-"2"-secret';
export const TITLE = 'Export csv';
export const BRANCH = 'feat/KAN-1-export-csv';
export const DESCRIPTION = 'Export the rows.\n\n## Acceptance criteria\n\n- [ ] C1: a header row\n- [ ] C2: commas are quoted\n';
export const GATE = 'node --version';
export const REPO_FILES = {
  'README.md': '# a repo\n',
  '.claude/temper.md': `- Install: none\n- Gates: ${GATE}\n`,
  '.claude/skills/qa/SKILL.md': '# how to try it\n',
};
export const SKILLS = [...new Set(Object.values(ROLE_SPECS).flatMap(({ skills }) => skills))].map((skill) => ({ skill }));
export const HANG = { sleep: 600_000 };
export const COST = 0.25;
export const DONE = { resultEvent: { usage: { input_tokens: 5, output_tokens: 7 }, total_cost_usd: COST } };
// A session that ends with an error that a second try cannot help, so that the card stops at once.
export const FAILS = { apiError: 'model_not_found', resultEvent: { ...DONE.resultEvent, is_error: true } };

const SLUG = 'kan-1-export-csv';
export const CODE = 'lib/export/csv.ts';
export const TEST = 'test/export-csv.test.ts';
const ONLY_TASK = { code: CODE, test: TEST, criteria: 'C1, C2' };
export const TWO_TASKS = [
  { code: CODE, test: TEST, criteria: 'C1' },
  { code: 'lib/export/rows.ts', test: 'test/export-rows.test.ts', criteria: 'C2' },
];
const LOGIN = { email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' };
const OWNER_TOKEN = 'tok-owner';

export const bash = (command) => ({ bash: command });
export const writeFile = (file, text) => ({ sh: `mkdir -p "$(dirname '${file}')" && cat > '${file}' <<'EOF'\n${text}\nEOF` });
export const commit = (...files) => bash(`git add -f ${files.join(' ')} && git commit -qm 'feat: work'`);
export const report = (example = 0, ...edits) => ({ report: example, edits });
// The Architect's example on a ticket whose project has a design.
export const FOLLOWS_PROJECT = ROLE_SPECS.architect.examples.findIndex(({ facts }) => facts.projectDesign !== null);
const skillsOf = (role) => ROLE_SPECS[role].skills.map((skill) => ({ skill }));

export const planOf = (...tasks) => tasks.map(({ code, test, criteria }, i) => `### Task ${i + 1}: Write ${code}
- Model: Sonnet — an ordinary change
- Files: ${code}, ${test}
- Tests: ${test}
- Proof: node --test ${test}
- Criteria: ${criteria}`).join('\n\n');
const designOf = (...tasks) => ['## Files', '', ...tasks.flatMap(({ code, test }) => [
  `- ${code} — new — turns rows into CSV`, `- ${test} — new — tests it`,
])].join('\n');

export const architectOf = (...tasks) => [writeFile(designPath(SLUG), designOf(...tasks)), commit(designPath(SLUG)), report()];
const techLeadOf = (...tasks) => [writeFile(planPath(SLUG), planOf(...tasks)), commit(planPath(SLUG)), report()];
export const engineerOf = ({ code, test }) => [
  writeFile(test, `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCsv } from '../${code}';
test('a row is joined with commas', () => assert.equal(toCsv(['a', 'b']), 'a,b'));`),
  bash(`node --test ${test}`),
  writeFile(code, "export const toCsv = (row: string[]) => row.join(',');"), bash(`node --test ${test}`),
  // The example names its test twice.
  commit(code, test), report(0, [TEST, test], [TEST, test]),
];
export const cleanReview = [
  report(0, ['verdict: blocking', 'verdict: clean'],
    ['- blocking: R1 lib/export/csv.ts:12 a field with a comma is not quoted\n', '']),
];

const checkWith = (gate) => [
  bash(gate), report(0, ['gates:\n- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `gates:\n- ${gate} — it runs`]),
];

// The commands that QA's example names. They are not there, so each ends at once, with an error.
export const TRIES_EXPORT = [bash('bin/export-csv rows.json'), bash('bin/export-csv commas.json')];

// Every role does its job, and its report is its example with the problem taken out.
export const GOOD_WORK = {
  'architect card': architectOf(ONLY_TASK),
  'tech-lead card': techLeadOf(ONLY_TASK),
  'engineer 1': engineerOf(ONLY_TASK),
  'reviewer 1': cleanReview,
  'tech-writer card': [report(1)],
  'qa card': [
    ...TRIES_EXPORT,
    report(0, ['result: fail', 'result: pass'], ['- C2 fail', '- C2 pass'], ['screenshots:\n- .scratch/export-csv/qa/c2-split-column.png', 'screenshots: none']),
  ],
  'check card': checkWith(GATE),
};
const sessionOf = (worker, actions) => [...skillsOf(worker.split(' ')[0]), ...actions, DONE];
const sessionsOf = (work) => Object.fromEntries(Object.entries(work).map(([worker, actions]) => [worker, sessionOf(worker, actions)]));

// The sessions that change when the plan has TWO_TASKS.
export const workOnTwoTasks = () => sessionsOf({
  'architect card': architectOf(...TWO_TASKS),
  'tech-lead card': techLeadOf(...TWO_TASKS),
  'engineer 2': engineerOf(TWO_TASKS[1]),
  'reviewer 2': cleanReview,
});

// What the fake claude does as each role of a card's team. `work` replaces a role's actions, or adds a role, as in { 'engineer 1': [...] }.
// A list of sessions, as in { 'engineer 1': [[...], [...]] }, has one for each start of the role.
export function teamScript(ticket, { work = {}, gate = GATE } = {}) {
  const sessions = { ...sessionsOf({ ...GOOD_WORK, 'check card': checkWith(gate) }), ...work };
  return Object.fromEntries(Object.entries(sessions).map(([worker, actions]) => [`${ticket} ${worker}`, actions]));
}

let claude;
const open = new Set();

export function openBuildRigs() {
  sealProcessEnv();
  Object.assign(process.env, IDENTITY);
  // On macOS a new program's first run takes a quarter of a second longer, so every rig shares this one.
  claude = fakeClaude(tempDir('temper-fake-claude-'));
}

export async function closeBuildRig(t) {
  open.delete(t);
  const { build } = t;
  t.fake.state.commentRefusal = null;
  await build?.stop(t.ctx, 'The test is over.').catch(() => {});
  await t.fake.close();
}

export const closeBuildRigs = () => Promise.all([...open].map(closeBuildRig));

function githubFor(repo) {
  const stateFile = join(repo.base, 'gh-state.json');
  const { remote, mirror } = repo.host;
  const gh = fakeGh(join(repo.base, 'gh-bin'), stateFile);
  const host = githubHost({ repo: 'o/r', remote, mirror, gh, env: fakeGhEnv(stateFile) });
  const state = () => JSON.parse(readFileSync(stateFile, 'utf8'));
  const setState = (changes) => writeFileSync(stateFile, JSON.stringify({ ...state(), ...changes }));
  return { host, state, setState };
}

async function kaneoFor(cards) {
  const fake = await startFakeKaneo({ token: OWNER_TOKEN, keyRequestsPerMinute: Infinity });
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws1', BOT_ROLE, `${resource}:${action}`);
  }
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  const project = fake.state.addProject({ slug: 'kan' });
  const client = createClient({ url: fake.url, token: OWNER_TOKEN, perMinute: Infinity });
  const board = createBoard({ client, projectId: project.id, workspaceId: 'ws1' });
  await board.ensureColumns();
  const tasks = cards.map(({ parent, ...card }) => fake.state.addTask({ projectId: project.id, userId: 'u_owner', ...card }));
  cards.forEach(({ parent }, i) => {
    if (parent !== undefined) fake.state.addRelation(tasks[parent].id, tasks[i].id, 'subtask');
  });
  return { fake, project, client, usersBoard: board, tasks };
}

const definedOnly = (files) => Object.fromEntries(Object.entries(files).filter(([, text]) => text !== undefined));

function watcherFor({ base }, fake, { limits, safetyNet }) {
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  const docker = fakeBin(bin, 'docker', `#!/bin/sh\necho "$@" >> "${join(bin, 'docker.calls')}"\n`);
  const scriptFile = join(base, 'script.json');
  const claudeLog = join(base, 'claude.jsonl');
  const env = hermeticEnv(base, {
    PATH: `${bin}:${process.env.PATH}`, HOME: home, FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: claudeLog, ...IDENTITY,
  });
  const posts = [];
  const clock = { ahead: 0 };
  const paths = statePaths(home);
  const m = memoOf({ version: '0.0.5' });
  m.safetyNet = fakeSafetyNet(base, safetyNet);
  m.secrets.push(SECRET);
  const o = {
    home, env, paths, claude, pluginDir: ROOT, now: () => Date.now() + clock.ahead, kaneo: { url: fake.url },
    limits: {
      quietMs: 15 * 60_000, contextTokens: 200_000, killGraceMs: 300, cardCostLimitUsd: null,
      uploadLimitBytes: 10 * 1024 * 1024, treeLimitBytes: 10 * 1024 * 1024, ...limits,
    },
    secrets: () => m.secrets, post: (line) => posts.push(line), noteOnce: (line) => posts.push(line),
  };
  const ran = () => (existsSync(claudeLog) ? readFileSync(claudeLog, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []);
  return {
    o, m, posts, clock, ran,
    script: (sessions) => writeFileSync(scriptFile, JSON.stringify(sessions)),
    dockerCalls: () => (existsSync(`${docker}.calls`) ? readFileSync(`${docker}.calls`, 'utf8').split('\n').filter(Boolean) : []),
  };
}

// One Story in Ready and everything the watcher has for it. `work` replaces the actions of a role, as in { 'engineer 1': [...] }.
// `safetyNet` is the script of CC Safety Net, which refuses nothing without one.
// `poll` is one poll of the watcher: it reads the board, pushes, and ticks.
export async function buildRig({ card = {}, under, others = [], files = {}, work = {}, limits = {}, safetyNet } = {}) {
  const repo = cardRepo({ files: definedOnly({ ...REPO_FILES, ...files }) });
  const down = `${repo.host.remote}.down`;
  const github = githubFor(repo);
  const story = { title: TITLE, description: DESCRIPTION, column: 'Ready', labels: ['type:story'], parent: under, ...card };
  const kaneo = await kaneoFor([story, ...others]);
  const { fake, project, tasks } = kaneo;
  const watcher = watcherFor(repo, fake, { limits, safetyNet });
  const { o, m } = watcher;
  const keysDir = join(o.paths.state, 'keys');
  o.keys = keyManager({
    login: { url: fake.url, ...LOGIN }, now: o.now, post: o.post, secrets: m.secrets, keysDir, board: () => t.ctx.board,
    perMinute: Infinity,
  });
  await o.keys.start();
  o.client = o.keys.client();
  watcher.script(teamScript('KAN-1', { work }));
  const board = createBoard({ client: o.client, projectId: project.id, workspaceId: 'ws1', events: o.post,
    fetch: (...args) => t.fetch(...args) });
  const ctx = { ...repo.ctx, host: github.host, board, projectId: project.id, workspaceId: 'ws1', name: 'KAN', cards: [], subTickets: [] };
  const [task] = tasks;
  // As the watcher does before it claims.
  const isBlockedAsCutOff = async (card) => {
    const isUnknown = !m.stoppedCards.has(card.id) && !m.finishedCards.has(card.id) && !card.labels.includes('ready-to-land');
    return card.column === 'In Progress' && isUnknown && blockIfCutOff(o, m, ctx, card);
  };
  const t = {
    ...repo, ...watcher, fake, github, ctx, task, build: null, fetch: globalThis.fetch, usersBoard: kaneo.usersBoard,
    async claim() {
      Object.assign(ctx, await cardsOn(board));
      const card = ctx.cards.find(({ id }) => id === task.id);
      t.build = (await isBlockedAsCutOff(card)) ? null : await claimCard(o, m, ctx, card);
      return t.build;
    },
    async poll() {
      Object.assign(ctx, await cardsOn(board));
      await t.build.backUp();
      return t.build.tick(ctx);
    },
    // An outage of Kaneo is thrown to the watcher, which polls again.
    async pollUntil(check, what, { retryOutages = false } = {}) {
      await waitFor(async () => {
        const said = await t.poll().catch((err) => {
          if (!retryOutages) throw err;
        });
        if (check(said)) return true;
        if (said === 'finished') throw new Error(`the build finished while waiting for ${what}: ${t.needsYou().join('')}`);
        return false;
      }, what);
    },
    finish: () => t.pollUntil((said) => said === 'finished', 'the build to finish'),
    untilRunning: (worker) => waitForRole(t, worker),
    column: async () => (await kaneo.usersBoard.getCard(task.id)).column,
    labels: async () => (await kaneo.usersBoard.getCard(task.id)).labels,
    description: async () => (await kaneo.usersBoard.getCard(task.id)).description,
    comments: () => fake.state.comments.filter(({ taskId }) => taskId === task.id).map(({ content }) => content),
    comment: (title) => t.comments().filter((text) => text.includes(`**${title}**`)).join('\n'),
    say: (text) => kaneo.client.request('POST', `/comment/${task.id}`, { content: text }),
    needsYou: () => t.comments().filter((text) => text.includes('**NEEDS YOU**')),
    ghCalls: () => readFileSync(join(repo.base, 'gh-state.json.calls'), 'utf8'),
    uploads: () => fake.state.uploads.map(({ filename }) => filename),
    branches: () => git(repo.host.remote, 'for-each-ref', '--format=%(refname:short)').split('\n'),
    storyFile: join(o.paths.cards, 'KAN-1.story.json'),
    worktree: join(repo.clone, '.claude', 'worktrees', SLUG),
    takeGithubDown() {
      renameSync(repo.host.remote, down);
      return () => renameSync(down, repo.host.remote);
    },
    writeInWorktree: (changed) => write(t.worktree, changed),
  };
  open.add(t);
  return t;
}

async function waitForRole(t, worker) {
  const [role] = worker.split(' ');
  const hasStarted = () => t.ran().some(({ argv }) => argv[1].includes(`/${worker.split(' ')[1]}.${role}.r1.`));
  await t.pollUntil(hasStarted, `the ${role} to start`);
}

export const rolesThatRan = (t) =>
  t.ran().map(({ argv }) => /\/handoffs\/([^./]+)\.([^./]+)\.r/.exec(argv[1])).map(([, task, role]) => `${role} ${task}`);
