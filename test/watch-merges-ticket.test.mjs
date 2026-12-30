import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { MOVE_MARKER } from '../lib/board.ts';
import { prStore } from '../lib/prs.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { CODE } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { PROJECT as PROJECT_OF_HELD } from './helpers/finished-card.mjs';
import { answersComments, commentedCard, comments, momentsOn } from './helpers/pr-conversation.mjs';
import { filesAt, now, pullRequests } from './helpers/team-watcher.mjs';
import { count, git, lastQaCard, leaveOut, leaveToLanding, MIN, sessionTickets, setup } from './helpers/watch-setup.mjs';

const PROJECT = 'project/KAN-1-ship-it';
const FIRST = 'feat/KAN-2-first';
const SECOND = 'feat/KAN-3-second';
const APART_ONLY = 'sh gate.sh';
const RED_TOGETHER = { 'gate.sh': 'if [ -f first.txt ] && [ -f second.txt ]; then echo "error: not together" >&2; exit 1; fi\n' };

const poll = (t) => runCycle(t.opts);
const remoteOf = (t) => t.repos['o/app'].remote;
const inRemote = (t, ...args) => git(['--git-dir', remoteOf(t), ...args]);
const commitsOn = (t, branch = PROJECT) => inRemote(t, 'log', '--format=%s', `main..${branch}`).split('\n').filter(Boolean);
const recordOf = (t, key = 'first') => prStore(join(t.state, 'prs.json')).get(t.tasks[key].id);
const setPr = (t, number, changes) =>
  t.setGh({ prs: pullRequests(t).map((pr) => (pr.number === number ? { ...pr, ...changes } : pr)) });
const passMinutes = (t, minutes) => {
  const before = existsSync(t.clockFile) ? Number(readFileSync(t.clockFile, 'utf8')) : 0;
  writeFileSync(t.clockFile, String(before + minutes * MIN));
};
const callsOf = (t) => readFileSync(`${t.repos['o/app'].stateFile}.calls`, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const mergesAsked = (t) => callsOf(t).filter((argv) => argv.includes('PUT')).length;
const movesOf = (t, key) => t.comments(key).filter((text) => text.startsWith(MOVE_MARKER)).join('\n');
const hasLandedTimes = (t, ticket) => count(t.events(), `${ticket} land: pushed`);

function push(t, files, from, to = from) {
  const { seed } = t.repos['o/app'];
  git(['-C', seed, 'fetch', '-q', 'origin']);
  git(['-C', seed, 'checkout', '-q', '--detach', `origin/${from}`]);
  const sha = commitFiles(seed, files);
  git(['-C', seed, 'push', '-q', 'origin', `HEAD:refs/heads/${to}`]);
  return sha;
}

// Two finished tickets of a project, each with a branch of its own. Only the first has landed, unless `both`.
async function landed({ both = false, work = { 'first.txt': 'first\n' }, second = {}, ...options } = {}) {
  const t = await setup({
    mergesOnGithub: true,
    cards: [
      { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] },
      { key: 'first', type: 'story', column: 'Backlog', parent: 'init', title: 'First' },
      { key: 'second', type: 'story', column: 'Backlog', parent: 'init', title: 'Second', ...second },
      lastQaCard(['first', 'second']),
    ],
    ...options,
  });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  await poll(t);
  await leaveToLanding(t, 'first', FIRST, work);
  if (both) await leaveToLanding(t, 'second', SECOND, { 'second.txt': 'second\n' });
  await poll(t);
  assert.deepEqual(pullRequests(t).map(({ head, base }) => [head, base]),
    [[FIRST, PROJECT], ...(both ? [[SECOND, PROJECT]] : [])]);
  return t;
}
const checksPass = (t, number = 1) => setPr(t, number, { checks: ['pass'] });

test('green checks: temper merges the small pull request, and the ticket goes to Done', async () => {
  const t = await landed();
  const main = t.onRemote('refs/heads/main');
  checksPass(t);
  await poll(t);
  assert.equal(await t.column('first'), 'Done');
  assert.doesNotMatch(movesOf(t, 'first'), /In Review/);
  assert.deepEqual(commitsOn(t), ['feat(KAN-2): first']);
  assert.match(inRemote(t, 'log', '-1', '--format=%(trailers:only,unfold)', PROJECT), /^Temper-Card: KAN-2$/);
  assert.equal(t.onRemote('refs/heads/main'), main);
  assert.equal(recordOf(t), null);
});

describe('without checks', () => {
  test('it is merged at a look a minute after the first that found none', async () => {
    const t = await landed();
    for (let i = 0; i < 3; i += 1) await poll(t);
    assert.deepEqual([mergesAsked(t), await t.column('first')], [0, 'In Progress'], 'three looks at once are too early');
    passMinutes(t, 1);
    await poll(t);
    assert.deepEqual([commitsOn(t), await t.column('first')], [['feat(KAN-2): first'], 'Done']);
  });

  test('one look a minute later is not enough', async () => {
    const t = await landed();
    passMinutes(t, 5);
    await poll(t);
    assert.equal(mergesAsked(t), 0);
  });
});

describe('a project that is Paused', () => {
  const pause = (t) => t.kan.board.label(t.tasks.init.id, 'Paused');
  const unpause = (t) => t.kan.board.unlabel(t.tasks.init.id, 'Paused');

  test('its green ticket is merged only once the label is off', async () => {
    const t = await landed();
    checksPass(t);
    await pause(t);
    for (let i = 0; i < 2; i += 1) await poll(t);
    assert.deepEqual([mergesAsked(t), await t.column('first')], [0, 'In Progress']);
    await unpause(t);
    await poll(t);
    assert.deepEqual([mergesAsked(t), await t.column('first')], [1, 'Done']);
  });

  test('its green ticket is not merged when the list lacks the Initiative', async () => {
    const t = await landed();
    checksPass(t);
    await pause(t);
    leaveOut(t, 'init');
    await poll(t);
    assert.deepEqual([mergesAsked(t), await t.column('first')], [0, 'In Progress']);
  });

  test('a ticket that the user merges goes to Done', async () => {
    const t = await landed();
    await pause(t);
    setPr(t, 1, { state: 'MERGED' });
    await poll(t);
    assert.equal(await t.column('first'), 'Done');
  });

  test('its ticket lands only once the label is off', async () => {
    const t = await landed();
    await pause(t);
    await t.kan.board.label(t.tasks.first.id, 'ready-to-land');
    for (let i = 0; i < 2; i += 1) await poll(t);
    assert.equal(hasLandedTimes(t, 'KAN-2'), 1);
    assert.ok(t.labelsNow('first').includes('ready-to-land'));
    await unpause(t);
    await poll(t);
    assert.ok(!t.labelsNow('first').includes('ready-to-land'));
    assert.equal(hasLandedTimes(t, 'KAN-2'), 2);
  });
});

test('GitHub merged and the reply was lost: the ticket goes to Done and nothing is merged twice', async () => {
  const t = await landed();
  checksPass(t);
  t.setGh({ mergeAnswerLost: true });
  await poll(t);
  assert.equal(await t.column('first'), 'In Progress');
  await poll(t);
  assert.equal(await t.column('first'), 'Done');
  assert.deepEqual([commitsOn(t), mergesAsked(t)], [['feat(KAN-2): first'], 1]);
});

test('temper is stopped after the merge and before the card moves: Done after the restart', async () => {
  const t = await landed();
  checksPass(t);
  t.fetch = async (url, init) => (init?.method === 'PUT' && String(url).includes('/task/status/')
    ? new Response('{"message":"down"}', { status: 503 }) : globalThis.fetch(url, init));
  await poll(t);
  assert.deepEqual([commitsOn(t), await t.column('first')], [['feat(KAN-2): first'], 'In Progress']);
  t.fetch = globalThis.fetch;
  t.opts = { ...t.opts };
  await poll(t);
  assert.deepEqual([await t.column('first'), mergesAsked(t)], ['Done', 1]);
});

describe('the project branch moved', () => {
  test("it is merged into the ticket's branch, the gates run again, and then the ticket is merged", async () => {
    const t = await landed();
    checksPass(t);
    push(t, { 'other.txt': 'other\n' }, PROJECT);
    await poll(t);
    assert.ok(filesAt(t, FIRST).includes('other.txt'));
    assert.equal(mergesAsked(t), 0);
    await poll(t);
    assert.deepEqual([hasLandedTimes(t, 'KAN-2'), mergesAsked(t)], [2, 0]);
    assert.equal(recordOf(t).gatedHead, t.onRemote(`refs/heads/${FIRST}`));
    await poll(t);
    assert.deepEqual([commitsOn(t), await t.column('first')], [['feat(KAN-2): first', 'work'], 'Done']);
  });

  test('nothing is merged when a gate is red on the two together', async () => {
    const t = await landed({ gates: APART_ONLY, files: RED_TOGETHER });
    checksPass(t);
    push(t, { 'second.txt': 'second\n' }, PROJECT);
    for (let i = 0; i < 4; i += 1) await poll(t);
    assert.deepEqual([mergesAsked(t), await t.column('first')], [0, 'Blocked']);
    assert.match(t.needsYou('first').join('\n'), /not together/);
  });
});

test('a project branch that moves while the checks are read is merged in before the ticket is merged', async () => {
  const t = await landed();
  checksPass(t);
  const host = t.hosts['o/app'];
  const { checks } = host;
  host.checks = (sha) => {
    host.checks = checks;
    push(t, { 'other.txt': 'other\n' }, PROJECT);
    return checks(sha);
  };
  await poll(t);
  assert.equal(mergesAsked(t), 0);
  for (let i = 0; i < 3; i += 1) await poll(t);
  assert.deepEqual([await t.column('first'), filesAt(t, FIRST).includes('other.txt')], ['Done', true]);
});

test('a commit that somebody pushed is not merged before the gates have run on it', async () => {
  const t = await landed({ gates: APART_ONLY, files: RED_TOGETHER });
  checksPass(t);
  push(t, { 'second.txt': 'by hand\n' }, FIRST);
  for (let i = 0; i < 3; i += 1) await poll(t);
  assert.deepEqual([mergesAsked(t), await t.column('first')], [0, 'Blocked']);
});

test("two tickets green in one poll: the second has the first one's work before it is merged", async () => {
  const t = await landed({ both: true });
  checksPass(t, 1);
  checksPass(t, 2);
  await poll(t);
  assert.deepEqual([await t.column('first'), await t.column('second'), mergesAsked(t)], ['Done', 'In Progress', 1]);
  for (let i = 0; i < 3; i += 1) await poll(t);
  assert.equal(await t.column('second'), 'Done');
  assert.deepEqual(commitsOn(t), ['feat(KAN-3): second', 'feat(KAN-2): first']);
  assert.equal(hasLandedTimes(t, 'KAN-3'), 2);
  assert.ok(filesAt(t, SECOND).includes('first.txt'));
});

test('a ticket that changes .claude/ goes to In Review, and the user merges it', async () => {
  const t = await landed({ work: { '.claude/settings.json': '{}\n' } });
  checksPass(t);
  for (let i = 0; i < 2; i += 1) await poll(t);
  assert.equal(await t.column('first'), 'In Review');
  assert.match(movesOf(t, 'first'), /pull\/1 — it changes \.claude\/settings\.json, which Claude Code loads and runs/);
  assert.equal(mergesAsked(t), 0);
  setPr(t, 1, { state: 'MERGED' });
  await poll(t);
  assert.equal(await t.column('first'), 'Done');
});

test('a pull request that the user turned to main goes to In Review, and is not merged', async () => {
  const t = await landed();
  checksPass(t);
  setPr(t, 1, { base: 'main' });
  const main = t.onRemote('refs/heads/main');
  await poll(t);
  assert.equal(await t.column('first'), 'In Review');
  assert.match(movesOf(t, 'first'), /temper never merges into the default branch, main/);
  assert.deepEqual([mergesAsked(t), t.onRemote('refs/heads/main')], [0, main]);
});

test('the user closed it: Backlog, and the note names the card that waits, which is not started', async () => {
  const t = await landed({ second: { column: 'Ready', blockedBy: ['first'] } });
  setPr(t, 1, { state: 'CLOSED' });
  for (let i = 0; i < 2; i += 1) await poll(t);
  assert.deepEqual([await t.column('first'), await t.column('second')], ['Backlog', 'Ready']);
  assert.match(movesOf(t, 'first'), /PR closed without merging: [^]*These cards wait for it: \[KAN-3: Second\]\(http/);
  assert.deepEqual(sessionTickets(t), []);
});

test('a card that the user moved to Blocked is not merged until they move it back', async () => {
  const t = await landed();
  checksPass(t);
  await t.move('first', 'Blocked');
  for (let i = 0; i < 2; i += 1) await poll(t);
  assert.deepEqual([mergesAsked(t), await t.column('first')], [0, 'Blocked']);
  await t.move('first', 'In Progress');
  await poll(t);
  assert.equal(await t.column('first'), 'Done');
});

test("GitHub asks for a review: Blocked with its words after 15 minutes, and merged once that is right", async () => {
  const t = await landed();
  checksPass(t);
  const message = 'At least 1 approving review is required by reviewers with write access.';
  t.setGh({ mergeSays: { status: 405, message } });
  for (let i = 0; i < 4; i += 1) await poll(t);
  assert.equal(await t.column('first'), 'In Progress');
  passMinutes(t, 15);
  await poll(t);
  assert.equal(await t.column('first'), 'Blocked');
  assert.ok(t.needsYou('first').join('\n').includes(message), t.needsYou('first').join('\n'));
  t.setGh({ mergeSays: null });
  await t.move('first', 'Ready');
  for (let i = 0; i < 2; i += 1) await poll(t);
  assert.deepEqual([await t.column('first'), commitsOn(t)], ['Done', ['feat(KAN-2): first']]);
});

describe('the project is over while the pull request is open', () => {
  test('and waits for its checks: it goes to main, and the user merges it', async () => {
    const t = await landed();
    await t.move('init', 'Done');
    checksPass(t);
    for (let i = 0; i < 2; i += 1) await poll(t);
    assert.deepEqual([pullRequests(t)[0].base, await t.column('first'), mergesAsked(t)], ['main', 'In Review', 0]);
    assert.equal(recordOf(t).kind, 'ticket');
  });

  test('and waits to land: it lands on main', async () => {
    const t = await landed();
    await t.move('init', 'Done');
    await t.kan.board.label(t.tasks.first.id, 'ready-to-land');
    await poll(t);
    assert.equal(pullRequests(t)[0].base, 'main');
    checksPass(t);
    for (let i = 0; i < 2; i += 1) await poll(t);
    assert.deepEqual([await t.column('first'), mergesAsked(t), recordOf(t).kind], ['In Review', 0, 'ticket']);
  });
});

describe('GitHub refuses the new base of a pull request that waits to land after its project is over', () => {
  const message = "A pull request already exists for base branch 'main'";
  const refusesNewBase = (t) => t.setGh({ newBaseSays: { status: 422, message } });
  const labelsOf = async (t, key) => (await t.card(key)).labels;

  test('the card is Blocked once with its words, and goes on once that is right', async () => {
    const t = await landed();
    await t.move('init', 'Done');
    refusesNewBase(t);
    await t.kan.board.label(t.tasks.first.id, 'ready-to-land');
    for (let i = 0; i < 3; i += 1) await poll(t);
    assert.equal(await t.column('first'), 'Blocked');
    assert.equal(t.needsYou('first').length, 1);
    assert.ok(t.needsYou('first')[0].includes(message), t.needsYou('first')[0]);
    assert.match(t.needsYou('first')[0], /Go on with the pull request[^]*Move the card to Ready/);
    assert.ok(!(await labelsOf(t, 'first')).includes('ready-to-land'));
    t.setGh({ newBaseSays: null });
    checksPass(t);
    await t.move('first', 'Ready');
    for (let i = 0; i < 3; i += 1) await poll(t);
    assert.deepEqual([pullRequests(t)[0].base, await t.column('first'), mergesAsked(t)], ['main', 'In Review', 0]);
  });

  test('the draft of a card at its first landing stays the team\'s, and lands once that is right', async () => {
    const card = { column: 'In Progress', labels: ['ready-to-land'] };
    const { t, poll: pollIt, pollUntil } = await commentedCard({ inProject: true, card, phase: 'building', isDraft: true });
    await t.move('init', 'Done');
    refusesNewBase(t);
    await pollIt();
    assert.deepEqual([t.columnNow('s'), recordOf(t, 's').phase], ['Blocked', 'building']);
    t.setGh({ newBaseSays: null });
    await t.move('s', 'Ready');
    await pollUntil(() => t.columnNow('s') === 'In Review', 'the card to be in In Review');
    const [{ base, draft }] = pullRequests(t);
    assert.deepEqual([base, draft, mergesAsked(t)], ['main', false, 0]);
  });

  test('GitHub that is out of reach is waited for', async () => {
    const t = await landed();
    await t.move('init', 'Done');
    t.setGh({ newBaseSays: { status: 502, message: 'Server Error' } });
    await t.kan.board.label(t.tasks.first.id, 'ready-to-land');
    await poll(t);
    assert.deepEqual([await t.column('first'), t.needsYou('first')], ['In Progress', []]);
    assert.ok((await labelsOf(t, 'first')).includes('ready-to-land'));
  });

  test('a card that the user has moved away is left where it is', async () => {
    const t = await landed();
    await t.move('init', 'Done');
    refusesNewBase(t);
    await t.kan.board.label(t.tasks.first.id, 'ready-to-land');
    await t.move('first', 'Blocked');
    await poll(t);
    assert.deepEqual([await t.column('first'), t.needsYou('first')], ['Blocked', []]);
    assert.ok(!(await labelsOf(t, 'first')).includes('ready-to-land'));
  });
});

describe('a ticket whose gates are red at its second landing', () => {
  async function blockedAtSecondLanding() {
    const t = await landed({ gates: APART_ONLY, files: RED_TOGETHER });
    checksPass(t);
    push(t, { 'second.txt': 'second\n' }, PROJECT);
    for (let i = 0; i < 3; i += 1) await poll(t);
    assert.equal(await t.column('first'), 'Blocked');
    return t;
  }

  test('is left alone by upkeep while it is Blocked, also when the project branch moves', async () => {
    const t = await blockedAtSecondLanding();
    const tip = t.onRemote(`refs/heads/${FIRST}`);
    push(t, { 'third.txt': 'third\n' }, PROJECT);
    for (let i = 0; i < 3; i += 1) await poll(t);
    assert.deepEqual([t.onRemote(`refs/heads/${FIRST}`), recordOf(t).phase], [tip, 'blocked']);
  });

  for (const column of ['Ready', 'In Progress']) {
    test(`goes on once the user has put it right and moved it to ${column}`, async () => {
      const t = await blockedAtSecondLanding();
      push(t, { 'gate.sh': 'exit 0\n' }, PROJECT);
      await t.move('first', column);
      for (let i = 0; i < 4; i += 1) await poll(t);
      assert.deepEqual([await t.column('first'), mergesAsked(t)], ['Done', 1]);
    });
  }
});

describe("the ticket's branch in temper's clone", () => {
  const inClone = (t) => git(['-C', t.clone(), 'branch', '--list', FIRST]);

  test('goes once the ticket is merged', async () => {
    const t = await landed();
    checksPass(t);
    await poll(t);
    assert.deepEqual([await t.column('first'), inClone(t)], ['Done', '']);
  });

  test('is kept while GitHub lacks a commit of it', async () => {
    const t = await landed();
    const worktree = join(t.clone(), '.claude', 'worktrees', 'kan-2-first');
    git(['-C', t.clone(), 'worktree', 'add', '-q', worktree, FIRST]);
    commitFiles(worktree, { 'by-hand.txt': 'by hand\n' });
    checksPass(t);
    await poll(t);
    assert.equal(await t.column('first'), 'Done');
    assert.notEqual(inClone(t), '');
    assert.equal(existsSync(join(worktree, 'by-hand.txt')), true);
  });
});

test("a single card's pull request is never merged by temper", async () => {
  const t = await setup({ mergesOnGithub: true, cards: [{ key: 'first', type: 'story', column: 'Backlog', title: 'First' }] });
  await poll(t);
  await leaveToLanding(t, 'first', 'feat/KAN-1-first');
  await poll(t);
  checksPass(t);
  passMinutes(t, 5);
  for (let i = 0; i < 3; i += 1) await poll(t);
  assert.deepEqual([await t.column('first'), mergesAsked(t)], ['In Review', 0]);
});

describe('a ticket that its team built', () => {
  const held = (options) => commentedCard({ inProject: true, card: { column: 'In Progress' }, phase: 'ci', ...options });
  const backWithTeam = (t) => /KAN-1 watch: back to the team — (.*)/.exec(t.events())?.[1];

  test('says on the card who merges it, and is merged', async () => {
    const { t, poll: pollIt } = await held();
    setPr(t, 1, { checks: ['pending'] });
    push(t, { 'other.txt': 'other\n' }, PROJECT_OF_HELD);
    await pollIt();
    assert.match(t.comment('s', 'STATUS'), /waits for its checks\. \*\*Next:\*\* temper merges the pull request into project\/KAN-2-ship-it/);
    checksPass(t);
    for (let i = 0; i < 2; i += 1) await pollIt();
    assert.equal(t.columnNow('s'), 'Done');
    assert.equal(now(t), 'the pull request is merged');
  });

  test('goes back to it when its checks are red', async () => {
    const { t, poll: pollIt } = await held();
    setPr(t, 1, { checks: ['fail'] });
    t.setGh({ jobLogs: {} });
    await pollIt();
    assert.match(backWithTeam(t) ?? '', /check|CI/);
    assert.deepEqual([recordOf(t, 's').phase, mergesAsked(t)], ['building', 0]);
  });

  test('goes back to it when it conflicts with the project branch', async () => {
    const { t, poll: pollIt } = await held();
    push(t, { [CODE]: 'export const other = 2;\n' }, PROJECT_OF_HELD);
    await pollIt();
    assert.match(backWithTeam(t) ?? '', /conflict/);
    assert.equal(mergesAsked(t), 0);
  });

  test('waits in In Review while a question about a comment is open, and is merged after the answer', async () => {
    const work = {
      'tech-lead card': [answersComments('unclear — which button?'), answersComments('no change — it is so', 'no change — it is so')],
    };
    const { t, pollUntil } = await held({ work });
    comments(t, 1, 'Move the button');
    await pollUntil(() => t.columnNow('s') === 'In Review', 'the card to be in In Review');
    assert.match(movesOf(t, 's'), /a comment on it is still open/);
    assert.equal(mergesAsked(t), 0);
    assert.ok(momentsOn(t).includes('read'));
    comments(t, 2, 'The one on the left');
    await pollUntil(() => t.columnNow('s') === 'Done', 'the card to be merged');
    assert.equal(mergesAsked(t), 1);
  });

  test('goes to In Review for a comment that came after the comments were read', async () => {
    const { t, poll: pollIt } = await held();
    const { conversation } = t.hosts['o/app'];
    const { updatedAt } = conversation;
    conversation.updatedAt = (number) => {
      const before = updatedAt(number);
      if (pullRequests(t)[0].comments === undefined) comments(t, 1, 'Wait with this');
      return before;
    };
    t.hosts['o/app'].conversation.comments = ((read) => {
      let isFirst = true;
      return (number) => {
        const all = read(number);
        if (!isFirst) return all;
        isFirst = false;
        return [];
      };
    })(conversation.comments);
    await pollIt();
    assert.deepEqual([t.columnNow('s'), mergesAsked(t)], ['In Review', 0]);
    await pollIt();
    assert.match(backWithTeam(t) ?? '', /new comments/);
  });
});
