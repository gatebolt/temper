import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { keyManager } from '../lib/keys.ts';
import { statePaths } from '../lib/paths.ts';
import { reapLeftover } from '../lib/session.ts';
import { noteText } from '../lib/team/core/note.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import { notePathFor, sessionFiles } from '../lib/team/role-command.ts';
import { startRole } from '../lib/team/role-session.ts';
import { readSessionLog } from '../lib/team/session-log.ts';
import { readSnapshots } from '../lib/team/worktree-snapshots.ts';
import { alive } from './helpers/alive.mjs';
import { IDENTITY } from './helpers/board-fixture.mjs';
import { fakeClaude } from './helpers/fake-claude.mjs';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOGIN = { email: 'ai-snr-dev@gatebolt.com', password: 'bot-pass-SECRET' };
const HANG = { sleep: 600_000 };
const RESULT = { result: { input_tokens: 5, output_tokens: 7 } };
const NOTE = { reason: 'answer', text: 'Use the second option.' };
const FILES_OF_A_SESSION = ['settings.json', 'settings.context.json', 'settings.env.sh'];

let kaneo;
let sessionsMade = 0;
const running = new Set();

before(async () => {
  sealProcessEnv();
  kaneo = await startFakeKaneo({ token: 'tok-owner', keyRequestsPerMinute: Infinity });
});
after(async () => {
  await Promise.all([...running].map((session) => session.stop()));
  await kaneo.close();
});

const newSessionId = () => `${String(++sessionsMade).padStart(8, '0')}-0000-4000-8000-000000000000`;

function fakeSafetyNet(base) {
  const bin = join(base, 'safety-net', 'node_modules', 'cc-safety-net', 'dist', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'cc-safety-net.js'), '');
  return join(base, 'safety-net');
}

function rig() {
  const base = tempDir('temper-role-');
  const home = join(base, 'home');
  const clone = makeRepo(join(base, 'clone'), { files: { '.gitignore': '.scratch/\n', 'a.txt': 'one\n' } });
  const worktree = join(clone, '.claude', 'worktrees', 'export-csv');
  hermeticGit(['-C', clone, 'worktree', 'add', '-q', '-b', 'feat/KAN-12-export-csv', worktree]);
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
    home, env, paths, post, claude: fakeClaude(join(base, 'bin')), pluginDir: ROOT, now: Date.now,
    limits: { killGraceMs: 300 }, kaneo: { url: kaneo.url }, secrets: () => secrets,
    keys: keyManager({ login: { url: kaneo.url, ...LOGIN }, post, secrets, keysDir, board: () => undefined }),
  };
  const context = { options, safetyNetDir: fakeSafetyNet(base), clone, projectId: 'p_1' };
  const orderFor = ({ note = null, ...changes } = {}) => {
    const named = { slug: 'export-csv', task: 1, role: 'engineer', round: 1, sessionId: newSessionId() };
    const invocation = {
      ...named, ticket: 'KAN-12', base: 'main', cardType: 'story', reviewRange: null, gates: [],
      note, notePath: note && notePathFor(named), ...changes,
    };
    const startCommit = hermeticGit(['-C', worktree, 'rev-parse', 'HEAD']).trim();
    return { invocation, model: 'Sonnet', cardId: 'c_1', worktree, startCommit };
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
  return { base, home, worktree, options, context, posts, secrets, orderFor, start, callOf, heldKeys, keyLeftInKaneo, logOf };
}

async function ended(session) {
  await waitFor(() => session.poll().state === 'ended', 'the session to end');
  return session.poll();
}

const until = (file) => ({ sh: `while [ ! -e '${file}' ]; do sleep 0.01; done` });
const foldersOf = (sessionId) => readdirSync(tmpdir()).filter((name) => name.startsWith(`temper-${sessionId}-`));

function assertNothingLeft(t, { invocation, worktree }) {
  const { sessionId, notePath } = invocation;
  assert.deepEqual(foldersOf(sessionId), [], 'its temporary folder');
  assert.ok(!t.heldKeys().includes(sessionId), 'its key file');
  assert.equal(t.keyLeftInKaneo(sessionId), false, 'its key in Kaneo');
  assert.equal(existsSync(sessionFiles(t.options, sessionId).pid), false, 'its pid file');
  if (notePath) assert.equal(existsSync(join(worktree, notePath)), false, 'its note');
}

// Each has a repo, a home and sessions of its own.
describe('a role session', { concurrency: true }, () => {
  test('a role starts without being waited for, and poll says it runs', async () => {
    const t = rig();
    const order = t.orderFor();
    const session = await t.start([HANG], order);
    const poll = session.poll();
    assert.equal(poll.state, 'running');
    assert.ok(Math.abs(Date.now() - poll.lastActivityAt) < 60_000);
    assert.deepEqual(poll.context, { peakTokens: 0, windowTokens: null, compactions: [] });
    assert.equal(session.order, order);
    await session.stop();
  });

  test('claude gets the start message, the flags of today and the model, in the worktree', async () => {
    const t = rig();
    const session = await t.start([RESULT]);
    const { invocation } = session.order;
    const brief = (name) => readFileSync(join(ROOT, 'lib', 'team', 'briefs', `${name}.md`), 'utf8');
    const call = await t.callOf(session);
    assert.deepEqual(call.argv, [
      '-p', startMessage({ shared: brief('shared'), role: brief('engineer') }, invocation),
      '--session-id', invocation.sessionId, '--settings', sessionFiles(t.options, invocation.sessionId).settings,
      '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode', 'bypassPermissions',
      '--output-format', 'stream-json', '--verbose', '--plugin-dir', ROOT, '--model', 'sonnet',
    ]);
    assert.equal(call.cwd, t.worktree);
    assert.equal(call.env.TEMPER_CARD, 'KAN-12');
    assert.equal(call.env.TEMPER_KANEO_PROJECT, 'p_1');
    assert.equal(basename(call.env.TEMPER_KANEO_KEY_FILE), invocation.sessionId);
    await ended(session);
  });

  test('a role may only read the board, and its snapshots go to its own file', async () => {
    const t = rig();
    const session = await t.start([RESULT]);
    const files = sessionFiles(t.options, session.order.invocation.sessionId);
    const guardContext = JSON.parse(readFileSync(files.settings.replace(/\.json$/, '.context.json'), 'utf8'));
    assert.equal(guardContext.boardAccess, 'read');
    assert.ok(readFileSync(files.settings, 'utf8').includes(files.snapshots));
    await ended(session);
  });

  for (const [how, actions, finish] of [
    ['a normal end', [RESULT], ended],
    ['a crash', [{ exit: 3 }], ended],
    ['a stop', [HANG], (session) => session.stop()],
  ]) {
    test(`TMPDIR is the session's own empty folder, and nothing is left after ${how}`, async () => {
      const t = rig();
      const go = join(t.base, 'go');
      const session = await t.start([until(go), ...actions], t.orderFor({ note: NOTE }));
      const { invocation } = session.order;
      const { env } = await t.callOf(session);
      assert.equal(dirname(env.TMPDIR), tmpdir());
      assert.deepEqual(foldersOf(invocation.sessionId), [basename(env.TMPDIR)]);
      assert.deepEqual(readdirSync(env.TMPDIR), []);
      assert.equal(readFileSync(join(t.worktree, invocation.notePath), 'utf8'), noteText(NOTE));
      assert.equal(t.keyLeftInKaneo(invocation.sessionId), true);
      writeFileSync(join(env.TMPDIR, 'throwaway'), 'x');
      writeFileSync(go, '');
      await finish(session);
      assert.equal(session.poll().state, 'ended');
      assertNothingLeft(t, session.order);
    });
  }

  test('the end says how long it ran, which key it held and what it used', async () => {
    const t = rig();
    const session = await t.start([{ raw: '{"type":"system","subtype":"init","claude_code_version":"2.1.0"}' }, RESULT]);
    const end = await ended(session);
    assert.deepEqual(end.exit, { code: 0, signal: null });
    assert.equal(end.process.resultIsError, false);
    assert.equal(end.process.stoppedByWatcher, false);
    assert.equal(end.usage.output_tokens, 7);
    assert.equal(end.versions.claude, '2.1.0');
    assert.equal(end.keys.length, 1);
    assert.ok(end.keys[0].deletedAt);
    assert.ok(end.startedAt <= end.endedAt);
    assert.equal(session.poll(), end, 'the same value every time');
  });

  test('the session is running until its clean-up has finished', async () => {
    const t = rig();
    const { endSession } = t.options.keys;
    const ending = Promise.withResolvers();
    const asked = Promise.withResolvers();
    t.options.keys.endSession = async (sessionId) => {
      asked.resolve();
      await ending.promise;
      return endSession(sessionId);
    };
    const session = await t.start([RESULT]);
    await asked.promise;
    assert.equal(session.poll().state, 'running');
    ending.resolve();
    await ended(session);
  });

  test('a stop during the clean-up waits for it, and does not count as stopped by the watcher', async () => {
    const t = rig();
    const { endSession } = t.options.keys;
    const ending = Promise.withResolvers();
    const asked = Promise.withResolvers();
    t.options.keys.endSession = async (sessionId) => {
      asked.resolve();
      await ending.promise;
      return endSession(sessionId);
    };
    const session = await t.start([RESULT]);
    await asked.promise;
    let hasStopped = false;
    const stopping = session.stop().then(() => (hasStopped = true));
    await new Promise((resolve) => setImmediate(() => setImmediate(() => setImmediate(resolve))));
    assert.equal(hasStopped, false);
    assert.equal(session.poll().state, 'running');
    ending.resolve();
    await stopping;
    assert.equal(session.poll().process.stoppedByWatcher, false);
    assertNothingLeft(t, session.order);
  });

  test('a compaction shows while the session runs and at its end', async () => {
    const t = rig();
    const go = join(t.base, 'go');
    const session = await t.start([{ prompt: 30_000 }, { compact: 190_000 }, until(go), RESULT]);
    await waitFor(() => session.poll().context.compactions.length, 'the compaction');
    const expected = { peakTokens: 190_000, windowTokens: null, compactions: [{ tokensBefore: 190_000 }] };
    assert.equal(session.poll().state, 'running');
    assert.deepEqual(session.poll().context, expected);
    writeFileSync(go, '');
    assert.deepEqual((await ended(session)).context, expected);
  });

  test('output moves the last activity on', async () => {
    const t = rig();
    let clock = 1000;
    t.options.now = () => clock;
    const go = join(t.base, 'go');
    const session = await t.start([until(go), { emit: 'at work' }, HANG]);
    assert.equal(session.poll().lastActivityAt, 1000);
    clock = 2000;
    writeFileSync(go, '');
    await waitFor(() => session.poll().lastActivityAt === 2000, 'the activity');
    await session.stop();
  });

  test('a session that reports twice runs until its process exits', async () => {
    const t = rig();
    const go = join(t.base, 'go');
    const session = await t.start([
      { errorResult: { output_tokens: 1 } }, { prompt: 10 }, until(go), { result: { output_tokens: 2 } },
    ]);
    await waitFor(() => session.poll().context.peakTokens === 10, 'the first result to be read');
    assert.equal(session.poll().state, 'running');
    writeFileSync(go, '');
    const end = await ended(session);
    assert.equal(end.process.resultIsError, false);
    assert.equal(end.usage.output_tokens, 2);
  });

  test('a crash has no result, its exit code, and the tokens its log has', async () => {
    const t = rig();
    const end = await ended(await t.start([{ prompt: 400 }, { stderr: 'it broke' }, { exit: 3 }]));
    assert.equal(end.process.resultIsError, null);
    assert.equal(end.process.errorText, 'it broke');
    assert.deepEqual(end.exit, { code: 3, signal: null });
    assert.equal(end.usage.input_tokens, 400);
  });

  for (const [what, action, note] of [
    ['no log', { noLog: true }, false],
    ['a log that can not be read', { unreadableLog: true }, true],
  ]) {
    test(`a crash with ${what} has unknown usage, and still ends`, async () => {
      const t = rig();
      const end = await ended(await t.start([{ prompt: 400 }, action, { exit: 3 }]));
      assert.equal(end.usage, null);
      assert.equal(t.posts.some((line) => /tokens not read/.test(line)), note);
    });
  }

  test('stop ends a hung session and the child it detached', async () => {
    const t = rig();
    const pidFile = join(t.base, 'child');
    const session = await t.start([{ daemon: pidFile }, { prompt: 1 }, HANG]);
    await waitFor(() => session.poll().context.peakTokens === 1, 'the child to start');
    const { pid } = await t.callOf(session);
    await session.stop();
    const end = session.poll();
    assert.equal(end.state, 'ended');
    assert.equal(end.process.stoppedByWatcher, true);
    assert.equal(alive(pid), false);
    await waitFor(() => !alive(Number(readFileSync(pidFile, 'utf8'))), 'the child to die');
    await session.stop();
    assert.equal(session.poll(), end);
  });

  test('a session that ignores SIGTERM is killed', async () => {
    const t = rig();
    const session = await t.start([{ onTerm: { file: join(t.base, 'term'), ms: 600_000 } }, { prompt: 1 }, HANG]);
    await waitFor(() => session.poll().context.peakTokens === 1, 'the session to ignore SIGTERM');
    await session.stop();
    const end = session.poll();
    assert.deepEqual(end.exit, { code: null, signal: 'SIGKILL' });
    assert.equal(end.process.stoppedByWatcher, true);
    assertNothingLeft(t, session.order);
  });

  test('two stops at once both wait for the end', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    await Promise.all([session.stop(), session.stop()]);
    assert.equal(session.poll().state, 'ended');
  });

  test('a session that ended by itself just before the stop was not stopped by the watcher', async () => {
    const t = rig();
    const go = join(t.base, 'go');
    const session = await t.start([until(go), RESULT]);
    const { pid } = await t.callOf(session);
    writeFileSync(go, '');
    // Never yields, so this process has not yet been told of the exit when it stops the session.
    while (alive(pid));
    await session.stop();
    assert.equal(session.poll().process.stoppedByWatcher, false);
    assert.deepEqual(session.poll().exit, { code: 0, signal: null });
  });

  const refuse = async () => {
    throw new Error('Kaneo is down');
  };

  for (const [what, breakIt] of [
    ['', () => {}],
    [', even when ending the key fails too', (t) => (t.options.keys.endSession = refuse)],
  ]) {
    test(`a start without claude gives its own error and leaves nothing${what}`, async () => {
      const t = rig();
      t.options.claude = join(t.base, 'no-claude');
      breakIt(t);
      const order = t.orderFor({ note: NOTE });
      const { sessionId, notePath } = order.invocation;
      await assert.rejects(t.start([], order), { name: 'ClaudeMissing', detail: `${t.options.claude}: ENOENT` });
      assert.deepEqual(foldersOf(sessionId), []);
      assert.equal(existsSync(join(t.worktree, notePath)), false);
      assert.deepEqual(readdirSync(t.options.paths.cards), []);
      if (what) assert.ok(t.posts.some((line) => /KAN-12 .*could not end its key: Kaneo is down/.test(line)), t.posts.join('\n'));
      else assertNothingLeft(t, order);
    });
  }

  test('a start that gets no key gives that error and leaves nothing', async () => {
    const t = rig();
    t.options.keys.sessionKey = refuse;
    const order = t.orderFor({ note: NOTE });
    await assert.rejects(t.start([], order), /Kaneo is down/);
    assertNothingLeft(t, order);
  });

  test('a start whose key file can not be written gives that error and leaves no key', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const { sessionId } = order.invocation;
    // The key is written whole to a .tmp file, which then can't take the place of a folder.
    const keyFile = join(t.options.paths.state, 'keys', sessionId);
    mkdirSync(keyFile, { recursive: true });
    await assert.rejects(t.start([], order), { syscall: 'rename' });
    assert.equal(t.keyLeftInKaneo(sessionId), false);
    assert.equal(existsSync(`${keyFile}.tmp`), false);
    assert.deepEqual(foldersOf(sessionId), []);
  });

  test('a start whose pid file can not be written gives that error and leaves nothing, no process either', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const { sessionId } = order.invocation;
    mkdirSync(sessionFiles(t.options, sessionId).pid, { recursive: true });
    await assert.rejects(t.start([HANG], order), { code: 'EISDIR' });
    const processes = () => execFileSync('ps', ['-ww', '-axo', 'stat=,command='], { encoding: 'utf8' }).split('\n');
    await waitFor(() => !processes().some((line) => line.includes(t.base) && !line.startsWith('Z')), 'claude to die');
    assertNothingLeft(t, order);
    assert.deepEqual(readdirSync(t.options.paths.cards), []);
  });

  test('a clean-up step that fails is said, and the others and the outcome stay', async () => {
    const t = rig();
    t.options.keys.endSession = async () => {
      throw new Error(`no answer about ${t.secrets.at(-1)}`);
    };
    const session = await t.start([{ exit: 3 }], t.orderFor({ note: NOTE }));
    const end = await ended(session);
    assert.equal(end.exit.code, 3);
    assert.deepEqual(end.keys, []);
    assert.deepEqual(foldersOf(session.order.invocation.sessionId), []);
    assert.equal(existsSync(join(t.worktree, session.order.invocation.notePath)), false);
    assert.ok(t.posts.includes('KAN-12 engineer: note — could not end its key: no answer about ***'), t.posts.join('\n'));
  });

  test('a clean-up goes on when even its note can not be said', async () => {
    const t = rig();
    t.options.keys.endSession = refuse;
    const session = await t.start([RESULT]);
    t.options.post = () => {
      throw new Error('the disk is full');
    };
    await ended(session);
    assert.deepEqual(foldersOf(session.order.invocation.sessionId), []);
  });

  test('a note at another path than its session gives is refused before anything is made', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE, notePath: '.scratch/export-csv/notes/other.md' });
    await assert.rejects(t.start([], order), (err) => {
      assert.ok(err.message.includes('.scratch/export-csv/notes/other.md'));
      assert.ok(err.message.includes(notePathFor(order.invocation)));
      return true;
    });
    assert.equal(existsSync(join(t.worktree, '.scratch')), false);
    assertNothingLeft(t, order);
  });

  test('a worktree that is not there is refused, not made', async () => {
    const t = rig();
    const order = { ...t.orderFor({ note: NOTE }), worktree: join(t.base, 'gone') };
    await assert.rejects(t.start([], order), /gone is not a folder/);
    assert.equal(existsSync(order.worktree), false);
    assertNothingLeft(t, order);
  });

  test('two sessions in one worktree share no file, and one ending leaves the other its own', async () => {
    const t = rig();
    const first = await t.start([HANG], t.orderFor({ note: NOTE }));
    const second = await t.start([HANG], t.orderFor({ note: NOTE }));
    const [one, two] = [await t.callOf(first), await t.callOf(second)];
    const ids = [first, second].map(({ order }) => order.invocation.sessionId);
    const files = ids.map((id) => Object.values(sessionFiles(t.options, id)));
    assert.deepEqual(files[0].filter((file) => files[1].includes(file)), []);
    for (const name of ['TMPDIR', 'CLAUDE_ENV_FILE', 'TEMPER_KANEO_KEY_FILE']) assert.notEqual(one.env[name], two.env[name]);
    await first.stop();
    assert.equal(second.poll().state, 'running');
    assert.ok(existsSync(two.env.TMPDIR));
    assert.ok(existsSync(two.env.TEMPER_KANEO_KEY_FILE));
    assert.ok(existsSync(join(t.worktree, second.order.invocation.notePath)));
    assert.ok(alive(two.pid));
    for (const ending of FILES_OF_A_SESSION) assert.ok(existsSync(join(t.options.paths.cards, `${ids[1]}.${ending}`)));
    await second.stop();
  });

  test('a secret is redacted from the stderr log and from the error text', async () => {
    const t = rig();
    t.secrets.push('hunter2');
    const onStderr = await t.start([{ stderr: 'bad key hunter2' }, { exit: 1 }]);
    assert.equal((await ended(onStderr)).process.errorText, 'bad key ***');
    const { stderr } = sessionFiles(t.options, onStderr.order.invocation.sessionId);
    assert.equal(readFileSync(stderr, 'utf8'), 'bad key ***\n');
    const onStdout = await t.start([{ raw: 'fatal: hunter2' }, { exit: 1 }]);
    assert.equal((await ended(onStdout)).process.errorText, 'fatal: ***');
  });

  test('a session that a killed watcher left is found by its pid file', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    const { pid } = await t.callOf(session);
    const pidFile = sessionFiles(t.options, session.order.invocation.sessionId).pid;
    assert.equal(dirname(pidFile), t.options.paths.cards);
    assert.match(pidFile, /\.pid$/);
    assert.deepEqual(await reapLeftover(pidFile, 300), { pgid: pid, stopped: true });
    await ended(session);
  });

  test("each command is snapshotted by the hook, and logged with its result as claude's log has it", async () => {
    const t = rig();
    const session = await t.start([
      { bash: 'echo two > a.txt' }, { bash: 'echo oops; exit 4' }, { bash: 'temper-board card-move KAN-12 Done' },
      { skill: 'superpowers:test-driven-development' }, RESULT,
    ]);
    await ended(session);
    const entries = readFileSync(t.logOf(session), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const calls = entries.flatMap(({ message }) => message?.content?.filter?.(({ type }) => type === 'tool_use') ?? []);
    const results = entries.filter(({ toolUseResult }) => toolUseResult !== undefined);
    assert.deepEqual(results.map(({ message }) => message.content[0].tool_use_id), calls.map(({ id }) => id));
    const [passed, failed, denied, skill] = results.map(({ message, toolUseResult }) => ({
      content: message.content[0].content, isError: message.content[0].is_error, toolUseResult,
    }));
    assert.equal(passed.isError, false);
    assert.equal(passed.toolUseResult.stdout, '');
    assert.deepEqual(failed, { content: 'Exit code 4\noops', isError: true, toolUseResult: 'Error: Exit code 4\noops' });
    assert.match(denied.content, /^PreToolUse:Bash hook error: temper guard: /);
    assert.equal(denied.isError, true);
    assert.deepEqual(skill.toolUseResult, { success: true, commandName: 'superpowers:test-driven-development' });
    const snapshots = readSnapshots(sessionFiles(t.options, session.order.invocation.sessionId).snapshots);
    const [before, afterEdit] = calls.map(({ id }) => snapshots.get(id));
    assert.ok(before && afterEdit);
    assert.notEqual(before, afterEdit);
  });

  test("what the session ran is read back from claude's log", async () => {
    const t = rig();
    const session = await t.start([
      { bash: 'echo two > a.txt' }, { bash: 'grep nothing-here a.txt' }, { bash: 'exit 4' },
      { skill: 'superpowers:test-driven-development' }, RESULT,
    ]);
    await ended(session);
    const read = readSessionLog(t.home, session.order.invocation.sessionId, {});
    assert.deepEqual(read.commands.map(({ exit }) => exit), ['passed', 'failed', 'failed']);
    assert.deepEqual(read.skills, ['superpowers:test-driven-development']);
    const noMatch = readFileSync(t.logOf(session), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
      .find(({ toolUseResult }) => toolUseResult?.exitMeaning === 'no_match');
    assert.equal(noMatch.message.content[0].is_error, false);
  });

  for (const commit of [true, false]) {
    test(`the fake writes a handoff at the path of its start message, ${commit ? '' : 'not '}committed`, async () => {
      const t = rig();
      const session = await t.start([{ handoff: 'summary: ok\ndone\n', commit }, RESULT]);
      await ended(session);
      const name = basename(notePathFor(session.order.invocation));
      const file = `.scratch/export-csv/handoffs/${name}`;
      assert.equal(readFileSync(join(t.worktree, file), 'utf8'), 'summary: ok\ndone\n');
      assert.equal(hermeticGit(['-C', t.worktree, 'ls-files', file]).trim(), commit ? file : '');
    });
  }
});
