import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { reapLeftover } from '../lib/session.ts';
import { notePathFor } from '../lib/team/core/card-files.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { alive } from './helpers/alive.mjs';
import {
  assertKeyGone, cardsFilesOf, closeRoleRigs, ended, FILES_WHILE_RUNNING, gate, HANG, NOTE, openRoleRigs,
  pauseCleanUp, RESULT, rig, temporaryFoldersOf,
} from './helpers/role-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const processesNaming = (text) => execFileSync('ps', ['-ww', '-axo', 'stat=,command='], { encoding: 'utf8' })
  .split('\n').filter((line) => line.includes(text) && !line.trim().startsWith('Z'));
const refuseForKaneo = async () => {
  throw new Error('Kaneo is down');
};

function assertNothingLeft(t, order) {
  const { sessionId } = order.invocation;
  assertKeyGone(t, order);
  assert.deepEqual(temporaryFoldersOf(sessionId), []);
  assert.deepEqual(existsSync(t.options.paths.cards) ? cardsFilesOf(t, sessionId) : [], []);
}

async function failedStart(t, order, actions = []) {
  const failure = await t.start(actions, order).then(() => assert.fail('it started'), (err) => err);
  assert.equal(failure.name, 'RoleNotStarted', failure.stack);
  return failure;
}

before(openRoleRigs);
after(closeRoleRigs);

// Each test has a repo, a home and sessions of its own.
describe('stopping a role session, and a failed start', { concurrency: 4 }, () => {
  test('stop ends a hung session and the child it detached, and resolves once its files and key are gone', async (testContext) => {
    const t = rig();
    const childFile = join(t.base, 'child');
    const session = await t.start([{ daemon: childFile }, { prompt: 1 }, HANG], t.orderFor({ note: NOTE }));
    await waitFor(() => session.poll().context.peakTokens === 1, 'the child to start');
    const { pid } = await t.callOf(session);
    const child = Number(readFileSync(childFile, 'utf8'));
    testContext.after(() => alive(child) && process.kill(child, 'SIGKILL'));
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

  for (const [what, lastly, isAborted, stoppedByWatcher, cause] of [
    ['with an error while temper is told to end was stopped by temper', { sh: 'kill -TERM $PPID' }, true, true, null],
    ['with an error while temper goes on has crashed', { sh: 'kill -TERM $PPID' }, false, false, { kind: 'crash' }],
    ['well while temper is told to end keeps its result', RESULT, true, false, null],
  ]) {
    test(`a session that ends ${what}`, async () => {
      const t = rig();
      const stopping = new AbortController();
      t.options.signal = stopping.signal;
      const { closed, open } = gate(t);
      const session = await t.start([closed, lastly]);
      if (isAborted) stopping.abort();
      open();
      const end = await ended(session);
      assert.deepEqual([end.stoppedByWatcher, end.cause], [stoppedByWatcher, cause]);
    });
  }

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

  test('a session ends although a child it left still holds its output open', async (testContext) => {
    const t = rig();
    const release = join(t.base, 'release');
    testContext.after(() => writeFileSync(release, ''));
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
      const { sessionId } = order.invocation;
      const failure = await failedStart(t, order);
      assert.equal(failure.message, 'claude not found');
      assert.equal(failure.cause.name, 'ClaudeMissing');
      assert.equal(failure.cause.detail, `${t.options.claude}: ENOENT`);
      assert.deepEqual(temporaryFoldersOf(sessionId), []);
      assert.deepEqual(cardsFilesOf(t, sessionId), []);
      if (!what) return assertKeyGone(t, order);
      const said = 'KAN-12 engineer: note — could not end its key: Kaneo is down';
      assert.ok(t.posts.includes(said), t.posts.join('\n'));
    });
  }

  test('a start that gets no key gives that error and leaves nothing', async () => {
    const t = rig();
    t.options.keys.sessionKey = refuseForKaneo;
    const order = t.orderFor({ note: NOTE });
    const { message, keys } = await failedStart(t, order);
    assert.equal(message, 'Kaneo is down');
    assert.deepEqual(keys, []);
    assertNothingLeft(t, order);
  });

  test('a failed start hands over the record of the key it had', async () => {
    const t = rig();
    t.options.claude = join(t.base, 'no-claude');
    const order = t.orderFor();
    const { keys } = await failedStart(t, order);
    assert.equal(keys.length, 1);
    assert.ok(keys[0].name.endsWith(`KAN-12 ${order.invocation.sessionId.slice(0, 8)}`), keys[0].name);
    assert.ok(keys[0].deletedAt);
  });

  test('a start whose key file can not be written leaves no key in Kaneo', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const { sessionId } = order.invocation;
    // A folder in the key file's place makes the rename fail.
    const keyFile = join(t.options.paths.state, 'keys', sessionId);
    mkdirSync(keyFile, { recursive: true });
    const { cause, keys } = await failedStart(t, order);
    assert.equal(cause.syscall, 'rename');
    assert.equal(keys.length, 1);
    assert.equal(t.hasKeyInKaneo(sessionId), false);
    assert.equal(existsSync(`${keyFile}.tmp`), false);
    assert.deepEqual(temporaryFoldersOf(sessionId), []);
  });

  test('a start whose pid file can not be written leaves no process and no file', async (testContext) => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const { sessionId } = order.invocation;
    const { pid: pidFile } = roleSessionFiles(t.options, sessionId);
    mkdirSync(pidFile, { recursive: true });
    testContext.after(() => {
      spawnSync('pkill', ['-KILL', '-f', sessionId]);
    });
    assert.equal((await failedStart(t, order, [HANG])).cause.code, 'EISDIR');
    await waitFor(() => processesNaming(sessionId).length === 0, 'claude to die');
    // The folder this test put in the pid file's place is all that is left.
    rmdirSync(pidFile);
    assertNothingLeft(t, order);
  });

  for (const [what, spoil] of [
    ['is not on disk', (file) => rmSync(file)],
    ['is a link', (file) => {
      renameSync(file, `${file}.elsewhere`);
      symlinkSync(`${file}.elsewhere`, file);
    }],
    ['holds other text', (file) => writeFileSync(file, 'Something else')],
  ]) {
    test(`a note that ${what} is refused before anything is made`, async () => {
      const t = rig();
      const order = t.orderFor({ note: NOTE });
      const { notePath } = order.invocation;
      spoil(join(t.worktree, notePath));
      const { message, keys } = await failedStart(t, order);
      assert.equal(message, `the note at ${notePath} is not on disk as temper wrote it: commit it before starting the engineer`);
      assert.deepEqual(keys, []);
      assertNothingLeft(t, order);
    });
  }

  test('a reason for starting again that is not on disk is refused before anything is made', async () => {
    const t = rig();
    const refused = {
      reason: 'handoff-refused', to: 'engineer', about: { role: 'engineer', task: 1, round: 1 }, why: 'tests is missing',
    };
    const order = t.orderFor({ retryNotes: [refused] });
    const { notePath } = order.invocation;
    rmSync(join(t.worktree, notePath));
    const { message } = await failedStart(t, order);
    assert.equal(message, `the note at ${notePath} is not on disk as temper wrote it: commit it before starting the engineer`);
    assertNothingLeft(t, order);
  });

  test('a worktree that is not there is refused, not made', async () => {
    const t = rig();
    const order = { ...t.orderFor({ note: NOTE }), worktree: join(t.base, 'gone') };
    const { message, keys } = await failedStart(t, order);
    assert.equal(message, `the worktree ${order.worktree} is not a folder: make it before starting the engineer`);
    assert.deepEqual(keys, []);
    assert.equal(existsSync(order.worktree), false);
    assertNothingLeft(t, order);
  });

  test('a note path other than this session\'s is refused with both, before anything is made', async () => {
    const t = rig();
    const order = t.orderFor({ note: NOTE });
    const expected = notePathFor(order.invocation);
    const given = '.scratch/export-csv/notes/other.md';
    order.invocation.notePath = given;
    const { message } = await failedStart(t, order);
    assert.equal(message, `the note path is ${given}, but this session's note belongs at ${expected}`);
    assert.equal(existsSync(join(t.worktree, given)), false);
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
