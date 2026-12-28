import assert from 'node:assert/strict';
import fs, { appendFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { designPath } from '../lib/team/core/card-files.ts';
import { stopBuild } from '../lib/watch/building.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf, resolveOptions } from '../lib/watch/options.ts';
import { beginStopSteps, readStopSteps, stepsOfStop } from '../lib/watch/stop-steps.ts';
import { alive } from './helpers/alive.mjs';
import { BRANCH, CODE, DONE, GATE, HANG, SKILLS, teamScript, writeFile } from './helpers/build-rig.mjs';
import { asksUser } from './helpers/fix-sessions.mjs';
import { LONG_TEST, longCall, MINUTE } from './helpers/quiet-role.mjs';
import { gate } from './helpers/role-rig.mjs';
import { pullRequests, roleStarted, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { fake, git, setup, sleep, story } from './helpers/watch-setup.mjs';

const SLUG = 'kan-1-export-csv';
const DRAFT = designPath(SLUG);
const DOWN = () => { throw new TypeError('ECONNREFUSED'); };
const BEGUN = { kind: 'watcher', pid: process.pid };
const OVER = { kind: 'over' };
const ARCHITECT_STOPPED = 'Stopping the Architect... stopped.';
const NOTHING_TO_SAVE = 'Saving its unfinished work... there was none.';
const SAVED = 'Saving its unfinished work... saved on the branch and on GitHub.';
const PROGRESS_WRITTEN = 'Writing PROGRESS on the card... written.';
const KANEO_IS_DOWN = "Writing PROGRESS on the card... not written, because Kaneo can't be reached.";

afterEach(stopWatchers);

const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', SLUG);
const steps = (t) => readStopSteps(t.home).filter(({ kind }) => kind === 'step').map(({ text }) => text);
const howLeft = (t) => readStopSteps(t.home).filter(({ kind }) => kind === 'card-left').map(({ how }) => how);
// Later than `!alive(pid)`, which is also true before Node has seen the end.
function isReaped(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}
const blocked = (wayOn) => [{ kind: 'blocked', wayOn }];
const takeGithubDown = (t) => renameSync(t.repos['o/app'].remote, `${t.repos['o/app'].remote}.down`);

// `stop` waits for the end of a poll, makes the change that the watcher has not seen, and tells it to stop.
function watchUntilStopped(t, { limits } = {}) {
  const net = { answer: null };
  let atEndOfPoll = null;
  const watcher = watch(t, {
    limits,
    fetch: async (url, init) => (await net.answer?.(url, init)) ?? globalThis.fetch(url, init),
    sleep: (ms) => (atEndOfPoll === null ? sleep(ms) : atEndOfPoll()),
  });
  const stop = (change = () => {}) => new Promise((resolve) => {
    atEndOfPoll = async () => {
      atEndOfPoll = null;
      await change();
      resolve(watcher.stop());
    };
  });
  return { net, stop };
}

async function roleAtWork(worker, actions, options) {
  const t = await setup({ cards: [story()], gates: GATE });
  const reached = join(t.base, 'role-at-work');
  const work = { [worker]: [...actions, { sh: `touch '${reached}'` }, HANG] };
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  const watched = watchUntilStopped(t, options);
  await waitFor(() => existsSync(reached), `${worker} to be at work`);
  return { t, ...watched };
}
const architectAtWork = (actions = [], options) => roleAtWork('architect card', actions, options);

// What `look` sees at the moment that each record is written.
async function atEachRecord(look, run) {
  const seen = [];
  const { appendFileSync: append } = fs;
  fs.appendFileSync = (file, text, ...rest) => {
    if (basename(String(file)) === 'stop-steps.jsonl') seen.push(look());
    return append(file, text, ...rest);
  };
  syncBuiltinESMExports();
  try {
    await run();
  } finally {
    fs.appendFileSync = append;
    syncBuiltinESMExports();
  }
  return seen;
}

function moveUnseen(t, column) {
  const card = fake.state.tasks.find(({ id }) => id === t.tasks.s.id);
  card.status = fake.state.columns.find(({ projectId, name }) => projectId === card.projectId && name === column).slug;
}

test('each step of a stop is written once it is done, and never before', async () => {
  const { t, stop } = await roleAtWork('engineer 1', [writeFile(CODE, 'export const half = 1;')]);
  const { pid } = t.calls().at(-1);
  const isOnGithub = () => git(['--git-dir', t.repos['o/app'].remote, 'ls-tree', '-r', '--name-only', BRANCH]).includes(CODE);
  const look = () => ({
    isRoleGone: !alive(pid),
    isOnGithub: isOnGithub(),
    isProgressWritten: t.comment('s', 'PROGRESS').includes('stopped'),
    column: t.columnNow('s'),
  });
  const before = look();
  assert.deepEqual(before, { isRoleGone: false, isOnGithub: false, isProgressWritten: false, column: 'In Progress' });
  const seen = await atEachRecord(look, () => stop());
  assert.deepEqual(readStopSteps(t.home), [
    BEGUN,
    { kind: 'card', ticket: 'KAN-1', doing: 'the Engineer is on task 1' },
    { kind: 'step', text: 'Stopping the Engineer... stopped.' },
    { kind: 'step', text: SAVED },
    { kind: 'step', text: PROGRESS_WRITTEN },
    { kind: 'card-left', ticket: 'KAN-1', how: { kind: 'blocked', wayOn: 'ready' } },
    OVER,
  ]);
  const [, stopped, saved, written, left] = seen;
  assert.equal(stopped.isRoleGone, true);
  assert.equal(saved.isOnGithub, true);
  assert.deepEqual([written.isProgressWritten, written.column], [true, 'In Progress']);
  assert.equal(left.column, 'Blocked');
});

describe('what is said of unfinished work', () => {
  test('with GitHub down it is on this machine only, and its commit is in the clone', async () => {
    const { t, stop } = await architectAtWork([writeFile(DRAFT, '## Files')]);
    await stop(() => takeGithubDown(t));
    assert.deepEqual(steps(t).slice(0, 2), [
      ARCHITECT_STOPPED,
      "Saving its unfinished work... saved on this machine only, because GitHub can't be reached.",
    ]);
    assert.equal(git(['-C', t.clone(), 'show', `${BRANCH}:${DRAFT}`]), '## Files');
  });

  test('a file that the role may not commit is named as not saved', async () => {
    const { t, stop } = await architectAtWork([writeFile(CODE, 'export const half = 1;')]);
    await stop();
    assert.equal(steps(t)[1], `Saving its unfinished work... not all of it is in a commit. The rest is in ${worktreeOf(t)}.`);
    assert.ok(existsSync(join(worktreeOf(t), CODE)));
  });

  for (const [what, actions, line] of [
    ['a file that the role may not commit', [writeFile(CODE, 'export const half = 1;')],
      (t) => `Saving its unfinished work... not all of it is in a commit. The rest is in ${worktreeOf(t)}.`],
    ['nothing that is unfinished', [], () => NOTHING_TO_SAVE],
  ]) {
    test(`${what}, and a commit of the role that GitHub lacks: only the commit is called on this machine`, async () => {
      const { t, stop } = await architectAtWork(actions);
      await stop(() => {
        takeGithubDown(t);
        git(['-C', worktreeOf(t), '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--allow-empty', '-m', 'one']);
      });
      assert.deepEqual(steps(t).slice(1, 3), [
        line(t), "Its newest commits are on this machine only, because GitHub can't be reached.",
      ]);
    });
  }

  test('nothing was changed', async () => {
    const { t, stop } = await architectAtWork();
    await stop();
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED, NOTHING_TO_SAVE, PROGRESS_WRITTEN]);
  });
});

// Kaneo makes the move to Blocked, and is down from the comment of that move on.
function goDownAtTheComment(net) {
  const outage = { hasBegun: false };
  net.answer = (_url, { body } = {}) => {
    outage.hasBegun ||= String(body).includes('Moved to Blocked');
    return outage.hasBegun ? DOWN() : undefined;
  };
  return outage;
}

// The test does the polls, and calls the end of the watcher itself.
async function polledUntilAtWork() {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: { 'architect card': [HANG] } }) });
  const net = { answer: null };
  t.opts.fetch = async (url, init) => (await net.answer?.(url, init)) ?? globalThis.fetch(url, init);
  await waitFor(async () => (await runCycle(t.opts), t.calls().length === 1), 'the Architect to start');
  return { t, net, build: memoOf(t.opts).build };
}
const stopBuildOf = ({ opts }) => stopBuild(resolveOptions(opts, memoOf(opts)), memoOf(opts), null);

describe('Kaneo does not take what temper has to tell', () => {
  test('it is down: PROGRESS is not written, and the card is not told', async () => {
    const { t, net, stop } = await architectAtWork();
    await stop(() => { net.answer = DOWN; });
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED, NOTHING_TO_SAVE, KANEO_IS_DOWN]);
    assert.deepEqual(howLeft(t), [{ kind: 'not-told', isBegun: true, isMoveTried: false }]);
    assert.deepEqual(readStopSteps(t.home).at(-1), OVER);
  });

  test('only the comment of the move fails: the move was tried', async () => {
    const { t, net, stop } = await architectAtWork();
    await stop(() => {
      net.answer = (_url, { body } = {}) => (String(body).includes('Moved to Blocked') ? DOWN() : undefined);
    });
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED, NOTHING_TO_SAVE, PROGRESS_WRITTEN]);
    assert.deepEqual(howLeft(t), [{ kind: 'not-told', isBegun: true, isMoveTried: true }]);
  });

  test('it tells temper to wait for longer than a stop may take: it cannot be reached, and refused nothing', async () => {
    const { t, net, stop } = await architectAtWork([], { limits: { stopMs: 500 } });
    const wait = () => new Response('', { status: 429, headers: { 'retry-after': '20' } });
    await stop(() => {
      net.answer = (_url, { body } = {}) => (String(body).includes('and the card waits for you') ? wait() : undefined);
    });
    assert.deepEqual(steps(t).slice(2), [KANEO_IS_DOWN]);
    assert.deepEqual(howLeft(t), [{ kind: 'not-told', isBegun: true, isMoveTried: false }]);
  });

  test('it goes down while a poll tells the card: what that poll had written and tried still counts', async () => {
    const ask = [...SKILLS, asksUser('architect'), DONE];
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: { 'architect card': ask } }) });
    const { net, stop } = watchUntilStopped(t);
    const outage = goDownAtTheComment(net);
    await waitFor(() => outage.hasBegun, 'the outage');
    await stop();
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.deepEqual(steps(t), []);
    assert.deepEqual(howLeft(t), [{ kind: 'not-told', isBegun: true, isMoveTried: true }]);
  });

  test('it goes down in the first of two tries to stop the card: the second knows what the first had tried', async () => {
    const { t, net, build } = await polledUntilAtWork();
    memoOf(t.opts).build = { ...build, isRunning: () => true };
    goDownAtTheComment(net);
    await stopBuildOf(t);
    await stopBuildOf(t);
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED, NOTHING_TO_SAVE, PROGRESS_WRITTEN, NOTHING_TO_SAVE]);
    const notTold = { kind: 'not-told', isBegun: true, isMoveTried: true };
    assert.deepEqual(howLeft(t), [notTold, notTold]);
  });

  test('it refuses for good to say where the card is: the reason is told', async () => {
    const { t, net, stop } = await architectAtWork();
    const refused = () => new Response(JSON.stringify({ message: 'no such id' }), { status: 400 });
    await stop(() => {
      net.answer = (url) => (String(url).endsWith(`/api/task/${t.tasks.s.id}`) ? refused() : undefined);
    });
    assert.equal(steps(t).at(-1), 'Writing PROGRESS on the card... not written, because no such id.');
    assert.deepEqual(howLeft(t), [{ kind: 'not-told', isBegun: true, isMoveTried: false }]);
  });

  test('it refuses a part of PROGRESS for good: not all of it is written, and the card is Blocked', async () => {
    const { t, net, stop } = await architectAtWork();
    const refused = () => new Response(JSON.stringify({ message: 'too large' }), { status: 413 });
    await stop(() => {
      net.answer = (_url, { body } = {}) => (String(body).includes('**PROGRESS**') ? refused() : undefined);
    });
    assert.equal(steps(t).at(-1), 'Writing PROGRESS on the card... not all of it: Kaneo refused a part.');
    assert.deepEqual(howLeft(t), blocked('ready'));
  });
});

describe('how the card was left', () => {
  test('the user had moved it to Backlog', async () => {
    const { t, stop } = await architectAtWork();
    await stop(() => moveUnseen(t, 'Backlog'));
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED, NOTHING_TO_SAVE, PROGRESS_WRITTEN]);
    assert.deepEqual(howLeft(t), [{ kind: 'left', column: 'Backlog' }]);
    assert.equal(t.columnNow('s'), 'Backlog');
  });

  test('it was deleted', async () => {
    const { t, stop } = await architectAtWork();
    await stop(() => { fake.state.tasks = []; });
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED]);
    assert.deepEqual(howLeft(t), [{ kind: 'deleted' }]);
  });

  test('it was deleted after temper had seen it once more', async () => {
    const { t, net, stop } = await architectAtWork();
    await stop(() => {
      net.answer = (_url, { body } = {}) => {
        if (String(body).includes('stopped by temper')) fake.state.tasks = [];
      };
    });
    assert.deepEqual(steps(t), [ARCHITECT_STOPPED, NOTHING_TO_SAVE]);
    assert.deepEqual(howLeft(t), [{ kind: 'deleted' }]);
  });

  test('its build had finished, and only something that it started still ran: nothing is written', async () => {
    const { t, build } = await polledUntilAtWork();
    await build.letGo({ ...build.claimedOn, cards: [] }, 'its pull request was closed');
    memoOf(t.opts).build = { ...build, isRunning: () => true };
    await stopBuildOf(t);
    assert.deepEqual(readStopSteps(t.home), []);
  });

  async function claimMeets(answer) {
    const t = await setup({ cards: [story()], gates: GATE });
    const { net, stop } = watchUntilStopped(t);
    const state = { isMet: false };
    net.answer = (url, init) => {
      if (init?.method !== 'PUT' || !String(url).includes('/task/status/')) return undefined;
      state.isMet = true;
      return answer(t);
    };
    await waitFor(() => state.isMet, 'the claim');
    return { t, stop, net };
  }

  test('Kaneo did not take the claim: nothing was done to the card', async () => {
    const { t, stop, net } = await claimMeets(DOWN);
    await stop(() => { net.answer = null; });
    assert.deepEqual(readStopSteps(t.home), [
      BEGUN,
      { kind: 'card', ticket: 'KAN-1', doing: 'temper is getting it ready' },
      { kind: 'card-left', ticket: 'KAN-1', how: { kind: 'not-started' } },
      OVER,
    ]);
    assert.equal(t.columnNow('s'), 'Ready');
  });

  test('it was claimed and has no worktree yet: nothing is said of PROGRESS, and Ready alone does not help', async () => {
    const { t, stop, net } = await claimMeets(takeGithubDown);
    await waitFor(() => t.columnNow('s') === 'In Progress', 'the claim to be made');
    await stop(() => { net.answer = null; });
    assert.deepEqual(steps(t), []);
    assert.deepEqual(howLeft(t), blocked('none'));
  });

  test('it was claimed and has no worktree yet, and Kaneo is down: nothing was begun', async () => {
    const { t, stop, net } = await claimMeets(takeGithubDown);
    await waitFor(() => t.columnNow('s') === 'In Progress', 'the claim to be made');
    await stop(() => { net.answer = DOWN; });
    assert.deepEqual(steps(t), []);
    assert.deepEqual(howLeft(t), [{ kind: 'not-told', isBegun: false, isMoveTried: false }]);
  });

  test('its pull request had ended, and temper could not say so before the stop', async () => {
    const { t, net, stop } = await architectAtWork([
      writeFile(DRAFT, '## Files'), { bash: `git add -f ${DRAFT} && git commit -qm 'feat: work'` },
    ]);
    await waitFor(() => pullRequests(t).length === 1, 'the draft');
    let refusals = 0;
    net.answer = (_url, { body } = {}) => {
      if (!String(body).includes('as its pull request was closed')) return undefined;
      refusals += 1;
      return DOWN();
    };
    t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, state: 'CLOSED' })) });
    await waitFor(() => refusals > 0, 'the end of the pull request to meet an outage');
    await stop(() => { net.answer = null; });
    assert.deepEqual(howLeft(t), [{ kind: 'pull-request-ended', column: 'In Progress' }]);
    assert.equal(t.columnNow('s'), 'In Progress');
  });

  test('a question of the role that the user was not asked yet: the way on is an answer', async () => {
    const t = await setup({ cards: [story()], gates: GATE });
    const { closed, open } = gate(t);
    const asks = [...SKILLS, closed, asksUser('architect'), DONE];
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work: { 'architect card': asks } })));
    const { net, stop } = watchUntilStopped(t);
    await roleStarted(t, 'architect card');
    let refusals = 0;
    net.answer = (_url, { body } = {}) => {
      if (!String(body).includes('Which columns?')) return undefined;
      refusals += 1;
      return DOWN();
    };
    open();
    await waitFor(() => refusals > 0, 'the question to meet an outage');
    await stop(() => { net.answer = null; });
    assert.deepEqual(steps(t), [PROGRESS_WRITTEN]);
    assert.deepEqual(howLeft(t), blocked('answer'));
  });
});

describe('who was stopped', () => {
  test('a role and the Investigator that looked at it', async () => {
    const t = await setup({ cards: [story()], gates: GATE });
    const call = longCall(t, LONG_TEST);
    const work = { 'architect card': [call.action, HANG], 'investigator card': [HANG] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
    const { stop } = watchUntilStopped(t);
    await waitFor(call.hasStarted, 'the Architect to be quiet');
    const { updatedAt } = t.status();
    await waitFor(() => Date.parse(t.status().updatedAt) > Date.parse(updatedAt) + 200, 'temper to read what it printed');
    writeFileSync(t.clockFile, String(15 * MINUTE));
    await roleStarted(t, 'investigator card');
    await stop();
    assert.deepEqual(steps(t).slice(0, 2), [
      ARCHITECT_STOPPED, 'Stopping the Investigator that looked at it... stopped.',
    ]);
  });

  test('a role that had ended by itself', async () => {
    const t = await setup({ cards: [story()], gates: GATE });
    const { closed, open } = gate(t);
    const asks = [...SKILLS, closed, asksUser('architect'), DONE];
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work: { 'architect card': asks } })));
    const { stop } = watchUntilStopped(t);
    await roleStarted(t, 'architect card');
    await stop(async () => {
      open();
      const [{ pid }] = t.calls();
      await waitFor(() => isReaped(pid), 'Node to see the end of the Architect');
    });
    assert.equal(steps(t)[0], 'Stopping the Architect... it had ended already.');
  });
});

test('without a card only the start and the end are written, and the next watcher starts the file anew', async () => {
  const t = await setup();
  for (let watcher = 1; watcher <= 2; watcher += 1) {
    await watchUntilStopped(t).stop();
    assert.deepEqual(readStopSteps(t.home), [BEGUN, OVER], `watcher ${watcher}`);
  }
});

test('a file that cannot be written does not disturb the stop', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work: { 'architect card': [HANG] } }) });
  mkdirSync(statePaths(t.home).stopSteps, { recursive: true });
  const { stop } = watchUntilStopped(t);
  await roleStarted(t, 'architect card');
  await stop();
  assert.equal(t.columnNow('s'), 'Blocked');
  assert.equal(t.needsYou('s').length, 1);
  assert.deepEqual(readStopSteps(t.home), []);
});

test('a card that is let go of, as its pull request was closed, writes no steps', async () => {
  const { t, stop } = await architectAtWork([writeFile(DRAFT, '## Files'), { bash: `git add -f ${DRAFT} && git commit -qm 'feat: work'` }]);
  await waitFor(() => pullRequests(t).length === 1, 'the draft');
  t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, state: 'CLOSED' })) });
  await waitFor(() => t.columnNow('s') === 'Backlog' && t.status().current === null, 'the build to be let go');
  assert.deepEqual(readStopSteps(t.home), [BEGUN]);
  await stop();
  assert.deepEqual(readStopSteps(t.home), [BEGUN, OVER]);
});

test('a card that the next watcher Blocks, as the stop could not, writes no steps', async () => {
  const { t, net, stop } = await architectAtWork();
  await stop(() => { net.answer = DOWN; });
  assert.equal(t.columnNow('s'), 'In Progress');
  const next = watchUntilStopped(t);
  await waitFor(() => t.needsYou('s').length === 1, 'the next watcher to Block the card');
  await next.stop();
  assert.deepEqual(readStopSteps(t.home), [BEGUN, OVER]);
});

describe('the file', () => {
  const SECRET = 'hunter-"2"\nsecret';
  const current = { ticket: 'KAN-1', phase: 'the Engineer', doing: 'the Engineer is at work', startedAt: 'x' };
  function options() {
    const home = tempDir('temper-stop-steps-');
    const paths = statePaths(home);
    mkdirSync(paths.state, { recursive: true });
    return { home, paths, secrets: () => [SECRET] };
  }

  test('holds no secret and one line for each record', () => {
    const o = options();
    beginStopSteps(o);
    stepsOfStop(o, current).say(`Saving... the key ${SECRET} was refused,\n  twice`);
    assert.deepEqual(readStopSteps(o.home).at(-1), { kind: 'step', text: 'Saving... the key *** was refused, twice' });
  });

  test('says how the card was left once, the first time', () => {
    const o = options();
    beginStopSteps(o);
    const said = stepsOfStop(o, current);
    said.cardIs({ kind: 'left', column: 'Backlog' });
    said.cardIs({ kind: 'deleted' });
    said.returned();
    said.notTold('because of x', { isBegun: true, isProgressTold: true, isMoveTried: false });
    assert.deepEqual(howLeft(o), [{ kind: 'left', column: 'Backlog' }]);
  });

  test('is read without a last line that has no end yet, and without one that a full disk cut short', () => {
    const o = options();
    beginStopSteps(o);
    appendFileSync(o.paths.stopSteps, '{"kind":"st{"kind":"over"}\n{"kind":"over"}');
    assert.deepEqual(readStopSteps(o.home), [BEGUN]);
  });

  test('that is not there has no records', () => {
    assert.deepEqual(readStopSteps(options().home), []);
  });
});
