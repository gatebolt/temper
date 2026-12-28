import assert from 'node:assert/strict';
import { existsSync, globSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { main } from '../lib/vm/main.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf, resolveOptions } from '../lib/watch/options.ts';
import { alive } from './helpers/alive.mjs';
import { COST, DONE, GATE, GOOD_WORK, HANG, teamScript } from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { fakeVm } from './helpers/fake-vm.ts';
import { session } from './helpers/fix-sessions.mjs';
import { INVESTIGATOR_LOOKED, LONG_TEST, longCall, MINUTE, SAYS_WORKING } from './helpers/quiet-role.mjs';
import { kill, now, rolesThatRan, roleStarted, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { BOT_PASSWORD, count, fake, sessionIdOf, setup, start, story } from './helpers/watch-setup.mjs';

const WORKTREE = 'kan-1-export-csv';
const ENGINEER = 'the Engineer (task 1)';

afterEach(stopWatchers);

const poll = (t) => runCycle(t.opts);
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what);
const looksOnCard = (t) => count(t.comment('s', 'STATUS'), INVESTIGATOR_LOOKED);
const untilLookOnCard = (t, times) => pollUntil(t, () => looksOnCard(t) === times, `look ${times} on the card`);
const worktreesOf = (t) => readdirSync(join(t.clone(), '.claude', 'worktrees'));
const sessionsAlive = (t) => t.calls().map(({ pid }) => alive(pid));
const sessionKeys = () => fake.state.keysOf('u_bot').filter(({ name }) => name.includes('KAN-1'));

let ahead = 0;
function pass(t, minutes) {
  ahead += minutes * MINUTE;
  writeFileSync(t.clockFile, String(ahead));
}

async function cardWith(command) {
  ahead = 0;
  const t = await setup({ cards: [story()], gates: GATE });
  const call = longCall(t, command);
  const setWork = (work) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  return { t, call, setWork };
}

// What a role had printed before is then read, as a poll that begins after it has ended.
async function afterAPoll(t) {
  for (let i = 0; i < 3; i += 1) {
    const { updatedAt } = t.status();
    await waitFor(() => t.status().updatedAt !== updatedAt, 'the watcher to write its status');
  }
}

// The Architect stays quiet, and the look at it does what `investigator` says.
async function quietArchitect(investigator) {
  const { t, call, setWork } = await cardWith(LONG_TEST);
  setWork({ 'architect card': [call.action, HANG], 'investigator card': investigator });
  return { t, call };
}

test('a quiet role gets a look, and is left alone while it works', async () => {
  const { t, call, setWork } = await cardWith(`${LONG_TEST} \\\n  --key ${BOT_PASSWORD}`);
  setWork({
    'engineer 1': [call.action, ...session(...GOOD_WORK['engineer 1'])],
    'investigator 1': SAYS_WORKING,
    'reviewer 1': [HANG],
  });
  await pollUntil(t, call.hasStarted, 'the Engineer to be quiet');
  await poll(t);
  const engineer = t.calls().at(-1);
  const started = t.calls().length;
  pass(t, 14);
  for (let i = 0; i < 3; i += 1) await poll(t);
  assert.equal(t.calls().length, started, 'no look after 14 minutes');
  pass(t, 1);
  await untilLookOnCard(t, 1);
  assert.deepEqual(rolesThatRan(t).slice(started), ['investigator 1']);
  const step = `${INVESTIGATOR_LOOKED} ${ENGINEER}, quiet for 15 minutes: working, the import test reads a large fixture one row at a time`;
  assert.ok(t.comment('s', 'STATUS').includes(`${step} $${COST.toFixed(2)}`), t.comment('s', 'STATUS'));
  assert.match(t.comment('s', 'NOTES'), new RegExp([
    `, to the Investigator, about ${ENGINEER.replace(/[()]/g, '\\$&')}:`, '```text', 'Quiet session:', 'from: watcher', 'to: investigator',
    'about: engineer, task 1, round 1', 'quiet for: 15 minutes',
    `running now: ${LONG_TEST} \\\\ --key \\*\\*\\*, for 15 minutes`,
    `log: ${t.home}/\\.claude/projects/\\S+/${sessionIdOf(engineer)}\\.jsonl`,
    `worktree: \\S+/\\.claude/worktrees/${WORKTREE}`, 'last look: none', '```',
  ].join('\n')));
  assert.equal(now(t), `${ENGINEER} is at work`);
  assert.match(t.comment('s', 'STATUS'), /\*\*Next:\*\* the Reviewer \(task 1\)\./);
  assert.deepEqual(t.labelsNow('s').toSorted(), ['role:engineer', 'type:story']);
  assert.equal(t.columnNow('s'), 'In Progress');

  pass(t, 15);
  await untilLookOnCard(t, 2);
  assert.match(t.comment('s', 'NOTES'), /^quiet for: 30 minutes\n.*\n.*\n.*\nlast look: working, the import test reads/m);
  assert.ok(alive(engineer.pid), 'the same session of the Engineer');

  call.end();
  await pollUntil(t, () => rolesThatRan(t).includes('reviewer 1'), 'the Reviewer to start');
  assert.deepEqual(rolesThatRan(t).filter((worker) => worker === 'engineer 1').length, 1);
  assert.match(t.comment('s', 'STATUS'), /The Engineer \(task 1\): Added the CSV export/);
  assert.deepEqual(t.needsYou('s'), []);
  assert.deepEqual(worktreesOf(t), [WORKTREE]);
});

test('the stall time in watch.json is how long a role is quiet before a look, and never less than 15 minutes', async () => {
  for (const [watch, minutes] of [['{}', 15], ['{"stallMinutes": 5}', 15], ['{"stallMinutes": 60}', 60]]) {
    const { opts } = await setup({ watch });
    assert.equal(resolveOptions(opts, memoOf(opts)).limits.quietMs, minutes * MINUTE, watch);
    await fake.close();
  }
});

test('temper tree shows the role as running after a look', async () => {
  const { t, call } = await quietArchitect(SAYS_WORKING);
  await pollUntil(t, call.hasStarted, 'the Architect to be quiet');
  await poll(t);
  pass(t, 15);
  await untilLookOnCard(t, 1);
  const [architect, look] = t.calls().map(sessionIdOf);
  assert.deepEqual(t.cardState('KAN-1').sessions, [look, architect]);
  const user = fakeVm();
  assert.equal(await main(['tree', '--list'], { ...user.vm, home: t.home, env: t.env }), 0, user.output());
  const running = user.output().split('\n').filter((line) => /running/.test(line));
  assert.equal(running.length, 1, user.output());
  assert.match(running[0], /KAN-1/);
});

test('after a restart of temper, the next look goes into the same record', async () => {
  const { t, call, setWork } = await cardWith(LONG_TEST);
  setWork({ 'architect card': [call.action, HANG], 'investigator card': SAYS_WORKING });
  await pollUntil(t, call.hasStarted, 'the Architect to be quiet');
  await poll(t);
  pass(t, 15);
  await untilLookOnCard(t, 1);
  await kill(t);
  await pollUntil(t, () => t.columnNow('s') === 'Blocked', 'the card to be Blocked');
  const again = longCall(t, 'make it');
  setWork({ 'architect card': [again.action, HANG], 'investigator card': SAYS_WORKING });
  await t.move('s', 'Ready');
  await pollUntil(t, again.hasStarted, 'the Architect to be quiet again');
  await poll(t);
  pass(t, 15);
  await untilLookOnCard(t, 2);
  const record = t.comment('s', 'INVESTIGATIONS');
  assert.equal(count(record, '**INVESTIGATIONS**'), 1);
  assert.deepEqual(record.match(/^(?:card|investigation|running|temper did): .*$/gm), [
    'card: KAN-1',
    'investigation: 1', `running: ${LONG_TEST}, for 15 minutes`, 'temper did: left it alone',
    'investigation: 2', 'running: make it, for 15 minutes', 'temper did: left it alone',
  ]);
});

test('a look without a login: `temper status` names the card, and STATUS says how to put it right', async () => {
  const loggedOut = { apiError: 'authentication_failed', resultEvent: { ...DONE.resultEvent, is_error: true, result: 'no login' } };
  const { t, call } = await quietArchitect([loggedOut]);
  await pollUntil(t, call.hasStarted, 'the Architect to be quiet');
  await poll(t);
  assert.equal(t.status().waitsFor, null);
  pass(t, 15);
  await untilLookOnCard(t, 1);
  await poll(t);
  assert.deepEqual(t.status().waitsFor, { what: 'login', until: null, ticket: 'KAN-1' });
  assert.match(now(t), /^the Architect is quiet, and the Investigator could not look at it: .*run claude and then \/login/);
  assert.equal(t.columnNow('s'), 'In Progress');
});

describe('a look at work when temper ends', { concurrency: 1 }, () => {
  test('temper stop ends both sessions, and the card says what the look came to', async () => {
    const { t, call } = await quietArchitect([HANG]);
    const watcher = watch(t);
    await roleStarted(t, 'architect card');
    await waitFor(call.hasStarted, 'the Architect to be quiet');
    await afterAPoll(t);
    pass(t, 15);
    await roleStarted(t, 'investigator card');
    await watcher.stop();
    assert.ok(sessionsAlive(t).every((isAlive) => !isAlive), 'every session has ended');
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.match(t.comment('s', 'STATUS'), /looked at the Architect, quiet for \d+ minutes: failed, temper stopped it together with the role/);
    assert.deepEqual(sessionKeys(), []);
    assert.deepEqual(worktreesOf(t), [WORKTREE]);
  });

  test('temper is killed during a look', async () => {
    const { t, call } = await quietArchitect([HANG]);
    await pollUntil(t, call.hasStarted, 'the Architect to be quiet');
    await poll(t);
    pass(t, 15);
    await pollUntil(t, () => rolesThatRan(t).includes('investigator card'), 'the look');
    assert.deepEqual([sessionsAlive(t), sessionKeys().length, worktreesOf(t).length], [[true, true], 2, 2]);
    // A killed temper does nothing more, and the next one starts with an empty memory.
    memoOf(t.opts).keys.endSession = async () => [];
    t.opts = { ...t.opts };
    await start(t);
    assert.deepEqual(sessionsAlive(t), [false, false]);
    assert.deepEqual(sessionKeys(), []);
    assert.deepEqual(worktreesOf(t), [WORKTREE]);
    assert.ok(existsSync(join(t.clone(), '.claude', 'worktrees', WORKTREE, '.git')));
    assert.doesNotMatch(git(t.clone(), 'worktree', 'list'), /look-/);
    assert.deepEqual(globSync('*.settings.*', { cwd: join(t.state, 'cards') }), []);
    assert.match(t.events(), /^watch: deleted 1 worktree of the Investigator that a killed watcher left$/m);
  });
});
