import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitFor } from './helpers/wait-for.mjs';
import { MOVE_MARKER } from '../lib/board.ts';
import { mirrorDir } from '../lib/paths.ts';
import { readVersion } from '../lib/version.ts';
import { runCycle } from '../lib/watch.ts';
import { ROOT, BOT_PASSWORD, ID, git, sleep, MIN, setup, result, ready, done, count, failingLand, blockedNote, blockedPr, every5Min, crash, fake, team, settle, roles, leads } from './helpers/watch-setup.mjs';

test('claims a Ready ticket by moving it to In Progress and starts its tech lead with base=main', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team() });
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  assert.match(t.prompts()[0], /^\/temper:role-tech-lead KAN-1 task=card round=1 session=\S+ base=main$/);
  assert.ok(t.comments('s').some((c) => c.startsWith(`${MOVE_MARKER} Moved to In Progress`)), t.comments('s').join('\n'));
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(realpathSync(t.calls()[0].cwd), realpathSync(join(t.clone(), '.claude', 'worktrees', 'KAN-1-s')));
  await settle(t.opts);
});

test('builds the top Ready card, then the other board\'s top card next', async () => {
  const t = await setup({
    cards: [{ key: 'low', type: 'story', position: 2 }, { key: 'top', type: 'story', position: 1 }],
    other: [{ key: 'o', type: 'story', position: 5 }],
    script: team(),
  });
  await settle(t.opts);
  assert.deepEqual(leads(t).map((p) => p.split(' ')[1]), ['KAN-2', 'APP-1', 'KAN-1']);
});

test('one build at a time', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }],
    script: team({ 'tech-lead': [{ sleep: 300 }, ...team()['tech-lead']] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  assert.equal(await runCycle(t.opts), 'ran');
  await sleep(100);
  assert.equal(t.calls().length, 1);
  assert.equal(await t.column('b'), 'Ready');
  await settle(t.opts);
});

test('a built ticket is landed as a PR to main', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Add thing' }], script: team() });
  await settle(t.opts);
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.head, pr.base, pr.title], ['feat/KAN-1-add-thing', 'main', 'feat(KAN-1): add thing']);
  assert.ok(t.onRemote('refs/heads/feat/KAN-1-add-thing'));
  const card = await t.card('s');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.match(card.description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.ok(t.comments('s').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('s').join('\n'));
  assert.equal(t.calls().length, 5, 'no session for a landed card');
});

test('a failed land is fixed by the team: an engineer round with the reason, then the tech lead, then the user', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress', labels: ['ready-to-land'] }],
    script: team(),
    land: failingLand,
  });
  await settle(t.opts);
  const fix = t.calls().find((c) => c.argv[1].startsWith('/temper:role-engineer KAN-1 task=card round=1 '));
  assert.match(fix.note, /the land failed: gate red/);
  assert.ok(roles(t).includes('/temper:role-tech-lead KAN-1 task=card round=2'), roles(t).join('\n'));
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'the land failed: gate red'), t.comments('s').join('\n'));
  assert.equal(t.cardState('KAN-1').fixRounds, 3, 'each failed land still counts a fix round');
});

test('a red CI sent back by upkeep counts a fix round, which an engineer works on with the failed log', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], script: team(),
    upkeep: async ({ rec, board, prs }) => {
      await board.moveCard(rec.cardId, 'In Progress', 'CI red: fix try 1 of 2');
      prs.update(rec.cardId, { phase: 'fixing' });
      return 'fix';
    },
  });
  const prs = join(t.state, 'prs.json');
  mkdirSync(t.state, { recursive: true });
  writeFileSync(prs, JSON.stringify([{ cardId: t.tasks.s.id, projectId: t.tasks.s.projectId, repo: 'o/app', number: 1,
    url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket', ciTries: 0, phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.cardState('KAN-1').fixRounds, 1);
  await waitFor(() => t.calls().length, 'the engineer');
  assert.deepEqual(roles(t), ['/temper:role-engineer KAN-1 task=card round=1']);
  assert.match(t.calls()[0].note, /the PR's CI is red/);
});

test('an upkeep that throws is noted and the cycle goes on', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: { '*': ready },
    upkeep: async () => { throw new Error('gh: HTTP 502'); },
  });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: 'gone', projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 9, url: 'https://github.com/o/app/pull/9', branch: 'feat/x', kind: 'ticket', phase: 'ci' }]));
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/9 failed: gh: HTTP 502$/m);
});

test('the same upkeep failure five times over 15 minutes Blocks the card once, then goes quiet', async () => {
  let message = 'gh: HTTP 403: Resource not accessible by personal access token';
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], script: { '*': ready },
    upkeep: async () => { throw new Error(message); } });
  blockedPr(t, 's', 'ci');
  const rec = () => JSON.parse(readFileSync(join(t.state, 'prs.json'), 'utf8'))[0];
  const at = (min) => runCycle({ ...t.opts, now: () => Date.UTC(2026, 0, 1) + min * 60_000 });
  const notes = () => t.events().split('\n').filter((l) => l.includes('upkeep of https://github.com/o/app/pull/1 failed:'));
  for (const min of [0, 1, 2, 3, 4]) await at(min);
  assert.equal(await t.column('s'), 'In Review', 'five tries in under 15 minutes is not enough');
  message = 'gh: HTTP 502';
  await at(5);
  assert.equal(rec().failure.count, 1, 'a different failure starts the count again');
  for (const min of [6, 7, 8, 9]) await at(min);
  assert.equal(await t.column('s'), 'In Review');
  await at(21);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(t.comments('s').some((c) => c.includes('\n\nNeeds you: upkeep of https://github.com/o/app/pull/1 failed 6 '
    + 'times in a row: gh: HTTP 502.')), t.comments('s').join('\n'));
  assert.equal(rec().phase, 'blocked');
  const noted = notes().length;
  await at(22);
  await at(23);
  assert.equal(notes().length, noted, 'no note every minute once Blocked');
  assert.equal(t.comments('s').filter((c) => c.includes('Needs you: upkeep')).length, 1);
});

test('a card Blocked for failing upkeep and moved out of Blocked is followed on CI again', async () => {
  const seen = [];
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready },
    upkeep: async ({ rec }) => { seen.push(rec.phase); return 'waiting'; } });
  blockedPr(t, 's');
  const file = join(t.state, 'prs.json');
  const blockedFor = { message: 'gh: HTTP 403', count: 5, since: 0, blocked: true };
  writeFileSync(file, JSON.stringify([{ ...JSON.parse(readFileSync(file, 'utf8'))[0], failure: blockedFor }]));
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked']);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8'))[0].failure, blockedFor, 'kept while the card is Blocked');
  await t.move('s', 'In Review');
  await runCycle(t.opts);
  assert.deepEqual(seen, ['blocked', 'ci']);
  assert.equal(JSON.parse(readFileSync(file, 'utf8'))[0].failure, undefined);
  assert.match(t.events(), /KAN-1 watch: following https:\/\/github\.com\/o\/app\/pull\/1 again — moved out of Blocked to In Review/);
});

test('a card gone from Kaneo right after its PR merged is noted, and the other board still builds', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Review' }], other: [{ key: 'o', type: 'story' }],
    script: team(),
    upkeep: async ({ rec }) => {
      fake.state.tasks = fake.state.tasks.filter((x) => x.id !== rec.cardId);
      return 'blocked';
    },
  });
  blockedPr(t, 's', 'ci');
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  assert.deepEqual(roles(t), ['/temper:role-tech-lead APP-1 task=card round=1']);
  assert.match(t.events(), /^watch: note — upkeep of https:\/\/github\.com\/o\/app\/pull\/1 failed: no card matches/m);
});

test('each repo gets its own clone under ~/.local/share/temper-watch/repos and the user\'s folders are untouched',
  async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], other: [{ key: 'b', type: 'story' }], script: team() });
  const before = readdirSync(t.base).sort();
  await settle(t.opts);
  for (const repo of ['o/app', 'o/other']) {
    assert.equal(git(['-C', t.clone(repo), 'config', '--get', 'remote.origin.url']), t.repos[repo].remote);
  }
  const app = t.calls().find((c) => c.argv[1].includes(' APP-1 '));
  assert.ok(app.cwd.startsWith(realpathSync(t.clone('o/other'))), app.cwd);
  assert.equal(existsSync(app.cwd), false, 'the landed card\'s worktree is removed');
  assert.deepEqual(readdirSync(t.base).sort(), [...before, 'claude.jsonl'].sort());
  // ~/.claude is the (fake) claude's own, where it keeps its transcripts.
  assert.deepEqual(readdirSync(t.home).sort(), ['.claude', '.config', '.local']);
  assert.deepEqual(readdirSync(join(t.home, '.claude')), ['projects']);
  assert.deepEqual(readdirSync(join(t.home, '.config', 'temper')).sort(), ['kaneo', 'kaneo-bot']);
  assert.deepEqual(readdirSync(join(t.home, '.local')).sort(), ['share', 'state']);
});

test('a dirty clone waits for that board only, said once', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }],
    other: [{ key: 'b', type: 'story', column: 'Backlog' }], script: team() });
  assert.equal(await runCycle(t.opts), 'idle');
  writeFileSync(join(t.clone(), 'notes.txt'), 'mine\n');
  await t.move('a', 'Ready');
  await t.move('b', 'Ready');
  await settle(t.opts);
  assert.deepEqual(leads(t), ['/temper:role-tech-lead APP-1 task=card round=1']);
  assert.equal(count(t.events(), 'watch: waiting — KAN (o/app): clone has uncommitted changes\n'), 1);
  rmSync(join(t.clone(), 'notes.txt'));
  await settle(t.opts);
  assert.deepEqual(leads(t).map((p) => p.split(' ')[1]), ['APP-1', 'KAN-1']);
});

test('a clone off main, or with a command in its git config, waits; the command never runs', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const marker = join(t.base, 'fsmonitor-ran');
  const hook = join(t.base, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\necho ran >> ${marker}\n`);
  chmodSync(hook, 0o755);
  git(['-C', t.clone(), 'config', 'core.fsmonitor', hook]);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(existsSync(marker), false);
  assert.match(t.events(), /^watch: waiting — KAN \(o\/app\): clone git config has core\.fsmonitor; remove it$/m);
  git(['-C', t.clone(), 'config', '--unset', 'core.fsmonitor']);
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'side']);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.match(t.events(), /^watch: waiting — KAN \(o\/app\): clone is not on main$/m);
  assert.equal(t.calls().length, 0);
});

test('a mirror with config the watcher didn\'t write waits with what to do, and is rebuilt once removed', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const mirror = mirrorDir(t.home, 'o/app');
  git(['--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  assert.equal(await runCycle(t.opts), 'idle');
  const note = `watch: waiting — KAN (o/app): mirror ${mirror} has config the watcher didn't write (http.proxy); `
    + 'remove the mirror and the watcher rebuilds it\n';
  assert.equal(count(t.events(), note), 1, t.events());
  rmSync(mirror, { recursive: true, force: true });
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.throws(() => git(['--git-dir', mirror, 'config', '--get', 'http.proxy']), 'a new mirror, without the proxy');
});

test('status.json names each board whose clone or mirror can not be opened, with why and how to put it right', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  const skipped = async () => {
    assert.equal(await runCycle(t.opts), 'idle');
    return t.status().skipped;
  };
  const kan = (reason, fix) => [{ name: 'KAN (o/app)', reason, passes: false, fix }];
  assert.deepEqual(await skipped(), []);
  const notes = join(t.clone(), 'notes.txt');
  writeFileSync(notes, 'mine\n');
  assert.deepEqual(await skipped(), kan('clone has uncommitted changes',
    `git -C "${t.clone()}" status shows them: move them elsewhere, or undo them`));
  rmSync(notes);
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'side']);
  assert.deepEqual(await skipped(), kan('clone is not on main', `git -C "${t.clone()}" switch main`));
  git(['-C', t.clone(), 'checkout', '-q', 'main']);
  git(['-C', t.clone(), 'config', 'core.fsmonitor', '/nonexistent/hook']);
  assert.deepEqual(await skipped(), kan('clone git config has core.fsmonitor; remove it', null));
  git(['-C', t.clone(), 'config', '--unset', 'core.fsmonitor']);
  const mirror = mirrorDir(t.home, 'o/app');
  git(['--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  assert.deepEqual(await skipped(), kan(`mirror ${mirror} has config the watcher didn't write (http.proxy); `
    + 'remove the mirror and the watcher rebuilds it', null));
  git(['--git-dir', mirror, 'config', '--unset', 'http.proxy']);
  assert.deepEqual(await skipped(), []);
  fake.state.projects[0].description = 'GitHub: ../../etc';
  assert.deepEqual(await skipped(), [{ name: 'KAN (../../etc)', reason: '../../etc is not owner/repo', passes: false,
    fix: "correct the GitHub: line in the project's description in Kaneo" }]);
});

test('a repo that can not be fetched is in status.json as one that is tried again, without a secret', async () => {
  const t = await setup();
  const host = { ...t.hosts['o/app'], fetch: () => { throw new Error(`no route for ${BOT_PASSWORD}`); } };
  const hostFor = (repo) => (repo === 'o/app' ? host : t.hosts[repo]);
  assert.equal(await runCycle({ ...t.opts, hostFor }), 'idle');
  assert.deepEqual(t.status().skipped,
    [{ name: 'KAN (o/app)', reason: 'could not fetch: no route for ***', passes: true, fix: null }]);
});

test('a clone whose main has commits of its own is in status.json with how to put it right', async () => {
  const t = await setup();
  assert.equal(await runCycle(t.opts), 'idle');
  const { seed } = t.repos['o/app'];
  for (const dir of [seed, t.clone()]) git([...ID, '-C', dir, 'commit', '-q', '--allow-empty', '-m', `in ${dir}`]);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  assert.equal(await runCycle(t.opts), 'idle');
  const [{ reason, passes, fix }] = t.status().skipped;
  assert.match(reason, /^clone's main does not fast-forward to origin\/main: /);
  assert.deepEqual([passes, fix], [false, `git -C "${t.clone()}" log origin/main..main shows what only it has: save that `
    + `elsewhere, then git -C "${t.clone()}" reset --hard origin/main`]);
});

test('the clone fast-forwards its main to GitHub\'s each cycle', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }] });
  assert.equal(await runCycle(t.opts), 'idle');
  const seed = t.repos['o/app'].seed;
  writeFileSync(join(seed, 'new.txt'), 'new\n');
  git([...ID, '-C', seed, 'add', '-A']);
  git([...ID, '-C', seed, 'commit', '-q', '-m', 'new']);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(git(['-C', t.clone(), 'rev-parse', 'main']), git(['-C', seed, 'rev-parse', 'main']));
});

test('a GitHub: line that is not owner/repo is noted, and other boards still build', async () => {
  const t = await setup({ other: [{ key: 'b', type: 'story' }], script: team() });
  fake.state.projects[0].description = 'GitHub: ../../etc';
  await settle(t.opts);
  assert.deepEqual(leads(t), ['/temper:role-tech-lead APP-1 task=card round=1']);
  assert.match(t.events(), /^watch: waiting — KAN \(\.\.\/\.\.\/etc\): \.\.\/\.\.\/etc is not owner\/repo$/m);
});

test('status.json lists the open PRs', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'In Review' }], upkeep: async () => 'waiting' });
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.s.id, projectId: t.tasks.s.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'feat/kan-1-x', kind: 'ticket',
    phase: 'review' }]));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.status().prs, [{ ticket: 'KAN-1', url: 'https://github.com/o/app/pull/1', phase: 'review' }]);
});

test('a watch.json that already sets cardCostLimitUsd keeps that limit', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], watch: '{ "cardCostLimitUsd": 25 }',
    script: team({}, { cost: 30 }) });
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'cost limit reached: $30.00 of $25.00 spent on KAN-1'), t.comments('s').join('\n'));
  assert.equal(t.calls().length, 1);
});

test('with no cost limit a card is never blocked for cost', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({}, { cost: 1000 }) });
  await settle(t.opts);
  assert.equal(t.cardState('KAN-1').costUsd, 5000);
  assert.equal(t.calls().length, 5);
  assert.doesNotMatch(t.events(), /cost limit|budget exceeded/);
  assert.equal(t.ghState().prs.length, 1);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('no total time limit', async () => {
  const lead = team()['tech-lead'];
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({ 'tech-lead': [...every5Min(36), ...lead] }) });
  await settle(t.opts);
  assert.ok(Number(readFileSync(t.clockFile, 'utf8')) >= 180 * MIN);
  assert.equal(t.ghState().prs.length, 1);
  assert.doesNotMatch(t.events(), /watch: blocked/);
});

test('a caller passing null for the cost limit overrides watch.json', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }], script: team({}, { cost: 5 }),
    limits: { cardCostLimitUsd: null }, watch: '{ "cardCostLimitUsd": 1 }',
  });
  await settle(t.opts);
  assert.equal(t.cardState('KAN-1').costUsd, 25);
  assert.doesNotMatch(t.events(), /cost limit|budget exceeded/);
  assert.notEqual(await t.column('s'), 'Blocked');
});

test('the cost ceiling blocks after summed sessions', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({}, { cost: 0.6 }),
    watch: '{ "cardCostLimitUsd": 1 }' });
  await settle(t.opts);
  // The tech lead's 0.60 leaves room for the engineer; the two together leave none for the reviewer.
  assert.equal(t.cardState('KAN-1').costUsd, 1.2);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'cost limit reached: $1.20 of $1.00 spent on KAN-1'), t.comments('s').join('\n'));
  assert.equal(t.calls().length, 2, 'no third session');
  await t.move('s', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length === 3, 'the reviewer');
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to Ready$/m);
  assert.equal(roles(t)[2], '/temper:role-reviewer KAN-1 task=1 round=1');
  await settle(t.opts);
});

test('a session that leaves its card needing another session, over the ceiling, Blocks it at once', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team({}, { cost: 0.6 }),
    watch: '{ "cardCostLimitUsd": 0.5 }' });
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'cost limit reached: $0.60 of $0.50 spent on KAN-1'), t.comments('s').join('\n'));
  assert.equal(t.calls().length, 1);
});

test('a card already at its cost ceiling is Blocked before a session starts', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story', column: 'In Progress' }], script: team(),
    watch: '{ "cardCostLimitUsd": 2 }' });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 2.5,
    tokens: { input: 0, output: 0 } }));
  await settle(t.opts);
  assert.equal(t.calls().length, 0);
  assert.ok(blockedNote(t, 's', 'cost limit reached: $2.50 of $2.00 spent on KAN-1'), t.comments('s').join('\n'));
});

test('moving a Blocked card out of Blocked resets its fix rounds and spend', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Blocked' }], script: { '*': ready } });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.json'),
    JSON.stringify({ fixRounds: 4, costUsd: 9, tokens: { input: 9, output: 9 } }));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(t.cardState('KAN-1').blocked, true);
  await t.move('s', 'In Progress');
  assert.equal(await runCycle(t.opts), 'ran');
  const state = t.cardState('KAN-1');
  assert.equal(state.fixRounds, 0);
  assert.equal(state.blocked, undefined);
  assert.match(t.events(), /^KAN-1 watch: budget reset — moved out of Blocked to In Progress$/m);
});

test('a session that dies twice is Blocked, its stderr line kept redacted in its log', async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: 'build: task 1/2 — add the table' }, { stderr: `Error: bad config ${BOT_PASSWORD}` }, { exit: 3 }] },
  });
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.ok(blockedNote(t, 's', 'the session died twice'), t.comments('s').join('\n'));
  assert.equal(t.calls().length, 2);
  const logs = readdirSync(join(t.state, 'cards')).filter((n) => n.endsWith('.stderr.log'));
  assert.equal(logs.length, 2);
  for (const log of logs) assert.match(readFileSync(join(t.state, 'cards', log), 'utf8'), /Error: bad config \*\*\*/);
  assert.ok(!t.events().includes(BOT_PASSWORD));
});

test('a card deleted from the board during its session is noted, and the cycle goes on', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: team({ 'KAN-1:tech-lead': [{ sleep: 400 }, result()] }) });
  const { id } = t.tasks.s;
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the card session');
  fake.state.tasks = fake.state.tasks.filter((x) => x.id !== id);
  const before = fake.state.comments.filter((c) => c.taskId === id).length;
  await settle(t.opts);
  assert.equal(fake.state.comments.filter((c) => c.taskId === id).length, before);
  assert.equal(count(t.events(), 'KAN-1 watch: note — deleted from the board during its session; nothing to decide or '
    + 'comment on\n'), 1, t.events());
  assert.doesNotMatch(t.events(), /KAN-1.*failed/);
  const logged = readFileSync(join(t.state, 'sessions.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.deepEqual(logged.filter((l) => l.ticket === 'KAN-1').map((l) => l.outcome), ['tech-lead: deleted']);
  assert.equal(t.status().current, null);
  assert.equal(leads(t)[1], '/temper:role-tech-lead APP-1 task=card round=1');
});

test("a role session's commits carry the conventional title and trailers", async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Add thing' }], script: team({}, { commit: 'feat: one' }) });
  await settle(t.opts);
  const engineer = t.calls().find((c) => c.argv[1].startsWith('/temper:role-engineer '));
  const id = engineer.argv[engineer.argv.indexOf('--session-id') + 1];
  const msg = git(['-C', t.clone(), 'log', '--format=%B%x00', 'refs/heads/feat/KAN-1-add-thing']).split('\0')
    .map((m) => m.trim()).find((m) => m.startsWith('feat(KAN-1): one'));
  assert.equal(msg, `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${id}`);
});

test("a clone with its own core.hooksPath still gets the card's title and trailers, and runs its own hooks",
  async () => {
    const t = await setup({ cards: [{ key: 's', type: 'story', title: 'Add thing' }] });
    const log = join(t.base, 'own-hooks.log');
    const hook = (name, line) => `printf '#!/bin/sh\\n${line} >> ${log}\\n' > .husky/${name}`;
    const engineer = [
      { sh: ['mkdir -p .husky', hook('pre-commit', 'echo pre-commit'), hook('commit-msg', 'head -n 1 "$1"'),
        'chmod +x .husky/pre-commit .husky/commit-msg', 'git config core.hooksPath .husky'].join(' && ') },
      { commit: 'feat: one' }, { sh: 'git config --unset core.hooksPath' },
      { handoff: { fields: { commit: 'abc', tests: ['one passes'] } } }, result()];
    writeFileSync(join(t.base, 'script.json'), JSON.stringify(team({ engineer })));
    await settle(t.opts);
    const call = t.calls().find((c) => c.argv[1].startsWith('/temper:role-engineer '));
    const id = call.argv[call.argv.indexOf('--session-id') + 1];
    const msg = git(['-C', t.clone(), 'log', '--format=%B%x00', 'refs/heads/feat/KAN-1-add-thing']).split('\0')
      .map((m) => m.trim()).find((m) => m.startsWith('feat(KAN-1): one'));
    assert.equal(msg, `feat(KAN-1): one\n\nTemper-Card: KAN-1\nTemper-Sessions: ${id}`);
    assert.equal(readFileSync(log, 'utf8'), 'pre-commit\nfeat(KAN-1): one\n');
  });

test('a claimed card is assigned to AI Snr Dev', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('s'), 'In Progress');
  assert.equal(t.assignee('s'), 'u_bot');
});

test('a card sent to Blocked is handed to whoever moved it to Ready', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', createdBy: 'u_alice' }],
    script: crash });
  await t.move('s', 'Ready');
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_owner');
});

test('a card nobody moved to Ready goes to its creator, else the workspace owner', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story', createdBy: 'u_alice', position: 1 },
      { key: 'b', type: 'story', createdBy: 'u_bot', position: 2 }],
    script: crash });
  await settle(t.opts);
  assert.deepEqual([await t.column('a'), await t.column('b')], ['Blocked', 'Blocked']);
  assert.equal(t.assignee('a'), 'u_alice');
  assert.equal(t.assignee('b'), 'u_owner');
});

test('a role session that Blocks its own card is handed back after the session', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog' }],
    script: { '*': [{ move: 'Blocked' }, result()] } });
  await t.moveAsAlice('s', 'Ready');
  await settle(t.opts);
  assert.equal(await t.column('s'), 'Blocked');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a card moving to In Review is handed back the same way', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Backlog', title: 'Add thing' }], script: team() });
  await t.moveAsAlice('s', 'Ready');
  await settle(t.opts);
  assert.equal(t.assignee('s'), 'u_bot');
  const gh = t.ghState();
  gh.prs[0].checks = ['pass'];
  writeFileSync(t.repos['o/app'].stateFile, JSON.stringify(gh));
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('s'), 'In Review');
  assert.equal(t.assignee('s'), 'u_alice');
});

test('a project card goes back to whoever said go on the project', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it', createdBy: 'u_owner' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot' },
    ],
    script: crash });
  await t.moveAsAlice('init', 'Ready');
  await settle(t.opts);
  assert.equal(await t.column('a'), 'Blocked');
  assert.equal(t.assignee('a'), 'u_alice');
});

test('a project card landed to Done is handed back to whoever said go, and not assigned again', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Backlog', title: 'Ship it' },
      { key: 'a', type: 'story', parent: 'init', createdBy: 'u_bot', title: 'a' },
    ],
    script: team() });
  await t.moveAsAlice('init', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.assignee('a'), 'u_bot');
  await settle(t.opts);
  assert.equal(await t.column('a'), 'Done');
  assert.equal(t.assignee('a'), 'u_alice');
  const assigns = () => fake.requests.filter((r) => r.path.startsWith('/api/task/assignee/')).length;
  const before = assigns();
  await runCycle(t.opts);
  assert.equal(assigns(), before, 'a card already handed back is not assigned again');
});

