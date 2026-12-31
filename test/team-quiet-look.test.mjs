import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { SWAP_AFTER_MS } from '../lib/keys.ts';
import { quietMsFrom } from '../lib/team/core/decisions/quiet-role.ts';
import { NO_CONTEXT } from '../lib/team/core/context-size.ts';
import { NOTHING_SEEN } from '../lib/team/full-memory.ts';
import { lookBeside, lookOfEndedRole, NO_LOOK } from '../lib/team/quiet-look.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { alive } from './helpers/alive.mjs';
import { claimed, count, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  BRANCH, closeBuildRigs, CODE, commit, DONE, GOOD_WORK, HANG, openBuildRigs, rolesThatRan, SECRET, SKILLS,
  teamScript, writeFile,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  assertRoleGoesOn, logOf, LONG_TEST, longCall, looksOnCard, looksStarted, MINUTE, nextLook, pass, pollTimes, quietArchitect,
  recorded, reportsFrom, SAYS_NO_PROGRESS, SAYS_STUCK, SAYS_WORKING, saysStuckAt, stateOfCard, untilLookOnCard, untilLookStarted, untilQuietIn,
} from './helpers/quiet-role.mjs';

const GOOD_ARCHITECT = GOOD_WORK['architect card'];
const SAYS_STOP = /the Investigator finds the Architect stuck/;
const LOOK_STARTED = /role started — the Investigator/;
const FAILED_LOOK = 'The Investigator looked at the Architect, quiet for 15 minutes: failed, ';

before(openBuildRigs);
after(closeBuildRigs);

const callOfLook = (t) => t.ran()[rolesThatRan(t).findLastIndex((worker) => worker.startsWith('investigator'))];
const lookFolders = (t) => globSync('.claude/worktrees/look-*', { cwd: t.clone });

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

test('the look at the Tech writer of a docs-only Chore may ask neither the Architect nor the Tech lead', async () => {
  const t = await claimed({ card: { labels: ['type:chore', 'docs-only'] } });
  const call = longCall(t);
  t.script(teamScript('KAN-1', { work: { 'tech-writer card': [call.action, HANG], 'investigator card': SAYS_WORKING } }));
  await untilQuietIn(t, call);
  await nextLook(t, 1);
  assert.match(callOfLook(t).argv[1], /naming the one person you ask: `to: researcher`\./);
});

test('the look removes no container of the role', async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  const callsBefore = t.dockerCalls().length;
  await nextLook(t, 1);
  assert.equal(t.dockerCalls().length, callsBefore);
});

describe('how often a role made no progress', { concurrency: 3 }, () => {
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
    ['names a line that is not there', saysStuckAt('lib/gone.ts:8'), "its report names lib/gone.ts:8, which temper can't find"],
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

test('the key of a role is swapped when it is due, though its look had not ended', async () => {
  const { t } = await quietArchitect([HANG]);
  pass(t, 15);
  await untilLookStarted(t);
  await t.poll();
  t.clock.ahead += SWAP_AFTER_MS + MINUTE;
  await pollTimes(t, 2);
  const swapped = t.posts.filter((line) => line.startsWith('watch: key — swapped'));
  assert.deepEqual(sessionIds(t).map((id) => swapped.some((line) => line.includes(id.slice(0, 8)))), [true, false]);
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

test('a look may only read the worktree of the role', async () => {
  const { t } = await quietArchitect([HANG]);
  pass(t, 15);
  await untilLookStarted(t);
  const { env } = callOfLook(t);
  const { settings } = roleSessionFiles(t.o, env.TEMPER_SESSION_ID);
  const context = JSON.parse(readFileSync(settings.replace(/\.json$/, '.context.json'), 'utf8'));
  assert.equal(context.readOnlyDir, t.worktree);
  assert.equal(env.GIT_OPTIONAL_LOCKS, '0');
});

test('a secret that crosses the end of a long command is not half in the note', async () => {
  const start = 'x'.repeat(290);
  const { t } = await quietArchitect(SAYS_WORKING, { commands: [`${start}${SECRET} --watch`] });
  await nextLook(t, 1);
  assert.ok(t.comment('NOTES').includes(`running now: ${start}*** --watc, for 15 minutes`), t.comment('NOTES'));
});

test('no look starts while Claude is held for the user', async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  t.m.claudeHold = { cardId: 'another', projectId: t.ctx.projectId, ticket: 'KAN-9', why: 'login' };
  pass(t, 15);
  await pollTimes(t, 3);
  assert.doesNotMatch(logOf(t), LOOK_STARTED);
  t.m.claudeHold = null;
  await untilLookOnCard(t);
});

test('with a stall time of 60 minutes, a role gets no look after 59 and one after 60', async () => {
  const { t } = await quietArchitect(SAYS_WORKING, { limits: { quietMs: quietMsFrom(60) } });
  pass(t, 59);
  await pollTimes(t, 3);
  assert.doesNotMatch(logOf(t), LOOK_STARTED);
  pass(t, 1);
  await untilLookOnCard(t);
  assert.match(t.comment('STATUS'), /looked at the Architect, quiet for 60 minutes: working/);
});

test('with a stall time of 1 minute, a role gets a look after 1 minute and the next one a minute later', async () => {
  const { t } = await quietArchitect(SAYS_WORKING, { limits: { quietMs: quietMsFrom(1) } });
  pass(t, 1);
  await untilLookOnCard(t);
  assert.match(t.comment('STATUS'), /looked at the Architect, quiet for 1 minute: working/);
  assert.deepEqual(recorded(t, 'running'), [`${LONG_TEST}, for 1 minute`]);
  pass(t, 1);
  await untilLookOnCard(t, 2);
  assert.match(t.comment('STATUS'), /quiet for 2 minutes: working/);
});

describe('what the role did during a look', () => {
  const RUNS = { state: 'running', context: NO_CONTEXT, runningNow: null };
  const CRASHED = {
    state: 'ended', stoppedByWatcher: false, cause: { kind: 'crash' }, errorText: '', usage: null, context: NO_CONTEXT,
    startedAt: 0, endedAt: 0,
  };

  // The look has crashed, and `polls` is what the session of the role says, one after the other.
  async function lookThatEnded(...polls) {
    const t = await claimed();
    const [card] = t.ctx.cards;
    const at = t.o.now();
    const order = { invocation: { ticket: 'KAN-1', slug: 'a', task: 'card', role: 'investigator', round: 1, sessionId: 'a-look' } };
    const session = { order, startMessage: '', poll: () => CRASHED, stop: async () => {} };
    const worktree = { path: t.clone, refuseUnsafe() {}, read: () => null, remove() {} };
    const about = { role: 'architect', task: 'card' };
    const running = { at, about, quietMinutes: 15, running: null, worker: 'the Architect', session, worktree, tip: 'a' };
    const progress = { plan: null, events: [] };
    const build = { o: t.o, m: t.m, card, branch: BRANCH, progress, look: { ...NO_LOOK, running }, seenMemory: NOTHING_SEEN };
    const said = polls.map((poll) => ({ ...poll, lastActivityAt: at + poll.after }));
    const phase = { kind: 'running', full: null, session: { poll: () => (said.length > 1 ? said.shift() : said[0]) } };
    return { t, build, phase };
  }

  for (const [name, temperDid, ...polls] of [
    ['it said nothing', 'left-alone', { ...RUNS, after: -15 * MINUTE }],
    ['it spoke', 'role-went-on', { ...RUNS, after: 1 }],
    ['it ended while the look was settled', 'role-had-ended', { ...RUNS, after: -15 * MINUTE }, { ...CRASHED, after: 0 }],
  ]) {
    test(name, async () => {
      const { t, build, phase } = await lookThatEnded(...polls);
      const { look, ended } = await lookBeside(build, t.ctx, phase);
      assert.equal(ended.temperDid, temperDid);
      assert.deepEqual(look.unsaved, [ended]);
    });
  }

  test('it ended first', async () => {
    const { t, build, phase } = await lookThatEnded({ ...CRASHED, after: 0 });
    assert.deepEqual(lookOfEndedRole(build, t.ctx, phase).unsaved.map(({ temperDid }) => temperDid), ['role-had-ended']);
  });

  test('it ended together with its look', async () => {
    const { t, build, phase } = await lookThatEnded({ ...CRASHED, stoppedByWatcher: true, after: 0 });
    assert.deepEqual(lookOfEndedRole(build, t.ctx, phase).unsaved.map(({ temperDid }) => temperDid), ['stopped-card']);
  });

  test('what it printed while temper settled the look is read first', async () => {
    const { t, build, phase } = await lookThatEnded({ ...RUNS, after: -15 * MINUTE });
    const [settling, printed] = ['settling', 'printed'].map((name) => join(t.base, name));
    const until = (file) => `while [ ! -e '${file}' ]; do sleep 0.01; done`;
    const role = spawn('/bin/sh', ['-c', `${until(settling)}; echo a line; touch '${printed}'; exec sleep 600`]);
    const { at, session, worktree } = build.look.running;
    let lastActivityAt = at - 15 * MINUTE;
    role.stdout.on('data', () => { lastActivityAt = at + 1; });
    phase.session.poll = () => ({ ...RUNS, lastActivityAt });
    session.poll = () => ({ ...CRASHED, cause: null });
    worktree.refuseUnsafe = () => {
      writeFileSync(settling, '');
      execFileSync('/bin/sh', ['-c', until(printed)]);
    };
    const { ended } = await lookBeside(build, t.ctx, phase);
    role.kill();
    assert.equal(ended.temperDid, 'role-went-on');
  });
});
