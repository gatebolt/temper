import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { assertStopped, claimed, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  closeBuildRigs, DONE, FAILS, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, SKILLS, TEST,
  writeFile,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { noteFileOf, session } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const crash = (error) => [{ stderr: error }, { exit: 3 }];
const NO_REPORT = [DONE];
const REFUSED = [...SKILLS, ...GOOD_WORK['architect card'].slice(0, 2), report(0, ['files: 4', 'files: 4\ncolour: red']), DONE];
const TWO_ARCHITECTS = ['architect card', 'architect card'];
const TWO_TRIES = 'had two tries, and neither gave a report that temper can accept:\n```text\n';
const READY_FIRST = /- A \(recommended\): put the cause right, .*then move the card to Ready: the Architect goes on where it stopped/;

before(openBuildRigs);
after(closeBuildRigs);

const architects = (...sessions) => ({ work: { 'architect card': sessions, 'tech-lead card': [HANG] } });
const commitsIn = (t) => git(t.worktree, 'log', '--format=%s');
const untilSessions = (t, times) => t.pollUntil(() => rolesThatRan(t).length === times, `session ${times} to start`);

// The watcher's poll moves a stopped card on from Ready before it claims it.
async function movedToReady(t) {
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
}

describe('a role that crashes once', { concurrency: 3 }, () => {
  test('goes on from its saved work', async () => {
    const t = await claimed({ work: {
      'engineer 1': [[writeFile(TEST, 'half a test'), ...crash(`no memory for ${SECRET}`)], [HANG]],
    } });
    await untilSessions(t, 4);
    assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'engineer 1']);
    const [cutOff] = noteFileOf(t, sessionIds(t).at(-1)).split('\n\n');
    assert.deepEqual(cutOff.split('\n'), [
      'Crashed:', 'from: watcher', 'to: engineer', 'about: engineer, task 1, round 1', 'attempt: 2 of 2',
      'why: no memory for ***',
      'what to do: go on from its work in the worktree and on the branch. Run again each command that your report gives as proof.',
    ]);
    assert.match(commitsIn(t), /save the unfinished work of the Engineer \(task 1\)/);
    assert.equal(git(t.worktree, 'show', `HEAD:${TEST}`), 'half a test');
    assert.match(t.comment('PROGRESS'), /^because: its last session crashed$/m);
    assert.match(t.comment('PROGRESS'), /, failed \[\["[^"]+","crashed","no memory for \*\*\*",0\]\]$/m);
    assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
  });

  test('without an error is told that it gave none, and the card goes on', async () => {
    const t = await claimed(architects([{ exit: 3 }], session(...GOOD_WORK['architect card'])));
    await t.untilRunning('tech-lead card');
    assert.match(noteFileOf(t, sessionIds(t)[1]), /^why: it gave no error$/m);
    assert.deepEqual(t.needsYou(), []);
  });

  test('with a very long error has it cut in its note', async () => {
    const t = await claimed(architects(crash('x'.repeat(9_000)), [HANG]));
    await untilSessions(t, 2);
    assert.match(noteFileOf(t, sessionIds(t)[1]), /^why: x{3000} … cut to fit$/m);
  });
});

test('a role that crashes twice is Blocked with both reasons, and Ready starts it again', async () => {
  const t = await claimed(architects(crash('no memory'), crash('no disk'), [HANG]));
  await assertStopped(t, new RegExp(`${TWO_TRIES}try 1: it crashed: no memory\ntry 2: it crashed: no disk\n\`\`\``));
  assert.match(t.needsYou()[0], READY_FIRST);
  assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
  await movedToReady(t);
  await untilSessions(t, 3);
  assert.match(noteFileOf(t, sessionIds(t)[2]), /^Cut off:/);
});

describe('a refused report and a crash make two tries', { concurrency: 2 }, () => {
  test('the refused report first', async () => {
    const t = await claimed(architects(REFUSED, crash('no memory'), [HANG]));
    await assertStopped(t, new RegExp(`${TWO_TRIES}try 1: .*colour.*\ntry 2: it crashed: no memory`));
    assert.match(t.needsYou()[0], READY_FIRST);
    assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
  });

  test('the crash first', async () => {
    const t = await claimed(architects(crash('no memory'), REFUSED, [HANG]));
    await assertStopped(t, new RegExp(`${TWO_TRIES}try 1: it crashed: no memory\ntry 2: .*colour`));
    assert.match(t.needsYou()[0], /- A \(recommended\): comment `Answer: \.\.\.`/);
    assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
  });
});

test('a refused report leaves its uncommitted files to the second try', async () => {
  const t = await claimed({ work: { 'engineer 1': [[writeFile(TEST, 'half a test'), ...NO_REPORT], [HANG]] } });
  await untilSessions(t, 4);
  assert.doesNotMatch(commitsIn(t), /save the unfinished work/);
  assert.match(git(t.worktree, 'status', '--porcelain', '-uall'), new RegExp(`\\?\\? ${TEST}`));
});

test('a model that does not exist stops the card with no second try', async () => {
  const t = await claimed(architects([FAILS], [HANG]));
  await assertStopped(t, /The Architect \(the whole card, round 1\) stopped before it was done, and gave no error/);
  assert.deepEqual(rolesThatRan(t), ['architect card']);
});

describe('a session that could not use Claude stops the card, and the words say why', { concurrency: 2 }, () => {
  for (const [apiError, words] of [
    ['rate_limit', 'Claude takes no requests now, as a limit was reached'],
    ['overloaded', 'Claude could not be reached, or did not work'],
    ['authentication_failed', 'Claude did not accept the sign-in on this machine'],
    ['billing_error', "Claude can't be used because of a billing problem"],
  ]) {
    test(apiError, async () => {
      const ends = { apiError, resultEvent: { ...DONE.resultEvent, is_error: true, result: 'API Error: no' } };
      const t = await claimed(architects([ends], [HANG]));
      await assertStopped(t, new RegExp(`stopped before it was done:\n\`\`\`text\n${words}\nAPI Error: no\n`));
      assert.match(t.needsYou()[0], READY_FIRST);
      assert.match(t.comment('STATUS'), /The Architect: stopped, as Claude could not be used/);
      assert.deepEqual(rolesThatRan(t), ['architect card']);
    });
  }
});

test('a stop by temper uses no try', async () => {
  const t = await claimed(architects(crash('no memory'), [HANG], crash('no disk'), [HANG]));
  await untilSessions(t, 2);
  await t.build.stop(t.ctx, WHY);
  assert.match(t.needsYou()[0], /The watcher was told to stop\./);
  await movedToReady(t);
  await untilSessions(t, 4);
  const [afterStop, afterCrash] = sessionIds(t).slice(2).map((id) => noteFileOf(t, id));
  assert.match(afterStop, /^Cut off:/);
  assert.doesNotMatch(afterStop, /Crashed:/);
  assert.match(afterCrash, /^Crashed:\n[^]*\nwhy: no disk\n/);
  assert.equal(t.needsYou().length, 1);
});

test('a role that systemd ends together with temper has not crashed', async () => {
  const t = await claimed();
  const { closed, open } = gate(t);
  t.script({ 'KAN-1 architect card': [crash('no memory'), [closed, { sh: 'kill -TERM $PPID' }, HANG]] });
  const stopping = new AbortController();
  t.o.signal = stopping.signal;
  await untilSessions(t, 2);
  stopping.abort();
  open();
  await waitFor(() => !t.build.isRunning(), 'the role to end');
  assert.equal(await t.poll(), 'working');
  assert.deepEqual(t.needsYou(), []);
  await t.build.stop(t.ctx, WHY);
  assert.equal(await t.column(), 'Blocked');
  assert.match(t.needsYou()[0], /The watcher was told to stop\./);
  assert.doesNotMatch(t.needsYou()[0], /two tries|crashed/);
  assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
});
