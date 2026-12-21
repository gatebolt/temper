import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { freshCounters } from '../lib/team/counters-store.ts';
import { decide } from '../lib/team/decide.ts';
import { gatherFacts } from '../lib/team/facts.ts';
import { runCycle, runWatcher } from '../lib/watch.ts';
import { afterLand, landedEvents } from '../lib/watch/after-land.ts';
import { upkeepAll } from '../lib/watch/landing.ts';
import { DEFAULT_TEAM_SETTINGS } from '../lib/watch/settings.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { BOT_RIGHTS } from '../lib/rights.ts';
import { ID, blockedNote, count, fake, git, result, roles, settle, setup, sleep, team } from './helpers/watch-setup.mjs';

const FULL = [
  '/temper:role-tech-lead KAN-1 task=card round=1',
  '/temper:role-engineer KAN-1 task=1 round=1',
  '/temper:role-reviewer KAN-1 task=1 round=1',
  '/temper:role-qa KAN-1 task=card round=1',
  '/temper:role-check KAN-1 task=card round=1',
];

test('claim to PR: tech lead, one task engineer and reviewer, QA, check, then landed as a PR', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }], script: team() });
  await settle(t.opts);
  assert.deepEqual(roles(t), FULL);
  assert.match(t.prompts()[0], /^\/temper:role-tech-lead KAN-1 task=card round=1 session=\S+ base=main$/);
  assert.equal(t.ghState().prs.length, 1);
  assert.match(t.ghState().prs[0].body, /^- Review of task 1, round 1: clean\n {2}- none\n- Check, round 1: clean\n {2}- none/);
  assert.equal(await t.column('s'), 'In Progress');
  const comments = t.comments('s');
  assert.ok(comments.some((c) => /^🔧 temper: \*\*tech-lead\*\* · strong \(opus\) · /.test(c)), comments.join('\n'));
  assert.ok(comments.some((c) => /^🔧 temper: \*\*check\*\* · /.test(c)), comments.join('\n'));
});

test("an engineer's comment records the lines its commit changed", async () => {
  const engineer = [{ sh: 'printf "a\\nb\\nc\\n" > three.txt' }, { commit: 'feat: three lines' },
    { handoff: { fields: { commit: '{HEAD}', tests: ['it passes'] } } }, result()];
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }], script: team({ engineer }) });
  await settle(t.opts);
  const comment = t.comments('s').find((c) => /\*\*engineer\*\*/.test(c)) ?? '';
  assert.match(comment, /^Lines changed: \+4 −0 in 2 files$/m, comment);
});

test('a dead session is retried once with its work saved as WIP', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:engineer@1': [{ sh: 'echo half > half.txt' }, { exit: 3 }] }) });
  await settle(t.opts);
  assert.deepEqual(roles(t), [FULL[0], FULL[1], ...FULL.slice(1)]);
  const log = git(['-C', t.clone(), 'log', '--format=%s', 'feat/KAN-1-thing']);
  assert.match(log, /^chore\(KAN-1\): wip before retry$/m);
  assert.equal(git(['-C', t.clone(), 'show', 'feat/KAN-1-thing:half.txt']), 'half');
  assert.equal(t.ghState().prs.length, 1);
});

// An Investigator's report on the engineer's trouble: a product failure on this card.
const REPORT = { fields: { path: 'B', affects: 'this card', cause: 'the build broke', evidence: ['the log'] } };
const INVESTIGATOR = '/temper:role-investigator KAN-1 task=1 round=1';

test('an Investigator running alone keeps its card: nothing reruns beside it, and its report routes the trouble',
  async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
      script: team({ 'KAN-1:engineer@1': [result()], investigator: [{ sleep: 1500 }, { handoff: REPORT }, result()] }) });
    await settle(t.opts);
    assert.deepEqual(roles(t).slice(0, 4), [FULL[0], FULL[1], INVESTIGATOR, FULL[1]]);
    assert.match(t.calls()[3].note ?? '', /the build broke/, 'the fix round carries the report');
    assert.deepEqual(roles(t).slice(4), FULL.slice(2));
    assert.equal(t.ghState().prs.length, 1);
  });

test('a card moved to Backlog while its session runs is parked: the session stops and nothing more starts',
  async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
      script: team({ 'KAN-1:engineer@1': [{ sleep: 20_000 }, ...team().engineer] }) });
    await waitFor(async () => (await runCycle(t.opts)) && t.calls().length === 2, 'the engineer running');
    await t.move('s', 'Backlog');
    await settle(t.opts);
    assert.deepEqual(roles(t), FULL.slice(0, 2));
    assert.equal(await t.column('s'), 'Backlog');
    assert.equal(t.ghState().prs.length, 0);
    assert.ok(t.comments('s').some((c) => /^🔧 temper: \*\*engineer\*\* · /.test(c)), t.comments('s').join('\n'));
  });

test('a watcher restarted mid-session saves the WIP, counts the retry and tells the rerun', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:engineer@1': [{ sh: 'echo half > half.txt' }, { sleep: 20_000 }] }) });
  await waitFor(async () => (await runCycle(t.opts)) && t.calls().length === 2, 'the engineer running');
  await waitFor(() => existsSync(join(t.clone(), '.claude', 'worktrees', 'KAN-1-thing', 'half.txt')), 'its half work');
  // The watcher dies without a word, and its session with it; a new watcher starts.
  process.kill(t.calls()[1].pid, 'SIGKILL');
  const opts = { ...t.opts };
  await settle(opts);
  assert.deepEqual(roles(t), [FULL[0], FULL[1], ...FULL.slice(1)]);
  assert.match(t.calls()[2].note ?? '', /interrupted by a restart/);
  const log = git(['-C', t.clone(), 'log', '--format=%s', 'feat/KAN-1-thing']);
  assert.match(log, /^chore\(KAN-1\): wip before retry$/m);
  assert.equal(git(['-C', t.clone(), 'show', 'feat/KAN-1-thing:half.txt']), 'half');
  assert.equal(t.ghState().prs.length, 1);
});

test('an interrupted session whose handling fails stays in flow.json until a later cycle handles it', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:engineer@1': [{ sh: 'echo half > half.txt' }, { sleep: 20_000 }] }) });
  await waitFor(async () => (await runCycle(t.opts)) && t.calls().length === 2, 'the engineer running');
  await waitFor(() => existsSync(join(t.clone(), '.claude', 'worktrees', 'KAN-1-thing', 'half.txt')), 'its half work');
  process.kill(t.calls()[1].pid, 'SIGKILL');
  // git refuses the wip commit while the lock is there, so the new watcher's first try at the record fails.
  const lock = join(t.clone(), '.git', 'worktrees', 'KAN-1-thing', 'index.lock');
  writeFileSync(lock, '');
  const opts = { ...t.opts };
  await runCycle(opts);
  assert.deepEqual(pending(t).running.map((r) => r.role), ['engineer']);
  assert.equal(t.calls().length, 2, 'nothing reran without its wip commit');
  rmSync(lock);
  await settle(opts);
  assert.match(t.calls()[2].note ?? '', /interrupted by a restart/);
  assert.match(git(['-C', t.clone(), 'log', '--format=%s', 'feat/KAN-1-thing']), /^chore\(KAN-1\): wip before retry$/m);
});

test('a session the watcher stopped at shutdown resumes without counting a retry', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:engineer@1': [{ sh: 'echo half > half.txt' }, { sleep: 20_000 }],
      'KAN-1:engineer@2': [{ sleep: 20_000 }] }) });
  const stop = new AbortController();
  const first = runWatcher({ ...t.opts, signal: stop.signal });
  await waitFor(() => t.calls().length === 2, 'the engineer running');
  await waitFor(() => existsSync(join(t.clone(), '.claude', 'worktrees', 'KAN-1-thing', 'half.txt')), 'its half work');
  stop.abort();
  await first;
  assert.deepEqual(pending(t).running.map((r) => [r.role, r.stopped]), [['engineer', true]]);
  const again = new AbortController();
  const second = runWatcher({ ...t.opts, signal: again.signal });
  try {
    await waitFor(() => t.calls().length === 3, 'the engineer again');
    assert.match(t.calls()[2].note ?? '', /interrupted by a restart/);
    const board = JSON.parse(readFileSync(join(t.state, 'boards', `${t.tasks.s.projectId}.json`), 'utf8'));
    assert.equal(board.counters['KAN-1'].retries, 0);
    assert.match(git(['-C', t.clone(), 'log', '--format=%s', 'feat/KAN-1-thing']), /^chore\(KAN-1\): wip before retry$/m);
  } finally {
    again.abort();
    await second;
  }
});

test('never waits: while a role session sleeps, the board is polled and status.json lastPollAt advances', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'tech-lead': [{ sleep: 30_000 }] }) });
  const status = () => (existsSync(join(t.state, 'status.json')) ? t.status() : {});
  const controller = new AbortController();
  const running = runWatcher({ ...t.opts, signal: controller.signal });
  try {
    await waitFor(() => status().session?.role === 'tech-lead', 'the tech lead running');
    await waitFor(() => t.calls().length === 1, 'the tech lead call recorded');
    const first = status().lastPollAt;
    await waitFor(() => status().lastPollAt !== first, 'another poll');
    assert.equal(status().session?.role, 'tech-lead');
    assert.equal(status().session?.ticket, 'KAN-1');
    assert.equal(t.calls().length, 1);
  } finally {
    controller.abort();
    await running;
  }
  assert.equal(t.status().session, null);
});

test('Blocked, then the user Answer:, then the card continues with the top role', async () => {
  const asks = [{ handoff: { fields: { points: 2, plan: 'plan.md', question: ['Which colour?'] } } }, { result: {} }];
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:tech-lead@1': asks }) });
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'Which colour?'), t.comments('s').join('\n'));
  await sleep(5);
  await t.client.request('POST', `/comment/${t.tasks.s.id}`, { content: 'Answer: blue' });
  await settle(t.opts);
  assert.deepEqual(roles(t), [FULL[0], ...FULL]);
  assert.match(t.prompts()[1], / note=\S+$/);
  assert.equal(t.ghState().prs.length, 1);
});

test('a usage-limit exit pauses the watcher and posts one line', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'tech-lead': [{ stderr: 'Claude AI usage limit reached|1893456000' }, { exit: 1 }] }) });
  await settle(t.opts);
  await settle(t.opts);
  assert.equal(count(t.events(), 'watch: paused until'), 1, t.events());
  assert.match(t.events(), /^KAN-1 watch: paused until 2030-01-01T00:00:00\.000Z$/m);
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('s'), 'In Progress');
});

test('a usage limit hit again at its recheck says nothing new: one line, one note and one comment per pause', async () => {
  const limit = [{ stderr: 'Claude AI usage limit reached. Your limit resets Jan 5 at 3pm' }, { exit: 1 }];
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:tech-lead@1': limit, 'KAN-1:tech-lead@2': limit }) });
  await settle(t.opts);
  for (const minutes of [31, 62]) {
    writeFileSync(t.clockFile, String(minutes * 60_000));
    await settle(t.opts);
  }
  assert.equal(roles(t).filter((r) => r === FULL[0]).length, 3, 'rechecked every 30 minutes, then on');
  assert.equal(count(t.events(), 'watch: paused until'), 1, t.events());
  assert.equal(count(t.events(), "can't be read"), 1, t.events());
  assert.equal(count(t.events(), 'watch: pause ended'), 1, t.events());
  assert.equal(t.comments('s').filter((c) => c.includes('the usage limit was reached')).length, 1);
  assert.equal(t.ghState().prs.length, 1);
});

test('a usage-limit pause ends once: said once, then the card goes on', async () => {
  const reset = Math.ceil(Date.now() / 1000) + 2;
  const limit = [{ stderr: `Claude AI usage limit reached|${reset}` }, { exit: 1 }];
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Thing' }],
    script: team({ 'KAN-1:tech-lead@1': limit }) });
  // Cycles go on through the pause and past its end; how many fall within it depends on the machine's speed.
  await waitFor(async () => (await runCycle(t.opts)) && t.calls().length >= 2, 'the tech lead again', { everyMs: 50 });
  await settle(t.opts);
  for (let i = 0; i < 5; i++) await runCycle(t.opts);
  assert.match(t.events(), /^KAN-1 watch: paused until /m);
  assert.equal(roles(t).filter((r) => r === FULL[0]).length, 2, 'the tech lead once more after the pause, then on');
  assert.equal(count(t.events(), 'watch: pause ended — the usage limit has reset'), 1,
    t.events().split('\n').filter((l) => /pause|tech-lead|land:/.test(l)).join('\n'));
  assert.equal(t.ghState().prs.length, 1);
});

// The landing's own steps, driven directly against the fixture's GitHub, clone and board.
const landingParts = (t, cards = []) => ({
  o: { paths: statePaths(t.home), post: (l) => t.posted.push(l), noteOnce: (l) => t.posted.push(l), now: Date.now },
  m: { landings: [] },
  ctx: { projectId: Object.values(t.tasks)[0].projectId, clone: t.clone(), host: t.hosts['o/app'], main: 'main', board: t.kan.board,
    cards },
});

// What waits in the state folder for the Flow lead: landings and starts left waiting.
const pendingFile = (t) => join(t.state, 'flow.json');
const pending = (t) => (existsSync(pendingFile(t)) ? JSON.parse(readFileSync(pendingFile(t), 'utf8'))
  : { landings: [], queued: [] });

const PROJECT = [
  { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
  { key: 'epic', type: 'epic', column: 'Testing', parent: 'init' },
  { key: 'a', type: 'story', column: 'Done', parent: 'epic' },
  { key: 'b', type: 'story', column: 'Done', parent: 'epic' },
  { key: 'later', type: 'epic', column: 'Backlog', parent: 'init' },
  { key: 'c', type: 'story', column: 'Backlog', parent: 'later' },
];

// A project branch on GitHub, and main moved on since it was made with a commit touching `file`.
function mainMovesOn(t, branch, file = 'new.txt') {
  const { seed } = t.repos['o/app'];
  git(['-C', seed, 'push', '-q', 'origin', `main:refs/heads/${branch}`]);
  writeFileSync(join(seed, file), 'from main\n');
  git([...ID, '-C', seed, 'add', '-A']);
  git([...ID, '-C', seed, 'commit', '-q', '-m', 'main moves on']);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
}

test('main is merged into the project branch after a story lands', async () => {
  const t = await setup({ cards: PROJECT });
  await runCycle(t.opts);
  t.posted = [];
  const branch = 'project/KAN-1-ship-it';
  mainMovesOn(t, branch);
  const { o, m, ctx } = landingParts(t);
  const story = await t.card('a');
  await afterLand(o, m, ctx, story, branch, { ok: true, merged: 'abc' });
  const main = t.onRemote('refs/heads/main');
  git(['--git-dir', t.repos['o/app'].remote, 'merge-base', '--is-ancestor', main, `refs/heads/${branch}`]);
  assert.ok(t.posted.includes(`KAN-3 land: main — merged main into ${branch}`), t.posted.join('\n'));
  assert.deepEqual(pending(t).landings.map((l) => l.event.kind), ['landed']);
});

test('a main-merge conflict after a landing is a main-conflict on the Initiative, naming the files', async () => {
  const t = await setup({ cards: PROJECT });
  await runCycle(t.opts);
  t.posted = [];
  const branch = 'project/KAN-1-ship-it';
  const { remote } = t.repos['o/app'];
  mainMovesOn(t, branch, 'README.md');
  // The project branch changed the same line of README.md.
  const side = join(t.base, 'side');
  git(['clone', '-q', '-b', branch, remote, side]);
  writeFileSync(join(side, 'README.md'), 'from the project\n');
  git([...ID, '-C', side, 'commit', '-q', '-am', 'project change']);
  git(['-C', side, 'push', '-q', 'origin', branch]);
  const before = t.onRemote(`refs/heads/${branch}`);
  const { o, m, ctx } = landingParts(t);
  await afterLand(o, m, ctx, await t.card('a'), branch, { ok: true, merged: 'abc' });
  assert.equal(t.onRemote(`refs/heads/${branch}`), before, 'the project branch is left as it was');
  assert.deepEqual(pending(t).landings.filter((l) => l.event.kind !== 'landed'),
    [{ projectId: ctx.projectId, cardId: t.tasks.init.id, event: { kind: 'main-conflict', files: ['README.md'] } }]);
});

test('a red project PR is a project-ci-red on its Initiative, with the failed log', async () => {
  const t = await setup({ cards: PROJECT });
  await runCycle(t.opts);
  t.posted = [];
  const cards = await t.kan.board.listCards();
  const { o, m, ctx } = landingParts(t, cards);
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.init.id, projectId: ctx.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'project/KAN-1-ship-it', kind: 'project',
    ciTries: 0, phase: 'ci' }]));
  o.upkeep = async () => 'fix';
  o.limits = { fixRounds: 3 };
  o.secrets = () => [];
  ctx.host = { ...ctx.host, failedLog: () => 'FAIL test/a.test.ts' };
  await upkeepAll(o, m, [ctx]);
  assert.deepEqual(pending(t).landings, [{ projectId: ctx.projectId, cardId: t.tasks.init.id,
    event: { kind: 'project-ci-red', log: 'FAIL test/a.test.ts' } }]);
});

test("a red CI on a single card's PR is a ci-red on that card, with the failed log", async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review', title: 'Thing' }] });
  await runCycle(t.opts);
  const cards = await t.kan.board.listCards();
  const { o, m, ctx } = landingParts(t, cards);
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.s.id, projectId: ctx.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/KAN-1-thing', kind: 'ticket',
    ciTries: 0, phase: 'ci' }]));
  o.upkeep = async () => 'fix';
  o.limits = { fixRounds: 3 };
  o.secrets = () => [];
  ctx.host = { ...ctx.host, failedLog: () => 'FAIL test/a.test.ts' };
  await upkeepAll(o, m, [ctx]);
  assert.deepEqual(pending(t).landings, [{ projectId: ctx.projectId, cardId: t.tasks.s.id,
    event: { kind: 'ci-red', log: 'FAIL test/a.test.ts' } }]);
});

test("a single card's PR that conflicts with main is a landing-conflict on that card", async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review', title: 'Thing' }] });
  await runCycle(t.opts);
  const cards = await t.kan.board.listCards();
  const { o, m, ctx } = landingParts(t, cards);
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.s.id, projectId: ctx.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/KAN-1-thing', kind: 'ticket',
    ciTries: 0, phase: 'ci' }]));
  o.upkeep = async () => 'conflict';
  o.limits = { fixRounds: 3 };
  await upkeepAll(o, m, [ctx]);
  assert.deepEqual(pending(t).landings, [{ projectId: ctx.projectId, cardId: t.tasks.s.id,
    event: { kind: 'landing-conflict' } }]);
});

test("an epic's last landing starts QA L2 on the project branch", async () => {
  const t = await setup({ cards: PROJECT });
  await runCycle(t.opts);
  t.posted = [];
  const cards = await t.kan.board.listCards();
  const landings = landedEvents(cards, cards.find((c) => c.id === t.tasks.a.id));
  assert.deepEqual(landings, [{ cardId: t.tasks.epic.id, event: { kind: 'landed', epicDone: true, initiativeDone: false } }]);
  const epic = cards.find((c) => c.id === t.tasks.epic.id);
  const { o, ctx } = landingParts(t, cards);
  const facts = await gatherFacts(o, ctx, epic, { cardCostLimitUsd: null });
  assert.equal(facts.base, 'project/KAN-1-ship-it');
  const d = decide(facts, freshCounters(), landings[0].event, DEFAULT_TEAM_SETTINGS);
  const start = d.actions.find((a) => a.kind === 'start');
  assert.deepEqual([start.role, start.task, start.level], ['qa', 'card', 2]);
});

test('a story landing last in a nested epic completes every epic above it, then the initiative', async () => {
  const t = await setup({ cards: [
    { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
    { key: 'outer', type: 'epic', column: 'Testing', parent: 'init' },
    { key: 'inner', type: 'epic', column: 'Testing', parent: 'outer' },
    { key: 'a', type: 'story', column: 'Done', parent: 'inner' },
  ] });
  await runCycle(t.opts);
  const cards = await t.kan.board.listCards();
  const landings = landedEvents(cards, cards.find((c) => c.id === t.tasks.a.id));
  assert.deepEqual(landings, [
    { cardId: t.tasks.inner.id, event: { kind: 'landed', epicDone: true, initiativeDone: false } },
    { cardId: t.tasks.outer.id, event: { kind: 'landed', epicDone: true, initiativeDone: false } },
    { cardId: t.tasks.init.id, event: { kind: 'landed', epicDone: true, initiativeDone: true } },
  ]);
});

const qaCalls = (t, ticket) => t.calls().filter((c) => c.argv[1].startsWith(`/temper:role-qa ${ticket} `));

test('a landing waits in the state folder, so a new watcher still starts its QA', async () => {
  const t = await setup({ cards: PROJECT, script: team() });
  await runCycle(t.opts);
  t.posted = [];
  const { o, m, ctx } = landingParts(t);
  await afterLand(o, m, ctx, await t.card('a'), 'project/KAN-1-ship-it', { ok: true, merged: 'abc' });
  // A new watcher: a fresh options object, so nothing is remembered in memory.
  const opts = { ...t.opts };
  await waitFor(async () => (await runCycle(opts)) && qaCalls(t, 'KAN-2').length, 'the epic\'s QA');
  assert.match(qaCalls(t, 'KAN-2')[0].note, /^QA level: 2/);
  assert.deepEqual(pending(t).landings, []);
});

test('a start left waiting survives a restart', async () => {
  const t = await setup({ cards: PROJECT, script: team() });
  await runCycle(t.opts);
  const action = { kind: 'start', role: 'qa', task: 'card', round: 1, tier: 'standard', reason: 'QA level 2', level: 2 };
  writeFileSync(pendingFile(t), JSON.stringify({ landings: [],
    queued: [{ projectId: t.tasks.epic.projectId, cardId: t.tasks.epic.id, action }] }));
  const opts = { ...t.opts };
  await waitFor(async () => (await runCycle(opts)) && qaCalls(t, 'KAN-2').length, 'the epic\'s QA');
  assert.match(qaCalls(t, 'KAN-2')[0].note, /^QA level: 2/);
  await settle(opts);
  assert.deepEqual(pending(t).queued, []);
});

test('a start left waiting on a board this cycle could not read is kept until one can', async () => {
  const t = await setup({ other: PROJECT, appIn: 'ws2', script: team() });
  // The bot holds one right too many in ws2, so its board is skipped until that is put right.
  t.giveBot('ws2', { ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
  const action = { kind: 'start', role: 'qa', task: 'card', round: 1, tier: 'standard', reason: 'QA level 2', level: 2 };
  mkdirSync(t.state, { recursive: true });
  const waiting = { projectId: t.tasks.epic.projectId, cardId: t.tasks.epic.id, action };
  writeFileSync(pendingFile(t), JSON.stringify({ landings: [], queued: [waiting] }));
  await runCycle(t.opts);
  assert.deepEqual(pending(t).queued, [waiting], 'kept while its board is unread');
  fake.state.roles = fake.state.roles.filter((r) => !(r.workspaceId === 'ws2' && r.permission === 'task:delete'));
  writeFileSync(t.clockFile, String(6 * 60_000));
  await waitFor(async () => (await runCycle(t.opts)) && qaCalls(t, 'APP-2').length, 'the epic\'s QA');
  assert.match(qaCalls(t, 'APP-2')[0].note, /^QA level: 2/);
});
