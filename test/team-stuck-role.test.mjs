import assert from 'node:assert/strict';
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { alive } from './helpers/alive.mjs';
import { assertStopped, claimed, refuseEdits, sessionIds, WHY } from './helpers/build-checks.mjs';
import { closeBuildRigs, COST, GOOD_WORK, HANG, openBuildRigs, rolesThatRan, SECRET } from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { noteFileOf, session } from './helpers/fix-sessions.mjs';
import {
  assertRoleGoesOn, GIVES_UP, HAD_ENDED, LEFT_ALONE, logOf, longCall, looksStarted, nextLook, pass, quietArchitect, recorded,
  reportsFrom, SAYS_NO_PROGRESS, SAYS_STUCK, saysStuck, saysStuckAt, STOPPED_CARD, TRIES_AGAIN, untilLookStarted,
} from './helpers/quiet-role.mjs';
import { gate } from './helpers/role-rig.mjs';

const DESIGN = '.scratch/kan-1-export-csv/design.md';
const DOWN = new KaneoError({ status: 503, code: 'DOWN', message: 'Kaneo is down' });
const SAYS_STOP = /the Investigator finds the Architect stuck/;
const NO_PROGRESS_IN_4 = 'it made no progress in 4 looks in a row: the import test reads a large fixture one row at a time';
const TWO_TRIES = 'had two tries, and neither gave a report that temper can accept:\n```text\n';

before(openBuildRigs);
after(closeBuildRigs);

const architects = (t) => rolesThatRan(t).filter((worker) => worker === 'architect card').length;
const untilSecondTry = (t, options) => t.pollUntil(() => architects(t) === 2, 'the second try to start', options);
const secondNote = (t) => noteFileOf(t, sessionIds(t)[rolesThatRan(t).lastIndexOf('architect card')]);

test('a stuck role is stopped, and a new session goes on from its work', async () => {
  const { t } = await quietArchitect(SAYS_STUCK, { then: [[HANG]] });
  t.writeInWorktree({ [DESIGN]: 'half a design' });
  pass(t, 15);
  await untilSecondTry(t);
  assert.equal(alive(t.ran()[0].pid), false);
  assert.equal(git(t.worktree, 'show', `HEAD:${DESIGN}`), 'half a design');
  assert.match(git(t.worktree, 'log', '--format=%s'), /save the unfinished work of the Architect/);
  const [stuck] = secondNote(t).split('\n\n');
  assert.deepEqual(stuck.split('\n').slice(0, 6), [
    'Stuck:', 'from: watcher', 'to: architect', 'about: architect, the whole card, round 1', 'attempt: 2 of 2',
    'why: the import test reads a large fixture one row at a time',
  ]);
  assert.match(t.comment('PROGRESS'), /^because: its last session was stuck$/m);
  assert.match(t.comment('STATUS'), /The Architect: was stopped by temper, as it was stuck/);
  assert.match(logOf(t), /KAN-1 watch: note — the Investigator finds the Architect stuck: the import test/);
  assert.deepEqual(recorded(t, 'role'), ['architect, the whole card']);
  assert.deepEqual(recorded(t, 'result'), ['stuck']);
  assert.deepEqual(recorded(t, 'temper did'), [TRIES_AGAIN]);
  assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
});

describe('a role that fails its second try too stops the card with both reasons', { concurrency: 2 }, () => {
  test('stuck twice', async () => {
    const { t } = await quietArchitect([saysStuck('it waits for a password'), saysStuck('it waits for a lock')], {
      then: [[HANG]],
    });
    pass(t, 15);
    await untilSecondTry(t);
    await t.poll();
    pass(t, 15);
    await assertStopped(t, new RegExp(`${TWO_TRIES}try 1: it was stuck: it waits for a password\ntry 2: it was stuck: it waits for a lock\n`));
    assert.deepEqual(recorded(t, 'temper did'), [TRIES_AGAIN, GIVES_UP]);
    assert.equal(architects(t), 2);
  });

  test('a crash, and then stuck', async () => {
    const t = await claimed({ work: {
      'architect card': [[{ stderr: 'no memory' }, { exit: 3 }], [HANG]], 'investigator card': SAYS_STUCK,
    } });
    await untilSecondTry(t);
    await t.poll();
    pass(t, 15);
    await assertStopped(t, new RegExp(`${TWO_TRIES}try 1: it crashed: no memory\ntry 2: it was stuck: the import test`));
    assert.deepEqual(recorded(t, 'temper did'), [GIVES_UP]);
  });
});

test('three looks without progress leave the role alone, and the fourth stops it', async () => {
  const { t } = await quietArchitect(SAYS_NO_PROGRESS, { then: [[HANG]] });
  for (const times of [1, 2, 3]) await nextLook(t, times);
  assert.doesNotMatch(logOf(t), SAYS_STOP);
  await assertRoleGoesOn(t);
  pass(t, 15);
  await untilSecondTry(t);
  assert.ok(secondNote(t).includes(`\nwhy: ${NO_PROGRESS_IN_4}\n`), secondNote(t));
  assert.deepEqual(recorded(t, 'temper did'), [LEFT_ALONE, LEFT_ALONE, LEFT_ALONE, TRIES_AGAIN]);
  assert.deepEqual([recorded(t, 'result').at(-1), recorded(t, 'cause').at(-1)], ['no progress', NO_PROGRESS_IN_4]);
});

test('a card at its cost limit is Blocked for that', async () => {
  const { t } = await quietArchitect(SAYS_STUCK, { then: [[HANG]], limits: { cardCostLimitUsd: COST } });
  pass(t, 15);
  await assertStopped(t, /The card has reached its cost limit/);
  assert.equal(architects(t), 1);
  assert.deepEqual(recorded(t, 'temper did'), [TRIES_AGAIN]);
});

describe('the cause of a stuck role', { concurrency: 2 }, () => {
  test('is redacted in the committed note and in the record', async () => {
    const { t } = await quietArchitect(saysStuck(`it waits for ${SECRET}`), { then: [[HANG]] });
    pass(t, 15);
    await untilSecondTry(t);
    assert.match(secondNote(t), /^why: it waits for \*\*\*$/m);
    assert.deepEqual(recorded(t, 'cause'), ['it waits for ***']);
    assert.ok(t.comments().every((text) => !text.includes(SECRET)));
  });

  test('is cut in the committed note when it is very long', async () => {
    const { t } = await quietArchitect(saysStuck('x'.repeat(9_000)), { then: [[HANG]] });
    pass(t, 15);
    await untilSecondTry(t);
    assert.match(secondNote(t), /^why: x{3000} … cut to fit$/m);
  });
});

describe('a stuck role is stopped when the look names a line', { concurrency: 3 }, () => {
  for (const [where, location, prepare] of [
    ['of a file that the role has not committed', 'notes.txt:1', (t) => t.writeInWorktree({ 'notes.txt': 'a line\n' })],
    ["of a file that only the look's worktree has", 'README.md:1', (t) => rmSync(join(t.worktree, 'README.md'))],
    ['behind a link in the worktree, as pnpm makes them', 'node_modules/pg/client.js:1', (t) => {
      t.writeInWorktree({ 'node_modules/.pnpm/pg/client.js': 'a line\n' });
      symlinkSync('.pnpm/pg', join(t.worktree, 'node_modules', 'pg'));
    }],
  ]) {
    test(where, async () => {
      const { t } = await quietArchitect(saysStuckAt(location), { then: [[HANG]] });
      prepare(t);
      await nextLook(t, 1);
      assert.deepEqual([recorded(t, 'result'), recorded(t, 'temper did')], [['stuck'], [TRIES_AGAIN]]);
    });
  }
});

describe('Kaneo fails', { concurrency: 2 }, () => {
  test('at every write: a stuck role is stopped all the same, and both looks are recorded once', async () => {
    const { t } = await quietArchitect([SAYS_NO_PROGRESS, SAYS_STUCK], { then: [[HANG]] });
    const kaneoIsBack = refuseEdits(t, DOWN);
    const retryOutages = { retryOutages: true };
    pass(t, 15);
    await t.pollUntil(() => /the Investigator, about the Architect: no progress/.test(logOf(t)), 'look 1 to end', retryOutages);
    pass(t, 15);
    await t.pollUntil(() => looksStarted(t) === 2, 'look 2 to start', retryOutages);
    await t.pollUntil(() => !alive(t.ran()[0].pid), 'the stuck role to be stopped', retryOutages);
    assert.equal(architects(t), 1);
    kaneoIsBack();
    await untilSecondTry(t);
    assert.deepEqual(recorded(t, 'investigation'), ['1', '2']);
    assert.deepEqual(recorded(t, 'temper did'), [LEFT_ALONE, TRIES_AGAIN]);
  });

  test('as it answers for the first record: it is on the card once', async () => {
    const { t } = await quietArchitect(SAYS_STUCK, { then: [[HANG]] });
    const { comment } = t.ctx.board;
    let lost = 0;
    t.ctx.board.comment = async (id, text) => {
      const made = await comment(id, text);
      if (!text.includes('**INVESTIGATIONS**') || lost > 0) return made;
      lost += 1;
      throw DOWN;
    };
    pass(t, 15);
    await untilSecondTry(t, { retryOutages: true });
    assert.equal(lost, 1);
    assert.equal(t.comments().filter((text) => text.includes('**INVESTIGATIONS**')).length, 1);
    assert.deepEqual(recorded(t, 'investigation'), ['1']);
  });
});

describe('a role that ends by itself just before it is stopped', { concurrency: 2 }, () => {
  // The Architect has exited, and temper sees that only once it wants to stop it.
  async function endsJustBeforeTheStop({ first, atTheEnd = [], then = [] }) {
    const t = await claimed();
    const [role, look] = [gate(t), gate(t)];
    const isQuiet = join(t.base, 'the-architect-is-quiet');
    t.script({
      'KAN-1 architect card': [[...first, { sh: `touch '${isQuiet}'` }, role.closed, ...atTheEnd], ...then],
      'KAN-1 investigator card': [look.closed, ...SAYS_STUCK],
      'KAN-1 tech-lead card': [HANG],
    });
    await t.pollUntil(() => existsSync(isQuiet), 'the Architect to be quiet');
    await t.poll();
    pass(t, 15);
    await untilLookStarted(t);
    const [architect] = sessionIds(t);
    const { post, keys } = t.o;
    const { endSession } = keys;
    const stopping = Promise.withResolvers();
    let hasExited = false;
    keys.endSession = async (sessionId) => {
      if (sessionId === architect) {
        hasExited = true;
        await stopping.promise;
      }
      return endSession(sessionId);
    };
    t.o.post = (line) => {
      post(line);
      if (SAYS_STOP.test(line)) stopping.resolve();
    };
    role.open();
    await t.pollUntil(() => hasExited, 'the Architect to exit');
    look.open();
    return t;
  }

  test('has done its work', async () => {
    const t = await endsJustBeforeTheStop({ first: session(...GOOD_WORK['architect card']) });
    await t.untilRunning('tech-lead card');
    assert.match(logOf(t), SAYS_STOP);
    assert.deepEqual(recorded(t, 'temper did'), [HAD_ENDED]);
    assert.equal(reportsFrom(t, 'the Architect'), 1);
    assert.equal(architects(t), 1);
    assert.match(t.comment('PROGRESS'), /the Architect has finished/);
  });

  test('by a crash has crashed, and was not stuck', async () => {
    const t = await endsJustBeforeTheStop({ first: [], atTheEnd: [{ stderr: 'no memory' }, { exit: 3 }], then: [[HANG]] });
    await untilSecondTry(t);
    assert.match(logOf(t), SAYS_STOP);
    assert.match(secondNote(t), /^Crashed:\n[^]*\nwhy: no memory\n/);
    assert.deepEqual(recorded(t, 'temper did'), [HAD_ENDED]);
  });
});

describe('what a stuck role left in its worktree', { concurrency: 2 }, () => {
  test('a lock of git does not stop the second try', async () => {
    const { t } = await quietArchitect(SAYS_STUCK, { then: [[HANG]] });
    writeFileSync(git(t.worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock'), '');
    pass(t, 15);
    await untilSecondTry(t);
    assert.deepEqual(t.needsYou(), []);
  });

  test('a worktree that temper cannot read gives no second try, and the record names none', async () => {
    const t = await claimed();
    const [call, look] = [longCall(t), gate(t)];
    t.script({ 'KAN-1 architect card': [call.action], 'KAN-1 investigator card': [look.closed, ...SAYS_STUCK] });
    await t.pollUntil(call.hasStarted, 'the Architect to be quiet');
    await t.poll();
    pass(t, 15);
    await untilLookStarted(t);
    writeFileSync(join(t.worktree, '.git'), 'gitdir: /nowhere\n');
    look.open();
    await assertStopped(t, /temper could not use the worktree/);
    assert.equal(architects(t), 1);
    assert.deepEqual(recorded(t, 'temper did'), [STOPPED_CARD]);
  });
});

test('a role is not ended as stuck while temper is told to stop', async () => {
  const t = await claimed();
  const [call, look] = [longCall(t), gate(t)];
  t.script({ 'KAN-1 architect card': [call.action], 'KAN-1 investigator card': [look.closed, ...SAYS_STUCK] });
  await t.pollUntil(call.hasStarted, 'the Architect to be quiet');
  await t.poll();
  pass(t, 15);
  await untilLookStarted(t);
  const stopping = new AbortController();
  t.o.signal = stopping.signal;
  stopping.abort();
  look.open();
  await t.pollUntil(() => SAYS_STOP.test(logOf(t)), 'the look to end');
  assert.ok(alive(t.ran()[0].pid));
  await t.build.stop(t.ctx, WHY);
  await assertStopped(t, /The watcher was told to stop\./);
  assert.deepEqual(recorded(t, 'temper did'), [STOPPED_CARD]);
  assert.doesNotMatch(t.comment('STATUS'), /as it was stuck/);
});
