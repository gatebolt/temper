import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { HostError } from '../lib/githost/host-error.ts';
import { prStore } from '../lib/prs.ts';
import { markText } from '../lib/team/core/pull-request/reply-mark.ts';
import { writePause } from '../lib/vm/pause.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { phaseOf } from '../lib/watch/pull-requests-again.ts';
import { BRANCH, CODE, GATE, GOOD_WORK, HANG, teamScript } from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { session } from './helpers/fix-sessions.mjs';
import { commentedCard, comments } from './helpers/pr-conversation.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import { kill, pullRequests, rolesThatRan, TEAM } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, git, ID, lastQaCard, setup, story } from './helpers/watch-setup.mjs';

const BUTTON = 'The button should say "Download"';
const READY_TO_MERGE = 'the pull request is ready to merge';
const URL_OF_FIRST = 'https://github.com/o/app/pull/1';

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, { tries: 400 });
const records = (t) => prStore(join(t.state, 'prs.json')).all();
const recordOf = (t, key = 's') => records(t).find(({ cardId }) => cardId === t.tasks[key].id);
const taskOf = (t, key = 's') => fake.state.tasks.find(({ id }) => id === t.tasks[key].id);
const newest = (t, title) => t.comments('s').filter((text) => text.includes(`**${title}**`)).at(-1);
const nowOnCard = (t) => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(newest(t, 'STATUS'))?.[1];
const progressComment = (t) => fake.state.comments.find(({ taskId, content }) => taskId === t.tasks.s.id && content.includes('**PROGRESS**'));
const worktrees = (t) => {
  const folder = join(t.clone(), '.claude', 'worktrees');
  return existsSync(folder) ? readdirSync(folder) : [];
};
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
const remote = (t) => t.repos['o/app'].remote;
const readsOfComments = (t, key = 's') =>
  fake.requests.filter(({ method, path }) => method === 'GET' && path === `/api/comment/${t.tasks[key].id}`).length;
const lookUps = (t) => readFileSync(`${t.repos['o/app'].stateFile}.calls`, 'utf8').split('\n').filter(Boolean)
  .map((line) => JSON.parse(line)).filter(([a, b]) => a === 'pr' && b === 'list').length;

// No team built it, so its first role is the Architect. temper itself wrote its PROGRESS.
async function readyCard({ others = [], ...options } = {}) {
  const { t, pollUntil: until } = await commentedCard({ phase: 'ci', work: { 'architect card': [HANG] }, others, ...options });
  memoOf(t.opts).finishedCards.get(t.tasks.s.id).progress = { plan: null, events: [] };
  await until(() => recordOf(t).phase === 'review', 'the card to be ready to merge');
  assert.match(progressComment(t).content, /\nnow: done at/);
  return t;
}

const showPrLine = (t) => { taskOf(t).description = `PR: ${URL_OF_FIRST}\n\n${taskOf(t).description}`; };
const editProgress = (t, from, to) => {
  const comment = progressComment(t);
  const edited = comment.content.replace(from, to);
  assert.notEqual(edited, comment.content);
  comment.content = edited;
};
const makeUnreadable = (t) => editProgress(t, 'card: KAN-1', 'card: KAN-2');
const makeUnfinished = (t) => editProgress(t, /now: done at (\w+), handed to landing/, 'now: stopped at $1, waits for Ready');
const deleteBranch = (t) => git(['--git-dir', remote(t), 'branch', '-D', BRANCH]);

function githubFailsOnce(t) {
  const host = t.hosts['o/app'];
  const { findPr } = host;
  host.findPr = () => {
    host.findPr = findPr;
    throw new HostError('HTTP 502: Bad Gateway');
  };
}
function kaneoFailsOnce(t) {
  let hasFailed = false;
  failOn(t, (method, url) => {
    const isFirst = !hasFailed && method === 'GET' && url.endsWith(`/comment/${t.tasks.s.id}`);
    hasFailed ||= isFirst;
    return isFirst;
  });
}

// Finished as the first card is, with a branch and a pull request of its own.
function finishToo(t, key, number) {
  const branch = `feat/KAN-${number}-other`;
  git(['--git-dir', remote(t), 'branch', branch, BRANCH]);
  const [first] = pullRequests(t);
  t.setGh({ prs: [...pullRequests(t), { ...first, number, head: branch, url: `https://github.com/o/app/pull/${number}` }] });
  const { userId, content } = progressComment(t);
  const its = content.replaceAll(BRANCH, branch).replaceAll('KAN-1', `KAN-${number}`);
  fake.state.comments.push({ ...progressComment(t), id: `progress-${number}`, taskId: t.tasks[key].id, userId, content: its });
}

const other = (key) => story({ key, title: 'Other', column: 'In Review' });

function failOn(t, isFailing) {
  t.fetch = async (url, init) => (isFailing(init?.method ?? 'GET', String(url))
    ? new Response('{"message":"down"}', { status: 503 }) : globalThis.fetch(url, init));
}

describe('the phase of a pull request that is found again', () => {
  const card = (column, labels = []) => ({ column, labels });
  const READY = [{ kind: 'ready-to-merge' }];
  const COMMENTED = [...READY, { kind: 'commented', comments: ['comment-1'] }];
  const FAILED = [...READY, { kind: 'landing-failed', failure: { reason: 'conflict', files: [CODE] } }];
  const LOOKING = [...COMMENTED, { kind: 'stopped', soFar: null }, { kind: 'place-unclear', what: 'a commit is gone' }];
  for (const [what, args, phase] of [
    ['In Review', [card('In Review'), READY, false], 'review'],
    ['In Review with new comments, which are found again', [card('In Review'), COMMENTED, false], 'review'],
    ['In Progress', [card('In Progress'), READY, false], 'ci'],
    ['In Progress before anything is recorded', [card('In Progress'), [], false], 'ci'],
    ['In Progress as a draft', [card('In Progress'), READY, true], 'building'],
    ['In Progress with the label for landing', [card('In Progress', ['ready-to-land']), READY, false], 'building'],
    ['In Progress with comments for the team', [card('In Progress'), COMMENTED, false], 'building'],
    ['In Progress with a failure for the team', [card('In Progress'), FAILED, false], 'building'],
    ['In Progress with comments, and the Architect was to look first', [card('In Progress'), LOOKING, false], 'building'],
    ['Ready', [card('Ready'), READY, false], 'blocked'],
    ['Blocked', [card('Blocked'), READY, false], 'blocked'],
    ['Blocked as a draft', [card('Blocked'), READY, true], 'building'],
    ['Backlog', [card('Backlog'), READY, false], 'blocked'],
  ]) {
    test(`${what}: ${phase}`, () => assert.equal(phaseOf(...args), phase));
  }
});

test('a pull request that temper itself saw closed is not looked up again', async () => {
  const t = await readyCard();
  setPullRequest(t, { state: 'CLOSED' });
  const [reads, asked] = [readsOfComments(t), lookUps(t)];
  await pollUntil(t, () => t.columnNow('s') === 'Backlog', 'the card to be in Backlog');
  const afterMove = readsOfComments(t);
  await polls(t, 3);
  assert.ok(afterMove > reads, 'STATUS was written');
  assert.deepEqual([readsOfComments(t), lookUps(t), records(t)], [afterMove, asked, []]);
});

describe('on a new computer', () => {
  test('comments with marks start nothing, and a new one starts one round, on the branch from GitHub', async () => {
    const t = await readyCard();
    comments(t, 1, 'an old comment');
    for (const [id, moment] of [[2, 'read'], [3, 'ready']]) {
      comments(t, id, `🔧 temper: words.\n\n${markText({ moment, ids: ['comment-1'], unclear: [] })}`, { login: 'owner' });
    }
    await goToNewComputer(t);
    const before = readsOfComments(t);
    await polls(t, 4);
    assert.deepEqual([t.columnNow('s'), recordOf(t)?.phase, worktrees(t), readsOfComments(t) - before], ['In Review', 'review', [], 1]);
    comments(t, 4, BUTTON);
    await pollUntil(t, () => rolesThatRan(t).length === 1, 'the Architect to start');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), worktrees(t)], ['In Progress', [], ['kan-1-export-csv']]);
    assert.equal(count(newest(t, 'PROGRESS'), '- you: commented on the pull request, comment-4\n'), 1, newest(t, 'PROGRESS'));
  });

  test('comments that were taken before go to the team', async () => {
    const t = await readyCard();
    writePause(t.home, 'update');
    comments(t, 1, BUTTON);
    await poll(t);
    assert.equal(t.columnNow('s'), 'In Progress');
    await goToNewComputer(t);
    await pollUntil(t, () => rolesThatRan(t).length === 1, 'the Architect to start');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), recordOf(t).phase], ['In Progress', [], 'building']);
    assert.equal(count(newest(t, 'PROGRESS'), '- you: commented on the pull request, comment-1\n'), 1, newest(t, 'PROGRESS'));
  });

  describe('a pull request that ended while temper was off', () => {
    for (const { state, from, to, isBranchDeleted = false } of [
      { state: 'MERGED', from: 'In Review', to: 'Done' },
      { state: 'CLOSED', from: 'In Review', to: 'Backlog' },
      { state: 'MERGED', from: 'Ready', to: 'Done', isBranchDeleted: true },
      { state: 'MERGED', from: 'Backlog', to: 'Done' },
      { state: 'CLOSED', from: 'Backlog', to: 'Backlog' },
    ]) {
      test(`${state}, with the card in ${from}${isBranchDeleted ? ' and the branch deleted' : ''}: ${to}`, async () => {
        const t = await readyCard();
        showPrLine(t);
        await t.move('s', from);
        setPullRequest(t, { state });
        if (isBranchDeleted) deleteBranch(t);
        await goToNewComputer(t);
        const [reads, before] = [readsOfComments(t), t.comments('s').length];
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), records(t), rolesThatRan(t), t.needsYou('s')], [to, [], [], []]);
        assert.ok(readsOfComments(t) > reads, 'the card was looked at');
        if (from === to) assert.equal(t.comments('s').length, before);
        else assert.ok(newest(t, 'STATUS').includes(state === 'MERGED' ? 'merged' : 'closed'), newest(t, 'STATUS'));
        const asked = lookUps(t);
        await polls(t, 2);
        assert.equal(lookUps(t), asked, 'it is not looked at again');
      });
    }
  });

  describe('a merged card is not built again', () => {
    for (const { what, from, spoil = () => {}, failsOnce = () => {} } of [
      { what: 'GitHub fails once', from: 'Ready', failsOnce: githubFailsOnce },
      { what: 'Kaneo fails once', from: 'Ready', failsOnce: kaneoFailsOnce },
      { what: 'GitHub fails once', from: 'In Progress', failsOnce: githubFailsOnce },
      { what: 'a fix was under way', from: 'Ready', spoil: makeUnfinished },
      { what: 'a fix was under way', from: 'In Progress', spoil: makeUnfinished },
      { what: 'PROGRESS cannot be read', from: 'Ready', spoil: makeUnreadable },
    ]) {
      test(`${what}, with the card in ${from}`, async () => {
        const t = await readyCard();
        showPrLine(t);
        spoil(t);
        await t.move('s', from);
        setPullRequest(t, { state: 'MERGED' });
        deleteBranch(t);
        await goToNewComputer(t);
        failsOnce(t);
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), rolesThatRan(t), t.needsYou('s'), records(t)], ['Done', [], [], []]);
      });
    }

    test('it was merged after temper had looked at the stopped card', async () => {
      const t = await readyCard();
      makeUnfinished(t);
      await t.move('s', 'Backlog');
      await goToNewComputer(t);
      await polls(t, 2);
      setPullRequest(t, { state: 'MERGED' });
      deleteBranch(t);
      await t.move('s', 'Ready');
      await polls(t, 3);
      assert.deepEqual([t.columnNow('s'), rolesThatRan(t), t.needsYou('s')], ['Done', [], []]);
    });

    for (const { what, draftsUnavailable } of [
      { what: 'before it has a draft', draftsUnavailable: false },
      { what: 'in a repo without drafts, with its code on GitHub', draftsUnavailable: true },
    ]) {
      test(`until the user brings it back from Done, and a restart ${what} Blocks it and keeps its work`, async () => {
        const t = await readyCard();
        showPrLine(t);
        setPullRequest(t, { state: 'MERGED' });
        deleteBranch(t);
        t.setGh({ draftsUnavailable });
        await pollUntil(t, () => t.columnNow('s') === 'Done', 'the card to be done');
        await t.move('s', 'Ready');
        await pollUntil(t, () => rolesThatRan(t).length === 1, 'the Architect to start');
        if (draftsUnavailable) {
          commitFiles(worktreeOf(t), { [CODE]: 'export const again = 1;\n' });
          t.hosts['o/app'].pushBranch(t.clone(), BRANCH);
        }
        writeFileSync(join(worktreeOf(t), 'unfinished.txt'), 'the second build\n');
        await kill(t);
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, records(t)], ['Blocked', 1, []]);
        assert.equal(readFileSync(join(worktreeOf(t), 'unfinished.txt'), 'utf8'), 'the second build\n');
      });
    }
  });

  describe('a finished card whose PROGRESS cannot be read', () => {
    const NOT_READ = "temper can't read its PROGRESS comment.";
    for (const { from, spoil = makeUnreadable, why = NOT_READ } of [
      { from: 'In Review' },
      { from: 'In Progress' },
      { from: 'In Review', why: "temper can't find all of its PROGRESS comment.",
        spoil: (t) => editProgress(t, / UTC\n/, ' UTC, part 2\n') },
    ]) {
      test(`in ${from}, it is Blocked once: ${why}`, async () => {
        const t = await readyCard();
        showPrLine(t);
        spoil(t);
        await t.move('s', from);
        await goToNewComputer(t);
        comments(t, 1, BUTTON);
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, rolesThatRan(t)], ['Blocked', 1, []]);
        assert.ok(t.needsYou('s')[0].includes(why), t.needsYou('s')[0]);
        assert.ok(newest(t, 'STATUS').includes('temper has stopped'), newest(t, 'STATUS'));
      });
    }

    for (const from of ['Blocked', 'Backlog']) {
      test(`in ${from}, it is left alone until it is moved to In Review`, async () => {
        const t = await readyCard();
        showPrLine(t);
        makeUnreadable(t);
        await t.move('s', from);
        await goToNewComputer(t);
        const before = t.comments('s').length;
        await polls(t, 3);
        assert.deepEqual([t.columnNow('s'), t.comments('s').length], [from, before]);
        await t.move('s', 'In Review');
        await polls(t, 2);
        assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Blocked', 1]);
      });
    }

    test('in Ready, no new build starts', async () => {
      const t = await readyCard();
      showPrLine(t);
      makeUnreadable(t);
      await t.move('s', 'Ready');
      await goToNewComputer(t);
      await polls(t, 4);
      assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, rolesThatRan(t)], ['Blocked', 1, []]);
      assert.equal(git(['--git-dir', remote(t), 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/']), BRANCH);
    });
  });

  test('an open pull request of a card in Blocked is followed again once the card is moved to Ready', async () => {
    const t = await readyCard();
    await t.move('s', 'Blocked');
    await goToNewComputer(t);
    await poll(t);
    assert.equal(recordOf(t)?.phase, 'blocked');
    await t.move('s', 'Ready');
    await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in In Review');
    assert.deepEqual([rolesThatRan(t), t.needsYou('s')], [[], []]);
  });

  test('an open pull request of a card in Ready is followed again, also when GitHub fails once', async () => {
    const t = await readyCard();
    // Without a file of the team, its branch counts as the user's own.
    const worktree = worktreeOf(t);
    commitFiles(worktree, { '.scratch/kan-1-export-csv/handoffs/card.architect.md': 'a report\n' });
    t.hosts['o/app'].pushBranch(t.clone(), BRANCH);
    await t.move('s', 'Ready');
    await goToNewComputer(t);
    githubFailsOnce(t);
    await polls(t, 4);
    assert.deepEqual([t.columnNow('s'), rolesThatRan(t), t.needsYou('s')], ['In Review', [], []]);
    comments(t, 1, BUTTON);
    await pollUntil(t, () => rolesThatRan(t).length === 1, 'the Architect to start');
  });

  test('a card that the user moved to Ready after they closed its pull request does not go back to Backlog', async () => {
    const t = await readyCard();
    setPullRequest(t, { state: 'CLOSED' });
    await t.move('s', 'Ready');
    await goToNewComputer(t);
    await polls(t, 3);
    assert.deepEqual([records(t), t.columnNow('s')], [[], 'Blocked']);
    assert.match(t.needsYou('s')[0], /This card already has the branch/);
  });

  // As temper leaves a card that it has just handed to landing.
  async function handedToLanding(t) {
    setPullRequest(t, { draft: true });
    await t.move('s', 'In Progress');
    await t.kan.board.label(t.tasks.s.id, 'ready-to-land');
    await goToNewComputer(t);
  }

  test('a card that waited for landing lands, on the branch from GitHub', async () => {
    const t = await readyCard();
    await handedToLanding(t);
    await pollUntil(t, () => t.columnNow('s') !== 'In Progress', 'the card to land');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s'), rolesThatRan(t)], ['In Review', [], []]);
    assert.deepEqual([t.labelsNow('s').includes('ready-to-land'), pullRequests(t)[0].draft], [false, false]);
  });

  test('a card that waited for landing is not Blocked when GitHub fails once', async () => {
    const t = await readyCard();
    await handedToLanding(t);
    githubFailsOnce(t);
    await pollUntil(t, () => t.columnNow('s') !== 'In Progress', 'the card to land');
    assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['In Review', []]);
  });

  test('a card that waited for landing with work that never got to GitHub does not land, and says so', async () => {
    const t = await readyCard();
    const worktree = worktreeOf(t);
    commitFiles(worktree, { 'lib/last.ts': 'export {};\n' });
    const tip = git(['-C', worktree, 'rev-parse', 'HEAD']).slice(0, 12);
    const progress = progressComment(t);
    progress.content = progress.content.replace(/now: done at \w+/, `now: done at ${tip}`);
    await handedToLanding(t);
    await polls(t, 3);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, pullRequests(t)[0].draft], ['Blocked', 1, true]);
    assert.ok(t.needsYou('s')[0].includes(`the team's last commit ${tip} is not in the branch ${BRANCH} on GitHub`), t.needsYou('s')[0]);
    assert.equal(t.labelsNow('s').includes('ready-to-land'), false);
  });

  describe('each card gets its record', () => {
    async function twoCards() {
      const t = await readyCard({ others: [other('b')] });
      finishToo(t, 'b', 2);
      await goToNewComputer(t);
      failOn(t, (method, url) => method === 'GET' && url.endsWith(`/comment/${t.tasks.b.id}`));
      await poll(t);
      assert.deepEqual([recordOf(t)?.number, recordOf(t, 'b')], [1, undefined]);
      return t;
    }
    const secondRecord = { number: 2, branch: 'feat/KAN-2-other', repo: 'o/app', kind: 'ticket', phase: 'review' };
    const assertSecondRecord = (t) => assert.partialDeepStrictEqual(recordOf(t, 'b') ?? {}, secondRecord);

    test('at the next poll, when Kaneo failed on one', async () => {
      const t = await twoCards();
      failOn(t, () => false);
      await poll(t);
      assertSecondRecord(t);
    });

    test('at the next start, when temper was killed after the first record', async () => {
      const t = await twoCards();
      await kill(t);
      failOn(t, () => false);
      await poll(t);
      assertSecondRecord(t);
    });
  });

  for (const [base, record] of [
    ['project/KAN-2-ship-it', { kind: 'project-ticket', base: 'project/KAN-2-ship-it' }],
    ['project/KAN-9-other', { kind: 'project-ticket', base: 'project/KAN-9-other' }],
    ['main', { kind: 'ticket' }],
  ]) {
    test(`a ticket whose pull request goes into ${base} is recorded so, whatever project its card is in now`, async () => {
      const t = await readyCard({ others: [
        { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] }, lastQaCard(['s']),
      ] });
      fake.state.addRelation(t.tasks.init.id, t.tasks.s.id, 'subtask');
      setPullRequest(t, { base });
      await goToNewComputer(t);
      // Upkeep can follow it to another base in the same poll.
      const { retarget } = t.hosts['o/app'];
      const turned = [];
      t.hosts['o/app'].retarget = (number, to) => { turned.push(recordOf(t)); retarget(number, to); };
      await poll(t);
      const { kind, ...rest } = turned[0] ?? recordOf(t);
      assert.deepEqual({ kind, ...(rest.base && { base: rest.base }) }, record);
    });
  }

  test("a user's own branch for the ticket, with a pull request, gets no record", async () => {
    const t = await readyCard();
    fake.state.comments.splice(fake.state.comments.indexOf(progressComment(t)), 1);
    await goToNewComputer(t);
    const before = readsOfComments(t);
    await polls(t, 3);
    assert.deepEqual([records(t), t.columnNow('s'), t.needsYou('s'), readsOfComments(t) - before], [[], 'In Review', [], 1]);
  });

  test('several quiet cards cost one read of comments and one look-up each, no worktree, and nothing on the cards', async () => {
    const keys = ['b', 'c', 'd'];
    const t = await readyCard({ others: keys.map(other) });
    keys.forEach((key, index) => finishToo(t, key, index + 2));
    await goToNewComputer(t);
    const reads = ['s', ...keys].map((key) => readsOfComments(t, key));
    const [asked, before] = [lookUps(t), structuredClone(fake.state.comments)];
    await polls(t, 4);
    assert.deepEqual(records(t).map(({ number, phase }) => [number, phase]).toSorted(), [1, 2, 3, 4].map((n) => [n, 'review']));
    assert.deepEqual(['s', ...keys].map((key, index) => readsOfComments(t, key) - reads[index]), [1, 1, 1, 1]);
    assert.deepEqual([lookUps(t) - asked, worktrees(t)], [4, []]);
    assert.deepEqual(fake.state.comments, before);
  });

  describe('a card that its team built', () => {
    const built = (work = {}) => setup({ cards: [story()], gates: GATE, script: teamScript('KAN-1', { work }) });

    test('main conflicts: the team fixes it, and new comments say so', async () => {
      const t = await built({ 'engineer card': [HANG] });
      await pollUntil(t, () => nowOnCard(t) === READY_TO_MERGE, 'the card to be ready to merge');
      await goToNewComputer(t);
      const before = t.comments('s').filter((text) => text.includes('**STATUS**')).length;
      const { seed } = t.repos['o/app'];
      commitFiles(seed, { [CODE]: 'export const theirs = 1;\n' });
      git(['-C', seed, 'push', '-q', 'origin', 'main']);
      await pollUntil(t, () => rolesThatRan(t).length > TEAM.length, 'the Engineer to start');
      assert.deepEqual([rolesThatRan(t), t.needsYou('s'), records(t).length], [[...TEAM, 'engineer card'], [], 1]);
      assert.equal(t.comments('s').filter((text) => text.includes('**STATUS**')).length, before + 1);
      assert.ok(newest(t, 'STATUS').includes(URL_OF_FIRST), newest(t, 'STATUS'));
      assert.equal(count(newest(t, 'PROGRESS'), '- temper: conflict in'), 1, newest(t, 'PROGRESS'));
    });

    test('the user rebased the branch onto a newer main: the Architect looks first', async () => {
      const t = await built({ 'architect card': [session(...GOOD_WORK['architect card']), [HANG]] });
      await pollUntil(t, () => nowOnCard(t) === READY_TO_MERGE, 'the card to be ready to merge');
      const { seed } = t.repos['o/app'];
      commitFiles(seed, { 'lib/theirs.ts': 'export {};\n' });
      git(['-C', seed, 'push', '-q', 'origin', 'main']);
      const theirs = join(t.base, 'rebased');
      git(['clone', '-q', '-b', BRANCH, remote(t), theirs]);
      git([...ID, '-C', theirs, 'rebase', '-q', 'origin/main']);
      git(['-C', theirs, 'push', '-q', '--force']);
      await goToNewComputer(t);
      t.setGh({ permissions: { ana: 'write' } });
      comments(t, 1, BUTTON);
      const isOver = () => rolesThatRan(t).length > TEAM.length || t.columnNow('s') === 'Blocked';
      await pollUntil(t, isOver, 'the Architect to start');
      assert.deepEqual([rolesThatRan(t), t.needsYou('s')], [[...TEAM, 'architect card'], []]);
      const progress = newest(t, 'PROGRESS');
      assert.equal(count(progress, '- temper: could not tell where the card was: "the branch does not prove the steps that PROGRESS names'), 1, progress);
      assert.equal(count(progress, '- you: commented on the pull request, comment-1\n'), 1, progress);
    });

    test("temper was killed between PROGRESS and the label: landing's gates run before In Review", async () => {
      const t = await built();
      t.fetch = globalThis.fetch;
      t.opts.fetch = (...request) => t.fetch(...request);
      const isDone = () => newest(t, 'PROGRESS')?.includes('\nnow: done at') === true;
      failOn(t, (method) => method !== 'GET' && isDone());
      await waitFor(async () => (await poll(t).catch(() => {}), isDone()), 'PROGRESS to say done', { tries: 400 });
      setPullRequest(t, { checks: ['pass'] });
      assert.deepEqual([t.labelsNow('s').includes('ready-to-land'), pullRequests(t)[0].draft], [false, true]);
      await goToNewComputer(t);
      failOn(t, () => false);
      await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in In Review');
      assert.match(t.events(), /KAN-1 land: gates/);
      assert.deepEqual([rolesThatRan(t), t.needsYou('s'), pullRequests(t)[0].draft], [TEAM, [], false]);
    });
  });
});
