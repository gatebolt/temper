import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyManager } from '../../lib/keys.ts';
import { statePaths } from '../../lib/paths.ts';
import { notePathFor } from '../../lib/team/core/card-files.ts';
import { noteFileText } from '../../lib/team/core/note.ts';
import { startRole } from '../../lib/team/role-session.ts';
import { IDENTITY } from './board-fixture.mjs';
import { write } from './card-repo.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { makeRepo } from './git-fixture.mjs';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './hermetic.mjs';
import { ENGINEER_HANDOFF_PATH } from './review-input.ts';
import { tempDir } from './temp-dir.ts';
import { waitFor } from './wait-for.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RESULT = { result: { input_tokens: 5, output_tokens: 7 } };
export const HANG = { sleep: 600_000 };
export const NOTE = {
  from: 'user', to: 'engineer', about: { role: null, task: 1, round: 1 },
  reason: 'wip-saved', commit: '9b2e0d1',
};
export const FILES_WHILE_RUNNING = ['pid', 'settings.context.json', 'settings.env.sh', 'settings.json'];
const LOGIN = { email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' };

let kaneo;
let claude;
const started = new Set();

export async function openRoleRigs() {
  sealProcessEnv();
  // On macOS a new program's first run takes a quarter of a second longer, so every rig shares this one.
  claude = fakeClaude(tempDir('temper-fake-claude-'));
  kaneo = await startFakeKaneo({ token: 'tok-owner', keyRequestsPerMinute: Infinity });
}

export async function closeRoleRigs() {
  // Settled, so that a stop that rejects still leaves the fake Kaneo closed.
  await Promise.allSettled([...started].map((session) => session.stop()));
  await kaneo.close();
}

function fakeSafetyNet(base) {
  const bin = join(base, 'safety-net', 'node_modules', 'cc-safety-net', 'dist', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'cc-safety-net.js'), '');
  return join(base, 'safety-net');
}

function repoWithWorktree(base, files) {
  const clone = makeRepo(join(base, 'clone'), { files });
  const worktree = join(clone, '.claude', 'worktrees', 'export-csv');
  hermeticGit(['-C', clone, 'worktree', 'add', '-q', '-b', 'feat/KAN-12-export-csv', worktree]);
  return { clone, worktree };
}

export function rig({ files, repo } = {}) {
  const base = tempDir('temper-role-');
  const home = join(base, 'home');
  const { clone, worktree } = repo ?? repoWithWorktree(base, files);
  const log = join(base, 'claude.jsonl');
  const scriptFile = join(base, 'script.json');
  const env = hermeticEnv(base, {
    PATH: process.env.PATH, HOME: home, FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: log, ...IDENTITY,
    GH_TOKEN: 'gh-secret',
  });
  const secrets = [];
  const posts = [];
  const paths = statePaths(home);
  const keysDir = join(paths.state, 'keys');
  const options = {
    home, env, paths, claude, pluginDir: ROOT, now: Date.now, limits: { killGraceMs: 300, contextTokens: 200_000 }, kaneo: { url: kaneo.url },
    secrets: () => secrets, post: (line) => posts.push(line),
  };
  // Through `options`, as in the watcher: when a test makes `options.post` throw, the keys' posts throw too.
  const post = (line) => options.post(line);
  options.keys = keyManager({ login: { url: kaneo.url, ...LOGIN }, post, secrets, keysDir, board: () => undefined });
  const context = { options, safetyNetDir: fakeSafetyNet(base), clone, projectId: 'p_1' };

  const orderFor = ({
    role = 'engineer', note = null, retryNotes = [], engineerHandoff = ENGINEER_HANDOFF_PATH, cardType = 'story', docsOnly = false, projectDesign = null, gates = ['pnpm test'],
    reviewRange = '9b2e0d1..4f1c2ab', slug = 'export-csv', task = 1, round = 1,
  } = {}) => {
    const named = { slug, task, role, round, sessionId: randomUUID() };
    const invocation = {
      ...named, ticket: 'KAN-12', base: 'main', cardType, docsOnly, projectDesign, gates,
      reviewRange: role === 'reviewer' ? reviewRange : null,
      engineerHandoff: role === 'reviewer' ? engineerHandoff : null,
      note, retryNotes, notePath: null,
    };
    const noteFile = noteFileText(note, retryNotes);
    if (noteFile !== null) {
      invocation.notePath = notePathFor(named);
      write(worktree, { [invocation.notePath]: noteFile });
    }
    return { invocation, model: 'Sonnet', worktree };
  };
  const scripts = {};
  const start = async (actions, order = orderFor()) => {
    scripts[order.invocation.sessionId] = actions;
    writeFileSync(scriptFile, JSON.stringify(scripts));
    const session = await startRole(context, order);
    started.add(session);
    return session;
  };
  const callOf = async ({ order }) => {
    const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []);
    const find = () => calls().find((call) => call.env.TEMPER_SESSION_ID === order.invocation.sessionId);
    await waitFor(find, 'claude to start');
    return find();
  };
  const hasKeyFile = (sessionId) => existsSync(join(keysDir, sessionId));
  const hasKeyInKaneo = (sessionId) => kaneo.state.keys.some(({ name }) => name.endsWith(sessionId.slice(0, 8)));
  return { base, worktree, options, posts, secrets, orderFor, start, callOf, hasKeyFile, hasKeyInKaneo };
}

export async function ended(session) {
  await waitFor(() => session.poll().state === 'ended', 'the session to end');
  return session.poll();
}

// The fake stays here until `open` is called.
export function gate({ base }) {
  const file = join(base, `gate-${randomUUID()}`);
  return { closed: { sh: `while [ ! -e '${file}' ]; do sleep 0.01; done` }, open: () => writeFileSync(file, '') };
}

export const temporaryFoldersOf = (sessionId) => readdirSync(tmpdir()).filter((name) => name.includes(sessionId));

export const cardsFilesOf = ({ options }, sessionId) => readdirSync(options.paths.cards)
  .filter((name) => name.startsWith(sessionId)).map((name) => name.slice(sessionId.length + 1)).sort();

export function assertKeyGone(t, { invocation }) {
  assert.equal(t.hasKeyFile(invocation.sessionId), false, 'its key file');
  assert.equal(t.hasKeyInKaneo(invocation.sessionId), false, 'its key in Kaneo');
}

export function pauseCleanUp({ options: { keys } }) {
  const { endSession } = keys;
  const started = Promise.withResolvers();
  const allowed = Promise.withResolvers();
  keys.endSession = async (sessionId) => {
    started.resolve();
    await allowed.promise;
    return endSession(sessionId);
  };
  return { cleanUpStarted: started.promise, letItFinish: allowed.resolve };
}
