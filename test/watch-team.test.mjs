import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { readVersion } from '../lib/version.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { runWatcher } from '../lib/watch.ts';
import { alive } from './helpers/alive.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { bash, BRANCH, cleanReview, CODE, COST, FAILS, GATE, HANG, report, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { fix, RUN_TEST, session } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { ROOT, count, entriesOf, fake, git, landingCard, pluginOf, setup, sleep, story } from './helpers/watch-setup.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const GATE_SCRIPT = 'scripts/changed-files.mjs';
const CHANGED_FILES_GATE = `node ${GATE_SCRIPT}`;
const FAILS_ON_NOTES = `import { execFileSync } from 'node:child_process';
const changed = execFileSync('git', ['diff', '--name-only', 'origin/main...HEAD'], { encoding: 'utf8' }).split('\\n').filter(Boolean);
const notes = changed.filter((file) => !/^(lib|test)\\//.test(file));
if (changed.length === 0 || notes.length > 0) throw new Error('not only code changed: ' + changed);
`;
const FAILS_AT_THE_LAND = `node -e "if (require('fs').existsSync(process.cwd().includes('/land/') ? '${CODE}' : 'none')) throw new Error('red at the land')"`;
const FAILS_ON_MAIN_TOO = `node -e "if (process.cwd().includes('/land/')) throw new Error('red at the land')"`;
const WORKTREE = join('.claude', 'worktrees', 'kan-1-export-csv');
const DOWN = () => { throw new TypeError('ECONNREFUSED'); };
const ARCHITECT_HANGS = teamScript('KAN-1', { work: { 'architect card': [HANG] } });

const watchers = new Set();
afterEach(async () => { for (const watcher of [...watchers]) await watcher.stop().catch(() => {}); });

function watch(t, opts = {}) {
  const controller = new AbortController();
  const ended = runWatcher({ ...t.opts, pollMs: () => 50, ...opts, signal: controller.signal,
    limits: { ...t.opts.limits, backoffMs: 100, backoffMaxMs: 100, ...opts.limits } });
  ended.catch(() => {});
  const watcher = {
    ended,
    async stop() {
      watchers.delete(watcher);
      controller.abort();
      await ended;
    },
  };
  watchers.add(watcher);
  return watcher;
}

const worktreeOf = (t) => join(t.clone(), WORKTREE);
const rolesThatRan = (t) => t.prompts().map((prompt) => /\/handoffs\/([^./]+)\.([^./]+)\.r/.exec(prompt)).map(([, task, role]) => `${role} ${task}`);
const roleStarted = (t, role) => waitFor(() => rolesThatRan(t).includes(role), `${role} to start`);
const inColumn = (t, column, key = 's') => waitFor(() => t.columnNow(key) === column, `${key} in ${column}`);
const now = (t, key = 's') => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(t.comment(key, 'STATUS'))?.[1];
const pullRequests = (t) => t.ghState().prs;
const filesAt = (t, ref) => git(['--git-dir', t.repos['o/app'].remote, 'ls-tree', '-r', '--name-only', ref]).split('\n');

const TEAM = ['architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];

function assertBuiltOnce(t) {
  assert.deepEqual(rolesThatRan(t), TEAM);
  assert.deepEqual(t.needsYou('s'), []);
  for (const title of ['STATUS', 'NOTES', 'REPORTS']) {
    assert.equal(t.comments('s').filter((text) => text.includes(`**${title}**`)).length, 1, title);
  }
  assert.equal(count(t.comment('s', 'REPORTS'), 'exit: code 0'), TEAM.length);
  assert.equal(count(t.comment('s', 'NOTES'), ', to QA:'), 1);
}

test('a Story goes from Ready to In Review, with its pull request ready to merge, though its last role reached the cost limit', async () => {
  const cardCostLimitUsd = TEAM.length * COST;
  const t = await setup({ cards: [story()], watch: JSON.stringify({ cardCostLimitUsd }),
    gates: CHANGED_FILES_GATE, files: { [GATE_SCRIPT]: FAILS_ON_NOTES }, script: teamScript('KAN-1', { gate: CHANGED_FILES_GATE }) });
  watch(t);
  await inColumn(t, 'In Review');
  await waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to say so');
  assertBuiltOnce(t);
  assert.equal(t.cardState('KAN-1').costUsd, cardCostLimitUsd);
  const [pr, ...others] = pullRequests(t);
  assert.deepEqual(others, []);
  assert.equal(pr.draft, false);
  assert.equal(pr.title, 'feat(KAN-1): export csv');
  assert.match(pr.body, /What each task did:\n- The Engineer \(task 1, round 1\): Added the CSV export/);
  assert.match(pr.body, /Temper-Card: KAN-1\nTemper-Sessions: (\S+, ){6}\S+\n$/);
  assert.match(t.comment('s', 'STATUS'), /\*\*Next:\*\* you merge the pull request/);
  assert.match(t.comment('s', 'STATUS'), /\*\*Pull request:\*\* https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.deepEqual(filesAt(t, BRANCH).filter((file) => file.startsWith('.scratch/')), []);
  const history = git(['--git-dir', t.repos['o/app'].remote, 'log', '--name-only', '--format=', BRANCH]);
  for (const role of ['architect', 'tech-lead', 'engineer', 'reviewer', 'tech-writer', 'qa', 'check']) {
    assert.match(history, new RegExp(`^\\.scratch/.*\\.${role}\\.r1\\..*\\.md$`, 'm'));
  }
  const handOvers = git(['--git-dir', t.repos['o/app'].remote, 'log', '--full-history', '--diff-filter=A',
    '--format=%s | %(trailers:key=Temper-Card,separator=%x2C)', BRANCH, '--', '.scratch/*/handoffs/*']).split('\n');
  assert.deepEqual(handOvers, TEAM.map(() => 'docs(KAN-1): hand over | Temper-Card: KAN-1'), "temper's own commit hook had every report");
  assert.equal(t.status().current, null);
});

test('a draft closed while the gates run at the land stays closed: Backlog, and no second pull request', async () => {
  const [running, goOn] = ['gates-run', 'go-on'].map((name) => join(tempDir('temper-gate-'), name));
  const waitsAtTheLand = `import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
if (process.cwd().includes('/land/')) {
  writeFileSync('${running}', '');
  while (!existsSync('${goOn}')) await sleep(20);
}
`;
  const t = await setup({ cards: [story()], gates: CHANGED_FILES_GATE, files: { [GATE_SCRIPT]: waitsAtTheLand },
    script: teamScript('KAN-1', { gate: CHANGED_FILES_GATE }) });
  watch(t);
  try {
    await waitFor(() => existsSync(running), 'the gates at the land');
    t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, state: 'CLOSED' })) });
  } finally {
    writeFileSync(goOn, '');
  }
  await inColumn(t, 'Backlog');
  await waitFor(() => !existsSync(worktreeOf(t)), 'the worktree to go, as GitHub has every commit');
  await sleep(300);
  assert.deepEqual(pullRequests(t).map(({ state }) => state), ['CLOSED']);
  assert.equal(now(t), 'temper has stopped, as its pull request was closed');
  assert.deepEqual(t.labelsNow('s'), ['type:story']);
  assert.deepEqual(t.needsYou('s'), []);
});

test('a merged pull request ends the ticket: Done, and STATUS asks for nothing more', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
  watch(t);
  await inColumn(t, 'In Review');
  t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, state: 'MERGED' })) });
  await inColumn(t, 'Done');
  await waitFor(() => !existsSync(worktreeOf(t)), 'the worktree to go');
  assert.equal(now(t), 'the pull request is merged');
  assert.match(t.comment('s', 'STATUS'), /\*\*Next:\*\* nothing/);
});

test('a Reviewer that dies stops the card: one NEEDS YOU, with the branch and the draft kept', async () => {
  const t = await setup({ cards: [story()], gates: GATE,
    script: teamScript('KAN-1', { work: { 'reviewer 1': [FAILS] } }) });
  watch(t);
  await inColumn(t, 'Blocked');
  await waitFor(() => t.status().current === null, 'the build to be let go');
  await sleep(300);
  assert.equal(t.needsYou('s').length, 1);
  assert.match(t.needsYou('s')[0], /The Reviewer .* stopped before it was done/);
  assert.deepEqual(pullRequests(t).map(({ draft, state }) => ({ draft, state })), [{ draft: true, state: 'OPEN' }]);
  assert.notEqual(t.onRemote(`refs/heads/${BRANCH}`), null);
  assert.ok(existsSync(worktreeOf(t)));
  assert.equal(now(t), 'temper has stopped, and the card waits for you');
  assert.equal(t.columnNow('s'), 'Blocked');
});

test('Kaneo down for a while changes nothing in the end, and commits still reach GitHub meanwhile', async () => {
  let isDown = false;
  const waitForFile = (name) => `until [ -e ${name} ]; do sleep 0.05; done; rm ${name}`;
  const script = teamScript('KAN-1');
  script['KAN-1 engineer 1'].splice(-2, 0,
    { bash: `touch waits; ${waitForFile('commit-now')}; rm waits; git commit -q --allow-empty -m 'feat: work through the outage'` },
    { bash: waitForFile('go-on') });
  const t = await setup({ cards: [story()], gates: GATE, script });
  watch(t, { fetch: (...args) => (isDown ? DOWN() : globalThis.fetch(...args)) });
  const inWorktree = (file) => join(worktreeOf(t), file);
  const newestOnGithub = () => git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%s', BRANCH]);
  await waitFor(() => existsSync(inWorktree('waits')), 'the Engineer to wait');
  isDown = true;
  await waitFor(() => t.events().includes('watch: waiting — Kaneo unreachable'), 'the outage to be noticed');
  writeFileSync(inWorktree('commit-now'), '');
  await waitFor(() => newestOnGithub() === 'feat(KAN-1): work through the outage', 'the commit to reach GitHub');
  writeFileSync(inWorktree('go-on'), '');
  await sleep(500);
  assert.ok(!rolesThatRan(t).includes('reviewer 1'), 'no next role before the ticket has the last one');
  isDown = false;
  await inColumn(t, 'In Review');
  assertBuiltOnce(t);
});

test('a commit made while the watcher waits out a long outage reaches GitHub at the next poll', async () => {
  let isDown = false;
  const commitWhenTold = 'until [ -e commit-now ]; do sleep 0.05; done; rm commit-now; git commit -q --allow-empty -m "feat: one"';
  const t = await setup({ cards: [story()], gates: GATE,
    script: teamScript('KAN-1', { work: { 'architect card': [{ bash: commitWhenTold }, HANG] } }) });
  watch(t, { fetch: (...args) => (isDown ? DOWN() : globalThis.fetch(...args)), limits: { backoffMs: 600_000, backoffMaxMs: 600_000 } });
  await roleStarted(t, 'architect card');
  isDown = true;
  await waitFor(() => t.events().includes('watch: waiting — Kaneo unreachable'), 'the outage to be noticed');
  writeFileSync(join(worktreeOf(t), 'commit-now'), '');
  await waitFor(() => t.onRemote(`refs/heads/${BRANCH}`), 'the commit to reach GitHub');
});

test('a repo without drafts gets each commit as it is made, and its pull request at the end', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
  t.setGh({ draftsUnavailable: true });
  watch(t);
  await waitFor(() => t.onRemote(`refs/heads/${BRANCH}`), 'the first commits');
  assert.deepEqual(pullRequests(t), []);
  assert.ok(!rolesThatRan(t).includes('check card'));
  await inColumn(t, 'In Review');
  assert.deepEqual(pullRequests(t).map(({ draft, state }) => ({ draft, state })), [{ draft: false, state: 'OPEN' }]);
  assertBuiltOnce(t);
});

describe('a watcher told to stop while a role works', () => {
  async function atWork(limits = {}) {
    const t = await setup({ cards: [story()], gates: GATE, script: ARCHITECT_HANGS, limits });
    let isDown = false;
    const watcher = watch(t, { fetch: (...args) => (isDown ? DOWN() : globalThis.fetch(...args)) });
    await roleStarted(t, 'architect card');
    await waitFor(() => t.status().current?.phase === 'the Architect', 'status.json to name the role');
    return { t, watcher, takeKaneoDown: () => { isDown = true; } };
  }

  test('stops the role, saves its history and Blocks the card; started again, it builds nothing', async () => {
    const { t, watcher } = await atWork();
    await watcher.stop();
    assert.equal(alive(t.calls()[0].pid), false);
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.equal(t.needsYou('s').length, 1);
    assert.match(t.needsYou('s')[0], /The watcher was stopped while temper was building this card/);
    assert.match(t.comment('s', 'REPORTS'), /, from the Architect:[^]*stopped by temper/);
    assert.ok(fake.state.uploads.some(({ filename }) => filename.endsWith('.log.md')));
    assert.deepEqual(entriesOf(t, 's').map(({ description }) => description), ['temper: card session — tokens unknown, cost unknown']);
    assert.deepEqual(t.labelsNow('s'), ['type:story']);
    assert.equal(t.status().current, null);
    watch(t);
    await waitFor(() => count(t.events(), 'watch: idle — 1 Blocked') === 1, 'the second watcher to be idle');
    assert.equal(t.calls().length, 1);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('ends when Kaneo is down too, and the next start Blocks the card', async () => {
    const { t, watcher, takeKaneoDown } = await atWork({ stopMs: 1000 });
    takeKaneoDown();
    await watcher.stop();
    assert.equal(alive(t.calls()[0].pid), false);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.match(t.events(), /KAN-1 watch: note — .*the next start Blocks it/);
    watch(t);
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /already In Progress when temper came to it/);
    assert.equal(now(t), 'temper has stopped, and the card waits for you');
    assert.equal(t.calls().length, 1);
  });

  test('a killed build whose draft upkeep keeps failing is Blocked, and never followed as a finished one', async () => {
    const { t, watcher, takeKaneoDown } = await atWork({ stopMs: 1000 });
    git(['-C', worktreeOf(t), '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--allow-empty', '-m', 'one']);
    await waitFor(() => pullRequests(t).length === 1, 'the draft');
    takeKaneoDown();
    await watcher.stop();
    t.setGh({ fail: { 'pr view': 'HTTP 502' } });
    const began = Date.now();
    const minuteEachTick = () => began + (Date.now() - began) * 600;
    watch(t, { now: minuteEachTick });
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /temper could not follow the pull request .*HTTP 502/s);
    assert.match(t.needsYou('s')[0], /finish it yourself from the branch/);
    assert.doesNotMatch(t.needsYou('s')[0], /follows the pull request again/);
    assert.match(t.needsYou('s')[0], /temper's clone may hold newer commits than GitHub/);
    t.setGh({ fail: {} });
    await t.move('s', 'In Progress');
    await waitFor(() => t.needsYou('s').length === 2, 'the half-built card to be Blocked again');
    assert.match(t.needsYou('s')[1], /already In Progress when temper came to it/);
    assert.deepEqual(pullRequests(t).map(({ draft, state }) => [draft, state]), [[true, 'OPEN']]);
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  test('ends within its limit though Kaneo answers nothing any more', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: ARCHITECT_HANGS, limits: { stopMs: 1000 } });
    let isSilent = false;
    const never = (signal) => new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const watcher = watch(t, { fetch: (url, init) => (isSilent ? never(init.signal) : globalThis.fetch(url, init)) });
    await roleStarted(t, 'architect card');
    isSilent = true;
    const began = Date.now();
    await watcher.stop();
    assert.ok(Date.now() - began < 6000, `${Date.now() - began} ms`);
    assert.equal(alive(t.calls()[0].pid), false);
  });
});

test('a claude that is gone stops the watcher, with the role stopped, the ticket true and a pause acknowledged', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: ARCHITECT_HANGS });
  const watcher = watch(t);
  await roleStarted(t, 'architect card');
  const pause = writePause(t.home, 'update');
  rmSync(t.opts.claude);
  await assert.rejects(watcher.ended, { name: 'ClaudeMissing' });
  assert.equal(alive(t.calls()[0].pid), false);
  assert.equal(t.columnNow('s'), 'Blocked');
  assert.match(t.needsYou('s')[0], /claude not found/);
  assert.equal(now(t), 'temper has stopped, and the card waits for you');
  assert.deepEqual(t.status().watcherPaused, { since: pause.since, idle: true });
});

for (const [state, column, why] of [
  ['CLOSED', 'Backlog', 'temper has stopped, as its pull request was closed'],
  ['MERGED', 'Done', 'the pull request is merged'],
]) {
  test(`a draft that is ${state} while a role works: the role is stopped before the card moves and the worktree goes`, async () => {
    const t = await setup({ cards: [story()], gates: GATE });
    const cleaned = join(t.base, 'cleaned');
    const work = { 'architect card': [{ bash: 'git commit -q --allow-empty -m "feat: one"' }, { onTerm: { file: cleaned, ms: 200 } }, HANG] };
    writeFileSync(join(t.base, 'script.json'), JSON.stringify(teamScript('KAN-1', { work })));
    watch(t);
    await waitFor(() => pullRequests(t).length === 1, 'the draft');
    const [{ pid }] = t.calls();
    const early = [];
    const sampler = setInterval(() => {
      if (existsSync(cleaned)) return;
      if (!existsSync(worktreeOf(t))) early.push('the worktree went');
      if (t.columnNow('s') !== 'In Progress') early.push(`moved to ${t.columnNow('s')}`);
    }, 5);
    t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, state })) });
    await inColumn(t, column).finally(() => clearInterval(sampler));
    await waitFor(() => !existsSync(worktreeOf(t)), 'the worktree to go');
    assert.deepEqual(early, []);
    assert.equal(alive(pid), false);
    assert.equal(now(t), why);
    assert.match(t.comment('s', 'REPORTS'), /, from the Architect:[^]*stopped by temper/);
    await waitFor(() => t.status().current === null, 'the build to be let go');
    assert.equal(t.columnNow('s'), column);
    assert.deepEqual(t.needsYou('s'), []);
  });
}

test('a second card waits for the first, and a pause is acknowledged only once no card is held', async () => {
  const t = await setup({ cards: [story({ position: 1 }), story({ key: 'b', position: 2 })], gates: GATE,
    script: { ...teamScript('KAN-1', { work: { 'architect card': [{ sleep: 1500 }, FAILS] } }), ...teamScript('KAN-2') } });
  watch(t);
  await roleStarted(t, 'architect card');
  const pause = writePause(t.home, 'update');
  await waitFor(() => {
    const { watcherPaused } = t.status();
    if (t.columnNow('s') === 'In Progress') assert.equal(watcherPaused, null);
    return watcherPaused;
  }, 'the pause to be acknowledged');
  assert.equal(t.status().watcherPaused.since, pause.since);
  assert.equal(t.columnNow('s'), 'Blocked');
  assert.equal(t.columnNow('b'), 'Ready');
  assert.equal(t.calls().length, 1);
  clearPause(t.home);
  await inColumn(t, 'In Progress', 'b');
});

const SHORT_BUILD = teamScript('KAN-1', { work: { 'architect card': [{ sleep: 1500 }, FAILS] } });
const stoppedByItself = (t) => assert.match(t.needsYou('s')[0], /The Architect .* stopped before it was done/);

for (const [what, text] of [['names a board that is not there', '{"watch": ["Home/NOPE"]}'], ['cannot be read', '{"watch": [']]) {
  test(`a watch.json that ${what} from now on stops the watcher only after the current card`, async () => {
    const t = await setup({ cards: [story({ position: 1 }), story({ key: 'b', position: 2 })], gates: GATE, script: SHORT_BUILD });
    const watcher = watch(t);
    await roleStarted(t, 'architect card');
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), text);
    await assert.rejects(watcher.ended, { name: 'WatchRefused' });
    assert.equal(t.needsYou('s').length, 1);
    stoppedByItself(t);
    assert.equal(t.columnNow('b'), 'Ready');
  });
}

test('a new version on disk restarts the watcher only after the current card', async () => {
  const t = await setup({ cards: [story({ position: 1 }), story({ key: 'b', position: 2 })], gates: GATE, script: SHORT_BUILD });
  const plugin = pluginOf(t, '0.17.0');
  const watcher = watch(t, { pluginDir: plugin.pluginDir });
  await roleStarted(t, 'architect card');
  plugin.set('0.18.0');
  await assert.rejects(watcher.ended, { name: 'VersionChanged', from: '0.17.0', to: '0.18.0' });
  stoppedByItself(t);
  assert.equal(t.columnNow('b'), 'Ready');
  assert.equal(count(t.events(), 'watch: installed version changed from 0.17.0 to 0.18.0, restarting\n'), 1, t.events());
  assert.equal(existsSync(join(t.state, 'watch.pid')), false, 'the next watcher can start');
});

test('a 403 on what the build writes skips its board, and the card goes on once Kaneo allows it', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: SHORT_BUILD });
  watch(t);
  await roleStarted(t, 'architect card');
  await waitFor(() => now(t) === 'the Architect is at work', 'STATUS');
  fake.state.commentRefusal = 403;
  await waitFor(() => /watch: skipped — KAN \(o\/app\): Kaneo refused a request \(403\)/.test(t.events()), 'the board to be skipped');
  assert.doesNotMatch(t.events(), /watch: waiting/);
  fake.state.commentRefusal = null;
  await inColumn(t, 'Blocked');
  stoppedByItself(t);
});

test('a build that has finished holds the watcher until everything it started is gone', async () => {
  const t = await setup({ cards: [story()], gates: GATE, script: ARCHITECT_HANGS });
  let isRunning = true;
  await runCycle(t.opts);
  const { build } = memoOf(t.opts);
  await build.stop({ ...build.claimedOn, cards: [] }, 'over');
  await t.move('s', 'Backlog');
  memoOf(t.opts).build = { ...build, isRunning: () => isRunning, isOver: () => !isRunning };
  writePause(t.home, 'update');
  assert.equal(await runCycle(t.opts), 'working');
  assert.equal(t.status().watcherPaused, null);
  assert.match(t.events(), /KAN-1 watch: note — .*still running/);
  isRunning = false;
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.status().watcherPaused.idle, true);
  assert.equal(t.status().current, null);
});

describe('what is offered to the team', () => {
  test('nothing while the mirror is unusable: the Ready cards stay in Ready', async () => {
    const t = await setup({ cards: [story(), story({ key: 'b' })], gates: GATE });
    writePause(t.home, 'user');
    await runCycle(t.opts);
    clearPause(t.home);
    git(['--git-dir', t.hosts['o/app'].mirror, 'config', 'http.proxy', 'http://elsewhere']);
    for (let i = 0; i < 3; i++) assert.equal(await runCycle(t.opts), 'idle');
    assert.deepEqual([t.columnNow('s'), t.columnNow('b')], ['Ready', 'Ready']);
    assert.match(t.events(), /watch: waiting — KAN \(o\/app\): mirror .* remove the mirror/);
  });

  test('no Epic or Initiative that is only rolled up; a card inside one is Blocked, and they are paused and moved as before', async () => {
    const t = await setup({ gates: GATE, cards: [
      { key: 'init', type: 'initiative', column: 'In Progress' },
      { key: 'epic', type: 'epic', column: 'Ready', parent: 'init' },
      story({ parent: 'epic' }),
    ] });
    for (let i = 0; i < 4; i++) await runCycle(t.opts);
    assert.match(t.needsYou('s')[0], /part of an Epic or an Initiative, .* until TEMPER-110 is done/);
    assert.deepEqual([...t.needsYou('epic'), ...t.needsYou('init')], []);
    assert.equal(t.columnNow('epic'), 'In Progress');
    assert.equal(t.columnNow('init'), 'Blocked');
    assert.ok(t.comments('init').some((text) => text.includes('Paused: #3 is Blocked')));
    assert.equal(t.calls().length, 0);
  });

  test('no card that waits to land', async () => {
    const land = async () => ({ ok: false, skip: true, reason: 'GitHub is down' });
    const t = await setup({ cards: [landingCard], gates: GATE, land });
    assert.equal(await runCycle(t.opts), 'idle');
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.deepEqual(t.needsYou('s'), []);
  });
});

test('a card of an Initiative that waits to land goes to its project branch, which is made when it is missing', async () => {
  const targets = [];
  const t = await setup({ gates: GATE, cards: [
    { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' }, { ...landingCard, parent: 'init' },
  ], land: async ({ target }) => { targets.push(target); return { ok: false, skip: true, reason: 'not now' }; } });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(targets, ['project/KAN-1-ship-it']);
  assert.equal(t.onRemote('refs/heads/project/KAN-1-ship-it'), t.onRemote('refs/heads/main'));
});

test('an Initiative labelled wrapped gets one project pull request, with no session', async () => {
  const t = await setup({ gates: GATE, cards: [
    { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['wrapped'],
      description: '## Wrap-up\n\nShipped it all.' },
    { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
  ] });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ sessions: ['s1'] }));
  await runCycle(t.opts);
  await runCycle(t.opts);
  assert.deepEqual(t.ghState().prs.map(({ head, base, title }) => [head, base, title]),
    [['project/kan-1-ship-it', 'main', 'feat(KAN-1): ship it']]);
  assert.equal(t.ghState().prs[0].body, 'Shipped it all.\n\nTemper-Card: KAN-1\nTemper-Sessions: s1\n');
  assert.ok(t.comments('init').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('init').join('\n'));
  assert.match((await t.card('init')).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.deepEqual(t.calls(), []);
});

test('landing leaves a card alone while its build is held', async () => {
  const landed = [];
  const t = await setup({ cards: [story()], gates: GATE, script: ARCHITECT_HANGS,
    land: async ({ card }) => { landed.push(card.ticket); return { ok: true }; } });
  watch(t);
  await roleStarted(t, 'architect card');
  fake.state.taskLabels.push({ id: 'by-hand', name: 'ready-to-land', color: '#888888', taskId: t.tasks.s.id });
  await sleep(500);
  assert.deepEqual(landed, []);
  assert.equal(alive(t.calls()[0].pid), true);
});

test('a role works on while its board sits the cycles out, and its card goes on', async () => {
  const work = { 'architect card': [{ sleep: 1500 }, FAILS] };
  const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work }) });
  watch(t);
  await roleStarted(t, 'architect card');
  writeFileSync(join(t.clone(), 'left-by-a-role.txt'), 'x');
  await waitFor(() => /watch: waiting — KAN .*uncommitted changes/.test(t.events()), 'the board to be skipped');
  await inColumn(t, 'Blocked');
  assert.match(t.needsYou('s')[0], /The Architect .* stopped before it was done/);
});

describe('STATUS after the team is done', () => {
  // Paused once its last role is at work, the watcher still lands and follows the card, and claims nothing.
  test('a gate that fails at the land sends the card back to the team, and the pull request stays a draft', async () => {
    const t = await setup({ cards: [story()], gates: FAILS_AT_THE_LAND, script: teamScript('KAN-1', { gate: FAILS_AT_THE_LAND }) });
    watch(t);
    await roleStarted(t, 'check card');
    writePause(t.home, 'update');
    await waitFor(() => t.events().includes('KAN-1 watch: back to the team — the gates failed'), 'the card to go back');
    const landings = () => entriesOf(t, 's', 'temper: land').map(({ description }) => description);
    assert.equal(now(t), 'the gates failed, and temper will fix it');
    await sleep(300);
    assert.equal(landings().length, 1, 'its gates ran once');
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.deepEqual(t.labelsNow('s'), ['type:story']);
    assert.deepEqual(t.needsYou('s'), []);
    assert.equal(pullRequests(t)[0].draft, true);
  });

  test('a gate that fails at the land and on main too Blocks the card, with no Engineer and no Tech lead', async () => {
    const t = await setup({ cards: [story()], gates: FAILS_ON_MAIN_TOO, script: teamScript('KAN-1', { gate: FAILS_ON_MAIN_TOO }) });
    watch(t);
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /this gate fails on main too, so temper starts no fix: .*red at the land/);
    assert.equal(now(t), 'temper has stopped, and the card waits for you');
    await sleep(300);
    assert.deepEqual(rolesThatRan(t), TEAM);
    assert.equal(pullRequests(t)[0].draft, true);
    assert.deepEqual(t.labelsNow('s'), ['type:story']);
  });

  test('red CI on a pull request that waits for the user sends its card back to the team', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
    watch(t);
    await waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to say so');
    writePause(t.home, 'update');
    await waitFor(() => t.status().watcherPaused !== null, 'the pause');
    t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, checks: ['fail'] })) });
    await inColumn(t, 'In Progress');
    assert.equal(now(t), 'CI failed on the pull request, and temper will fix it');
    await sleep(300);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('says that temper waits for GitHub while the pull request cannot be marked ready, and is right later', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
    t.setGh({ fail: { 'pr ready': 'HTTP 502: Bad Gateway' } });
    watch(t);
    await waitFor(() => /^temper waits for GitHub, and tries again at every poll: HTTP 502/.test(now(t)), 'STATUS to say what it waits for');
    assert.equal(t.columnNow('s'), 'In Progress');
    t.setGh({ fail: {} });
    await inColumn(t, 'In Review');
    await waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to be right');
  });

  test('a finished card waits out a long outage of GitHub, and lands once it is over', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
    t.setGh({ fail: { 'pr ready': 'HTTP 502' } });
    let ahead = 0;
    watch(t, { now: () => Date.now() + ahead });
    await waitFor(() => /^temper waits for GitHub/.test(now(t)), 'landing to wait');
    const failures = () => count(t.events(), 'upkeep of https://github.com/o/app/pull/1 failed: HTTP 502');
    t.setGh({ fail: { 'pr ready': 'HTTP 502', 'pr view': 'HTTP 502' } });
    await waitFor(() => failures() > 0, 'upkeep to fail');
    ahead = 20 * 60_000;
    const before = failures();
    await waitFor(() => failures() >= before + 6, 'upkeep to go on failing');
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.ok(t.labelsNow('s').includes('ready-to-land'));
    assert.deepEqual(t.needsYou('s'), []);
    t.setGh({ fail: {} });
    await inColumn(t, 'In Review');
  });

  test('red CI after a restart Blocks the card; moved out of Blocked, its pull request is followed again', async () => {
    const t = await setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1') });
    const checks = (outcome) => t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, checks: [outcome] })) });
    const watcher = watch(t);
    await waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to say so');
    await watcher.stop();
    checks('fail');
    watch(t);
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /CI failed on the pull request https:\/\/github\.com\/o\/app\/pull\/1/);
    assert.equal(now(t), 'temper has stopped, and the card waits for you');
    assert.deepEqual(rolesThatRan(t), TEAM);
    checks('pending');
    await t.move('s', 'In Progress');
    await waitFor(() => now(t) === 'the pull request is ready, and temper waits for its checks', 'STATUS to follow');
    checks('pass');
    await inColumn(t, 'In Review');
    assert.equal(t.needsYou('s').length, 1);
    assert.equal(t.calls().length, TEAM.length);
  });
});

describe('a finished pull request that breaks', () => {
  const FIX = ['engineer card', 'reviewer card', 'qa card', 'check card'];
  const secondCheck = (ranGate) => report(1,
    ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 44 pass', `- ${ranGate} — it runs`]);
  const scriptWith = (engineer, itsGate = GATE) => {
    const script = teamScript('KAN-1', { gate: itsGate, work: { 'engineer card': engineer, 'reviewer card': session(...cleanReview) } });
    return { ...script, 'KAN-1 check card': [script['KAN-1 check card'], session(bash(itsGate), secondCheck(itsGate))] };
  };
  const setPullRequest = (t, changes) => t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, ...changes })) });
  const readyToMerge = (t) => waitFor(() => now(t) === 'the pull request is ready to merge', 'STATUS to say so');

  async function finishedCard(engineer, { itsGate = GATE } = {}) {
    const t = await setup({ cards: [story()], gates: itsGate, script: scriptWith(engineer, itsGate) });
    const watcher = watch(t);
    await readyToMerge(t);
    return { t, watcher };
  }

  // Sent to its fix, which waits for the end of the pause.
  async function sentToFix(engineer) {
    const { t, watcher } = await finishedCard(engineer);
    writePause(t.home, 'update');
    await waitFor(() => t.status().watcherPaused !== null, 'the pause');
    setPullRequest(t, { checks: ['fail'] });
    await waitFor(() => t.events().includes('KAN-1 watch: back to the team'), 'the card to go back');
    return { t, watcher };
  }

  test('with red CI is a draft while the team fixes it, and is ready again after that', async () => {
    const letItFix = join(tempDir('temper-gate-'), 'fix-now');
    const waits = { sh: `while [ ! -e '${letItFix}' ]; do sleep 0.01; done` };
    const { t } = await finishedCard([waits, ...fix(2)]);
    setPullRequest(t, { checks: ['fail'] });
    await roleStarted(t, 'engineer card');
    assert.equal(pullRequests(t)[0].draft, true);
    assert.equal(t.columnNow('s'), 'In Progress');
    assert.equal(t.assignee('s'), 'u_bot');
    setPullRequest(t, { checks: ['pass'] });
    writeFileSync(letItFix, '');
    await inColumn(t, 'In Review');
    await readyToMerge(t);
    assert.deepEqual(rolesThatRan(t), [...TEAM, ...FIX]);
    assert.deepEqual(pullRequests(t).map(({ draft, state }) => ({ draft, state })), [{ draft: false, state: 'OPEN' }]);
    assert.deepEqual(t.needsYou('s'), []);
    assert.deepEqual(filesAt(t, BRANCH).filter((file) => file.startsWith('.scratch/')), []);
  });

  test('and lands with a gate that fails on main too is Blocked, with no second fix', async () => {
    const broken = join(tempDir('temper-gate-'), 'broken');
    const { t } = await finishedCard(fix(2), {
      itsGate: `node -e "if (process.cwd().includes('/land/') && require('fs').existsSync('${broken}')) throw new Error('red at the land')"`,
    });
    setPullRequest(t, { checks: ['fail'] });
    await roleStarted(t, 'engineer card');
    writeFileSync(broken, '');
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /this gate fails on main too/);
    await sleep(300);
    assert.deepEqual(rolesThatRan(t), [...TEAM, ...FIX]);
    assert.equal(t.columnNow('s'), 'Blocked');
  });

  test('with red CI that is red on main too is Blocked, and goes on once main is right', async () => {
    const { t } = await finishedCard([HANG]);
    const { remote, seed } = t.repos['o/app'];
    const main = git(['--git-dir', remote, 'rev-parse', 'main']);
    t.setGh({ commits: { [main]: { checks: ['fail'] } } });
    setPullRequest(t, { checks: ['fail'] });
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /The check CI 1 failed on the pull request .*, and it fails on main too/);
    const fixedMain = commitFiles(seed, { 'fixed.txt': 'right\n' });
    git(['-C', seed, 'push', '-q', 'origin', 'main']);
    setPullRequest(t, { checks: ['pass'] });
    await t.move('s', 'In Progress');
    await inColumn(t, 'In Review');
    await readyToMerge(t);
    assert.ok(git(['--git-dir', remote, 'log', '--format=%H', BRANCH]).split('\n').includes(fixedMain), 'the newest main');
    assert.deepEqual(rolesThatRan(t), TEAM);
  });

  test('by a conflict with main keeps the commit that the user pushed', async () => {
    const solve = session(
      { sh: `! git merge -q origin/main && git checkout -q --ours ${CODE}` }, bash(`git add ${CODE} && git commit -qm 'fix: merge main'`),
      bash(RUN_TEST), report(3),
    );
    const { t } = await finishedCard(solve);
    const { remote, seed } = t.repos['o/app'];
    const theirs = join(t.base, 'the-users-clone');
    git(['clone', '-q', '-b', BRANCH, remote, theirs]);
    const usersCommit = commitFiles(theirs, { 'lib/user.ts': 'export const theirs = 1;\n' });
    git(['-C', theirs, 'push', '-q']);
    const newestMain = commitFiles(seed, { [CODE]: 'something else\n' });
    git(['-C', seed, 'push', '-q', 'origin', 'main']);
    await waitFor(() => rolesThatRan(t).length === TEAM.length + FIX.length, 'the fix to be checked');
    await inColumn(t, 'In Review');
    assert.deepEqual(rolesThatRan(t), [...TEAM, ...FIX]);
    const history = git(['--git-dir', remote, 'log', '--format=%H', BRANCH]).split('\n');
    assert.ok(history.includes(usersCommit), "the user's commit");
    assert.ok(history.includes(newestMain), 'the newest main');
  });

  test('waits while another card is built, and goes before the next one in Ready', async () => {
    const t = await setup({ cards: [story(), story({ key: 'b' }), story({ key: 'c' })], gates: GATE });
    const { closed, open } = gate(t);
    const script = { ...scriptWith([HANG]), 'KAN-2 architect card': [closed, FAILS] };
    writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(script));
    watch(t);
    await readyToMerge(t);
    const tickets = () => t.calls().map(({ env }) => env.TEMPER_CARD);
    await waitFor(() => tickets().includes('KAN-2'), 'the second card to be built');
    setPullRequest(t, { checks: ['fail'] });
    await inColumn(t, 'In Progress');
    await sleep(300);
    assert.equal(tickets().at(-1), 'KAN-2');
    open();
    await roleStarted(t, 'engineer card');
    assert.equal(tickets().includes('KAN-3'), false);
    assert.equal(t.columnNow('c'), 'Ready');
  });

  for (const [state, column] of [['MERGED', 'Done'], ['CLOSED', 'Backlog']]) {
    test(`and is ${state} while the Engineer works: the role stops, with its history on the card`, async () => {
      const { t } = await finishedCard([HANG]);
      setPullRequest(t, { checks: ['fail'] });
      await roleStarted(t, 'engineer card');
      await waitFor(() => /^the Engineer is at work$/.test(now(t)), 'STATUS to name the Engineer');
      setPullRequest(t, { state });
      await inColumn(t, column);
      await waitFor(() => t.status().current === null, 'the build to be let go');
      assert.equal(alive(t.calls().at(-1).pid), false);
      assert.match(t.comment('s', 'REPORTS'), /, from the Engineer[^]*exit: .*stopped by temper/);
      assert.equal(count(t.comment('s', 'REPORTS'), 'exit: '), TEAM.length + 1);
      assert.deepEqual(t.needsYou('s'), []);
    });
  }

  test('is not fixed when the user moves its card to Backlog first', async () => {
    const { t } = await sentToFix([HANG]);
    await t.move('s', 'Backlog');
    clearPause(t.home);
    await waitFor(() => t.status().watcherPaused === null, 'the end of the pause');
    await sleep(300);
    assert.equal(t.columnNow('s'), 'Backlog');
    assert.deepEqual(rolesThatRan(t), TEAM);
    assert.equal(pullRequests(t)[0].draft, false);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('is Blocked by a temper that restarted after it was sent to its fix', async () => {
    const { t, watcher } = await sentToFix([HANG]);
    await watcher.stop();
    clearPause(t.home);
    watch(t);
    await inColumn(t, 'Blocked');
    await waitFor(() => t.needsYou('s').length === 1, 'NEEDS YOU');
    assert.match(t.needsYou('s')[0], /already In Progress when temper came to it.*until TEMPER-126 is done/);
    assert.deepEqual(rolesThatRan(t), TEAM);
  });
});
