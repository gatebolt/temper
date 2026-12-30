import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MOVE_MARKER } from '../lib/board.ts';
import { mirrorDir } from '../lib/paths.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import {
  ID, blockedNote, buildNextCard, count, fake, git, landingCard, leaveToLanding, project, sessionTickets, setup, story,
} from './helpers/watch-setup.mjs';

const withA = (over) => project().map((card) => (card.key === 'a' ? { ...card, ...over } : card));
const onlyA = (over) => withA(over).filter(({ key }) => key !== 'b');

async function waitsToLand() {
  const targets = [];
  const { column, labels } = landingCard;
  const t = await setup({ cards: onlyA({ column, labels }), land: async ({ target }) => {
    targets.push(target);
    return { ok: false, skip: true, reason: 'not now' };
  } });
  return { t, targets };
}
const pushProjectBranch = (t, branch) => git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', `main:refs/heads/${branch}`]);
const projectBranches = (t) =>
  git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/project/']);

test('the clone is fetched from the watcher\'s mirror and fast-forwarded without running a hook it holds',
  async () => {
  const t = await setup();
  await runCycle(t.opts);
  const clone = t.clone();
  const ran = join(t.base, 'hooks-ran');
  for (const dir of [join(clone, '.git', 'hooks'), join(clone, '.husky')]) {
    mkdirSync(dir, { recursive: true });
    for (const hook of ['reference-transaction', 'post-merge', 'post-checkout', 'post-rewrite']) {
      writeFileSync(join(dir, hook), `#!/bin/sh\necho ${hook} >> ${ran}\n`, { mode: 0o755 });
    }
  }
  git(['-C', clone, 'config', 'core.hooksPath', '.husky']);
  appendFileSync(join(clone, '.git', 'info', 'exclude'), '.husky/\n');
  const { seed } = t.repos['o/app'];
  git([...ID, '-C', seed, 'commit', '-q', '--allow-empty', '-m', 'main moves']);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  await runCycle(t.opts);
  assert.equal(git(['-C', clone, 'rev-parse', 'HEAD']), t.onRemote('refs/heads/main'));
  assert.equal(git(['--git-dir', mirrorDir(t.home, 'o/app'), 'rev-parse', 'refs/remotes/origin/main']),
    t.onRemote('refs/heads/main'));
  assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '');
});

test('a new project branch is made from origin\'s main, never from a local branch a card planted', async () => {
  const { t, targets } = await waitsToLand();
  const clone = t.clone();
  mkdirSync(dirname(clone), { recursive: true });
  t.hosts['o/app'].fetch();
  t.hosts['o/app'].ensureClone(clone, 'main');
  const planted = git([...ID, '-C', clone, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'planted']);
  git(['-C', clone, 'branch', 'project/KAN-1-ship-it', planted]);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(targets, ['project/KAN-1-ship-it']);
  assert.equal(t.onRemote('refs/heads/project/KAN-1-ship-it'), t.onRemote('refs/heads/main'));
});

test('a clone config planted while the project branch is made is refused before the clone is fetched into',
  async () => {
  const { t, targets } = await waitsToLand();
  const host = t.hosts['o/app'];
  const { createBranch, fetchInto } = host;
  const intoAfter = [];
  let made = false;
  host.createBranch = (...args) => {
    createBranch(...args);
    made = true;
    git(['-C', t.clone(), 'config', 'core.fsmonitor', join(t.base, 'planted.sh')]);
  };
  host.fetchInto = (dir, ...rest) => {
    if (made) intoAfter.push(dir);
    return fetchInto(dir, ...rest);
  };
  await runCycle(t.opts);
  assert.deepEqual(intoAfter, []);
  assert.deepEqual(targets, []);
  assert.match(t.events(), /^watch: note — landing KAN-3 failed: clone git config has core\.fsmonitor; remove that from it, but keep the clone, which can hold unpushed commits$/m);
});

test('a project branch already on GitHub is kept, even after the Initiative is renamed', async () => {
  const { t, targets } = await waitsToLand();
  pushProjectBranch(t, 'project/kan-1-old-name');
  fake.state.tasks.find((x) => x.id === t.tasks.init.id).title = 'New name';
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(targets, ['project/kan-1-old-name']);
  assert.equal(projectBranches(t), 'project/kan-1-old-name');
});

test('a lowercase project branch made before is found and reused, with no exact-case one created', async () => {
  const { t, targets } = await waitsToLand();
  pushProjectBranch(t, 'project/kan-1-ship-it');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(targets, ['project/kan-1-ship-it']);
  assert.equal(projectBranches(t), 'project/kan-1-ship-it', 'only the lowercase branch exists');
});

test('several project branches for one Initiative are noted once, and the first is used', async () => {
  const { t, targets } = await waitsToLand();
  pushProjectBranch(t, 'project/kan-1-b-later');
  pushProjectBranch(t, 'project/kan-1-a-first');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(targets, ['project/kan-1-a-first', 'project/kan-1-a-first']);
  assert.equal(count(t.events(), 'watch: note — KAN-1 has several project branches on o/app: '
    + 'project/kan-1-a-first, project/kan-1-b-later; using project/kan-1-a-first\n'), 1);
});

test('a project card is landed onto its project branch', async () => {
  const t = await setup({ cards: onlyA({ column: 'Backlog' }) });
  assert.equal(await runCycle(t.opts), 'idle');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-3.json'), JSON.stringify({ sessions: ['s1'] }));
  await leaveToLanding(t, 'a', 'feat/KAN-3-a');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('a'), 'Done');
  const { remote } = t.repos['o/app'];
  assert.equal(git(['--git-dir', remote, 'log', '-1', '--format=%s', 'project/KAN-1-ship-it']), 'feat(KAN-3): a');
  assert.match(git(['--git-dir', remote, 'log', '-1', '--format=%(trailers:only,unfold)', 'project/KAN-1-ship-it']),
    /^Temper-Card: KAN-3\nTemper-Sessions: s1\nTemper-Branch-Tip: [0-9a-f]+$/);
  assert.deepEqual(t.ghState().prs, [], 'no PR per project card');
});

test('a gap card under a Done Initiative is landed as a ticket, with its own PR to main', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Done', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      { key: 'gap', type: 'story', parent: 'epic', title: 'gap', column: 'Backlog' },
    ],
  });
  assert.equal(await runCycle(t.opts), 'idle');
  await leaveToLanding(t, 'gap', 'feat/KAN-3-gap');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.ghState().prs.map(({ base, head }) => ({ base, head })), [{ base: 'main', head: 'feat/KAN-3-gap' }]);
  assert.equal(projectBranches(t), '', 'no project branch is made again');
});

test('a Paused initiative\'s tree is skipped; another project still builds', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'init' ? { ...c, labels: ['Paused'] } : c)), other: [story({ key: 'o' })],
  });
  await buildNextCard(t.opts);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(sessionTickets(t), ['APP-1']);
  assert.deepEqual([await t.column('a'), await t.column('b')], ['Ready', 'Ready']);
  assert.deepEqual(t.status().paused, ['KAN-1']);
});

test('a Blocked project card blocks its initiative; other tickets build', async () => {
  const t = await setup({ cards: [...withA({ column: 'Blocked' }), story({ key: 't' })] });
  await buildNextCard(t.opts);
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'Paused: #3 is Blocked'), t.comments('init').join('\n'));
  assert.deepEqual(sessionTickets(t), ['KAN-5']);
  assert.equal(await t.column('b'), 'Ready');
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'In Progress', 'freed once nothing in its tree is Blocked');
});

test('an initiative the watcher blocked is freed after a restart, one the user blocked is not', async () => {
  const t = await setup({ cards: withA({ column: 'Blocked' }) });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await t.column('init'), 'Blocked');
  await t.move('a', 'Ready');
  // A new watcher: a fresh options object, so nothing is remembered in memory.
  assert.equal(await runCycle({ ...t.opts }), 'ran');
  assert.equal(await t.column('init'), 'In Progress');
  await t.move('init', 'Blocked');
  assert.equal(await runCycle({ ...t.opts }), 'idle');
  assert.equal(await t.column('init'), 'Blocked');
});

for (const status of [503, 403]) {
  test(`an initiative is freed although Kaneo answered ${status} to the comment of its move to Blocked`, async () => {
    const t = await setup({ cards: onlyA({ column: 'Blocked' }) });
    let refusals = 0;
    t.opts.fetch = async (url, init) => {
      if (refusals > 0 || !String(init?.body).includes('Moved to Blocked')) return globalThis.fetch(url, init);
      refusals += 1;
      return new Response(JSON.stringify({ message: 'not now' }), { status });
    };
    await runCycle(t.opts);
    assert.deepEqual([refusals, await t.column('init')], [1, 'Blocked']);
    await runCycle(t.opts);
    await t.move('a', 'Done');
    await runCycle(t.opts);
    assert.equal(await t.column('init'), 'In Progress');
  });
}

test('a hand-written comment on a Done card becomes one Backlog follow-up', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story', column: 'Done', title: 'Health endpoint' }] });
  fake.state.comments.push({ id: 'm_ours', taskId: t.tasks.s.id, content: `${MOVE_MARKER} Moved to Done` });
  assert.equal(await runCycle(t.opts), 'idle');
  fake.state.comments.push({ id: 'm_hand', taskId: t.tasks.s.id, content: 'Please also handle a HEAD request' });
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(await runCycle(t.opts), 'idle');
  const followUps = (await t.kan.board.listCards()).filter((c) => c.number > 1);
  assert.equal(followUps.length, 1);
  assert.equal(followUps[0].column, 'Backlog');
  assert.match(followUps[0].description, /Please also handle a HEAD request/);
  assert.ok(followUps[0].blockedBy.includes(t.tasks.s.id));
});

test('an epic whose children are all Done is rolled up to Testing, and then Blocked, as no team builds it yet', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 's1', type: 'spike', column: 'Done', parent: 'epic' },
      { key: 's2', type: 'spike', column: 'Done', parent: 'epic' }],
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('epic').some((c) => c.startsWith(`${MOVE_MARKER} Moved to Testing`)));
  assert.equal(await t.column('epic'), 'Blocked');
  assert.match(t.needsYou('epic')[0], /until TEMPER-110, building Epics and Initiatives, is done/);
  assert.deepEqual(t.calls(), []);
});
