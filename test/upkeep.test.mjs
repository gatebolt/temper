import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { IDENTITY, bootBoard } from './helpers/board-fixture.mjs';
import { githubHost } from '../lib/githost/github.ts';
import { prStore } from '../lib/prs.ts';
import { upkeepPr } from '../lib/upkeep.ts';

const TOKEN = 'tok-UPKEEP-SECRET-123';
sealProcessEnv();
Object.assign(process.env, IDENTITY);
const git = (args) =>
  hermeticGit(['-c', 'commit.gpgsign=false', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PROJECT = 'project/kan-1-ship-it';
const URL = 'https://github.com/o/app/pull/1';

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

function commitFile(dir, file, text, message) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(['-C', dir, 'add', '-A']);
  git(['-C', dir, 'commit', '-q', '-m', message]);
}

// A bare repo stands in for GitHub, with PR #1 open from the card's branch to main. `kind` 'ticket' is a parentless
// card on its own branch; 'project' is Initiative KAN-1 on PROJECT. The clone has the branch in a worktree.
async function setup({ kind = 'ticket', column = 'In Progress', labels = [], checks = [], phase = 'ci' } = {}) {
  const lines = [];
  const booted = await bootBoard(TOKEN, { prefix: 'temper-upkeep-', events: (l) => lines.push(l) });
  ({ fake } = booted);
  const { base, home, project, board } = booted;
  const type = kind === 'ticket' ? 'type:story' : 'type:initiative';
  const card = fake.state.addTask({ projectId: project.id, title: kind === 'ticket' ? 'Add thing' : 'Ship it', column,
    labels: [type, ...labels], description: `PR: ${URL}` });

  const remote = makeBare(join(base, 'github.git'));
  const seed = makeRepo(join(base, 'seed'), { remote, files: { 'README.md': '# app\n' } });
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  const clone = join(base, 'clone');
  git(['clone', '-q', remote, clone]);
  appendFileSync(join(clone, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  const slug = `kan-${card.number}-${kind === 'ticket' ? 'add-thing' : 'ship-it'}`;
  const branch = kind === 'ticket' ? `feat/${slug}` : PROJECT;
  const worktree = join(clone, '.claude', 'worktrees', slug);
  git(['-C', clone, 'worktree', 'add', '-q', '-b', branch, worktree, 'origin/main']);
  commitFile(worktree, 'thing.txt', 'one\n', 'task one');
  git(['-C', clone, 'push', '-q', 'origin', `${branch}:refs/heads/${branch}`]);

  // A git on the host's PATH that records each argv, then runs the real git.
  const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  const gitLog = join(base, 'git-calls.jsonl');
  fakeBin(join(base, 'gitbin'), 'git', `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(gitLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');
const r = require('node:child_process')
  .spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`);
  const stateFile = join(base, 'gh-state.json');
  const gh = fakeGh(join(base, 'bin'), stateFile, {
    prs: [{ number: 1, head: branch, base: 'main', url: URL, state: 'OPEN', checks, title: 't', body: 'b' }],
    runs: { [branch]: { id: 77, log: 'test\tstep\tFAIL: thing is wrong' } },
  });
  const host = githubHost({ repo: 'o/app', remote, gh, mirror: join(base, 'mirror.git'),
    env: { ...fakeGhEnv(stateFile), PATH: `${join(base, 'gitbin')}:${process.env.PATH}` } });
  const prs = prStore(join(home, '.local', 'state', 'temper-watch', 'prs.json'));
  prs.track({ cardId: card.id, projectId: project.id, repo: 'o/app', number: 1, url: URL, branch, kind });
  prs.update(card.id, { phase });

  const hostGit = () =>
    (existsSync(gitLog) ? readFileSync(gitLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const ghState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
  const setPr = (changes) => {
    const state = ghState();
    Object.assign(state.prs[0], changes);
    writeFileSync(stateFile, JSON.stringify(state));
  };
  // The git upkeep itself ran, apart from the watcher's fetch each cycle.
  const inUpkeep = [];
  return {
    board, card, base, home, clone, remote, seed, branch, worktree, lines, prs, setPr, host,
    // The watcher fetches GitHub into the host's mirror once a cycle, before upkeep.
    upkeep: async (over = {}) => {
      host.fetch();
      const start = hostGit().length;
      try {
        return await upkeepPr({ rec: prs.get(card.id), board, host, clone, prs, home, events: (l) => lines.push(l),
          ...over });
      } finally { inUpkeep.push(...hostGit().slice(start)); }
    },
    getCard: () => board.getCard(card.id),
    comments: () => fake.state.comments.filter((c) => c.taskId === card.id).map((c) => c.content),
    onRemote: (ref) => {
      try { return git(['--git-dir', remote, 'rev-parse', '--verify', '-q', ref]); } catch { return null; }
    },
    pushes: () => hostGit().filter((argv) => argv.includes('push')),
    fetches: () => inUpkeep.filter((argv) => argv.includes('fetch')),
    hasBranch: () => {
      try { git(['-C', clone, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`]); return true; } catch { return false; }
    },
    scratchLeft: () => {
      const d = join(home, '.local', 'state', 'temper-watch', 'upkeep');
      return existsSync(d) && readdirSync(d).length > 0;
    },
  };
}

// Main on the remote gains a commit; `file` picks what it touches.
function moveMain(t, file = 'other.txt', text = 'main\n') {
  git(['-C', t.seed, 'pull', '-q', '--ff-only', 'origin', 'main']);
  commitFile(t.seed, file, text, 'main moves');
  git(['-C', t.seed, 'push', '-q', 'origin', 'main']);
  return t.onRemote('refs/heads/main');
}

test('merged goes to Done and cleans up', async () => {
  const t = await setup({ checks: ['pass'] });
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  const card = await t.getCard();
  assert.equal(card.column, 'Done');
  assert.ok(t.comments().some((c) => c.includes(`Merged: ${URL}`)), t.comments().join('\n'));
  assert.equal(existsSync(t.worktree), false, 'the worktree is removed');
  assert.equal(t.hasBranch(), false, 'the branch is deleted');
  assert.deepEqual(t.prs.all(), []);
});

test('merged while pending goes to Done', async () => {
  const t = await setup({ checks: ['pending'], phase: 'fixing' });
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assert.equal((await t.getCard()).column, 'Done');
  assert.deepEqual(t.prs.all(), []);
});

test('closed unmerged goes to Backlog', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'backlog');
  assert.equal((await t.getCard()).column, 'Backlog');
  assert.ok(t.comments().some((c) => c.includes(`PR closed without merging: ${URL}`)), t.comments().join('\n'));
  assert.equal(existsSync(t.worktree), false);
  assert.equal(t.hasBranch(), false);
  assert.deepEqual(t.prs.all(), []);
});

test('green moves to In Review with the link', async () => {
  const t = await setup({ checks: ['pass', 'skipping'] });
  assert.equal(await t.upkeep(), 'review');
  assert.equal((await t.getCard()).column, 'In Review');
  assert.ok(t.comments().some((c) => c.includes(`PR: ${URL} — CI green`)), t.comments().join('\n'));
  assert.equal(t.prs.get(t.card.id).phase, 'review');
  assert.equal(await t.upkeep(), 'waiting', 'a PR in review is left for the human');
  assert.deepEqual(t.fetches(), [], 'with main unmoved, no scratch clone is fetched');
  assert.deepEqual(t.pushes(), []);
  assert.equal(t.scratchLeft(), false);
});

test('a freshly landed In Progress ticket moves to In Review on green', async () => {
  const t = await setup({ column: 'In Progress', phase: 'ci', checks: ['pass'] });
  assert.equal(await t.upkeep(), 'review');
  assert.equal((await t.getCard()).column, 'In Review');
});

test('no checks moves to In Review only when seen twice running', async () => {
  const t = await setup({ checks: [] });
  assert.equal(await t.upkeep(), 'waiting', 'the workflows may not have registered yet');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.equal(await t.upkeep(), 'review');
  assert.equal((await t.getCard()).column, 'In Review');
  assert.ok(t.comments().some((c) => c.includes(`PR: ${URL} — no CI`)), t.comments().join('\n'));
});

test('a checks result between two empty ones starts the count again', async () => {
  const t = await setup({ checks: [] });
  assert.equal(await t.upkeep(), 'waiting');
  t.setPr({ checks: ['pending'] });
  assert.equal(await t.upkeep(), 'waiting');
  t.setPr({ checks: [] });
  assert.equal(await t.upkeep(), 'waiting');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.equal(await t.upkeep(), 'review');
});

test('a push starts the empty-checks count again', async () => {
  const t = await setup({ checks: [] });
  assert.equal(await t.upkeep(), 'waiting');
  moveMain(t);
  assert.equal(await t.upkeep(), 'updated');
  assert.equal(t.prs.get(t.card.id).noneSeen, 0);
  assert.equal(await t.upkeep(), 'waiting');
  assert.equal(await t.upkeep(), 'review');
});

test('pending waits', async () => {
  const t = await setup({ checks: ['pass', 'pending'] });
  assert.equal(await t.upkeep(), 'waiting');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.equal(t.prs.get(t.card.id).phase, 'ci');
});

test('red posts the failed log and asks for a fix; the third red blocks', async () => {
  const t = await setup({ column: 'In Review', checks: ['pass', 'fail'] });
  for (const tries of [1, 2]) {
    assert.equal(await t.upkeep(), 'fix');
    const card = await t.getCard();
    assert.equal(card.column, 'In Progress');
    const rec = t.prs.get(t.card.id);
    assert.deepEqual([rec.ciTries, rec.phase], [tries, 'fixing']);
    assert.equal(await t.upkeep(), 'skipped', 'a card being fixed is left alone');
    // The watcher's re-land puts the PR back on CI.
    t.prs.update(t.card.id, { phase: 'ci' });
  }
  assert.equal(t.comments().filter((c) => c.includes('CI failed:\n\n```\ntest\tstep\tFAIL: thing is wrong\n```')).length,
    2, t.comments().join('\n'));
  assert.equal(await t.upkeep(), 'blocked');
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.prs.get(t.card.id).phase, 'blocked');
  assert.ok(t.comments().some((c) => c.includes(`Needs you: CI still red after 2 fix tries: ${URL}`)),
    t.comments().join('\n'));
  const before = t.comments().length;
  assert.equal(await t.upkeep(), 'skipped', 'a Blocked PR is not blocked again every cycle');
  assert.equal(t.comments().length, before);
});

test('main moved merges main in and pushes without force', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  const oldTip = t.onRemote(`refs/heads/${t.branch}`);
  const main = moveMain(t);
  assert.equal(await t.upkeep({ sessions: ['s1', 's2'] }), 'updated');
  const tip = t.onRemote(`refs/heads/${t.branch}`);
  assert.notEqual(tip, oldTip);
  assert.equal(git(['--git-dir', t.remote, 'log', '-1', '--format=%B', tip]).trim(),
    'chore(KAN-1): merge main\n\nTemper-Card: KAN-1\nTemper-Sessions: s1, s2',
    'main merged into a PR branch is chore(<ticket>): merge main with trailers');
  assert.equal(git(['--git-dir', t.remote, 'rev-parse', `${tip}^1`]), oldTip, 'the old tip is the first parent');
  git(['--git-dir', t.remote, 'merge-base', '--is-ancestor', main, tip]);
  assert.equal(t.prs.get(t.card.id).phase, 'ci');
  assert.equal((await t.getCard()).column, 'In Review');
  const pushes = t.pushes();
  assert.equal(pushes.length, 1);
  for (const argv of pushes) {
    assert.ok(!argv.some((a) => /^--force|^-f$|^\+|:\+|^--mirror/.test(a)), JSON.stringify(argv));
  }
  assert.equal(t.scratchLeft(), false);
  const moves = () => t.comments().filter((c) => c.includes('Moved to In Review')).length;
  const before = moves();
  assert.equal(await t.upkeep(), 'review', 'then CI is followed again');
  assert.equal(moves(), before, 'a card already In Review is not moved again');
  assert.equal(t.prs.get(t.card.id).phase, 'review');
});

test('a blocked PR is still followed to Done', async () => {
  const t = await setup({ column: 'Blocked', phase: 'blocked', checks: ['fail'] });
  moveMain(t);
  assert.equal(await t.upkeep(), 'skipped');
  assert.deepEqual(t.fetches(), []);
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assert.equal((await t.getCard()).column, 'Done');
});

test('a conflict comments the files and moves to In Progress', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  const oldTip = t.onRemote(`refs/heads/${t.branch}`);
  moveMain(t, 'thing.txt', 'other\n');
  assert.equal(await t.upkeep(), 'conflict');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.ok(t.comments().some((c) => c.includes(`Conflict: merging main into ${t.branch} conflicts in thing.txt`)),
    t.comments().join('\n'));
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), oldTip, 'nothing is pushed');
  assert.equal(t.prs.get(t.card.id).phase, 'fixing');
  assert.deepEqual(t.pushes(), []);
  assert.equal(t.scratchLeft(), false);
});

test('a conflict on a card already In Progress leaves it there, with no move logged', async () => {
  const t = await setup({ column: 'In Progress', phase: 'ci', checks: ['pass'] });
  moveMain(t, 'thing.txt', 'other\n');
  const moves = () => t.comments().filter((c) => c.includes('Moved to'));
  const before = moves().length;
  assert.equal(await t.upkeep(), 'conflict');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.equal(moves().length, before);
  assert.ok(t.comments().some((c) => c.includes(`Conflict: merging main into ${t.branch} conflicts in thing.txt`)));
  assert.doesNotMatch(t.lines.join('\n'), /board: column/);
  assert.ok(t.lines.includes(`KAN-${t.card.number} upkeep: conflict with main`), t.lines.join('\n'));
  assert.equal(t.prs.get(t.card.id).phase, 'fixing');
});

test('upkeep leaves a card being fixed alone (phase fixing)', async () => {
  const t = await setup({ phase: 'fixing', checks: ['fail'] });
  moveMain(t);
  const before = t.comments().length;
  assert.equal(await t.upkeep(), 'skipped');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.equal(t.comments().length, before);
  assert.deepEqual(t.pushes(), []);
});

test('a draft still being built is not checked, and main is not merged into it', async () => {
  const t = await setup({ phase: 'building', checks: ['fail'] });
  moveMain(t);
  const before = t.comments().length;
  assert.equal(await t.upkeep({ host: { ...t.host, checks: () => assert.fail('asked for checks') } }), 'skipped');
  assert.equal((await t.getCard()).column, 'In Progress');
  assert.equal(t.comments().length, before);
  assert.deepEqual(t.pushes(), []);
  assert.equal(t.prs.get(t.card.id).phase, 'building');
});

for (const [state, did, column] of [['MERGED', 'done', 'Done'], ['CLOSED', 'backlog', 'Backlog']]) {
  test(`a draft still being built is seen to be ${state}`, async () => {
    const t = await setup({ phase: 'building' });
    t.setPr({ state });
    assert.equal(await t.upkeep(), did);
    assert.equal((await t.getCard()).column, column);
    assert.deepEqual(t.prs.all(), []);
  });
}

test('a card labelled ready-to-land is left alone', async () => {
  const t = await setup({ labels: ['ready-to-land'], checks: ['pass'] });
  assert.equal(await t.upkeep(), 'skipped');
  assert.equal((await t.getCard()).column, 'In Progress');
});

test('the project PR\'s top card follows the same rules', async () => {
  const t = await setup({ kind: 'project', checks: ['pass'] });
  assert.equal(await t.upkeep(), 'review');
  assert.equal((await t.getCard()).column, 'In Review');
  moveMain(t);
  assert.equal(await t.upkeep(), 'updated');
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assert.equal((await t.getCard()).column, 'Done');
  assert.equal(existsSync(t.worktree), false);
  assert.equal(t.hasBranch(), false, 'the project branch is deleted from the clone');
  assert.deepEqual(t.prs.all(), []);
});
