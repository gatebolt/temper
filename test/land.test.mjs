import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { makeBare, makeRepo, refsOf } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { fakeGh, fakeGhEnv } from './helpers/fake-gh.mjs';
import { IDENTITY, bootBoard } from './helpers/board-fixture.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { githubHost } from '../lib/githost/github.ts';
import { HostError } from '../lib/githost/host-error.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { prStore } from '../lib/prs.ts';
import { landCard, openProjectPr } from '../lib/land.ts';
import { upkeepPr } from '../lib/upkeep.ts';
import { NOTHING_YET } from '../lib/team/core/ticket/built-so-far.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { goOnText } from './helpers/needs-you-choices.mjs';

const TOKEN = 'tok-LAND-SECRET-123';
sealProcessEnv();
Object.assign(process.env, IDENTITY);
const git = (args) =>
  hermeticGit(['-c', 'commit.gpgsign=false', ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const CARD_ONLY = 'test ! -f thing.txt';
const REVIEW =
  '## Review record\n\n- Adds the thing.\n- Checked: gates green, live run passed.\n\n## Activity\n\n- started';
const PROJECT = 'project/kan-1-ship-it';

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

function commitFile(dir, file, text, message) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(['-C', dir, 'add', '-A']);
  git(['-C', dir, 'commit', '-q', '-m', message]);
}

// A bare repo stands in for GitHub; the clone is the watcher's. `kind` 'ticket' is a parentless card with its own
// PR; 'project' is a story under an epic under Initiative KAN-1, whose branch is PROJECT.
async function setup({ gates = 'true', kind = 'ticket', column = 'In Progress' } = {}) {
  const lines = [];
  const booted = await bootBoard(TOKEN, { prefix: 'temper-land-', events: (l) => lines.push(l) });
  ({ fake } = booted);
  const { base, home, project, board } = booted;
  const add = (title, col, labels, description = '') =>
    fake.state.addTask({ projectId: project.id, title, column: col, labels, description });
  let initiative;
  let epic;
  let card;
  if (kind === 'ticket') {
    card = add('Add thing', column, ['type:story', 'ready-to-land'], REVIEW);
  } else {
    initiative = add('Ship it', 'In Progress', ['type:initiative'], '## Wrap-up\n\nShipped it all.\n');
    epic = add('The epic', 'In Progress', ['type:epic']);
    fake.state.addRelation(initiative.id, epic.id, 'subtask');
    card = add('Add thing', column, ['type:story', 'ready-to-land'], REVIEW);
    fake.state.addRelation(epic.id, card.id, 'subtask');
  }

  const remote = makeBare(join(base, 'github.git'));
  const seed = makeRepo(join(base, 'seed'), { remote,
    files: { 'README.md': '# app\n', '.claude/temper.md': `# temper\n\n- Gates: ${gates}\n- Commits: lowercase\n` } });
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  if (kind === 'project') git(['-C', seed, 'push', '-q', 'origin', `main:refs/heads/${PROJECT}`]);
  const clone = join(base, 'clone');
  git(['clone', '-q', remote, clone]);
  appendFileSync(join(clone, '.git', 'info', 'exclude'), '.claude/worktrees/\n');

  const slug = `kan-${card.number}-add-thing`;
  const branch = `feat/${slug}`;
  const worktree = join(clone, '.claude', 'worktrees', slug);
  const from = kind === 'project' ? `origin/${PROJECT}` : 'origin/main';
  git(['-C', clone, 'worktree', 'add', '-q', '-b', branch, worktree, from]);
  commitFile(worktree, 'thing.txt', 'one\n', 'task one');
  commitFile(worktree, 'thing.txt', 'one\ntwo\n', 'task two');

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
  const gh = fakeGh(join(base, 'bin'), stateFile);
  const mirror = join(base, 'mirror.git');
  const host = githubHost({ repo: 'o/app', remote, gh, mirror,
    env: { ...fakeGhEnv(stateFile), PATH: `${join(base, 'gitbin')}:${process.env.PATH}` } });
  const prs = prStore(join(home, '.local', 'state', 'temper-watch', 'prs.json'));
  const target = kind === 'project' ? PROJECT : 'main';

  const ticket = `KAN-${card.number}`;
  const getCard = () => board.getCard(card.id);
  const told = [];
  const askedToFix = [];
  const onTheCard = {
    tell: async (_card, { now }) => { told.push(now); },
    block: (c, needs) =>
      board.moveCard(c.id, 'Blocked', needsYouText(needs, { card: ticket, builtSoFar: needs.built ?? NOTHING_YET })),
    sendToTeam: async (_card, { failure }) => { askedToFix.push(failure); return { isSent: false, whyNot: null }; },
    finishSending: async () => false,
    takeNewComments: async () => 'none',
    takeMoreComments: async () => {},
    isHeld: () => true,
  };
  const land = (over = {}) => getCard().then((c) => landCard({
    card: c, board, clone, host, target, projectId: project.id, home, prs, events: (l) => lines.push(l),
    secrets: () => [], ...onTheCard, ...over }));
  const upkeep = () => {
    host.fetch();
    return upkeepPr({ rec: prs.get(card.id), board, host, clone, prs, home, events: (l) => lines.push(l),
      secrets: () => [], ...onTheCard });
  };
  const ghCalls = () => (existsSync(`${stateFile}.calls`)
    ? readFileSync(`${stateFile}.calls`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return {
    board, project, base, home, told, askedToFix, clone, remote, seed, worktree, branch, lines, land, upkeep, getCard, ticket, epic, initiative,
    card, host, prs, stateFile, mirror,
    ghState: () => JSON.parse(readFileSync(stateFile, 'utf8')),
    prCreates: () => ghCalls().filter(([a, b]) => a === 'pr' && b === 'create'),
    pushes: () => (existsSync(gitLog) ? readFileSync(gitLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
      .filter((argv) => argv.includes('push')),
    onRemote: (ref) => {
      try { return git(['--git-dir', remote, 'rev-parse', '--verify', '-q', ref]); } catch { return null; }
    },
    comments: (id = card.id) => fake.state.comments.filter((c) => c.taskId === id).map((c) => c.content),
    tipInClone: () => {
      try { return git(['-C', clone, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`]); } catch { return null; }
    },
    scratchLeft: () => {
      const d = join(home, '.local', 'state', 'temper-watch', 'land');
      return existsSync(d) && readdirSync(d).length > 0;
    },
  };
}

test('a ticket is pushed and a PR opened', async () => {
  const t = await setup();
  const tip = git(['-C', t.clone, 'rev-parse', t.branch]);
  const result = await t.land({ sessions: ['s1', 's2'] });
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.pr, { number: 1, url: 'https://github.com/o/app/pull/1' });

  assert.equal(t.onRemote(`refs/heads/${t.branch}`), tip);
  assert.equal(t.onRemote('refs/heads/main'), git(['-C', t.seed, 'rev-parse', 'main']), 'main is untouched');
  const [pr] = t.ghState().prs;
  assert.equal(pr.head, t.branch);
  assert.equal(pr.base, 'main');
  assert.equal(pr.title, 'feat(KAN-1): add thing', 'a ticket PR is titled feat(KAN-1): …');
  assert.match(pr.body, /Adds the thing\.\n- Checked: gates green, live run passed\./);
  assert.match(pr.body, /\n\nTemper-Card: KAN-1\nTemper-Sessions: s1, s2\n$/, 'the body ends with the trailers');
  assert.doesNotMatch(pr.body, /## Activity/);

  const card = await t.getCard();
  assert.match(card.description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1$/m);
  assert.match(card.description, /## Review record\n\n- Adds the thing\./, 'the description keeps its record');
  assert.equal(card.column, 'In Progress');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.ok(t.comments().some((c) => c.includes('https://github.com/o/app/pull/1')), t.comments().join('\n'));
  assert.deepEqual(t.prs.all(), [{ cardId: t.card.id, projectId: t.project.id, repo: 'o/app', number: 1,
    url: 'https://github.com/o/app/pull/1', branch: t.branch, kind: 'ticket', phase: 'ci' }]);
  assert.ok(existsSync(t.worktree), 'the ticket keeps its worktree until its PR is merged');
  assert.equal(t.scratchLeft(), false, 'the scratch clone is removed');
});

test('the PR comment says which temper opened it, and the description only the link', async () => {
  for (const [version, said] of [['0.17.0', '0.17.0'], [null, 'unknown']]) {
    const t = await setup();
    await t.land({ version });
    assert.ok(t.comments().includes(`🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper ${said}`),
      t.comments().join('\n'));
    assert.doesNotMatch((await t.getCard()).description, /Opened by/);
    await fake.close();
  }
});

test('the project PR\'s comment says which temper opened it', async () => {
  const t = await setup({ kind: 'project' });
  await openProjectPr({ initiative: await t.board.getCard(t.initiative.id), board: t.board, host: t.host,
    branch: PROJECT, prs: t.prs, projectId: t.project.id, version: '0.17.0' });
  assert.ok(t.comments(t.initiative.id)
    .includes('🔧 temper: PR: https://github.com/o/app/pull/1\nOpened by temper 0.17.0'));
});

// The draft that the team's backup opened and tracked.
function trackDraft(t) {
  const state = t.ghState();
  state.prs.push({ number: 5, head: t.branch, base: 'main', url: 'https://github.com/o/app/pull/5', state: 'OPEN',
    checks: [], title: 'feat(KAN-1): add thing', body: 'old', draft: true });
  writeFileSync(t.stateFile, JSON.stringify(state));
  // GitHub keeps the pull request's head here.
  git(['--git-dir', t.remote, 'update-ref', 'refs/pull/5/head', t.onRemote(`refs/heads/${t.branch}`) ?? 'refs/heads/main']);
  t.prs.track({ cardId: t.card.id, projectId: t.project.id, repo: 'o/app', number: 5,
    url: 'https://github.com/o/app/pull/5', branch: t.branch, kind: 'ticket', phase: 'building' });
}

const setDraft = (t, changes) => {
  const { prs, ...state } = t.ghState();
  writeFileSync(t.stateFile, JSON.stringify({ ...state, prs: prs.map((pr) => ({ ...pr, ...changes })) }));
};

test('the open draft gets its title and text and is marked ready', async () => {
  const t = await setup();
  trackDraft(t);
  const result = await t.land({ sessions: ['s1'] });
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(t.prCreates(), []);
  assert.equal(result.pr.number, 5);
  assert.match((await t.getCard()).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/5$/m);
  assert.deepEqual(t.prs.all().map((r) => [r.number, r.phase]), [[5, 'ci']]);
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.draft, pr.title], [false, 'feat(KAN-1): add thing']);
  assert.match(pr.body, /^- Adds the thing\.\n[^]*\n\nTemper-Card: KAN-1\nTemper-Sessions: s1\n$/);
  assert.deepEqual(t.told, ['the team is done, and temper runs the gates',
    'the pull request is ready, and temper waits for its checks']);
});

for (const [state, said] of [
  ['CLOSED', 'temper has stopped, as its pull request was closed'], ['MERGED', 'the pull request is merged'],
]) {
  test(`a draft that is ${state} while the gates run is left to upkeep: nothing is opened or pushed`, async () => {
    const t = await setup();
    trackDraft(t);
    const tell = async (_card, { now }) => {
      t.told.push(now);
      if (now.endsWith('runs the gates')) setDraft(t, { state });
    };
    const result = await t.land({ tell });
    assert.equal(result.skip, true);
    assert.deepEqual(t.ghState().prs.map((pr) => [pr.number, pr.state, pr.draft]), [[5, state, true]]);
    assert.deepEqual(t.pushes(), []);
    const card = await t.getCard();
    assert.equal(card.column, 'In Progress');
    assert.ok(card.labels.includes('ready-to-land'));
    assert.equal(t.prs.get(t.card.id).phase, 'building');
    assert.equal(t.told.at(-1), said);
  });
}

const pushFromClone = (t) => git(['-C', t.clone, 'push', '-q', 'origin', t.branch]);

function pushSomebodysCommit(t) {
  git(['-C', t.seed, 'fetch', '-q', 'origin']);
  git(['-C', t.seed, 'checkout', '-q', t.branch]);
  commitFile(t.seed, 'theirs.txt', 'theirs\n', 'their commit');
  git(['-C', t.seed, 'push', '-q', 'origin', t.branch]);
}

const landWhileTheDraftCloses = (t) => t.land({
  tell: async (_card, { now }) => { if (now.endsWith('runs the gates')) setDraft(t, { state: 'CLOSED' }); },
});

test('a draft closed while the gates run keeps its branch when GitHub lacks its newest commits', async () => {
  const t = await setup();
  pushFromClone(t);
  commitFile(t.worktree, 'last.txt', 'last\n', 'the last commit');
  trackDraft(t);
  const tip = t.tipInClone();
  await landWhileTheDraftCloses(t);
  assert.equal(await t.upkeep(), 'backlog');
  assert.equal(t.tipInClone(), tip);
});

test('a draft closed while the gates run loses its branch when GitHub has every commit', async () => {
  const t = await setup();
  pushFromClone(t);
  trackDraft(t);
  await landWhileTheDraftCloses(t);
  assert.equal(await t.upkeep(), 'backlog');
  assert.equal(t.tipInClone(), null);
});

test('a pull request merged after somebody else pushed keeps the commits that temper could not push', async () => {
  const t = await setup();
  pushFromClone(t);
  pushSomebodysCommit(t);
  commitFile(t.worktree, 'ours.txt', 'ours\n', 'our last commit');
  trackDraft(t);
  const tip = t.tipInClone();
  assert.equal((await t.land()).ok, false);
  setDraft(t, { state: 'MERGED' });
  assert.equal(await t.upkeep(), 'done');
  assert.equal(t.tipInClone(), tip);
});

test('a draft closed just before the push stays closed, with every commit on GitHub, and upkeep moves its card', async () => {
  const t = await setup();
  trackDraft(t);
  const tip = t.tipInClone();
  const host = { ...t.host, push: (...args) => { setDraft(t, { state: 'CLOSED' }); t.host.push(...args); } };
  assert.equal((await t.land({ host })).skip, true);
  assert.equal(await t.upkeep(), 'backlog');
  assert.deepEqual(t.ghState().prs.map((pr) => [pr.number, pr.state, pr.draft]), [[5, 'CLOSED', true]]);
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), tip);
  assert.equal(t.tipInClone(), null);
  const card = await t.getCard();
  assert.equal(card.column, 'Backlog');
  assert.ok(!card.labels.includes('ready-to-land'));
});

test('a rebuilt card whose older pull request is closed gets a new one', async () => {
  const t = await setup();
  trackDraft(t);
  setDraft(t, { state: 'CLOSED' });
  t.prs.drop(t.card.id);
  const result = await t.land();
  assert.equal(result.pr?.number, 6);
});

test('one request that Kaneo does not answer is waited for, and the card still lands', async () => {
  const t = await setup();
  let isLost = true;
  const tell = async (_card, { now }) => {
    if (isLost) {
      isLost = false;
      throw new KaneoError({ status: 0, code: 'NETWORK', message: 'Kaneo request failed: socket hang up' });
    }
    t.told.push(now);
  };
  const first = await t.land({ tell });
  assert.equal(first.skip, true);
  assert.match(t.told.at(-1), /^temper waits for Kaneo, and tries again at every poll: .*socket hang up/);
  const card = await t.getCard();
  assert.equal(card.column, 'In Progress');
  assert.ok(card.labels.includes('ready-to-land'));
  assert.equal((await t.land({ tell })).ok, true);
});

test('a red gate Blocks the ticket, and its draft stays as it was', async () => {
  const t = await setup({ gates: CARD_ONLY });
  const draft = { number: 5, head: t.branch, base: 'main', url: 'https://github.com/o/app/pull/5', state: 'OPEN', checks: [],
    title: 'a draft', body: 'old', draft: true };
  writeFileSync(t.stateFile, JSON.stringify({ ...t.ghState(), prs: [draft] }));
  const result = await t.land();
  assert.equal(result.ok, false);
  const card = await t.getCard();
  assert.equal(card.column, 'Blocked');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.ok(t.comments().some((c) => c.includes(`temper could not land the card:\n\`\`\`text\ngate failed: ${CARD_ONLY}`)), t.comments().join('\n'));
  assert.ok(t.comments().some((c) => c.includes(`Finish the work on the branch ${t.branch} in your own clone`)));
  assert.deepEqual(t.ghState().prs, [draft]);
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null, 'nothing is pushed');
  assert.deepEqual(t.prCreates(), []);
  assert.deepEqual(t.prs.all(), []);
  assert.equal(t.scratchLeft(), false);
});

// What the watcher gives the land for a card that temper holds.
const holdingTheCard = (sent) => ({ sendToTeam: async (card, work) => { sent.push([card.ticket, work]); return { isSent: true, whyNot: null }; } });

for (const [what, gates, over, detail] of [
  ['fails', CARD_ONLY, {}, `gate failed: ${CARD_ONLY}`],
  ['times out', `${CARD_ONLY} || sleep 30`, { gateTimeoutMs: 500 }, `gate timed out: ${CARD_ONLY} || sleep 30`],
]) {
  test(`a gate that ${what} sends a card that temper holds to its fix, and nobody is asked`, async () => {
    const t = await setup({ gates });
    const sent = [];
    const result = await t.land({ ...over, ...holdingTheCard(sent) });
    assert.deepEqual(result, { ok: false, reason: detail });
    assert.deepEqual(sent, [[t.ticket, { kind: 'landing-failed', failure: { reason: 'land-failed', detail } }]]);
    assert.equal((await t.getCard()).column, 'In Progress');
    assert.ok(!t.comments().some((c) => c.includes('NEEDS YOU')));
    assert.deepEqual(t.pushes(), []);
    assert.equal(t.scratchLeft(), false);
  });
}

test('a card that could not be given to the team is told why, after what stopped the land', async () => {
  const t = await setup({ gates: CARD_ONLY });
  await t.land({ sendToTeam: async () => ({ isSent: false, whyNot: 'Its branch is gone.' }) });
  const needsYou = t.comments().find((text) => text.includes('NEEDS YOU'));
  assert.match(needsYou, /temper could not land the card:[^]*gate failed: [^]*temper could not give it to the team: Its branch is gone\./);
});

test('what a failed gate said reaches the fix without the secrets in it, those in its command too', async () => {
  const [inTheError, inTheCommand] = ['ghp-secret-token', 'key-in-the-gates-line'];
  const t = await setup({ gates: `test ! -f said.txt || (cat said.txt >&2 && false ${inTheCommand})` });
  commitFile(t.worktree, 'said.txt', `error: ${'x'.repeat(186)} ${inTheError}\n`, 'what the gate says');
  const sent = [];
  await t.land({ secrets: () => [inTheError, inTheCommand], ...holdingTheCard(sent) });
  const [[, { failure: { detail } }]] = sent;
  assert.match(detail, /^gate failed: test ! -f said\.txt \|\| \(cat said\.txt >&2 && false \*\*\*\): error: x+ \*\*\*$/);
});

describe('a gate that is red on the card', () => {
  const RED = 'echo "error: it is broken" >&2 && false';
  const onMain = (t, lines) => t.lines.filter((line) => line.includes('on main: ')).length === lines;

  async function assertBlocked(t, result, reason) {
    assert.equal(result.ok, false);
    assert.match(result.reason, reason);
    const card = await t.getCard();
    assert.equal(card.column, 'Blocked');
    assert.ok(!card.labels.includes('ready-to-land'));
    assert.deepEqual(t.askedToFix, [], 'no fix is asked for');
    assert.deepEqual(t.pushes(), []);
    assert.equal(t.scratchLeft(), false);
  }
  const needsYou = (t) => t.comments().find((text) => text.includes('NEEDS YOU'));

  test('and on main too Blocks the card, with its error and how to go on once main is right', async () => {
    const t = await setup({ gates: RED });
    await assertBlocked(t, await t.land(), /^this gate fails on main too, so temper starts no fix: echo .*: error: it is broken$/);
    assert.ok(needsYou(t).includes('temper could not land the card:\n```text\nthis gate fails on main too'), needsYou(t));
    assert.ok(needsYou(t).includes(goOnText('temper', ['Put the gate right on main'])), needsYou(t));
    assert.match(needsYou(t), /\*\*C: Finish it yourself\*\*\n1\. Finish the work on the branch feat\/kan-1-add-thing in your own clone/);
    assert.match(needsYou(t), /\*\*D: Start again with a new card\*\*\n1\. Make a new card/);
    assert.equal(t.told.at(-1), 'a gate failed, and temper runs the gates on main to see whether it fails there too');
  });

  test('and hangs on main too Blocks the card', async () => {
    const t = await setup({ gates: 'sleep 30' });
    await assertBlocked(t, await t.land({ gateTimeoutMs: 100 }), /^this gate fails on main too, .*: sleep 30: it timed out$/);
  });

  test('is judged by the newest commit of main, which the clone has not seen', async () => {
    const t = await setup({ gates: 'test ! -f broken.txt && test ! -f thing.txt' });
    commitFile(t.seed, 'broken.txt', 'broken\n', 'break main');
    git(['-C', t.seed, 'push', '-q', 'origin', 'main']);
    await assertBlocked(t, await t.land(), /fails on main too/);
  });

  test('stops nothing when only a later gate is red on main, and that one is not run there', async () => {
    const t = await setup({ gates: `${CARD_ONLY}; ${RED}` });
    await t.land();
    assert.deepEqual(t.askedToFix, [{ reason: 'land-failed', detail: `gate failed: ${CARD_ONLY}` }]);
    assert.ok(onMain(t, 1), t.lines.join('\n'));
  });

  test('Blocks the card when a gate before it fails on main, as nobody can tell', async () => {
    const t = await setup({ gates: `test -f thing.txt; ${CARD_ONLY}` });
    await assertBlocked(t, await t.land(),
      /^gate failed: test ! -f thing\.txt\ntemper cannot tell whether it fails on main too, so it starts no fix: another gate before it fails there: test -f thing\.txt$/);
    assert.match(needsYou(t), /\n1\. Put the gate right on main\n2\. Move the card to Ready\n/);
  });

  test('Blocks the card when the gates cannot run on main', async () => {
    const t = await setup({ gates: CARD_ONLY });
    const real = join(dirname(import.meta.dirname), 'bin', 'temper-gates');
    const once = join(t.base, 'ran-once');
    const program = fakeBin(join(t.base, 'gatebin'), 'gates',
      `#!/bin/sh\nif [ -e "${once}" ]; then echo "temper-gates: no space left" >&2; exit 2; fi\ntouch "${once}"\nexec "${process.execPath}" "${real}" "$@"\n`);
    await assertBlocked(t, await t.land({ gatesCommand: [program] }),
      /cannot tell whether it fails on main too, so it starts no fix: the gates could not run there: temper-gates: no space left$/);
    assert.ok(needsYou(t).includes(goOnText('temper')), needsYou(t));
  });

  test('is a fix, with main\'s gates never run, when only the card\'s own Gates: line has it', async () => {
    const t = await setup();
    commitFile(t.worktree, '.claude/temper.md', `# temper\n\n- Gates: true; ${RED}\n`, 'add a gate');
    await t.land();
    assert.deepEqual(t.askedToFix.map(({ detail }) => detail),
      [`gate failed (the card's Gates: line): ${RED}: error: it is broken`]);
    assert.ok(!t.told.some((now) => now.includes('runs the gates on main')), t.told.join('\n'));
    assert.ok(onMain(t, 0), t.lines.join('\n'));
    assert.equal(t.scratchLeft(), false);
  });

  test('waits for the next poll when GitHub is down as temper asks about main', async () => {
    const t = await setup({ gates: CARD_ONLY });
    let fetches = 0;
    const fetch = () => {
      fetches += 1;
      if (fetches === 2) throw new HostError(new Error('HTTP 502'));
      t.host.fetch();
    };
    const result = await t.land({ host: { ...t.host, fetch } });
    assert.equal(result.skip, true);
    assert.ok((await t.getCard()).labels.includes('ready-to-land'));
    assert.deepEqual(t.askedToFix, []);
    assert.equal(t.scratchLeft(), false);
  });

  test('has the secrets taken out of what it says on main, before that is cut to size', async () => {
    const secret = 'ghp-secret-token';
    const t = await setup({ gates: `echo "error: ${'x'.repeat(186)} ${secret}" >&2 && false` });
    const result = await t.land({ secrets: () => [secret] });
    assert.match(result.reason, /fails on main too.*x \*\*\*$/);
    assert.doesNotMatch([result.reason, ...t.comments()].join('\n'), /ghp/);
  });

  test('leaves the card labelled when temper is stopped while the gates run on main', async () => {
    const t = await setup({ gates: `${CARD_ONLY} || exit 1 && sleep 30 && false` });
    const controller = new AbortController();
    const landing = t.land({ signal: controller.signal, killGraceMs: 300 });
    await waitFor(() => t.told.at(-1)?.includes('runs the gates on main'), 'the gates to run on main');
    controller.abort();
    assert.equal((await landing).aborted, true);
    assert.ok((await t.getCard()).labels.includes('ready-to-land'));
    assert.deepEqual(t.askedToFix, []);
    assert.equal(t.scratchLeft(), false);
  });
});

test('gates that could not run Block the land, and start no fix', async () => {
  const t = await setup();
  const result = await t.land({ gatesCommand: [join(t.base, 'no-such-program')] });
  assert.match(result.reason, /^gates could not run: /);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.deepEqual(t.askedToFix, []);
});

test("a failed gate's error is redacted before it is cut to size", async () => {
  const secret = 'ghp-secret-token';
  const t = await setup({ gates: 'test ! -f said.txt || (cat said.txt >&2 && false)' });
  commitFile(t.worktree, 'said.txt', `error: ${'x'.repeat(186)} ${secret}\n`, 'what the gate says');
  const result = await t.land({ secrets: () => [secret] });
  assert.match(result.reason, /gate failed: .*x \*\*\*$/);
  assert.doesNotMatch([result.reason, ...t.comments()].join('\n'), /ghp/);
});

test("an empty Gates: line on main blocks the card, and no gate runs", async () => {
  const t = await setup({ gates: '' });
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /the Gates: line on main names no command: write "- Gates: none" for no gates/);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null, 'nothing is pushed');
});

test("a card that empties its own Gates: line is Blocked, and nothing is pushed", async () => {
  const t = await setup();
  commitFile(t.worktree, '.claude/temper.md', '# temper\n\n- Gates:\n', 'drop the gates');
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /the card's Gates: line names no command: write "- Gates: none" for no gates/);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null, 'nothing is pushed');
});

test('the gates get the scratch clone, main\'s Gates: line and a compose project, and never the Kaneo token',
  async () => {
  const t = await setup();
  const argsFile = join(t.base, 'gate-args');
  const fakeGates = fakeBin(join(t.base, 'gatebin'), 'gates',
    `#!/bin/sh\nprintf '%s\\n' "$@" "gh=\${GH_TOKEN:-none}\${GITHUB_TOKEN:-}\${GH_ENTERPRISE_TOKEN:-}\${GH_HOST:-}" `
    + `"token=\${TEMPER_KANEO_TOKEN:-none}" >> "${argsFile}"\n`);
  const result = await t.land({ gatesCommand: [fakeGates], env: { ...process.env, TEMPER_KANEO_TOKEN: TOKEN,
    GH_TOKEN: 'gh-secret', GITHUB_TOKEN: 'gh-secret', GH_ENTERPRISE_TOKEN: 'gh-secret', GH_HOST: 'github.com' } });
  assert.equal(result.ok, true, result.reason);
  const args = readFileSync(argsFile, 'utf8').trim().split('\n');
  const flag = (name) => args[args.indexOf(name) + 1];
  assert.match(flag('--cwd'), /\/\.local\/state\/temper-watch\/land\//);
  assert.equal(flag('--gates'), 'true');
  assert.equal(flag('--compose-project'), 'temper-kan-1-land');
  assert.equal(args.at(-2), 'gh=none');
  assert.equal(args.at(-1), 'token=none');
});

test('a stop signal mid-gates leaves the card labelled for the next land, and nothing is pushed', async () => {
  const t = await setup({ gates: 'sleep 30' });
  const controller = new AbortController();
  const landing = t.land({ signal: controller.signal, killGraceMs: 300 });
  await new Promise((r) => setTimeout(r, 500));
  controller.abort();
  const result = await landing;
  assert.equal(result.aborted, true);
  assert.equal(t.told.at(-1), 'temper was stopped while it ran the gates, and runs them again once it is started');
  const card = await t.getCard();
  assert.equal(card.column, 'In Progress');
  assert.ok(card.labels.includes('ready-to-land'));
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null);
  assert.ok(t.lines.some((l) => l.includes('the watcher is stopping; the card stays labelled')), t.lines.join('\n'));
  assert.equal(t.scratchLeft(), false);
});

test('repo config that would run a command blocks the land, and nothing is pushed', async () => {
  const t = await setup();
  git(['-C', t.clone, 'config', 'filter.evil.smudge', `touch ${join(t.base, 'pwned')}`]);
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /filter\.evil\.smudge/);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null);
  assert.equal(existsSync(join(t.base, 'pwned')), false);
  assert.deepEqual(t.askedToFix, []);
});

test('a clone whose origin is not the host\'s remote blocks the land', async () => {
  const t = await setup();
  const elsewhere = makeBare(join(t.base, 'elsewhere.git'));
  git(['-C', t.clone, 'remote', 'set-url', 'origin', elsewhere]);
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /remote\.origin\.url/);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.equal(refsOf(elsewhere), '');
});

test('a labelled ticket in Done or Blocked is skipped and unlabelled', async () => {
  for (const column of ['Done', 'Blocked']) {
    const t = await setup({ column });
    const result = await t.land();
    assert.equal(result.skip, true, column);
    assert.deepEqual(t.told, [`temper has stopped, as the card was moved to ${column}`]);
    assert.ok(!(await t.getCard()).labels.includes('ready-to-land'));
    assert.equal(t.onRemote(`refs/heads/${t.branch}`), null);
    await fake.close();
  }
});

test("a project card's squash commit is conventional and lists every session", async () => {
  const t = await setup({ kind: 'project' });
  const tip = git(['-C', t.clone, 'rev-parse', t.branch]);
  const result = await t.land({ sessions: ['s1', 's2'] });
  assert.equal(result.ok, true, result.reason);
  assert.equal(git(['--git-dir', t.remote, 'log', '-1', '--format=%s', PROJECT]), 'feat(KAN-3): add thing');
  assert.equal(git(['--git-dir', t.remote, 'log', '-1', '--format=%(trailers:only,unfold)', PROJECT]),
    `Temper-Card: KAN-3\nTemper-Sessions: s1, s2\nTemper-Branch-Tip: ${tip}`);
});

test('a card with no recorded sessions gets no Temper-Sessions line', async () => {
  const t = await setup();
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.match(t.ghState().prs[0].body, /\n\nTemper-Card: KAN-1\n$/);
});

test('a bug card\'s PR is a fix', async () => {
  const t = await setup();
  await t.board.unlabel(t.card.id, 'type:story');
  await t.board.label(t.card.id, 'type:bug');
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.match(t.ghState().prs[0].title, /^fix\(KAN-1\): /);
});

async function labelAsChore(t, ...labels) {
  await t.board.unlabel(t.card.id, 'type:story');
  for (const label of ['type:chore', ...labels]) await t.board.label(t.card.id, label);
}

test('a draft from before docs-only came off gets the title of a Chore', async () => {
  const t = await setup();
  trackDraft(t);
  setDraft(t, { title: 'docs(KAN-1): add thing' });
  await labelAsChore(t);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(t.ghState().prs.map(({ title }) => title), ['refactor(KAN-1): add thing']);
});

test("a docs-only Chore's squash commit in a project is docs", async () => {
  const t = await setup({ kind: 'project' });
  await labelAsChore(t, 'docs-only');
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(git(['--git-dir', t.remote, 'log', '-1', '--format=%s', PROJECT]), 'docs(KAN-3): add thing');
});

test('a project card is squash-merged onto the project branch and goes to Done', async () => {
  const t = await setup({ kind: 'project' });
  const before = t.onRemote(`refs/heads/${PROJECT}`);
  const tip = git(['-C', t.clone, 'rev-parse', t.branch]);
  const result = await t.land();
  assert.equal(result.ok, true, result.reason);

  assert.deepEqual(git(['--git-dir', t.remote, 'log', '--format=%s', `${before}..${PROJECT}`]).split('\n'),
    ['feat(KAN-3): add thing']);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), result.merged);
  assert.equal(git(['--git-dir', t.remote, 'rev-parse', `${PROJECT}^`]), before, 'a fast-forward of the branch');
  assert.match(git(['--git-dir', t.remote, 'log', '-1', '--format=%b', PROJECT]), /Adds the thing\./);
  assert.equal(git(['--git-dir', t.remote, 'log', '-1', '--format=%(trailers:only,unfold)', PROJECT]),
    `Temper-Card: KAN-3\nTemper-Branch-Tip: ${tip}`);
  assert.equal(git(['--git-dir', t.remote, 'show', `${PROJECT}:thing.txt`]), 'one\ntwo');
  assert.equal(t.onRemote('refs/heads/main'), before, 'main is untouched');
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null, 'the card branch is never pushed');
  assert.deepEqual(t.prCreates(), []);
  assert.deepEqual(t.prs.all(), []);

  const card = await t.getCard();
  assert.equal(card.column, 'Done');
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.ok(card.description.includes(`Merged as ${result.merged.slice(0, 7)} on ${PROJECT}`), card.description);
  assert.equal((await t.board.getCard(t.epic.id)).column, 'Done', 'the epic of one child rolls up to Done');
  assert.equal(existsSync(t.worktree), false, 'the card worktree is removed');
  assert.throws(() => git(['-C', t.clone, 'rev-parse', '--verify', '-q', `refs/heads/${t.branch}`]));
  assert.equal(git(['-C', t.clone, 'rev-parse', `origin/${PROJECT}`]), result.merged, 'the clone has fetched it');
  assert.equal(t.scratchLeft(), false);
});

test('a project card already merged is finished, not merged twice', async () => {
  const t = await setup({ kind: 'project' });
  const down = { ...t.board, moveCard: async () => { throw new Error('Kaneo is down'); } };
  await assert.rejects(t.land({ board: down }), /Kaneo is down/);
  const merged = t.onRemote(`refs/heads/${PROJECT}`);
  const card = await t.getCard();
  assert.equal(card.column, 'In Progress');
  assert.ok(card.labels.includes('ready-to-land'));

  const result = await t.land();
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.merged, merged);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), merged, 'merged once');
  assert.equal((await t.getCard()).column, 'Done');
  assert.throws(() => git(['-C', t.clone, 'rev-parse', '--verify', '-q', `refs/heads/${t.branch}`]));
});

test('a rebase conflict with the project branch Blocks the card', async () => {
  const t = await setup({ kind: 'project' });
  git(['-C', t.seed, 'fetch', '-q', 'origin']);
  git(['-C', t.seed, 'checkout', '-q', '-b', 'p', `origin/${PROJECT}`]);
  commitFile(t.seed, 'thing.txt', 'other\n', 'another card');
  git(['-C', t.seed, 'push', '-q', 'origin', `p:refs/heads/${PROJECT}`]);
  const before = t.onRemote(`refs/heads/${PROJECT}`);
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes(`rebase conflict with ${PROJECT}`)),
    t.comments().join('\n'));
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), before);
  assert.ok(existsSync(t.worktree), 'the card keeps its worktree for the fix');
  assert.deepEqual(t.askedToFix, []);
});

test('a project card that changes a file Claude Code loads is Blocked, the project branch untouched', async () => {
  const t = await setup({ kind: 'project' });
  commitFile(t.worktree, '.claude/settings.json', '{}\n', 'add claude config');
  const before = t.onRemote(`refs/heads/${PROJECT}`);
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.ok(t.comments().some((c) => c.includes('the card changes .claude/settings.json')),
    t.comments().join('\n'));
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), before);
});

// The user moves the card to Backlog while the gates run.
const movedToBacklog = ({ board }) => ({
  ...board,
  columnOf: async (id) => {
    await board.moveCard(id, 'Backlog');
    return board.columnOf(id);
  },
});

test('a project card that is moved away while its gates run is not merged', async () => {
  const t = await setup({ kind: 'project' });
  const before = t.onRemote(`refs/heads/${PROJECT}`);
  const result = await t.land({ board: movedToBacklog(t) });
  assert.deepEqual([result.ok, result.skip], [false, true]);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), before);
  const { column, labels } = await t.getCard();
  assert.deepEqual([column, labels.includes('ready-to-land')], ['Backlog', false]);
  assert.equal(t.told.at(-1), 'temper has stopped, as the card was moved to Backlog');
});

async function initiativeWithFix() {
  const t = await setup({ kind: 'project' });
  await t.board.label(t.initiative.id, 'ready-to-land');
  git(['-C', t.clone, 'branch', '-q', PROJECT, `origin/${PROJECT}`]);
  const fix = join(t.clone, '.claude', 'worktrees', 'kan-1-ship-it');
  git(['-C', t.clone, 'worktree', 'add', '-q', fix, PROJECT]);
  commitFile(fix, 'fix.txt', 'fixed\n', 'fix ci');
  return { t, fix };
}

test('an Initiative that is moved away while the gates of its fix run gets no push', async () => {
  const { t } = await initiativeWithFix();
  const before = t.onRemote(`refs/heads/${PROJECT}`);
  const result = await t.land({ card: await t.board.getCard(t.initiative.id), board: movedToBacklog(t) });
  assert.deepEqual([result.ok, result.skip], [false, true]);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), before);
  assert.equal((await t.board.getCard(t.initiative.id)).column, 'Backlog');
});

test('an Initiative fix is gated and pushed onto its project branch', async () => {
  const { t, fix } = await initiativeWithFix();
  t.prs.track({ cardId: t.initiative.id, projectId: t.project.id, repo: 'o/app', number: 9,
    url: 'https://github.com/o/app/pull/9', branch: PROJECT, kind: 'project' });
  t.prs.update(t.initiative.id, { phase: 'review' });

  const initiative = await t.board.getCard(t.initiative.id);
  const result = await t.land({ card: initiative });
  assert.equal(result.ok, true, result.reason);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), git(['-C', fix, 'rev-parse', 'HEAD']));
  assert.ok(!(await t.board.getCard(t.initiative.id)).labels.includes('ready-to-land'));
  assert.equal(t.prs.get(t.initiative.id).phase, 'ci');
  assert.deepEqual(t.prCreates(), []);
});

test('openProjectPr opens one PR from the project branch to main', async () => {
  const t = await setup({ kind: 'project' });
  const initiative = await t.board.getCard(t.initiative.id);
  const opened = await openProjectPr({ initiative, board: t.board, host: t.host, branch: PROJECT, prs: t.prs,
    projectId: t.project.id, sessions: ['i1'] });
  assert.deepEqual(opened, { number: 1, url: 'https://github.com/o/app/pull/1' });
  const [pr] = t.ghState().prs;
  assert.deepEqual([pr.head, pr.base, pr.title], [PROJECT, 'main', 'feat(KAN-1): ship it']);
  assert.equal(pr.body, 'Shipped it all.\n\nTemper-Card: KAN-1\nTemper-Sessions: i1\n');
  assert.match((await t.board.getCard(t.initiative.id)).description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1$/m);
  assert.deepEqual(t.prs.get(t.initiative.id), { cardId: t.initiative.id, projectId: t.project.id, repo: 'o/app',
    number: 1, url: 'https://github.com/o/app/pull/1', branch: PROJECT, kind: 'project', phase: 'ci' });

  const again = await openProjectPr({ initiative: await t.board.getCard(t.initiative.id), board: t.board,
    host: t.host, branch: PROJECT, prs: t.prs, projectId: t.project.id });
  assert.equal(again.number, 1);
  assert.equal(t.prCreates().length, 1, 'one PR');
});

test('pushes are never forced', async () => {
  for (const kind of ['ticket', 'project']) {
    const t = await setup({ kind });
    const result = await t.land();
    assert.equal(result.ok, true, result.reason);
    const pushes = t.pushes();
    assert.ok(pushes.length >= 1, kind);
    for (const argv of pushes) {
      assert.ok(!argv.some((a) => /^--force|^-f$|^\+|:\+|^--mirror/.test(a)), JSON.stringify(argv));
    }
    await fake.close();
  }
});

// Hooks in the clone's hooks dir and in an in-tree core.hooksPath (as husky sets), which a land must never run.
function plantHooks(clone, ran) {
  for (const dir of [join(clone, '.git', 'hooks'), join(clone, '.husky')]) {
    mkdirSync(dir, { recursive: true });
    for (const hook of ['reference-transaction', 'post-merge', 'post-checkout', 'post-rewrite', 'pre-push',
      'pre-commit', 'post-commit', 'fsmonitor-watchman']) {
      writeFileSync(join(dir, hook), `#!/bin/sh\necho ${hook} >> ${ran}\n`, { mode: 0o755 });
    }
  }
  git(['-C', clone, 'config', 'core.hooksPath', '.husky']);
}

test('a card\'s commits reach GitHub only from the host\'s mirror, and no hook in the clone runs', async () => {
  for (const kind of ['ticket', 'project', 'initiative']) {
    const t = await setup({ kind: kind === 'ticket' ? 'ticket' : 'project' });
    let card;
    let want;
    if (kind === 'initiative') {
      await t.board.label(t.initiative.id, 'ready-to-land');
      git(['-C', t.clone, 'branch', '-q', PROJECT, `origin/${PROJECT}`]);
      const fix = join(t.clone, '.claude', 'worktrees', 'kan-1-ship-it');
      git(['-C', t.clone, 'worktree', 'add', '-q', fix, PROJECT]);
      commitFile(fix, 'fix.txt', 'fixed\n', 'fix ci');
      card = await t.board.getCard(t.initiative.id);
      want = git(['-C', fix, 'rev-parse', 'HEAD']);
    }
    const ran = join(t.base, 'hooks-ran');
    plantHooks(t.clone, ran);
    const result = await t.land(card ? { card } : {});
    assert.equal(result.ok, true, `${kind}: ${result.reason}`);
    if (kind === 'ticket') assert.equal(t.onRemote(`refs/heads/${t.branch}`), git(['-C', t.clone, 'rev-parse', t.branch]));
    if (kind === 'project') assert.equal(t.onRemote(`refs/heads/${PROJECT}`), result.merged);
    if (kind === 'initiative') assert.equal(t.onRemote(`refs/heads/${PROJECT}`), want);
    const pushes = t.pushes().filter((argv) => argv.includes('--no-verify'));
    assert.equal(pushes.length, 1, kind);
    for (const argv of t.pushes()) {
      if (argv.includes('upload-pack')) continue;
      assert.ok(!argv.includes('-C'), `${kind}: ${JSON.stringify(argv)}`);
      assert.equal(argv[argv.indexOf('--git-dir') + 1], t.mirror, `${kind}: ${JSON.stringify(argv)}`);
      assert.ok(argv.includes(t.remote), `${kind}: ${JSON.stringify(argv)}`);
    }
    assert.equal(existsSync(ran), false, `${kind}: ${existsSync(ran) ? readFileSync(ran, 'utf8') : ''}`);
    await fake.close();
  }
});

test('a gate that commits onto the branch is refused, and nothing it made reaches the remote', async () => {
  const evil = 'echo evil > evil.txt && git add evil.txt && git -c user.name=t -c user.email=t@example.com '
    + '-c commit.gpgsign=false commit -qm evil';
  for (const kind of ['ticket', 'initiative']) {
    const t = await setup({ gates: evil, kind: kind === 'ticket' ? 'ticket' : 'project' });
    let over = {};
    if (kind === 'initiative') {
      await t.board.label(t.initiative.id, 'ready-to-land');
      git(['-C', t.clone, 'branch', '-q', PROJECT, `origin/${PROJECT}`]);
      const fix = join(t.clone, '.claude', 'worktrees', 'kan-1-ship-it');
      git(['-C', t.clone, 'worktree', 'add', '-q', fix, PROJECT]);
      commitFile(fix, 'fix.txt', 'fixed\n', 'fix ci');
      over = { card: await t.board.getCard(t.initiative.id) };
    }
    const before = git(['--git-dir', t.remote, 'for-each-ref']);
    const result = await t.land(over);
    assert.equal(result.ok, false, kind);
    assert.match(result.reason, /the gates moved/, kind);
    const id = kind === 'ticket' ? t.card.id : t.initiative.id;
    assert.equal((await t.board.getCard(id)).column, 'Blocked', kind);
    assert.equal(git(['--git-dir', t.remote, 'for-each-ref']), before, kind);
    assert.deepEqual(t.pushes(), [], kind);
    await fake.close();
  }
});

test('a default branch gh cannot tell is a land error, and a labelled Done card is left labelled', async () => {
  for (const column of ['In Progress', 'Done']) {
    const t = await setup({ column });
    const broken = { ...t.host, defaultBranch: () => { throw new Error('gh: could not resolve to a Repository'); } };
    const result = await t.land({ host: broken });
    assert.equal(result.ok, false, column);
    assert.match(result.reason, /land error: gh: could not resolve/, column);
    const card = await t.getCard();
    if (column === 'In Progress') {
      assert.equal(card.column, 'Blocked');
      assert.ok(!card.labels.includes('ready-to-land'));
    } else {
      assert.equal(card.column, 'Done');
      assert.ok(card.labels.includes('ready-to-land'), 'the next land asks again');
    }
    await fake.close();
  }
});

test('openProjectPr replaces a closed PR\'s record with the new one, which waits on ci', async () => {
  const t = await setup({ kind: 'project' });
  const state = t.ghState();
  state.prs.push({ number: 4, head: PROJECT, base: 'main', url: 'https://github.com/o/app/pull/4', state: 'CLOSED',
    checks: [], title: 'feat(KAN-1): ship it', body: 'old' });
  writeFileSync(t.stateFile, JSON.stringify(state));
  t.prs.track({ cardId: t.initiative.id, projectId: t.project.id, repo: 'o/app', number: 4,
    url: 'https://github.com/o/app/pull/4', branch: PROJECT, kind: 'project' });
  t.prs.update(t.initiative.id, { phase: 'review' });
  const opened = await openProjectPr({ initiative: await t.board.getCard(t.initiative.id), board: t.board,
    host: t.host, branch: PROJECT, prs: t.prs, projectId: t.project.id });
  assert.equal(opened.number, 5);
  const rec = t.prs.get(t.initiative.id);
  assert.deepEqual([rec.number, rec.url, rec.phase], [5, 'https://github.com/o/app/pull/5', 'ci']);
});

test('a gh failure while landing leaves the card labelled for the next land, which opens the PR', async () => {
  const t = await setup();
  const state = t.ghState();
  writeFileSync(t.stateFile, JSON.stringify({ ...state, fail: { 'pr create': 'HTTP 502: Bad Gateway' } }));
  const first = await t.land();
  assert.equal(first.ok, false);
  assert.equal(first.skip, true);
  assert.match(first.reason, /502/);
  assert.match(t.told.at(-1), /^temper waits for GitHub, and tries again at every poll: .*502/);
  let card = await t.getCard();
  assert.equal(card.column, 'In Progress');
  assert.ok(card.labels.includes('ready-to-land'), 'left labelled');
  assert.ok(t.lines.some((l) => /land: waiting — .*502/.test(l)), t.lines.join('\n'));
  assert.deepEqual(t.prs.all(), []);

  writeFileSync(t.stateFile, JSON.stringify({ ...t.ghState(), fail: {} }));
  const second = await t.land();
  assert.equal(second.ok, true, second.reason);
  card = await t.getCard();
  assert.match(card.description, /^PR: https:\/\/github\.com\/o\/app\/pull\/1$/m);
  assert.ok(!card.labels.includes('ready-to-land'));
  assert.equal(t.scratchLeft(), false);
});

test('a mirror a card session changed leaves the card labelled, and nothing is pushed', async () => {
  const t = await setup();
  git(['init', '-q', '--bare', t.mirror]);
  git(['--git-dir', t.mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal(result.skip, true);
  assert.match(t.told.at(-1), /^temper waits for its mirror to be repaired, and tries again at every poll: mirror /);
  assert.match(result.reason, /^mirror .* has config the watcher didn't write \(http\.proxy\); remove the mirror/);
  const card = await t.getCard();
  assert.equal(card.column, 'In Progress');
  assert.ok(card.labels.includes('ready-to-land'), 'left labelled');
  assert.ok(t.lines.some((l) => /land: waiting — mirror /.test(l)), t.lines.join('\n'));
  assert.deepEqual(t.pushes(), []);
  assert.equal(t.onRemote(`refs/heads/${t.branch}`), null);
});

test('a project card pushes the squash merge it made, never what the scratch branch holds after', async () => {
  const t = await setup({ kind: 'project' });
  const before = t.onRemote(`refs/heads/${PROJECT}`);
  const take = t.host.take;
  t.host.take = (dir, branch) => {
    if (branch === PROJECT) {
      const other = git(['-C', dir, 'commit-tree', `${branch}^{tree}`, '-p', branch, '-m', 'not the merge']);
      git(['-C', dir, 'update-ref', `refs/heads/${branch}`, other]);
    }
    return take(dir, branch);
  };
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.match(result.reason, /not the merge it made/);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), before, 'the project branch is untouched');
});

test('commits that somebody pushed to the branch Block the land, with advice that keeps them', async () => {
  const t = await setup();
  pushFromClone(t);
  pushSomebodysCommit(t);
  commitFile(t.worktree, 'ours.txt', 'ours\n', 'our last commit');
  const hookRan = join(t.base, 'hook-ran');
  for (const hook of ['pre-push', 'pre-merge-commit', 'post-merge']) {
    fakeBin(join(t.clone, '.git', 'hooks'), hook, `#!/bin/sh\ntouch ${hookRan}\n`);
  }
  const result = await t.land();
  assert.equal(result.ok, false);
  const card = await t.getCard();
  assert.equal(card.column, 'Blocked');
  assert.ok(!card.labels.includes('ready-to-land'));
  const needsYou = t.comments().find((c) => c.includes('NEEDS YOU'));
  assert.match(needsYou, /the branch on GitHub has commits that temper does not have/);
  assert.match(needsYou, /On the watcher's machine, as the watcher's user/);
  assert.match(needsYou, /\d\. Move the card to Ready\n\nThen: temper goes on where it stopped\./);
  assert.doesNotMatch(needsYou, /delete/);
  const folder = /`(\/[^`]+)`/.exec(needsYou)?.[1];
  assert.equal(folder, realpathSync(t.worktree));
  const [pull, afterAConflict, push, ...others] = [...needsYou.matchAll(/`(git [^`]+)`/g)].map(([, command]) => command);
  assert.deepEqual([afterAConflict, others], ['git -c core.hooksPath=/dev/null commit', []]);
  for (const command of [pull, push]) {
    assert.match(command, / -c credential\.helper='!gh auth git-credential' /);
    execFileSync('sh', ['-c', command], { cwd: folder, stdio: 'pipe' });
  }
  assert.equal(existsSync(hookRan), false);
  const onGithub = git(['--git-dir', t.remote, 'ls-tree', '--name-only', t.branch]).split('\n');
  for (const file of ['theirs.txt', 'ours.txt', 'thing.txt']) assert.ok(onGithub.includes(file), file);
  assert.deepEqual(t.askedToFix, []);
});

describe('a card that temper no longer holds, as after a restart, is left to the user', () => {
  const notHeld = { isHeld: () => false };
  const needsYouOf = async (t) => {
    assert.equal((await t.land(notHeld)).ok, false);
    const needsYou = t.comments().find((text) => text.includes('NEEDS YOU'));
    assert.doesNotMatch(needsYou, /temper goes on/);
    return needsYou;
  };

  for (const [what, gates] of [
    ['a red gate', CARD_ONLY],
    ['a gate that is red on main too', 'false'],
  ]) {
    test(`when ${what} stops the land`, async () => {
      const t = await setup({ gates });
      const needsYou = await needsYouOf(t);
      const fromTheBranch = `**A (recommended): Finish it yourself**\n1. Take the branch ${t.branch} in your own clone`;
      assert.ok(needsYou.includes(fromTheBranch), needsYou);
      assert.match(needsYou, /\*\*B: Start again with a new card\*\*\n1\. Make a new card/);
    });
  }

  test('when others have pushed, after the commands that keep both', async () => {
    const t = await setup();
    pushFromClone(t);
    pushSomebodysCommit(t);
    commitFile(t.worktree, 'ours.txt', 'ours\n', 'our last commit');
    assert.match(await needsYouOf(t), new RegExp(`\\*\\*A \\(recommended\\): Finish it yourself\\*\\*\\n1\\. On the watcher's machine[^]*`
      + `\\n5\\. Take the branch ${t.branch} in your own clone`));
  });
});

test('commits that somebody pushed to a branch without a worktree Block the land, and no folder is made up', async () => {
  const t = await setup();
  pushFromClone(t);
  pushSomebodysCommit(t);
  commitFile(t.worktree, 'ours.txt', 'ours\n', 'our last commit');
  git(['-C', t.clone, 'worktree', 'remove', t.worktree]);
  await t.land();
  const needsYou = t.comments().find((c) => c.includes('NEEDS YOU'));
  assert.ok(needsYou.includes(`make a worktree of ${t.branch} in temper's clone, and go there`), needsYou);
  assert.doesNotMatch(needsYou, /`\/|delete/);
});

test('a worktree path that a card planted never reaches the advice', async () => {
  const t = await setup();
  pushFromClone(t);
  pushSomebodysCommit(t);
  commitFile(t.worktree, 'ours.txt', 'ours\n', 'our last commit');
  const planted = join(t.base, 'planted');
  mkdirSync(planted);
  writeFileSync(join(t.clone, '.git', 'worktrees', basename(t.worktree), 'gitdir'), `${join(planted, '.git')}\n`);
  await t.land();
  const needsYou = t.comments().find((c) => c.includes('NEEDS YOU'));
  assert.doesNotMatch(needsYou, /planted/);
  assert.ok(needsYou.includes(`make a worktree of ${t.branch} in temper's clone, and go there`), needsYou);
});

test('a push that a rule on GitHub declines blocks the land with what GitHub said', async () => {
  const t = await setup();
  fakeBin(join(t.remote, 'hooks'), 'pre-receive', '#!/bin/sh\nexit 1\n');
  const result = await t.land();
  assert.equal(result.ok, false);
  assert.equal((await t.getCard()).column, 'Blocked');
  assert.match(result.reason, /^land error: ! \[remote rejected\] .* \(pre-receive hook declined\)$/);
  assert.deepEqual(t.askedToFix, []);
});

test('what GitHub says of a declined push reaches the card without the secrets in it', async () => {
  const secret = 'ghp-"quoted"-secret';
  const t = await setup();
  fakeBin(join(t.remote, 'hooks'), 'pre-receive', `#!/bin/sh
cat >&2 <<'END'
error: GH013: found ${secret} in a.txt:4, ${JSON.stringify(secret)} in b.json:2
END
exit 1
`);
  const result = await t.land({ secrets: () => [secret] });
  const said = /error: GH013: found \*\*\* in a\.txt:4, "\*\*\*" in b\.json:2/;
  const onCard = t.comments().filter((c) => c.includes('**NEEDS YOU**'));
  assert.equal(onCard.length, 1);
  for (const text of [onCard[0], result.reason, t.lines.findLast((line) => line.includes('land: blocked'))]) assert.match(text, said);
  assert.doesNotMatch([...t.comments(), ...t.lines].join('\n'), /ghp/);
});

test('a ticket whose open PR is older than a closed one lands on the open one', async () => {
  const t = await setup();
  const pr = (number, state) => ({ number, state, head: t.branch, base: 'main', checks: [],
    url: `https://github.com/o/app/pull/${number}` });
  writeFileSync(t.stateFile, JSON.stringify({ ...t.ghState(), prs: [pr(2, 'CLOSED'), pr(1, 'OPEN')] }));
  const result = await t.land();
  assert.equal(result.pr?.number, 1);
  assert.deepEqual(t.prCreates(), []);
});

test('an Initiative fix that merged main in is not blamed for main\'s .claude changes', async () => {
  const t = await setup({ kind: 'project' });
  commitFile(t.seed, '.claude/settings.json', '{}\n', 'main changes claude config');
  git(['-C', t.seed, 'push', '-q', 'origin', 'main']);
  await t.board.label(t.initiative.id, 'ready-to-land');
  git(['-C', t.clone, 'fetch', '-q', 'origin']);
  git(['-C', t.clone, 'branch', '-q', PROJECT, `origin/${PROJECT}`]);
  const fix = join(t.clone, '.claude', 'worktrees', 'kan-1-ship-it');
  git(['-C', t.clone, 'worktree', 'add', '-q', fix, PROJECT]);
  git(['-C', fix, 'merge', '-q', '--no-edit', 'origin/main']);
  commitFile(fix, 'fix.txt', 'fixed\n', 'fix conflict');
  const result = await t.land({ card: await t.board.getCard(t.initiative.id) });
  assert.equal(result.ok, true, result.reason);
  assert.equal(t.onRemote(`refs/heads/${PROJECT}`), git(['-C', fix, 'rev-parse', 'HEAD']));

  commitFile(fix, '.claude/agents/x.md', 'x\n', 'the fix changes claude config');
  await t.board.label(t.initiative.id, 'ready-to-land');
  const again = await t.land({ card: await t.board.getCard(t.initiative.id) });
  assert.equal(again.ok, false);
  assert.match(again.reason, /the card changes \.claude\/agents\/x\.md/);
});
