import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { SWAP_AFTER_MS } from '../lib/keys.ts';
import { alive } from './helpers/alive.mjs';
import { claimed, count, refuseEdits, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  BRANCH, closeBuildRigs, CODE, commit, COST, DONE, GOOD_WORK, HANG, openBuildRigs, rolesThatRan, SKILLS, teamScript, writeFile,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  longCall, looksOnCard, looksStarted, MINUTE, nextLook, pass, pollTimes, quietArchitect, SAYS_NO_PROGRESS, SAYS_STUCK,
  SAYS_WORKING, untilLookOnCard, untilLookStarted, untilQuietIn,
} from './helpers/quiet-role.mjs';

const GOOD_ARCHITECT = GOOD_WORK['architect card'];
const SAYS_STOP = /the Investigator finds the Architect stuck/;
const FAILED_LOOK = 'The Investigator looked at the Architect, quiet for 15 minutes: failed, ';

before(openBuildRigs);
after(closeBuildRigs);

const callOfLook = (t) => t.ran()[rolesThatRan(t).findLastIndex((worker) => worker.startsWith('investigator'))];
const lookFolders = (t) => globSync('.claude/worktrees/look-*', { cwd: t.clone });
const stateOfCard = (t) => JSON.parse(readFileSync(join(t.o.paths.cards, 'KAN-1.json'), 'utf8'));
const logOf = (t) => t.posts.join('\n');
const reportsFrom = (t, who) => count(t.comment('REPORTS'), `, from ${who}:`);

async function untilLookIsQuietToo(t, lastly = [HANG]) {
  const look = longCall(t);
  t.script(teamScript('KAN-1', { work: { 'investigator card': [look.action, ...lastly] } }));
  pass(t, 15);
  await untilQuietIn(t, look);
  return look;
}

function assertNoLookIsLeft(t) {
  assert.deepEqual(lookFolders(t), []);
  assert.doesNotMatch(git(t.clone, 'worktree', 'list'), /look-/);
}

async function assertRoleGoesOn(t) {
  assert.equal(await t.poll(), 'working');
  assert.ok(alive(t.ran()[0].pid), 'the role is still at work');
  assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
}

test('the look changes nothing on the branch', async () => {
  const t = await claimed();
  const call = longCall(t);
  const engineer = [writeFile(CODE, 'half of it'), commit(CODE), writeFile('lib/draft.ts', 'a draft'), call.action, HANG];
  t.script(teamScript('KAN-1', { work: { 'engineer 1': engineer, 'investigator 1': SAYS_WORKING } }));
  await untilQuietIn(t, call);
  const index = git(t.worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  const branchState = () => ({
    tip: git(t.clone, 'rev-parse', BRANCH),
    onGithub: git(t.host.remote, 'rev-parse', BRANCH),
    index: readFileSync(index, 'base64'),
    status: git(t.worktree, '--no-optional-locks', 'status', '--porcelain', '-uall'),
  });
  const beforeLook = branchState();
  assert.match(beforeLook.status, /lib\/draft\.ts/);
  await nextLook(t, 1);
  assert.match(t.comment('STATUS'), /looked at the Engineer \(task 1\), quiet for 15 minutes: working, /);
  await t.poll();
  assert.deepEqual(branchState(), beforeLook);
  assertNoLookIsLeft(t);
});

test('the look removes no container of the role', async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  const callsBefore = t.dockerCalls().length;
  await nextLook(t, 1);
  assert.equal(t.dockerCalls().length, callsBefore);
});

describe('how often a role made no progress', { concurrency: 3 }, () => {
  test('counts while it stays quiet, and the fourth look in a row says that it is stuck', async () => {
    const { t } = await quietArchitect(SAYS_NO_PROGRESS);
    for (const times of [1, 2, 3]) await nextLook(t, times);
    assert.doesNotMatch(logOf(t), SAYS_STOP);
    await nextLook(t, 4);
    assert.match(logOf(t), /KAN-1 watch: note — the Investigator finds the Architect stuck: it made no progress in 4 looks in a row: the import test/);
    await assertRoleGoesOn(t);
  });

  test('starts again when the role speaks between looks', async () => {
    const { t, calls: [first, second] } = await quietArchitect(SAYS_NO_PROGRESS, { commands: ['make one', 'make two'] });
    for (const times of [1, 2, 3]) await nextLook(t, times);
    pass(t, 1);
    first.end();
    await untilQuietIn(t, second);
    await nextLook(t, 4);
    assert.doesNotMatch(logOf(t), SAYS_STOP);
    const notes = t.comment('NOTES');
    assert.equal(count(notes, 'last look: no progress, the import test'), 2);
    assert.match(notes, /running now: make two, for 15 minutes\n.*\n.*\nlast look: none/);
  });

  test('is not asked when the role speaks during a look that says stuck', async () => {
    const { t, calls: [first, second] } = await quietArchitect([HANG], { commands: ['make one', 'make two'] });
    const look = await untilLookIsQuietToo(t, SAYS_STUCK);
    pass(t, 1);
    first.end();
    await untilQuietIn(t, second);
    look.end();
    await untilLookOnCard(t);
    assert.match(t.comment('STATUS'), /quiet for 15 minutes: stuck, the import test/);
    assert.doesNotMatch(logOf(t), SAYS_STOP);
    await assertRoleGoesOn(t);
  });
});

test('a look that says stuck is only said in the log', async () => {
  const { t } = await quietArchitect(SAYS_STUCK);
  await nextLook(t, 1);
  assert.match(logOf(t), /KAN-1 watch: note — the Investigator finds the Architect stuck: the import test/);
  await assertRoleGoesOn(t);
});

test('a role that ends during a look', async () => {
  const { t, calls: [call] } = await quietArchitect([HANG], { lastly: session(...GOOD_ARCHITECT) });
  pass(t, 15);
  await untilLookStarted(t);
  const { pid } = callOfLook(t);
  call.end();
  let wasLookGone = null;
  await t.pollUntil(() => {
    if (rolesThatRan(t).includes('tech-lead card')) return true;
    wasLookGone = !alive(pid);
    return false;
  }, 'the Tech lead to start');
  assert.equal(wasLookGone, true, 'before the Tech lead started');
  assert.equal(looksOnCard(t), 1);
  assert.ok(t.comment('STATUS').includes(`${FAILED_LOOK}the role ended first, and temper stopped it`));
  assert.deepEqual([reportsFrom(t, 'the Investigator, about the Architect'), reportsFrom(t, 'the Architect')], [1, 1]);
  assert.match(t.comment('PROGRESS'), /the Architect has finished/);
  assertNoLookIsLeft(t);
});

describe('the card goes during a look', { concurrency: 2 }, () => {
  async function duringALook(takeCardAway) {
    const { t } = await quietArchitect([HANG]);
    await untilLookIsQuietToo(t);
    await takeCardAway(t);
    await t.finish();
    assert.deepEqual(t.ran().map(({ pid }) => alive(pid)), [false, false]);
    assert.equal(t.build.isRunning(), false);
    assertNoLookIsLeft(t);
    const logged = readFileSync(t.o.paths.sessions, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).session);
    assert.deepEqual(logged.toSorted(), sessionIds(t).toSorted(), 'each session is counted once');
    assert.equal(stateOfCard(t).tokens.output, 2, 'one token of each session');
    return t;
  }

  test('to Backlog by the user: both sessions end, and the card has the look', async () => {
    const t = await duringALook((t) => t.usersBoard.moveCard(t.task.id, 'Backlog'));
    assert.equal(await t.column(), 'Backlog');
    assert.equal(looksOnCard(t), 1);
    assert.ok(t.comment('STATUS').includes(`${FAILED_LOOK}temper stopped it together with the role`));
  });

  test('as it is deleted: both sessions end', async () => {
    const t = await duringALook((t) => { t.fake.state.tasks.splice(t.fake.state.tasks.indexOf(t.task), 1); });
    assert.match(logOf(t), /KAN-1 watch: role ended — the Investigator, about the Architect: failed, /);
    const [, look] = sessionIds(t);
    assert.deepEqual(globSync(`${look}.*`, { cwd: t.o.paths.cards }), []);
  });
});

describe('a look that does not work leaves the role alone, and the next comes 15 minutes later', { concurrency: 3 }, () => {
  async function assertNextLookIn15Minutes(t, started) {
    pass(t, 14);
    await pollTimes(t, 2);
    assert.equal(looksStarted(t), started);
    pass(t, 1);
    await t.pollUntil(() => t.posts.filter((line) => /role started — the Investigator|could not look at/.test(line)).length === 2, 'the next look');
  }

  for (const [name, investigator, why] of [
    ['is refused', session(...SAYS_WORKING.slice(SKILLS.length, -1).map((action) => ('report' in action
      ? { ...action, edits: [...action.edits, ['look: working', 'look: asleep']] } : action))), 'its report was refused: '],
    ['ends without a report', [DONE], 'it ended without writing a report'],
    ['crashes', [{ stderr: 'no memory' }, { exit: 3 }], 'it crashed: no memory'],
  ]) {
    test(name, async () => {
      const { t } = await quietArchitect(investigator);
      await nextLook(t, 1);
      assert.ok(t.comment('STATUS').includes(`${FAILED_LOOK}${why}`), t.comment('STATUS'));
      assertNoLookIsLeft(t);
      await assertRoleGoesOn(t);
      await assertNextLookIn15Minutes(t, 1);
    });
  }

  test("can't start", async () => {
    const { t } = await quietArchitect(SAYS_WORKING);
    const { sessionKey } = t.o.keys;
    t.o.keys.sessionKey = async () => { throw new KaneoError({ status: 503, code: 'DOWN', message: 'no sign-in now' }); };
    await nextLook(t, 1);
    t.o.keys.sessionKey = sessionKey;
    assert.ok(t.comment('STATUS').includes(`${FAILED_LOOK}it could not be started: no sign-in now`));
    assertNoLookIsLeft(t);
    await assertRoleGoesOn(t);
    await assertNextLookIn15Minutes(t, 0);
  });

  test('never ends', async () => {
    const { t } = await quietArchitect([HANG]);
    pass(t, 15);
    await untilLookStarted(t);
    pass(t, 14);
    await pollTimes(t, 2);
    assert.ok(alive(callOfLook(t).pid));
    await nextLook(t, 1);
    assert.ok(t.comment('STATUS').includes(`${FAILED_LOOK}it had not finished after 15 minutes, and temper stopped it`));
    assert.equal(alive(callOfLook(t).pid), false);
    assertNoLookIsLeft(t);
    await assertRoleGoesOn(t);
    await assertNextLookIn15Minutes(t, 1);
  });
});

test("Kaneo fails while the look's log is uploaded", async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  const { upload } = t.ctx.board;
  let failed = 0;
  t.ctx.board.upload = async (cardId, file) => {
    if (file.name.endsWith('.jsonl.gz') && failed < 3) {
      failed += 1;
      throw new KaneoError({ status: 503, code: 'DOWN', message: 'Kaneo is down' });
    }
    return upload(cardId, file);
  };
  pass(t, 15);
  await t.pollUntil(() => looksOnCard(t) === 1, 'the look on the card', { retryOutages: true });
  await pollTimes(t, 2);
  assert.equal(failed, 3);
  assert.deepEqual([looksStarted(t), looksOnCard(t)], [1, 1]);
  assert.equal(reportsFrom(t, 'the Investigator, about the Architect'), 1);
  assert.equal(stateOfCard(t).costUsd, COST);
  await assertRoleGoesOn(t);
});

test('a card that refuses the entry of a look for good stops no role', async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  const takeAgain = refuseEdits(t, new KaneoError({ status: 413, code: 'TOO_LARGE', message: 'too large' }),
    (text) => text.includes('Investigator'));
  pass(t, 15);
  await t.pollUntil(() => /could not put the look at the Architect on the card: too large/.test(logOf(t)), 'the refusal');
  await assertRoleGoesOn(t);
  takeAgain();
  await untilLookOnCard(t);
  assert.equal(reportsFrom(t, 'the Investigator, about the Architect'), 1);
});

test('a look that hits the usage limit', async () => {
  const resetsAt = Math.floor((Date.now() + 240 * MINUTE) / 1000);
  const limit = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } };
  const { t } = await quietArchitect([
    [{ raw: JSON.stringify(limit) }, { apiError: 'rate_limit', resultEvent: { ...DONE.resultEvent, is_error: true, result: 'a usage limit' } }],
    SAYS_WORKING,
  ]);
  await nextLook(t, 1);
  assert.ok(t.comment('STATUS').includes(`${FAILED_LOOK}Claude could not be used: a usage limit`));
  await assertRoleGoesOn(t);
  pass(t, 210);
  await pollTimes(t, 3);
  assert.equal(looksStarted(t), 1);
  pass(t, 20);
  await untilLookOnCard(t, 2);
  await assertRoleGoesOn(t);
});

test("a look's key is swapped when it is due", async () => {
  const { t } = await quietArchitect([HANG]);
  pass(t, 15);
  await untilLookStarted(t);
  await t.poll();
  t.clock.ahead += SWAP_AFTER_MS + MINUTE;
  await t.poll();
  const swapped = t.posts.filter((line) => line.startsWith('watch: key — swapped'));
  assert.deepEqual(sessionIds(t).map((id) => swapped.some((line) => line.includes(id.slice(0, 8)))), [true, true]);
});

test('a stop of temper ends both sessions, and the card says what the look came to', async () => {
  const { t } = await quietArchitect([HANG]);
  pass(t, 15);
  await untilLookStarted(t);
  await t.build.stop(t.ctx, WHY);
  assert.deepEqual(t.ran().map(({ pid }) => alive(pid)), [false, false]);
  assert.equal(await t.column(), 'Blocked');
  assert.equal(looksOnCard(t), 1);
  assertNoLookIsLeft(t);
  assert.ok(existsSync(t.worktree));
});
