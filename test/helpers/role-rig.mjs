import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyManager } from '../../lib/keys.ts';
import { hooksDir, statePaths, wrapperDir } from '../../lib/paths.ts';
import { notePathFor } from '../../lib/team/core/card-files.ts';
import { startRole } from '../../lib/team/role-session.ts';
import { IDENTITY } from './board-fixture.mjs';
import { fakeClaude } from './fake-claude.mjs';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { makeRepo } from './git-fixture.mjs';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './hermetic.mjs';
import { roleInput } from './role-input.ts';
import { tempDir } from './temp-dir.ts';
import { waitFor } from './wait-for.mjs';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const RESULT = { result: { input_tokens: 5, output_tokens: 7 } };
const LOGIN = { email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' };

let kaneo;
let claude;
let sharedHome;
const running = new Set();

export async function openRoleRigs() {
  sealProcessEnv();
  // On macOS a new program's first run takes a quarter of a second longer, and new programs wait for each other, so
  // every rig shares these.
  claude = fakeClaude(tempDir('temper-fake-claude-'));
  sharedHome = tempDir('temper-shared-scripts-');
  kaneo = await startFakeKaneo({ token: 'tok-owner', keyRequestsPerMinute: Infinity });
}

export async function closeRoleRigs() {
  await Promise.all([...running].map((session) => session.stop()));
  await kaneo.close();
}

function fakeSafetyNet(base) {
  const bin = join(base, 'safety-net', 'node_modules', 'cc-safety-net', 'dist', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'cc-safety-net.js'), '');
  return join(base, 'safety-net');
}

function shareScripts(home) {
  for (const scriptsDir of [hooksDir, wrapperDir]) {
    mkdirSync(scriptsDir(sharedHome), { recursive: true });
    mkdirSync(dirname(scriptsDir(home)), { recursive: true });
    symlinkSync(scriptsDir(sharedHome), scriptsDir(home));
  }
}

// Each rig has its own repo, home, fake claude script and log.
export function rig({ files = { 'a.txt': 'one\n' } } = {}) {
  const base = tempDir('temper-role-');
  const home = join(base, 'home');
  shareScripts(home);
  const clone = makeRepo(join(base, 'clone'), { files: { '.gitignore': '.scratch/\n', ...files } });
  const worktree = join(clone, '.claude', 'worktrees', 'export-csv');
  hermeticGit(['-C', clone, 'worktree', 'add', '-q', '-b', 'feat/KAN-12-export-csv', worktree]);
  const landOnBase = (landed) => {
    for (const [name, text] of Object.entries(landed)) writeFileSync(join(clone, name), text);
    hermeticGit(['-C', clone, 'add', '--', ...Object.keys(landed)]);
    hermeticGit(['-C', clone, 'commit', '-qm', 'feat: landed'], { env: { ...process.env, ...IDENTITY } });
    fetchBase();
  };
  const fetchBase = () => hermeticGit(['-C', clone, 'update-ref', 'refs/remotes/origin/main', 'main']);
  fetchBase();
  const log = join(base, 'claude.jsonl');
  const scriptFile = join(base, 'script.json');
  const env = hermeticEnv(base, {
    PATH: process.env.PATH, HOME: home, FAKE_CLAUDE_SCRIPT: scriptFile, FAKE_CLAUDE_LOG: log, ...IDENTITY,
  });
  const secrets = [];
  const posts = [];
  const post = (line) => posts.push(line);
  const paths = statePaths(home);
  const keysDir = join(paths.state, 'keys');
  const options = {
    home, env, paths, post, claude, pluginDir: ROOT, now: Date.now,
    limits: { killGraceMs: 300 }, kaneo: { url: kaneo.url }, secrets: () => secrets,
    keys: keyManager({ login: { url: kaneo.url, ...LOGIN }, post, secrets, keysDir, board: () => undefined }),
  };
  const context = { options, safetyNetDir: fakeSafetyNet(base), clone, projectId: 'p_1' };
  const orderFor = ({ note = null, ...changes } = {}) => {
    const named = { slug: 'export-csv', task: 1, role: 'engineer', round: 1, sessionId: randomUUID() };
    const invocation = {
      ...named, ...roleInput(changes.role ?? named.role), ticket: 'KAN-12', base: 'main', cardType: 'story', gates: [],
      note, notePath: note && notePathFor(named), ...changes,
    };
    const startCommit = hermeticGit(['-C', worktree, 'rev-parse', 'HEAD']).trim();
    return { invocation, model: 'Sonnet', worktree, startCommit };
  };
  const scripts = {};
  const start = async (actions, order = orderFor()) => {
    scripts[order.invocation.sessionId] = actions;
    writeFileSync(scriptFile, JSON.stringify(scripts));
    const session = await startRole(context, order);
    running.add(session);
    return session;
  };
  const calls = () =>
    existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];
  const callOf = async (session) => {
    const { sessionId } = session.order.invocation;
    const find = () => calls().find((call) => call.env.TEMPER_SESSION_ID === sessionId);
    await waitFor(find, 'claude to start');
    return find();
  };
  const heldKeys = () => (existsSync(keysDir) ? readdirSync(keysDir) : []);
  const keyLeftInKaneo = (sessionId) => kaneo.state.keys.some((key) => key.name?.endsWith(sessionId.slice(0, 8)));
  const logOf = ({ order }) => {
    const folder = join(home, '.claude', 'projects', worktree.replace(/[^A-Za-z0-9]/g, '-'));
    return join(folder, `${order.invocation.sessionId}.jsonl`);
  };
  return { base, home, worktree, landOnBase, options, context, posts, secrets, orderFor, start, callOf, heldKeys, keyLeftInKaneo, logOf };
}

export async function ended(session) {
  await waitFor(() => session.poll().state === 'ended', 'the session to end');
  return session.poll();
}

export const until = (file) => ({ sh: `while [ ! -e '${file}' ]; do sleep 0.01; done` });
