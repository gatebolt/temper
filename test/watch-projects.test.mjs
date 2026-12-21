import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MOVE_MARKER } from '../lib/board.ts';
import { mirrorDir } from '../lib/paths.ts';
import { readVersion } from '../lib/version.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { ID, ROOT, blockedNote, count, done, fake, git, project, ready, result, setup } from './helpers/watch-setup.mjs';

test('a project\'s first card creates and pushes the project branch from main and starts with base=project/<…>',
  async () => {
  const t = await setup({ cards: project(), script: { '*': ready } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/KAN-1-ship-it']);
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
  const t = await setup({ cards: project(), script: { '*': ready } });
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
  const t = await setup({ cards: project(), script: { '*': ready } });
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
  const t = await setup({ cards: project(), script: { '*': ready } });
  const seed = t.repos['o/app'].seed;
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-old-name']);
  fake.state.tasks.find((x) => x.id === t.tasks.init.id).title = 'New name';
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-old-name']);
  assert.equal(t.onRemote('refs/heads/project/kan-1-new-name'), null);
});

test('a lowercase project branch made before is found and reused, with no exact-case one created', async () => {
  const t = await setup({ cards: project(), script: { '*': ready } });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-ship-it']);
  const heads = git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/project/']);
  assert.equal(heads, 'project/kan-1-ship-it', 'only the lowercase branch exists');
});

test('several project branches for one Initiative are noted once, and the first is used', async () => {
  const t = await setup({ cards: project(), script: { '*': done } });
  const seed = t.repos['o/app'].seed;
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-b-later']);
  git(['-C', seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-a-first']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/kan-1-a-first',
    '/temper:card KAN-4 base=project/kan-1-a-first']);
  assert.equal(count(t.events(), 'watch: note — KAN-1 has several project branches on o/app: '
    + 'project/kan-1-a-first, project/kan-1-b-later; using project/kan-1-a-first\n'), 1);
});

test('a project card is landed onto its project branch', async () => {
  const t = await setup({
    cards: project(), script: { '*': [{ worktree: 'kan-3-a' }, { commit: 'feat: add a' }, ...ready] } });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('a'), 'Done');
  assert.equal(git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%s', 'project/KAN-1-ship-it']),
    'feat(KAN-3): a');
  assert.match(git(['--git-dir', t.repos['o/app'].remote, 'log', '-1', '--format=%(trailers:only,unfold)',
    'project/KAN-1-ship-it']), /^Temper-Card: KAN-3\nTemper-Sessions: \S+\nTemper-Branch-Tip: [0-9a-f]+$/);
  assert.deepEqual(t.ghState().prs, [], 'no PR per project card');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=project/KAN-1-ship-it',
    '/temper:card KAN-4 base=project/KAN-1-ship-it']);
});

test('a gap card under a Done Initiative is built and landed as a ticket, with its own PR to main', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'Done', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      { key: 'gap', type: 'story', parent: 'epic', title: 'gap' },
    ],
    script: { '*': [{ worktree: 'kan-3-gap' }, { commit: 'feat: add gap' }, ...ready] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-3 base=main']);
  assert.equal(await runCycle(t.opts), 'idle');
  const { prs } = t.ghState();
  assert.equal(prs.length, 1);
  assert.equal(prs[0].base, 'main');
  assert.match(prs[0].head, /kan-3/);
  const heads = git(['--git-dir', t.repos['o/app'].remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/project/']);
  assert.equal(heads, '', 'no project branch is made again');
});

test('a Paused initiative\'s tree is skipped; another project still builds', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'init' ? { ...c, labels: ['Paused'] } : c)),
    other: [{ key: 'o', type: 'story' }], script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.deepEqual(t.status().paused, ['KAN-1']);
});

test('a Blocked project card blocks its initiative; other tickets build', async () => {
  const t = await setup({
    cards: project([{ key: 't', type: 'bug' }]).map((c) => (c.key === 'a' ? { ...c, column: 'Blocked' } : c)),
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'Paused: #3 is Blocked'), t.comments('init').join('\n'));
  assert.deepEqual(t.prompts(), ['/temper:card KAN-5 base=main']);
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'In Progress', 'freed once nothing in its tree is Blocked');
});

test('an initiative the watcher blocked is freed after a restart, one the user blocked is not', async () => {
  const t = await setup({
    cards: project().map((c) => (c.key === 'a' ? { ...c, column: 'Blocked' } : c)), script: { '*': done } });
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

test('the wrap-up runs once the tree is done, and a wrapped initiative gets one project PR', async () => {
  const t = await setup({
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it' },
      { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
    ],
    script: { 'KAN-1': [
      { board: ['card-update', { ref: 'KAN-1', description: '## Wrap-up\n\nShipped it all.' }] },
      { label: 'wrapped' }, result()] },
  });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=project/kan-1-ship-it']);
  assert.equal(await runCycle(t.opts), 'idle');
  const { prs } = t.ghState();
  assert.equal(prs.length, 1);
  assert.deepEqual([prs[0].head, prs[0].base, prs[0].title, prs[0].body],
    ['project/kan-1-ship-it', 'main', 'feat(KAN-1): ship it', prs[0].body]);
  assert.match(prs[0].body, /^Shipped it all\.\n\nTemper-Card: KAN-1\nTemper-Sessions: [\w-]+\n$/);
  assert.match((await t.card('init')).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1/);
  assert.ok(t.comments('init').includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${readVersion(ROOT)}`),
    t.comments('init').join('\n'));
  assert.equal(t.calls().length, 1, 'one wrap-up');
});

test('a wrap-up run again after an earlier one is a resume', async () => {
  for (const how of ['section', 'state']) {
    const t = await setup({
      cards: [
        { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it',
          description: how === 'section' ? '## Wrap-up\n\nHalf written.' : '' },
        { key: 'epic', type: 'epic', column: 'Done', parent: 'init' },
      ],
      script: { 'KAN-1': [{ label: 'wrapped' }, result()] },
    });
    git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
    if (how === 'state') {
      mkdirSync(join(t.state, 'cards'), { recursive: true });
      writeFileSync(join(t.state, 'cards', 'KAN-1.json'), JSON.stringify({ fixRounds: 0, costUsd: 1 }));
    }
    assert.equal(await runCycle(t.opts), 'ran', how);
    assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=project/kan-1-ship-it'], how);
    await fake.close();
  }
});

test('a wrap-up that ends without labelling the Initiative wrapped Blocks it', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress' }, { key: 'e', type: 'epic', column: 'Done',
      parent: 'init' }],
    script: { '*': [result()] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('init'), 'Blocked');
  assert.ok(blockedNote(t, 'init', 'the wrap-up session ended without labelling the Initiative wrapped'));
});

test('an Initiative sent back to fix its project PR is resumed on its project branch', async () => {
  const t = await setup({
    cards: [{ key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['wrapped'],
      description: 'PR: https://github.com/o/app/pull/1' }, { key: 'e', type: 'epic', column: 'Done', parent: 'init' }],
    script: { '*': ready },
  });
  git(['-C', t.repos['o/app'].seed, 'push', '-q', 'origin', 'main:refs/heads/project/kan-1-ship-it']);
  mkdirSync(t.state, { recursive: true });
  writeFileSync(join(t.state, 'prs.json'), JSON.stringify([{ cardId: t.tasks.init.id, projectId: t.tasks.init.projectId,
    repo: 'o/app', number: 1, url: 'https://github.com/o/app/pull/1', branch: 'project/kan-1-ship-it', kind: 'project',
    ciTries: 1, phase: 'fixing' }]));
  assert.equal(await runCycle({ ...t.opts, upkeep: async () => 'skipped' }), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 resume base=project/kan-1-ship-it']);
});

// --- Follow-ups and roll-ups -----------------------------------------------------------------------------------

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

test('an epic whose children are all Done is rolled up to Testing and built', async () => {
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Ready' }, { key: 's1', type: 'spike', column: 'Done', parent: 'epic' },
      { key: 's2', type: 'spike', column: 'Done', parent: 'epic' }],
    script: { '*': done },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.ok(t.comments('epic').some((c) => c.startsWith(`${MOVE_MARKER} Moved to Testing`)));
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main']);
});

test('an epic in Testing gets three whole-flow failures before Blocked', async () => {
  const fail = [{ move: 'In Progress' }, { move: 'Testing' }, result()];
  const t = await setup({
    cards: [{ key: 'epic', type: 'epic', column: 'Testing' }],
    script: { '*': [...fail.slice(0, 2), ...fail.slice(0, 2), ...fail.slice(0, 2), { move: 'In Progress' },
      { sleep: 20_000 }] },
    limits: { tickMs: 15 },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await t.column('epic'), 'Blocked');
  assert.ok(blockedNote(t, 'epic', 'Needs you: budget exceeded — 4th fix round'), t.comments('epic').join('\n'));
});
