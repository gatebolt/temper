import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { IDENTITY, bootBoard } from './helpers/board-fixture.mjs';
import { githubHost } from '../lib/githost/github.ts';
import { HostError } from '../lib/githost/host-error.ts';
import { leftBranches } from '../lib/branch-clean-up.ts';
import { prStore } from '../lib/prs.ts';
import { NOTHING_YET } from '../lib/team/core/ticket/built-so-far.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { choiceText, MOVE_TO_READY } from './helpers/needs-you-choices.mjs';
import { upkeepPr } from '../lib/upkeep.ts';

const TOKEN = 'tok-UPKEEP-SECRET-123';
sealProcessEnv();
Object.assign(process.env, IDENTITY);
const git = (args) =>
  hermeticGit(['-c', 'commit.gpgsign=false', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const PROJECT = 'project/kan-1-ship-it';
const URL = 'https://github.com/o/app/pull/1';
const HEAD = 'a'.repeat(40);
const ended = (name, conclusion) => ({ name, status: 'completed', conclusion });
const RED_RUN = { id: 77, workflow_id: 1, event: 'push', ...ended('CI', 'failure'), jobs: [{ id: 77000, ...ended('test', 'failure') }] };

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
async function setup({ kind = 'ticket', column = 'In Progress', labels = [], checks = [], runs = [], phase = 'ci' } = {}) {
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
  // GitHub keeps the pull request's head here, the branch deleted or not.
  git(['--git-dir', remote, 'update-ref', 'refs/pull/1/head', `refs/heads/${branch}`]);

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
    prs: [{ number: 1, head: branch, base: 'main', url: URL, state: 'OPEN', checks, runs, title: 't', body: 'b',
      headSha: HEAD }],
    workflows: { 1: 'CI' },
    jobLogs: { 77000: 'test\tstep\tFAIL: thing is wrong' },
  });
  const host = githubHost({ repo: 'o/app', remote, gh, mirror: join(base, 'mirror.git'),
    env: { ...fakeGhEnv(stateFile), PATH: `${join(base, 'gitbin')}:${process.env.PATH}` } });
  const prs = prStore(join(home, '.local', 'state', 'temper-watch', 'prs.json'));
  prs.track({ cardId: card.id, projectId: project.id, repo: 'o/app', number: 1, url: URL, branch, kind });
  prs.update(card.id, { phase });
  const left = leftBranches(join(home, '.local', 'state', 'temper-watch', 'to-clean.json'));

  const hostGit = () =>
    (existsSync(gitLog) ? readFileSync(gitLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const ghState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
  const setPr = (changes) => {
    const state = ghState();
    Object.assign(state.prs[0], changes);
    writeFileSync(stateFile, JSON.stringify(state));
  };
  const setGh = (changes) => writeFileSync(stateFile, JSON.stringify({ ...ghState(), ...changes }));
  // The git upkeep itself ran, apart from the watcher's fetch each cycle.
  const inUpkeep = [];
  const told = [];
  const onTheCard = {
    tell: async (_card, { now }) => { told.push(now); },
    block: (c, needs) =>
      board.moveCard(c.id, 'Blocked', needsYouText(needs, { card: 'KAN-1', builtSoFar: needs.built ?? NOTHING_YET })),
    sendToTeam: async () => ({ isSent: false, whyNot: null }),
    finishSending: async () => false,
    takeNewComments: async () => 'none',
    takeMoreComments: async () => {},
    hasOpenComments: () => false,
    followBase: async () => false,
    isOnHold: async () => false,
    whoWaits: () => '',
    now: Date.now,
  };
  return {
    board, card, base, home, told, clone, remote, seed, branch, worktree, lines, prs, left, setPr, setGh, host,
    // The watcher fetches GitHub into the host's mirror once a cycle, before upkeep.
    upkeep: async (over = {}) => {
      host.fetch();
      const start = hostGit().length;
      try {
        return await upkeepPr({ rec: prs.get(card.id), board, host, clone, main: 'main', prs, left, home, events: (l) => lines.push(l),
          secrets: () => [], ...onTheCard, ...over });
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
  assert.deepEqual(t.told, ['the pull request is merged']);
});

test('merged while pending goes to Done', async () => {
  const t = await setup({ checks: ['pending'] });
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
  assert.deepEqual(t.told, ['temper has stopped, as its pull request was closed']);
  assert.equal(existsSync(t.worktree), false);
  assert.equal(t.hasBranch(), false);
  assert.deepEqual(t.prs.all(), []);
});

test('a card in Done stays there, untouched, until its pull request ends', async () => {
  const t = await setup({ column: 'Done', runs: [RED_RUN] });
  moveMain(t);
  assert.equal(await t.upkeep(), 'skipped');
  assert.deepEqual([t.told, t.pushes().length, t.prs.get(t.card.id).phase], [[], 0, 'ci']);
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'done');
  assert.equal((await t.getCard()).column, 'Done');
  assert.equal(existsSync(t.worktree), false);
  assert.deepEqual(t.prs.all(), []);
});

for (const column of ['Done', 'Backlog']) {
  test(`a card that is moved to ${column} just before it goes to In Review stays there`, async () => {
    const t = await setup({ checks: ['pass'] });
    const columnOf = async (id) => {
      await t.board.moveCard(id, column);
      return t.board.columnOf(id);
    };
    assert.equal(await t.upkeep({ board: { ...t.board, columnOf } }), 'skipped');
    assert.equal((await t.getCard()).column, column);
    assert.deepEqual([t.told, t.prs.get(t.card.id).phase], [[], 'ci']);
  });
}

describe('a card in Backlog', () => {
  const ON_HOLD = 'temper has stopped, as the card was moved to Backlog';
  const phaseOf = (t) => t.prs.get(t.card.id).phase;

  for (const [what, options, mainMoves = () => {}] of [
    ['with green checks', { checks: ['pass'] }],
    ['with red checks', { runs: [RED_RUN] }],
    ['with no checks', { checks: [] }],
    ['in review, when main moves', { phase: 'review', checks: ['pass'] }, moveMain],
    ['in review, when main conflicts with it', { phase: 'review', checks: ['pass'] }, (t) => moveMain(t, 'thing.txt', 'other\n')],
    ['that is an Initiative', { kind: 'project', checks: ['pass'] }],
  ]) {
    test(`is on hold: ${what}`, async () => {
      const t = await setup({ column: 'Backlog', ...options });
      mainMoves(t);
      const before = t.comments();
      const neverFixed = { sendToTeam: () => assert.fail('sent to a fix'), finishSending: () => assert.fail('sent on'),
        takeNewComments: () => assert.fail('comments taken') };
      assert.deepEqual([await t.upkeep(neverFixed), await t.upkeep(neverFixed)], ['skipped', 'skipped']);
      assert.deepEqual(t.told, [ON_HOLD]);
      assert.deepEqual([t.pushes(), t.comments()], [[], before]);
      assert.deepEqual([(await t.getCard()).column, phaseOf(t)], ['Backlog', 'blocked']);
    });
  }

  for (const [state, did, column] of [['MERGED', 'done', 'Done'], ['CLOSED', 'backlog', 'Backlog']]) {
    test(`on hold still ends with its pull request when that is ${state}`, async () => {
      const t = await setup({ column: 'Backlog', checks: ['pass'] });
      await t.upkeep();
      assert.equal(phaseOf(t), 'blocked');
      t.setPr({ state });
      assert.equal(await t.upkeep(), did);
      assert.equal((await t.getCard()).column, column);
      assert.equal(t.comments().some((c) => c.includes('Moved to')), state === 'MERGED');
      assert.equal(existsSync(t.worktree), false);
      assert.deepEqual(t.prs.all(), []);
    });
  }

  test('that waits to land is left to landing', async () => {
    const t = await setup({ column: 'Backlog', labels: ['ready-to-land'], checks: ['pass'] });
    assert.equal(await t.upkeep(), 'skipped');
    assert.deepEqual([t.told, phaseOf(t)], [[], 'ci']);
  });

  test('has its STATUS written again when Kaneo did not take it', async () => {
    const t = await setup({ column: 'Backlog', checks: ['pass'] });
    await assert.rejects(t.upkeep({ tell: async () => { throw new Error('Kaneo is down'); } }), /Kaneo is down/);
    assert.equal(phaseOf(t), 'ci');
    await t.upkeep();
    assert.deepEqual([t.told, phaseOf(t)], [[ON_HOLD], 'blocked']);
  });
});

test('a card that is moved to Done while its build is stopped for a closed pull request stays there', async () => {
  const t = await setup();
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep({ stopBuild: () => t.board.moveCard(t.card.id, 'Done') }), 'done');
  assert.equal((await t.getCard()).column, 'Done');
  assert.deepEqual(t.prs.all(), []);
});

test('green moves to In Review with the link', async () => {
  const t = await setup({ checks: ['pass', 'skipping'] });
  assert.equal(await t.upkeep(), 'review');
  assert.equal((await t.getCard()).column, 'In Review');
  assert.ok(t.comments().some((c) => c.includes(`PR: ${URL} — CI green`)), t.comments().join('\n'));
  assert.equal(t.prs.get(t.card.id).phase, 'review');
  assert.deepEqual(t.told, ['the pull request is ready to merge']);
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

test('red posts the failed log without its secrets, and Blocks the card once', async () => {
  const t = await setup({ column: 'In Review', checks: ['pass'], runs: [RED_RUN] });
  assert.equal(await t.upkeep({ secrets: () => ['thing is'] }), 'blocked');
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.prs.get(t.card.id).phase, 'blocked');
  const log = t.comments().findIndex((c) => c.includes('CI failed:\n\n```\nCI / test\n\ntest\tstep\tFAIL: *** wrong\n```'));
  const needsYou = t.comments().findIndex((c) => c.includes(`CI failed on the pull request ${URL}`));
  assert.ok(log >= 0 && needsYou > log, t.comments().join('\n'));
  assert.match(t.comments()[needsYou], /CI failed on the pull request \S+\.\nThe comment above /);
  assert.match(t.comments()[needsYou], /names the checks that failed, and has the end of a log, if GitHub has one\./);
  const fixIt = choiceText('A (recommended)', 'Fix it yourself', [`Fix it on the branch ${t.branch} and push it`, MOVE_TO_READY],
    'temper follows the pull request again.');
  assert.ok(t.comments()[needsYou].includes(fixIt), t.comments()[needsYou]);
  const before = t.comments().length;
  assert.equal(await t.upkeep(), 'skipped', 'a Blocked PR is not blocked again every cycle');
  assert.equal(t.comments().length, before);
});

test('a push right after the checks were read does not change which log is posted', async () => {
  const t = await setup({ runs: [RED_RUN] });
  // GitHub still knows the older commit's checks.
  t.setGh({ commits: { [HEAD]: { runs: [RED_RUN] } } });
  const checks = (head) => {
    const outcome = t.host.checks(head);
    t.setPr({ headSha: 'c'.repeat(40) });
    return outcome;
  };
  assert.equal(await t.upkeep({ host: { ...t.host, checks } }), 'blocked');
  assert.ok(t.comments().some((c) => c.includes('FAIL: thing is wrong')), t.comments().join('\n'));
});

test('a long log of a failed CI keeps its end', async () => {
  const t = await setup({ runs: [RED_RUN] });
  const log = `${'x'.repeat(12_000)}\nthe reason`;
  assert.equal(await t.upkeep({ host: { ...t.host, jobLog: () => log } }), 'blocked');
  assert.ok(t.comments().some((c) => c.includes('CI failed:\n\n```\nCI / test\n\nxxx') && c.includes('x\nthe reason\n```')), t.comments().join('\n').slice(-300));
});

// What the watcher gives upkeep for a card that temper holds.
const holdingTheCard = (sent) => ({ sendToTeam: async (card, { failure }) => { sent.push([card.ticket, failure]); return { isSent: true, whyNot: null }; } });

test('red CI sends a card that temper holds to its fix with the redacted end of the log, which no comment repeats', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', runs: [RED_RUN] });
  const sent = [];
  const secret = 'a-long-secret';
  t.setPr({ runs: [RED_RUN], statuses: [{ context: `ci/${secret}`, state: 'failure' }] });
  // Cut before it is redacted, the log would start in the middle of the secret.
  const jobLog = () => `the start ${secret}${'x'.repeat(8_985)}the reason`;
  const before = t.comments();
  assert.equal(await t.upkeep({ host: { ...t.host, jobLog }, secrets: () => [secret], ...holdingTheCard(sent) }), 'fixing');
  const [[ticket, { reason, commit, checks, log }], ...more] = sent;
  assert.deepEqual([ticket, reason, commit, checks, more], ['KAN-1', 'ci-failed', HEAD, ['CI / test', 'ci/***'], []]);
  assert.equal(log, `t ***${'x'.repeat(8_985)}the reason`);
  assert.deepEqual(t.comments(), before);
});

describe('a check that failed on the pull request', () => {
  const goingOn = (name) => ({ name, status: 'in_progress', conclusion: null });
  const FAILED_RUN = 77;
  const NO_LOG = '(GitHub has no log of these checks)';
  const WORKFLOWS = { 1: 'CI', 2: 'Style' };
  const runOf = (id, workflow, given, changes = {}) => {
    const jobs = given.map((job, i) => ({ id: id * 1000 + i, ...job }));
    const outcome = jobs.some(({ status }) => status !== 'completed') ? goingOn(workflow)
      : ended(workflow, jobs.some(({ conclusion }) => conclusion === 'failure') ? 'failure' : 'success');
    const workflowId = Number(Object.keys(WORKFLOWS).find((key) => WORKFLOWS[key] === workflow));
    return { id, workflow_id: workflowId, event: 'push', jobs, ...outcome, ...changes };
  };
  const setMain = (t, commit) => t.setGh({ commits: { [t.onRemote('refs/heads/main')]: commit } });

  async function withRedJobs(main) {
    const t = await setup({ column: 'In Review', phase: 'review' });
    t.setPr({ runs: [runOf(FAILED_RUN, 'CI', [ended('test', 'failure'), ended('build', 'success')]),
      runOf(79, 'Style', [ended('lint', 'failure')])] });
    t.setGh({ workflows: WORKFLOWS, jobLogs: { 77000: 'test\tstep\tFAIL: thing is wrong', 79000: 'lint\tstep\tFAIL: a long line' } });
    setMain(t, main);
    const sent = [];
    return { ...t, sent, upkeep: (over) => t.upkeep({ ...holdingTheCard(sent), ...over }) };
  }
  async function assertBlockedFor(t, name) {
    assert.equal(await t.upkeep(), 'blocked');
    assert.deepEqual(t.sent, []);
    assert.equal((await t.getCard()).column, 'Blocked');
    assert.equal(t.prs.get(t.card.id).phase, 'blocked');
    const needsYou = t.comments().find((text) => text.includes('NEEDS YOU'));
    assert.ok(needsYou.includes(`The check ${name} failed on the pull request ${URL}, and it fails on main too`), needsYou);
    const onMain = choiceText('A (recommended)', 'Put it right on main', ['Put it right on main', MOVE_TO_READY],
      'temper merges main into the branch and follows the pull request again.');
    assert.ok(needsYou.includes(onMain), needsYou);
  }

  test('and on main too Blocks the card with the log of that check, whatever else failed', async () => {
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [ended('test', 'failure')]), runOf(6, 'Style', [ended('lint', 'success')])] });
    await assertBlockedFor(t, 'CI / test');
    assert.ok(t.comments().some((text) => text.includes('CI failed:\n\n```\ntest\tstep\tFAIL: thing is wrong\n```')), t.comments().join('\n'));
  });

  test('and on main too can be a commit status, which has no log', async () => {
    const t = await withRedJobs({});
    const statuses = [{ context: 'ci/ext', state: 'failure' }];
    t.setPr({ runs: [], statuses });
    setMain(t, { statuses });
    await assertBlockedFor(t, 'ci/ext');
    assert.ok(t.comments().some((text) => text.includes('CI failed:\n\n```\n(GitHub has no log of ci/ext)\n```')), t.comments().join('\n'));
  });

  test('and on main too can be a run that could not start, which has no log', async () => {
    const t = await withRedJobs({});
    const runs = (id) => [{ ...runOf(id, 'CI', []), conclusion: 'startup_failure' }];
    t.setPr({ runs: runs(FAILED_RUN) });
    setMain(t, { runs: runs(5) });
    await assertBlockedFor({ ...t, upkeep: () => t.upkeep({ host: { ...t.host, jobLog: () => assert.fail('asked for a log') } }) }, 'CI');
  });

  test('and on main too is followed again once main is right and the card is back In Progress', async () => {
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [ended('test', 'failure')])] });
    await assertBlockedFor(t, 'CI / test');
    moveMain(t);
    await t.board.moveCard(t.card.id, 'In Progress');
    t.prs.update(t.card.id, { phase: 'ci' });
    assert.equal(await t.upkeep(), 'updated', 'main is merged into the branch');
  });

  for (const [what, main] of [
    ['passes on main', { runs: [runOf(5, 'CI', [ended('test', 'success')])] }],
    ['passed on main in a run that still goes on', { runs: [runOf(5, 'CI', [ended('test', 'success'), goingOn('deploy')])] }],
    ['has no run on main', {}],
    ['is not the one that is red on main', { runs: [runOf(5, 'CI', [ended('test', 'success'), ended('deploy', 'failure')])] }],
  ]) {
    test(`goes to its fix when it ${what}`, async () => {
      const t = await withRedJobs(main);
      assert.equal(await t.upkeep(), 'fixing');
      assert.deepEqual(t.sent.map(([, { reason }]) => reason), ['ci-failed']);
    });
  }

  for (const [conclusion, then] of [['failure', 'blocked'], ['success', 'fixing']]) {
    test(`waits while main's run of it goes on, and is ${then} when that ends in ${conclusion}`, async () => {
      // GitHub lists a job that needs another one only once that one has ended.
      const t = await withRedJobs({ runs: [runOf(5, 'CI', [goingOn('build')])] });
      assert.equal(await t.upkeep(), 'waiting');
      assert.equal(await t.upkeep(), 'waiting');
      assert.deepEqual(t.sent, []);
      assert.ok(!t.comments().some((text) => text.includes('NEEDS YOU')));
      assert.equal(t.told.at(-1), 'the check CI / test failed on the pull request, and temper waits for the same check on main');
      setMain(t, { runs: [runOf(5, 'CI', [ended('test', conclusion)])] });
      assert.equal(await t.upkeep(), then);
    });
  }

  test('is the same check on main though each run has a title of its own', async () => {
    const title = (name) => ({ name });
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [goingOn('build')], title('#11 main'))] });
    t.setPr({ runs: [runOf(FAILED_RUN, 'CI', [ended('test', 'failure')], title('#12 add thing'))] });
    assert.equal(await t.upkeep(), 'waiting');
    assert.match(t.told.at(-1), /^the check CI \/ test failed/);
    setMain(t, { runs: [runOf(5, 'CI', [ended('test', 'failure')], title('#11 main'))] });
    await assertBlockedFor(t, 'CI / test');
  });

  const hundred = (make) => Array.from({ length: 100 }, (_, i) => make(i));
  const manyJobs = hundred((i) => ended(`shard ${i}`, 'success'));

  test('is another one than the check that is red on main, also when both are past the first page of jobs', async () => {
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [...manyJobs, ended('deploy', 'failure')])] });
    t.setPr({ runs: [runOf(FAILED_RUN, 'CI', [...manyJobs, ended('test', 'failure')])] });
    assert.equal(await t.upkeep(), 'fixing');
  });

  test('is found on main past the first page of its runs, and of its statuses', async () => {
    const others = hundred((i) => runOf(100 + i, 'Style', [ended('lint', 'success')]));
    const t = await withRedJobs({ runs: [...others, runOf(5, 'CI', [ended('test', 'failure')])] });
    await assertBlockedFor(t, 'CI / test');
    await fake.close();
    const status = (context, state) => ({ context, state });
    const other = await withRedJobs({});
    other.setPr({ runs: [], statuses: [status('ci/ext', 'failure')] });
    setMain(other, { statuses: [...hundred((i) => status(`ci/${i}`, 'success')), status('ci/ext', 'failure')] });
    await assertBlockedFor(other, 'ci/ext');
  });

  const NIGHTLY = { event: 'schedule' };
  for (const [what, runs, then] of [
    ['passed in a newer run of another kind', [runOf(6, 'CI', [ended('test', 'success')], NIGHTLY), runOf(5, 'CI', [ended('test', 'failure')])], 'fixing'],
    ['failed in a newer run of another kind', [runOf(6, 'CI', [ended('test', 'failure')], NIGHTLY), runOf(5, 'CI', [ended('test', 'success')])], 'blocked'],
    ['passed when the older run was started again', [runOf(6, 'CI', [ended('test', 'failure')], NIGHTLY),
      runOf(5, 'CI', [ended('test', 'success')], { run_started_at: '2030-01-01T00:00:00Z' })], 'fixing'],
    ['was skipped in the newer run, and failed before', [runOf(6, 'CI', [ended('test', 'skipped')], NIGHTLY), runOf(5, 'CI', [ended('test', 'failure')])], 'blocked'],
  ]) {
    test(`is ${then} when it ${what} on main`, async () => {
      const t = await withRedJobs({ runs });
      assert.equal(await t.upkeep(), then);
    });
  }

  test('shows its own log, though another job of the same run failed too', async () => {
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [ended('test', 'failure')])] });
    t.setPr({ runs: [runOf(FAILED_RUN, 'CI', [ended('test', 'failure'), ended('zip', 'failure')])] });
    t.setGh({ jobLogs: { 77000: 'test\tstep\tFAIL: thing is wrong', 77001: 'zip\tstep\tFAIL: no space' } });
    await assertBlockedFor(t, 'CI / test');
    const log = t.comments().find((text) => text.includes('CI failed:'));
    assert.match(log, /FAIL: thing is wrong\n```/);
    assert.doesNotMatch(log, /no space/);
  });

  const redOnMain = { runs: [runOf(5, 'CI', [ended('test', 'failure')])] };
  for (const noLog of ['failed to get run log: HTTP 410', 'log not found: 77000']) {
    test(`and on main too Blocks the card at once when gh says "${noLog}"`, async () => {
      const t = await withRedJobs(redOnMain);
      t.setGh({ fail: { 'run view': noLog } });
      await assertBlockedFor(t, 'CI / test');
      assert.ok(t.comments().some((text) => text.includes('(GitHub has no log of CI / test)')), t.comments().join('\n'));
    });
  }

  test('and on main too waits for the next poll when GitHub is down as temper asks for the log', async () => {
    const t = await withRedJobs(redOnMain);
    t.setGh({ fail: { 'run view': 'failed to get run log: HTTP 502' } });
    await assert.rejects(t.upkeep(), { name: 'HostError', kind: 'transient' });
    assert.equal((await t.getCard()).column, 'In Review');
    t.setGh({ fail: {} });
    await assertBlockedFor(t, 'CI / test');
  });

  test('on the card only goes to its fix though GitHub has no log, and the note says so', async () => {
    const t = await withRedJobs({});
    t.setGh({ fail: { 'run view': 'failed to get run log: HTTP 410' } });
    assert.equal(await t.upkeep(), 'fixing');
    assert.deepEqual(t.sent.map(([, { checks, log }]) => [checks, log]), [[['CI / test', 'Style / lint'], NO_LOG]]);
  });

  test('on the card only can be a commit status: the fix is told its name', async () => {
    const t = await withRedJobs({});
    t.setPr({ runs: [], statuses: [{ context: 'ci/ext', state: 'failure' }] });
    assert.equal(await t.upkeep(), 'fixing');
    assert.deepEqual(t.sent.map(([, { checks, log }]) => [checks, log]), [[['ci/ext'], NO_LOG]]);
  });

  test('on the card only can be a job that timed out, beside a status: the fix gets both names and the log', async () => {
    const t = await withRedJobs({});
    const timedOut = { ...runOf(FAILED_RUN, 'CI', [ended('test', 'timed_out')]), conclusion: 'timed_out' };
    const notStarted = { ...runOf(80, 'Style', []), conclusion: 'startup_failure' };
    t.setPr({ runs: [notStarted, timedOut], statuses: [{ context: 'ci/ext', state: 'failure' }] });
    assert.equal(await t.upkeep(), 'fixing');
    assert.deepEqual(t.sent.map(([, { checks, log }]) => [checks, log]),
      [[['Style', 'CI / test', 'ci/ext'], 'test\tstep\tFAIL: thing is wrong']]);
  });

  test('on the card only comes with the log of the next check when gh prints nothing for the first', async () => {
    const t = await withRedJobs({});
    t.setGh({ jobLogs: { 77000: '', 79000: 'lint\tstep\tFAIL: a long line' } });
    assert.equal(await t.upkeep(), 'fixing');
    assert.deepEqual(t.sent.map(([, { checks, log }]) => [checks, log]),
      [[['CI / test', 'Style / lint'], 'lint\tstep\tFAIL: a long line']]);
  });

  test('on the card only is told by the run that failed, not by one that passed when it ran again', async () => {
    const t = await withRedJobs({});
    t.setPr({ runs: [runOf(81, 'CI', [ended('test', 'success')]), runOf(79, 'Style', [ended('lint', 'failure')]),
      runOf(FAILED_RUN, 'CI', [ended('test', 'failure')])] });
    assert.equal(await t.upkeep(), 'fixing');
    assert.deepEqual(t.sent.map(([, { checks, log }]) => [checks, log]), [[['Style / lint'], 'lint\tstep\tFAIL: a long line']]);
  });

  test('is still named, without secrets, when hundreds failed and the log is long', async () => {
    const t = await setup({ phase: 'review' });
    const statuses = Array.from({ length: 300 }, (_, i) => ({ context: `ci/${TOKEN}/a-rather-long-name-${i}`, state: 'failure' }));
    t.setPr({ runs: [RED_RUN], statuses });
    const jobLog = () => `${'x'.repeat(12_000)}\nthe reason`;
    assert.equal(await t.upkeep({ host: { ...t.host, jobLog }, secrets: () => [TOKEN] }), 'blocked');
    const comment = t.comments().find((text) => text.includes('CI failed:'));
    assert.match(comment, /CI \/ test\nci\/\*\*\*\/a-rather-long-name-0\n[^]*xxx\nthe reason\n```/);
    assert.ok(comment.length < 9_100, String(comment.length));
  });

  test('and passes when it is run again, while temper waits for main, is ready to merge', async () => {
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [goingOn('test')])] });
    assert.equal(await t.upkeep(), 'waiting');
    t.setPr({ runs: [runOf(80, 'CI', [ended('test', 'success')])] });
    assert.equal(await t.upkeep(), 'review');
    assert.equal(t.told.at(-1), 'the pull request is ready to merge');
  });

  test('is looked at again at the next poll when GitHub does not answer about main', async () => {
    const t = await withRedJobs({ runs: [runOf(5, 'CI', [ended('test', 'failure')])] });
    const main = t.onRemote('refs/heads/main');
    const ciFor = (checks, sha) => {
      assert.equal(sha, main);
      throw new HostError(new Error('HTTP 502'));
    };
    await assert.rejects(t.upkeep({ host: { ...t.host, ciFor } }), { name: 'HostError' });
    assert.deepEqual(t.sent, []);
    await assertBlockedFor(t, 'CI / test');
  });
});

test('a conflict with main sends a card that temper holds to its fix with the files, and nobody is asked', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  moveMain(t, 'thing.txt', 'other\n');
  const sent = [];
  const before = t.comments();
  assert.equal(await t.upkeep(holdingTheCard(sent)), 'fixing');
  assert.deepEqual(sent, [['KAN-1', { reason: 'conflict', files: ['thing.txt'] }]]);
  assert.deepEqual(t.comments(), before);
  assert.deepEqual(t.pushes(), []);
});

test('a card on its way to a fix is only sent on: no merge of main, and no look at CI', async () => {
  const t = await setup({ column: 'In Review', phase: 'review' });
  moveMain(t);
  const host = { ...t.host, checks: () => assert.fail('asked for checks') };
  assert.equal(await t.upkeep({ host, finishSending: async () => true }), 'fixing');
  assert.deepEqual(t.pushes(), []);
});

test('new comments are looked for after what was half sent, and before main is merged and CI is asked', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  moveMain(t);
  const asked = [];
  const speaker = (isHalfSent) => ({
    finishSending: async () => { asked.push('half sent'); return isHalfSent; },
    takeNewComments: async (card, rec) => { asked.push(`comments of ${card.ticket} on #${rec.number}`); return 'sent'; },
  });
  const host = { ...t.host, checks: () => assert.fail('looked at CI') };
  assert.equal(await t.upkeep({ host, ...speaker(true) }), 'fixing');
  assert.deepEqual(asked.splice(0), ['half sent']);
  assert.equal(await t.upkeep({ host, ...speaker(false) }), 'fixing');
  assert.deepEqual(asked, ['half sent', 'comments of KAN-1 on #1']);
  assert.deepEqual(t.pushes(), []);
});

test('a card that is Blocked for its new comments is left at that', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  moveMain(t);
  const host = { ...t.host, checks: () => assert.fail('looked at CI') };
  assert.equal(await t.upkeep({ host, takeNewComments: async () => 'blocked' }), 'blocked');
  assert.deepEqual(t.pushes(), []);
});

for (const [what, breaks, checks, said] of [
  ['red CI', () => {}, ['fail'], /CI failed on the pull request/],
  ['a conflict', (t) => moveMain(t, 'thing.txt', 'other\n'), ['pass'], /conflicts in these files/],
]) {
  test(`${what} on a card that could not be given to the team Blocks it, and says why it could not`, async () => {
    const t = await setup({ column: 'In Review', phase: 'review', checks });
    breaks(t);
    assert.equal(await t.upkeep({ sendToTeam: async () => ({ isSent: false, whyNot: 'Its branch is gone.' }) }), 'blocked');
    const needsYou = t.comments().find((text) => text.includes('NEEDS YOU'));
    assert.match(needsYou, said);
    assert.match(needsYou, /temper could not give it to the team: Its branch is gone\./);
  });
}

for (const [what, options] of [
  ['a draft that is being built', { phase: 'building' }],
  ['a pull request that is left to the user', { column: 'Blocked', phase: 'blocked' }],
  ['a card that waits to land', { labels: ['ready-to-land'] }],
]) {
  test(`${what} is left alone: its comments are never taken`, async () => {
    const t = await setup(options);
    assert.equal(await t.upkeep({ takeNewComments: () => assert.fail('comments taken') }), 'skipped');
  });
}

for (const [phase, asked] of [['building', ['KAN-1 on #1']], ['blocked', []]]) {
  test(`more comments are asked for only while the card is with the team: ${phase}`, async () => {
    const t = await setup({ phase });
    const askedFor = [];
    await t.upkeep({ takeMoreComments: async (card, rec) => { askedFor.push(`${card.ticket} on #${rec.number}`); } });
    assert.deepEqual(askedFor, asked);
  });
}

test('a pull request merged while its card is on its way to a fix still ends the card', async () => {
  const t = await setup({ column: 'In Review', phase: 'review' });
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep({ finishSending: () => assert.fail('sent on') }), 'done');
});

test('main moved merges main in and pushes without force', async () => {
  const t = await setup({ column: 'In Review', phase: 'review', checks: ['pass'] });
  const oldTip = t.onRemote(`refs/heads/${t.branch}`);
  const main = moveMain(t);
  assert.equal(await t.upkeep({ sessions: ['s1', 's2'] }), 'updated');
  assert.deepEqual(t.told, ['the pull request is ready, and temper waits for its checks']);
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

for (const column of ['In Review', 'In Progress']) {
  test(`a conflict on a card in ${column} Blocks it and names the files`, async () => {
    const t = await setup({ column, phase: 'review', checks: ['pass'] });
    const oldTip = t.onRemote(`refs/heads/${t.branch}`);
    moveMain(t, 'thing.txt', 'other\n');
    assert.equal(await t.upkeep(), 'blocked');
    assert.equal((await t.getCard()).column, 'Blocked');
    assert.ok(t.comments().some((c) => c.includes(`Merging main into ${t.branch} conflicts in these files:\n\`\`\`text\nthing.txt\n`)),
      t.comments().join('\n'));
    assert.equal(t.onRemote(`refs/heads/${t.branch}`), oldTip, 'nothing is pushed');
    assert.equal(t.prs.get(t.card.id).phase, 'blocked');
    assert.deepEqual(t.pushes(), []);
    assert.equal(t.scratchLeft(), false);
  });
}

describe("a project's ticket", () => {
  // Its pull request goes into the project branch, on which `onProject` is a commit.
  async function ofProject(options, onProject = {}) {
    const t = await setup(options);
    git(['-C', t.seed, 'checkout', '-q', '-b', 'p']);
    for (const [file, text] of Object.entries(onProject)) commitFile(t.seed, file, text, 'another ticket');
    git(['-C', t.seed, 'push', '-q', 'origin', `p:refs/heads/${PROJECT}`]);
    t.setPr({ base: PROJECT });
    t.prs.track({ cardId: t.card.id, kind: 'project-ticket', base: PROJECT, phase: 'ci' });
    return t;
  }
  const needsYouOf = (t) => t.comments().find((text) => text.includes('NEEDS YOU'));

  test('that conflicts with the project branch names that branch', async () => {
    const t = await ofProject({}, { 'thing.txt': 'other\n' });
    assert.equal(await t.upkeep(), 'blocked');
    assert.ok(needsYouOf(t).includes(`Merging ${PROJECT} into ${t.branch} conflicts in these files`), needsYouOf(t));
  });

  test('whose check is red on the project branch too names that branch', async () => {
    const t = await ofProject({ runs: [RED_RUN] });
    t.setGh({ commits: { [t.onRemote(`refs/heads/${PROJECT}`)]: { runs: [{ ...RED_RUN, id: 5 }] } } });
    assert.equal(await t.upkeep(), 'blocked');
    assert.ok(needsYouOf(t).includes(`and it fails on ${PROJECT} too`), needsYouOf(t));
    assert.ok(needsYouOf(t).includes(`Put it right on ${PROJECT}`), needsYouOf(t));
  });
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
  test(`a draft that is ${state}: its build is stopped before the card moves and the worktree goes`, async () => {
    const t = await setup({ phase: 'building' });
    t.setPr({ state });
    const stopBuild = async (why) => {
      assert.equal(why, `its pull request was ${state.toLowerCase()}`);
      assert.equal((await t.getCard()).column, 'In Progress');
      assert.ok(existsSync(t.worktree));
      throw new Error('Kaneo is down');
    };
    await assert.rejects(t.upkeep({ stopBuild }), /Kaneo is down/);
    assert.equal((await t.getCard()).column, 'In Progress');
    assert.ok(existsSync(t.worktree));
    assert.equal(await t.upkeep(), did);
    assert.equal((await t.getCard()).column, column);
    assert.equal(existsSync(t.worktree), false);
    assert.deepEqual(t.prs.all(), []);
  });
}

test('a card that waits to land when its pull request is closed is not landing\'s any more', async () => {
  const t = await setup({ phase: 'building', labels: ['ready-to-land'] });
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'backlog');
  const card = await t.getCard();
  assert.equal(card.column, 'Backlog');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.deepEqual(t.told, ['temper has stopped, as its pull request was closed']);
});

const commitByHand = (t) => commitFile(t.worktree, 'by-hand.txt', 'mine\n', 'a commit by hand');

function assertBothKept(t, why) {
  assert.ok(t.hasBranch(), 'the branch is kept');
  assert.ok(existsSync(t.worktree), 'the worktree is kept');
  const line = `${t.branch} and its worktree are kept: ${why}`;
  assert.ok(t.lines.some((l) => l.includes(line)), t.lines.join('\n'));
}

function assertNoLaterTry(t) {
  assert.deepEqual(t.left.all(), []);
  assert.ok(!t.lines.some((line) => line.includes('tries again')), t.lines.join('\n'));
}

function assertBothRemoved(t) {
  assert.equal(t.hasBranch(), false, 'the branch is deleted');
  assert.equal(existsSync(t.worktree), false, 'the worktree is removed');
}

function deleteBranchOnGithub(t) {
  git(['--git-dir', t.remote, 'update-ref', '-d', `refs/heads/${t.branch}`]);
}

for (const [state, phase] of [['CLOSED', 'blocked'], ['CLOSED', 'building'], ['MERGED', 'review']]) {
  test(`a commit made by hand is kept when a ${phase} pull request is ${state.toLowerCase()}`, async () => {
    const t = await setup({ phase });
    commitByHand(t);
    t.setPr({ state });
    await t.upkeep();
    assertBothKept(t, 'it has commits that GitHub lacks');
    assertNoLaterTry(t);
  });
}

test('a squash merge whose branch GitHub deleted is cleaned up', async () => {
  const t = await setup({ phase: 'review' });
  moveMain(t, 'thing.txt', 'one\n');
  deleteBranchOnGithub(t);
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assertBothRemoved(t);
});

test('a branch that GitHub is ahead of is cleaned up', async () => {
  const t = await setup({ phase: 'review' });
  git(['-C', t.seed, 'fetch', '-q', 'origin', t.branch]);
  git(['-C', t.seed, 'checkout', '-q', '--detach', `origin/${t.branch}`]);
  commitFile(t.seed, 'more.txt', 'more\n', 'more on GitHub');
  git(['-C', t.seed, 'push', '-q', 'origin', `HEAD:refs/heads/${t.branch}`]);
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assertBothRemoved(t);
});

test('a commit that the stopped build pushed last is on GitHub, so its branch goes', async () => {
  const t = await setup({ phase: 'building' });
  commitByHand(t);
  t.setPr({ state: 'CLOSED' });
  const stopBuild = async () => { git(['-C', t.clone, 'push', '-q', 'origin', t.branch]); };
  assert.equal(await t.upkeep({ stopBuild }), 'backlog');
  assertBothRemoved(t);
});

test('both are kept for a later try when GitHub cannot say what the pull request held', async () => {
  const t = await setup({ phase: 'review' });
  const tip = git(['-C', t.clone, 'rev-parse', t.branch]);
  git(['--git-dir', t.remote, 'update-ref', '-d', 'refs/pull/1/head']);
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'backlog');
  assertBothKept(t, 'temper could not compare it with GitHub: ');
  assert.ok(t.lines.some((line) => line.endsWith(', and tries again')), t.lines.join('\n'));
  assert.deepEqual(t.prs.all(), []);
  const { id: cardId, projectId } = t.card;
  assert.deepEqual(t.left.all(), [{ cardId, projectId, branch: t.branch, number: 1, url: URL, tip }]);
});

test('the branch is noted for a later try before the pull request is forgotten, as temper can be killed in between', async () => {
  const t = await setup({ phase: 'review' });
  git(['--git-dir', t.remote, 'update-ref', '-d', 'refs/pull/1/head']);
  t.setPr({ state: 'MERGED' });
  const followedAtNote = [];
  await t.upkeep({ left: { add: () => followedAtNote.push(t.prs.all().length) } });
  assert.deepEqual([followedAtNote, t.prs.all()], [[1], []]);
});

test('both are kept when git cannot say whether the branch is there', async () => {
  const t = await setup({ phase: 'review' });
  const ref = join(t.clone, '.git', 'refs', 'heads', t.branch);
  const tip = readFileSync(ref, 'utf8');
  writeFileSync(ref, 'not a commit\n');
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'backlog');
  writeFileSync(ref, tip);
  assertBothKept(t, 'temper could not compare it with GitHub');
  assertNoLaterTry(t);
});

test('both are kept when git may not read the branch', async () => {
  const t = await setup({ phase: 'review' });
  const ref = join(t.clone, '.git', 'refs', 'heads', t.branch);
  chmodSync(ref, 0o000);
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'backlog');
  chmodSync(ref, 0o644);
  assertBothKept(t, 'temper could not compare it with GitHub');
  assertNoLaterTry(t);
});

test('a branch that is gone from the clone already leaves nothing to keep', async () => {
  const t = await setup({ phase: 'review' });
  git(['-C', t.clone, 'worktree', 'remove', t.worktree]);
  git(['-C', t.clone, 'branch', '-q', '-D', t.branch]);
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'backlog');
  assert.ok(!t.lines.some((l) => l.includes('are kept')), t.lines.join('\n'));
});

const deleteCard = (t) => { fake.state.tasks = fake.state.tasks.filter(({ id }) => id !== t.card.id); };

for (const state of ['MERGED', 'CLOSED']) {
  test(`a pull request whose card was deleted is followed until it is ${state.toLowerCase()}`, async () => {
    const t = await setup({ phase: 'building', checks: ['fail'] });
    deleteCard(t);
    assert.equal(await t.upkeep(), 'cardless');
    assert.equal(t.prs.all().length, 1);
    assert.ok(existsSync(t.worktree));
    t.setPr({ state });
    const stopped = [];
    assert.equal(await t.upkeep({ stopBuild: async (why) => { stopped.push(why); } }), 'cardless');
    assert.deepEqual(stopped, [`its pull request was ${state.toLowerCase()}`]);
    assertBothRemoved(t);
    assert.deepEqual(t.prs.all(), []);
  });
}

test('commits that GitHub lacks are kept, also when the card was deleted', async () => {
  const t = await setup({ phase: 'building' });
  commitByHand(t);
  deleteCard(t);
  t.setPr({ state: 'CLOSED' });
  assert.equal(await t.upkeep(), 'cardless');
  assertBothKept(t, 'it has commits that GitHub lacks');
});

test('a Kaneo that is down has not deleted the card', async () => {
  const t = await setup({ phase: 'review' });
  t.setPr({ state: 'MERGED' });
  await fake.close();
  fake = undefined;
  await assert.rejects(t.upkeep(), { name: 'KaneoError' });
  assert.equal(t.prs.all().length, 1);
  assert.ok(existsSync(t.worktree));
  assert.ok(t.hasBranch());
});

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
  const tip = t.onRemote(`refs/heads/${PROJECT}`);
  assert.equal(await t.upkeep(), 'waiting');
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), tip, 'main comes in elsewhere, once the gates have passed');
  t.setPr({ state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assert.equal((await t.getCard()).column, 'Done');
  assert.equal(existsSync(t.worktree), false);
  assert.equal(t.hasBranch(), false, 'the project branch is deleted from the clone');
  assert.deepEqual(t.prs.all(), []);
});
