import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
  rmdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { reapLeftover } from '../lib/session.ts';
import { notePathFor } from '../lib/team/core/card-files.ts';
import { noteText } from '../lib/team/core/note.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import { ROLES } from '../lib/team/core/types.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { alive } from './helpers/alive.mjs';
import { closeRoleRigs, ended, gate, openRoleRigs, RESULT, rig, ROOT } from './helpers/role-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const HANG = { sleep: 600_000 };
const NOTE = {
  from: 'user', to: 'engineer', about: { role: null, task: 1, round: 1 },
  reason: 'answer', questions: ['Which option?'], answer: 'Use the second one.',
};
const NO_CONTEXT = { peakTokens: 0, windowTokens: null, compactions: [] };

before(openRoleRigs);
after(closeRoleRigs);

const brief = (name) => readFileSync(join(ROOT, 'lib', 'team', 'briefs', `${name}.md`), 'utf8');
const temporaryFoldersOf = (sessionId) => readdirSync(tmpdir()).filter((name) => name.includes(sessionId));
const cardsFilesOf = ({ options }, sessionId) => readdirSync(options.paths.cards)
  .filter((name) => name.startsWith(sessionId)).map((name) => name.slice(sessionId.length + 1)).sort();
const FILES_WHILE_RUNNING = ['pid', 'settings.context.json', 'settings.env.sh', 'settings.json'];
const processesNaming = (text) => execFileSync('ps', ['-ww', '-axo', 'stat=,command='], { encoding: 'utf8' })
  .split('\n').filter((line) => line.includes(text) && !line.trim().startsWith('Z'));
const refuseForKaneo = async () => {
  throw new Error('Kaneo is down');
};

function assertKeyAndNoteGone(t, { invocation, worktree }) {
  assert.equal(t.hasKeyFile(invocation.sessionId), false, 'its key file');
  assert.equal(t.hasKeyInKaneo(invocation.sessionId), false, 'its key in Kaneo');
  assert.equal(existsSync(join(worktree, invocation.notePath)), false, 'its note');
}

function assertNothingLeft(t, order) {
  const { sessionId } = order.invocation;
  assertKeyAndNoteGone(t, order);
  assert.deepEqual(temporaryFoldersOf(sessionId), []);
  assert.deepEqual(existsSync(t.options.paths.cards) ? cardsFilesOf(t, sessionId) : [], []);
}

function pauseCleanUp({ options: { keys } }) {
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

function guardDecision(settingsFile, cwd, command) {
  const { hooks } = JSON.parse(readFileSync(settingsFile, 'utf8'));
  const guard = hooks.PreToolUse.flatMap((group) => group.hooks).find((hook) => hook.command.includes('temper-guard'));
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd, hook_event_name: 'PreToolUse' });
  const { status, stdout, stderr } = spawnSync('/bin/sh', ['-c', guard.command], { input, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  return stdout.trim() ? JSON.parse(stdout).hookSpecificOutput : null;
}

// Each test has a repo, a home and sessions of its own.
describe('a role session', { concurrency: 4 }, () => {
  for (const role of ROLES) {
    test(`the ${role} starts with the start message the core builds`, async () => {
      const t = rig();
      const session = await t.start([RESULT], t.orderFor({ role }));
      const expected = startMessage({ shared: brief('shared'), role: brief(role) }, session.order.invocation);
      assert.equal((await t.callOf(session)).argv[1], expected);
      assert.equal(session.startMessage, expected);
      await ended(session);
    });
  }

  test("claude gets today's flags and then the model, in the worktree, for the card", async () => {
    const t = rig();
    const session = await t.start([RESULT]);
    const { sessionId } = session.order.invocation;
    const { argv, cwd, env } = await t.callOf(session);
    assert.deepEqual(argv, [
      '-p', session.startMessage, '--session-id', sessionId,
      '--settings', roleSessionFiles(t.options, sessionId).settings, '--setting-sources', 'user', '--strict-mcp-config',
      '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose', '--plugin-dir', ROOT,
      '--model', 'sonnet',
    ]);
    assert.equal(cwd, t.worktree);
    assert.equal(env.TEMPER_CARD, 'KAN-12');
    assert.equal(env.TEMPER_KANEO_PROJECT, 'p_1');
    assert.equal(basename(env.TEMPER_KANEO_KEY_FILE), sessionId);
    await ended(session);
  });

  test('the start does not wait for the session, and poll says it runs', async () => {
    const t = rig();
    t.options.now = () => 1000;
    const order = t.orderFor();
    const session = await t.start([HANG], order);
    assert.deepEqual(session.poll(), { state: 'running', lastActivityAt: 1000, context: NO_CONTEXT });
    assert.equal(session.order, order);
    await session.stop();
  });

  test('the note is at every path the start message gives for it', async () => {
    const t = rig();
    const session = await t.start([HANG], t.orderFor({ note: NOTE }));
    const paths = [...session.startMessage.matchAll(/`([^`\s]*\/notes\/[^`\s]*)`/g)].map(([, path]) => path);
    assert.ok(paths.length > 0);
    for (const path of paths) assert.equal(readFileSync(join(t.worktree, path), 'utf8'), noteText(NOTE));
    await session.stop();
  });

  test('without a note there is no notes folder', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    assert.equal(existsSync(join(t.worktree, '.scratch', 'export-csv', 'notes')), false);
    await session.stop();
  });

  for (const [how, actions, filesLeft] of [
    ['a normal end', [RESULT], []],
    ['a crash', [{ exit: 3 }], []],
    ['a crash that wrote to stderr', [{ stderr: 'it broke' }, { exit: 3 }], ['stderr.log']],
  ]) {
    test(`TMPDIR is an empty folder of its own, and only an error log is left after ${how}`, async () => {
      const t = rig();
      const { closed, open } = gate(t);
      const session = await t.start([closed, ...actions], t.orderFor({ note: NOTE }));
      const { sessionId } = session.order.invocation;
      const { env } = await t.callOf(session);
      assert.equal(dirname(env.TMPDIR), tmpdir());
      assert.deepEqual(temporaryFoldersOf(sessionId), [basename(env.TMPDIR)]);
      assert.deepEqual(readdirSync(env.TMPDIR), []);
      assert.ok(t.hasKeyFile(sessionId) && t.hasKeyInKaneo(sessionId));
      assert.deepEqual(cardsFilesOf(t, sessionId), FILES_WHILE_RUNNING);
      writeFileSync(join(env.TMPDIR, 'throwaway'), 'x');
      open();
      await ended(session);
      assert.deepEqual(temporaryFoldersOf(sessionId), []);
      assertKeyAndNoteGone(t, session.order);
      assert.deepEqual(cardsFilesOf(t, sessionId), filesLeft);
    });
  }

  test('the guard its settings name refuses a board write and allows a read', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    const { settings } = roleSessionFiles(t.options, session.order.invocation.sessionId);
    const write = guardDecision(settings, t.worktree, 'temper-board card-move --json \'{"ref":"KAN-12","column":"Done"}\'');
    assert.equal(write?.permissionDecision, 'deny');
    assert.equal(write.permissionDecisionReason, 'temper guard: Only temper changes the board. You can read cards, but '
      + 'not move, label or comment on them. Put what you want to say in your handoff.');
    assert.equal(guardDecision(settings, t.worktree, 'temper-board card-get --json \'{"ref":"KAN-12"}\''), null);
    await session.stop();
  });

  test('a normal end gives its exit, times, usage, versions and key, the same at every poll', async () => {
    const t = rig();
    let clock = 1000;
    t.options.now = () => clock;
    const { closed, open } = gate(t);
    const init = { type: 'system', subtype: 'init', claude_code_version: '2.1.355' };
    const session = await t.start([{ raw: JSON.stringify(init) }, { stderr: 'a warning' }, closed, RESULT]);
    clock = 5000;
    open();
    const end = await ended(session);
    const { keys, usage, ...rest } = end;
    assert.deepEqual(rest, {
      state: 'ended', exit: { code: 0, signal: null }, stoppedByWatcher: false, reportedError: false, errorText: '',
      versions: { claude: '2.1.355', superpowers: null, skills: null }, context: NO_CONTEXT, startedAt: 1000,
      endedAt: 5000,
    });
    assert.equal(usage.input_tokens, 5);
    assert.equal(usage.output_tokens, 7);
    assert.equal(keys.length, 1);
    assert.ok(keys[0].deletedAt);
    assert.equal(session.poll(), end);
  });

  test('a crash gives its exit code, its last error line and the tokens in its transcript', async () => {
    const t = rig();
    const end = await ended(await t.start([{ prompt: 400 }, { raw: 'stray' }, { stderr: 'it broke' }, { exit: 3 }]));
    assert.deepEqual(end.exit, { code: 3, signal: null });
    assert.equal(end.reportedError, null);
    assert.equal(end.errorText, 'it broke');
    assert.equal(end.usage.input_tokens, 400);
  });

  test('a crash with no transcript has unknown usage', async () => {
    const t = rig();
    const end = await ended(await t.start([{ prompt: 400 }, { transcript: null }, { exit: 3 }]));
    assert.equal(end.usage, null);
  });

  const EARLY_REPORT = { resultEvent: { usage: { input_tokens: 5, output_tokens: 7 }, total_cost_usd: 0.5 } };

  test('a crash after an early report gives the tokens in its transcript, and no cost', async () => {
    const end = await ended(await rig().start([EARLY_REPORT, { prompt: 90_000 }, { exit: 3 }]));
    assert.equal(end.reportedError, null);
    assert.equal(end.usage.input_tokens, 90_000);
    assert.equal(end.usage.cost_usd, null);
  });

  test('a crash after an early report gives what that report said when there is no transcript', async () => {
    const actions = [EARLY_REPORT, { prompt: 90_000 }, { transcript: null }, { exit: 3 }];
    const end = await ended(await rig().start(actions));
    assert.equal(end.reportedError, null);
    assert.equal(end.usage.input_tokens, 5);
    assert.equal(end.usage.cost_usd, 0.5);
  });

  for (const [what, actions, reportedError, errorText] of [
    ['the final report', [{ stderr: 'a warning' }, { resultEvent: { is_error: true, result: 'Too long' } }], true, 'Too long'],
    ['stderr when the final report gives none', [{ stderr: 'it broke' }, { errorResult: {} }], true, 'it broke'],
    ['a stray output line when stderr is empty', [{ raw: 'no such option' }, { exit: 1 }], null, 'no such option'],
    ['nowhere when nothing was said', [{ exit: 1 }], null, ''],
  ]) {
    test(`the error text comes from ${what}`, async () => {
      const end = await ended(await rig().start(actions));
      assert.equal(end.reportedError, reportedError);
      assert.equal(end.errorText, errorText);
    });
  }

  test('a compaction shows while the session runs and at its end', async () => {
    const t = rig();
    const { closed, open } = gate(t);
    const session = await t.start([{ prompt: 30_000 }, { compact: 190_000 }, { compact: null }, closed, RESULT]);
    await waitFor(() => session.poll().context.compactions.length === 2, 'the compactions');
    const expected = {
      peakTokens: 190_000, windowTokens: null, compactions: [{ tokensBefore: 190_000 }, { tokensBefore: null }],
    };
    assert.equal(session.poll().state, 'running');
    assert.deepEqual(session.poll().context, expected);
    open();
    assert.deepEqual((await ended(session)).context, expected);
  });

  test('output moves the last activity on', async () => {
    const t = rig();
    let clock = 1000;
    t.options.now = () => clock;
    const { closed, open } = gate(t);
    const session = await t.start([closed, { emit: 'at work' }, HANG]);
    assert.equal(session.poll().lastActivityAt, 1000);
    clock = 2000;
    open();
    await waitFor(() => session.poll().lastActivityAt === 2000, 'the activity');
    await session.stop();
  });

  test('a session that reports and then carries on runs until its process ends', async () => {
    const t = rig();
    const { closed, open } = gate(t);
    const session = await t.start([{ errorResult: { output_tokens: 1 } }, { prompt: 10 }, closed, RESULT]);
    await waitFor(() => session.poll().context.peakTokens === 10, 'the work after the first report');
    assert.equal(session.poll().state, 'running');
    open();
    const end = await ended(session);
    assert.equal(end.reportedError, false);
    assert.equal(end.usage.output_tokens, 7);
  });

  test('what the session started can still print after its process has gone, and is read', async () => {
    const t = rig();
    t.options.limits.killGraceMs = 30_000;
    const processGone = join(t.base, 'process-gone');
    const session = await t.start([RESULT, { lateLine: 'more work', after: processGone }]);
    const { pid } = await t.callOf(session);
    await waitFor(() => !alive(pid), 'the process to go');
    writeFileSync(processGone, '');
    assert.equal((await ended(session)).reportedError, null, 'the report was not the last thing said');
  });

  test('the session is running until its clean-up has finished', async () => {
    const t = rig();
    const { cleanUpStarted, letItFinish } = pauseCleanUp(t);
    const session = await t.start([RESULT]);
    await cleanUpStarted;
    assert.equal(session.poll().state, 'running');
    letItFinish();
    await ended(session);
  });

  test('a temporary folder that can not be deleted is reported, and the rest is still gone', async (test) => {
    const t = rig();
    const lock = 'mkdir "$TMPDIR/locked" && touch "$TMPDIR/locked/file" && chmod 500 "$TMPDIR/locked"';
    const session = await t.start([{ sh: lock }, RESULT], t.orderFor({ note: NOTE }));
    const { TMPDIR } = (await t.callOf(session)).env;
    test.after(() => {
      chmodSync(join(TMPDIR, 'locked'), 0o700);
      rmSync(TMPDIR, { recursive: true });
    });
    await ended(session);
    const said = 'KAN-12 engineer: note — could not delete its temporary folder: ';
    assert.ok(t.posts.some((line) => line.startsWith(said) && line.length > said.length), t.posts.join('\n'));
    assertKeyAndNoteGone(t, session.order);
    assert.deepEqual(cardsFilesOf(t, session.order.invocation.sessionId), []);
  });

  test('a clean-up goes on when posting throws', async () => {
    const t = rig();
    const { closed, open } = gate(t);
    const session = await t.start([closed, RESULT], t.orderFor({ note: NOTE }));
    t.options.post = () => {
      throw new Error('the disk is full');
    };
    open();
    const { sessionId } = session.order.invocation;
    assert.equal((await ended(session)).reportedError, false);
    assertKeyAndNoteGone(t, session.order);
    assert.deepEqual(temporaryFoldersOf(sessionId), []);
    assert.deepEqual(cardsFilesOf(t, sessionId), []);
  });

  test('a secret is redacted in the error log and in the error text', async () => {
    const t = rig();
    t.secrets.push('hunter2');
    const onStderr = await t.start([{ stderr: 'bad key hunter2' }, { exit: 1 }]);
    assert.equal((await ended(onStderr)).errorText, 'bad key ***');
    const { stderr } = roleSessionFiles(t.options, onStderr.order.invocation.sessionId);
    assert.equal(readFileSync(stderr, 'utf8'), 'bad key ***\n');
    const reported = await t.start([{ resultEvent: { is_error: true, result: 'refused hunter2' } }]);
    assert.equal((await ended(reported)).errorText, 'refused ***');
  });

  test('a secret is redacted in a JSON line that was only half printed', async () => {
    const t = rig();
    t.secrets.push('pa"ss');
    const end = await ended(await t.start([{ raw: '{"key":"pa\\"ss' }, { exit: 1 }]));
    assert.equal(end.errorText, '{"key":"***');
  });

  test('stop ends a hung session and the child it detached, and resolves with all of it gone', async (test) => {
    const t = rig();
    const childFile = join(t.base, 'child');
    const session = await t.start([{ daemon: childFile }, { prompt: 1 }, HANG], t.orderFor({ note: NOTE }));
    await waitFor(() => session.poll().context.peakTokens === 1, 'the child to start');
    const { pid } = await t.callOf(session);
    const child = Number(readFileSync(childFile, 'utf8'));
    test.after(() => alive(child) && process.kill(child, 'SIGKILL'));
    await session.stop();
    const end = session.poll();
    assert.equal(end.state, 'ended');
    assert.equal(end.stoppedByWatcher, true);
    assert.deepEqual(end.exit, { code: null, signal: 'SIGTERM' });
    assertNothingLeft(t, session.order);
    assert.equal(alive(pid), false);
    await waitFor(() => !alive(child), 'the detached child to go');
  });

  test('a session that ignores SIGTERM is killed', async () => {
    const t = rig();
    const ignore = { onTerm: { file: join(t.base, 'term'), ms: 600_000 } };
    const session = await t.start([ignore, { prompt: 1 }, HANG]);
    await waitFor(() => session.poll().context.peakTokens === 1, 'the session to ignore SIGTERM');
    await session.stop();
    assert.deepEqual(session.poll().exit, { code: null, signal: 'SIGKILL' });
    assert.equal(session.poll().stoppedByWatcher, true);
  });

  test('two stops at once both wait for the end', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    const stateOnceStopped = () => session.stop().then(() => session.poll().state);
    assert.deepEqual(await Promise.all([stateOnceStopped(), stateOnceStopped()]), ['ended', 'ended']);
  });

  test('a stop after the process has gone waits for the clean-up and is not the watcher\'s', async () => {
    const t = rig();
    const { cleanUpStarted, letItFinish } = pauseCleanUp(t);
    const session = await t.start([RESULT]);
    await cleanUpStarted;
    let hasStopped = false;
    const stopping = session.stop().then(() => (hasStopped = true));
    await new Promise(setImmediate);
    assert.equal(hasStopped, false);
    letItFinish();
    await stopping;
    const end = session.poll();
    assert.equal(end.stoppedByWatcher, false);
    await session.stop();
    assert.equal(session.poll(), end);
    assert.equal(end.stoppedByWatcher, false);
  });

  test('a session ends although a child it left still holds its output open', async (test) => {
    const t = rig();
    const release = join(t.base, 'release');
    test.after(() => writeFileSync(release, ''));
    const session = await t.start([{ lateLine: 'still here', after: release }, RESULT]);
    assert.deepEqual((await ended(session)).exit, { code: 0, signal: null });
    assert.equal(processesNaming(release).length, 1, 'the child still holds the output');
    writeFileSync(release, '');
    await waitFor(() => processesNaming(release).length === 0, 'the child to go');
  });

  for (const [what, breakKeys] of [
    ['', () => {}],
    [', even when ending the key fails too', (t) => (t.options.keys.endSession = refuseForKaneo)],
  ]) {
    test(`a start without claude says so and leaves nothing${what}`, async () => {
      const t = rig();
      t.options.claude = join(t.base, 'no-claude');
      breakKeys(t);
      const order = t.orderFor({ note: NOTE });
      const { sessionId, notePath } = order.invocation;
      await assert.rejects(t.start([], order), { name: 'ClaudeMissing', detail: `${t.options.claude}: ENOENT` });
      assert.deepEqual(temporaryFoldersOf(sessionId), []);
      assert.equal(existsSync(join(t.worktree, notePath)), false);
      assert.deepEqual(cardsFilesOf(t, sessionId), []);
      if (!what) return assertKeyAndNoteGone(t, order);
      const said = 'KAN-12 engineer: note — could not end its key: Kaneo is down';
      assert.ok(t.posts.includes(said), t.posts.join('\n'));
    });
  }

  test('a start that gets no key gives that error and leaves nothing', async () => {
    const t = rig();
    t.options.keys.sessionKey = refuseForKaneo;
    const order = t.orderFor({ note: NOTE });
    await assert.rejects(t.start([], order), { message: 'Kaneo is down' });
    assertNothingLeft(t, order);
  });

  test('a start whose key file can not be written leaves no key in Kaneo', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const { sessionId, notePath } = order.invocation;
    // The key is written whole to a .tmp file, which then can't take the place of a folder.
    const keyFile = join(t.options.paths.state, 'keys', sessionId);
    mkdirSync(keyFile, { recursive: true });
    await assert.rejects(t.start([], order), { syscall: 'rename' });
    assert.equal(t.hasKeyInKaneo(sessionId), false);
    assert.equal(existsSync(`${keyFile}.tmp`), false);
    assert.equal(existsSync(join(t.worktree, notePath)), false);
    assert.deepEqual(temporaryFoldersOf(sessionId), []);
  });

  test('a start whose pid file can not be written leaves no process and no file', async (test) => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const { sessionId } = order.invocation;
    const { pid: pidFile } = roleSessionFiles(t.options, sessionId);
    mkdirSync(pidFile, { recursive: true });
    test.after(() => {
      spawnSync('pkill', ['-KILL', '-f', sessionId]);
    });
    await assert.rejects(t.start([HANG], order), { code: 'EISDIR' });
    await waitFor(() => processesNaming(sessionId).length === 0, 'claude to die');
    // The folder this test put in the pid file's place is all that is left.
    rmdirSync(pidFile);
    assertNothingLeft(t, order);
  });

  test('a worktree that is not there is refused, not made', async () => {
    const t = rig();
    const order = { ...t.orderFor({ note: NOTE }), worktree: join(t.base, 'gone') };
    await assert.rejects(t.start([], order), {
      message: `the worktree ${order.worktree} is not a folder: make it before starting the engineer`,
    });
    assert.equal(existsSync(order.worktree), false);
    assertNothingLeft(t, order);
  });

  test('a note path other than this session\'s is refused with both, before anything is made', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const expected = notePathFor(order.invocation);
    const given = '.scratch/export-csv/notes/other.md';
    order.invocation.notePath = given;
    await assert.rejects(t.start([], order), {
      message: `the note path is ${given}, but this session's note belongs at ${expected}`,
    });
    assert.equal(existsSync(join(t.worktree, '.scratch')), false);
    assert.equal(existsSync(t.options.paths.cards), false);
    assertNothingLeft(t, order);
  });

  test('stopping one of two sessions in a worktree leaves the other its note, key, folder and process', async () => {
    const t = rig();
    const first = await t.start([HANG], t.orderFor({ note: NOTE }));
    const second = await t.start([HANG], t.orderFor({ note: NOTE }));
    const other = await t.callOf(second);
    const { sessionId, notePath } = second.order.invocation;
    await first.stop();
    assert.equal(second.poll().state, 'running');
    assert.ok(existsSync(join(t.worktree, notePath)), 'its note');
    assert.ok(t.hasKeyFile(sessionId) && t.hasKeyInKaneo(sessionId), 'its key');
    assert.ok(existsSync(other.env.TMPDIR), 'its temporary folder');
    assert.deepEqual(cardsFilesOf(t, sessionId), FILES_WHILE_RUNNING);
    assert.ok(alive(other.pid), 'its process');
    await second.stop();
  });

  test('a session that a killed watcher left is found by its pid file', async () => {
    const t = rig();
    const session = await t.start([HANG]);
    const { pid } = await t.callOf(session);
    const { pid: pidFile } = roleSessionFiles(t.options, session.order.invocation.sessionId);
    assert.deepEqual(await reapLeftover(pidFile, 300), { pgid: pid, stopped: true });
    await ended(session);
  });
});
