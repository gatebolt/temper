import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MOVE_MARKER } from '../lib/board.ts';
import { mirrorDir } from '../lib/paths.ts';
import { runCycle } from '../lib/watch.ts';
import { ID, git, sleep, setup, result, ready, done, count, blockedNote, project, start, fake, team, settle, leads } from './helpers/watch-setup.mjs';
import { waitFor } from './helpers/wait-for.mjs';

// The base each tech lead was given, by ticket.
const bases = (t) => t.prompts().filter((p) => p.startsWith('/temper:role-tech-lead '))
  .map((p) => `${p.split(' ')[1]} ${/ base=(\S+)/.exec(p)[1]}`);

test('a project\'s first card creates and pushes the project branch from main and starts with base=project/<…>',
  async () => {
  const t = await setup({ cards: project(), script: team() });
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  assert.deepEqual(bases(t), ['KAN-3 project/KAN-1-ship-it']);
  assert.equal(t.onRemote('refs/heads/project/KAN-1-ship-it'), t.onRemote('refs/heads/main'));
  assert.equal(await t.column('epic'), 'In Progress', 'the epic rolls up as its first child starts');
});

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
  const t = await setup({ cards: project(), script: team() });
  const clone = t.clone();
  mkdirSync(dirname(clone), { recursive: true });
  t.hosts['o/app'].fetch();
  t.hosts['o/app'].ensureClone(clone, 'main');
  const planted = git([...ID, '-C', clone, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'planted']);
  git(['-C', clone, 'branch', 'project/KAN-1-ship-it', planted]);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(t.onRemote('refs/heads/project/KAN-1-ship-it'), t.onRemote('refs/heads/main'));
});

test('a clone config planted while the project branch is made is refused before the clone is fetched into',
  async () => {
  const t = await setup({ cards: project(), script: team() });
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
  assert.deepEqual(t.prompts(), []);
  assert.match(t.events(),
    /^watch: note — KAN-3 can't start: its base branch on o\/app: clone git config has core\.fsmonitor; remove it$/m);
});

test('a project branch already on GitHub is kept, even after the Initiative is renamed', async () => {
  const t = await setup({ cards: project(), script: team() });
  const seed = t.repos['o/app'].seed;
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-old-name']);
  fake.state.tasks.find((x) => x.id === t.tasks.init.id).title = 'New name';
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  assert.deepEqual(bases(t), ['KAN-3 project/kan-1-old-name']);
  assert.equal(t.onRemote('refs/heads/project/kan-1-new-name'), null);
});

test('a lowercase project branch made before is found and reused, with no exact-case one created', async () => {
  const t = await setup({ cards: project(), script: team() });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  assert.deepEqual(bases(t), ['KAN-3 project/kan-1-ship-it']);
  const heads = git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/project/']);
  assert.equal(heads, 'project/kan-1-ship-it', 'only the lowercase branch exists');
});

test('several project branches for one Initiative are noted once, and the first is used', async () => {
  const t = await setup({ cards: project(), script: team() });
  const seed = t.repos['o/app'].seed;
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-b-later']);
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-a-first']);
  await settle(t.opts);
  assert.deepEqual(bases(t), ['KAN-3 project/kan-1-a-first', 'KAN-4 project/kan-1-a-first']);
  assert.equal(count(t.events(), 'watch: note — KAN-1 has several project branches on o/app: '
    + 'project/kan-1-a-first, project/kan-1-b-later; using project/kan-1-a-first\n'), 1);
});

test('a project card is landed onto its project branch', async () => {
  const t = await setup({ cards: project(), script: team({}, { commit: 'feat: add a' }) });
  await settle(t.opts);
  assert.equal(await t.column('a'), 'Done');
  const subjects = git(['--git-dir', t.repos['o/app'].remote, 'log', '--format=%s', 'project/KAN-1-ship-it']);
  assert.match(subjects, /^feat\(KAN-3\): a$/m);
  const lands = git(['--git-dir', t.repos['o/app'].remote, 'log', '--format=%(trailers:only,unfold)%x00',
    'project/KAN-1-ship-it']).split('\0').map((x) => x.trim()).filter(Boolean);
  assert.ok(lands.some((x) => /^Temper-Card: KAN-3\nTemper-Sessions: .+\nTemper-Branch-Tip: [0-9a-f]+$/.test(x)), lands.join('\n--\n'));
  assert.deepEqual(t.ghState().prs.map((pr) => [pr.head, pr.base]), [['project/KAN-1-ship-it', 'main']],
    'no PR per project card: the one PR is the project\'s');
  assert.deepEqual(bases(t), ['KAN-3 project/KAN-1-ship-it', 'KAN-4 project/KAN-1-ship-it']);
});

test('an epic\'s last landing starts QA L2 even when the epic is in Testing and another card is building', async () => {
  const t = await setup({ cards: project([{ key: 't', type: 'story' }]), script: team() });
  await settle(t.opts);
  const qa = t.calls().filter((c) => c.argv[1].startsWith('/temper:role-qa KAN-2 '));
  assert.equal(qa.length, 1, t.prompts().join('\n'));
  assert.match(qa[0].note, /^QA level: 2/);
  assert.equal(await t.column('epic'), 'Done');
});

test('a project\'s last landing runs QA L2 on its epic and L3 on its initiative, then opens the project PR', async () => {
  const t = await setup({ cards: project(), script: team() });
  await settle(t.opts);
  const qa = t.calls().filter((c) => c.argv[1].startsWith('/temper:role-qa '))
    .map((c) => `${c.argv[1].split(' ')[1]} ${/ base=(\S+)/.exec(c.argv[1])[1]} ${c.note.split('\n')[0]}`);
  assert.deepEqual(qa, ['KAN-3', 'KAN-4', 'KAN-2', 'KAN-1'].map((ticket, i) =>
    `${ticket} project/KAN-1-ship-it QA level: ${[1, 1, 2, 3][i]}`));
  assert.equal(await t.column('epic'), 'Done');
  assert.ok((await t.card('init')).labels.includes('wrapped'));
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.head, pr.base], ['project/KAN-1-ship-it', 'main']);
  assert.match(t.events(), /^KAN-1 watch: project PR — https:\/\/github\.com\/o\/app\/pull\/1$/m);
  assert.deepEqual(readdirSync(join(t.clone(), '.claude', 'worktrees')).filter((d) => /^KAN-[34]-/.test(d)), [],
    'no worktree is left for a landed card');
});

test('a gap card under a Done Initiative is built and landed as a ticket, with its own PR to main', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Done', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      { key: 'gap', type: 'story', parent: 'epic', title: 'gap' },
    ],
    script: team(),
  });
  await settle(t.opts);
  assert.deepEqual(bases(t), ['KAN-3 main']);
  const { prs } = t.ghState();
  assert.equal(prs.length, 1);
  assert.equal(prs[0].base, 'main');
  assert.match(prs[0].head, /KAN-3/);
  const heads = git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/project/']);
  assert.equal(heads, '', 'no project branch is made again');
});

test('a Paused initiative\'s tree is skipped; another project still builds', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'init' ? { ...c, labels: ['Paused'] } : c)),
    other: [{ key: 'o', type: 'story' }], script: team(),
  });
  await settle(t.opts);
  assert.deepEqual(bases(t), ['APP-1 main']);
  assert.deepEqual(t.status().paused, ['KAN-1']);
});

test('a Blocked project card blocks its initiative; other tickets build', async () => {
  const t = await setup({
    cards: project([{ key: 't', type: 'bug' }]).map((c) => (c.key === 'a' ? { ...c, column: 'Blocked' } : c)),
    script: team({ 'tech-lead': [{ plan: '### Task 1: the thing\n- Model: standard — words\n- Files: thing.txt\n' },
      { handoff: { fields: { points: 2, plan: 'plan.md', 'failing-test': 'thing.test' } } }, result()] }),
  });
  await settle(t.opts);
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'Paused: #3 is Blocked'), t.comments('init').join('\n'));
  assert.deepEqual(bases(t), ['KAN-5 main']);
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'In Progress', 'freed once nothing in its tree is Blocked');
});

test('an initiative the watcher blocked is freed after a restart, one the user blocked is not', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'a' ? { ...c, column: 'Blocked' } : c)), script: team() });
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

test('an epic whose children are all Done is rolled up to Testing, and no session is started for it', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 's1', type: 'spike', column: 'Done', parent: 'epic' },
      { key: 's2', type: 'spike', column: 'Done', parent: 'epic' }],
    script: team(),
  });
  await settle(t.opts);
  assert.ok(t.comments('epic').some((c) => c.startsWith(`${MOVE_MARKER} Moved to Testing`)));
  assert.equal(t.calls().length, 0);
});

