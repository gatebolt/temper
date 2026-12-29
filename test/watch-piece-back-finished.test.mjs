import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { prStore } from '../lib/prs.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { placeOfFinished } from '../lib/team/finished-cards.ts';
import { placeOnCard } from '../lib/team/progress-on-card.ts';
import { memoOf } from '../lib/watch/options.ts';
import { writePause } from '../lib/vm/pause.ts';
import { BRANCH, GATE, GOOD_WORK, HANG } from './helpers/build-rig.mjs';
import { heldCard, setPullRequest } from './helpers/finished-card.mjs';
import { cleanCheckOf, session } from './helpers/fix-sessions.mjs';
import { PLANNED, pollUntil, progressOf, timesRan, untilRole } from './helpers/full-memory.mjs';
import { cardOnBranch } from './helpers/going-on.ts';
import { AT_LANDING, moved } from './helpers/moved-pieces.ts';
import { BUILDS_FIRST, BUILDS_SECOND, moveAndPoll, polls, splitCardAt, TESTS_FIRST } from './helpers/moved-sub-tickets.mjs';
import { plansSecond, splits } from './helpers/split-card-work.mjs';
import { addSubTicket, columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { CHECKS, heldOf, recordOf, worktreeOf } from './helpers/team-built-card.mjs';
import { kill, now, pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { count, entriesOf, fake, git } from './helpers/watch-setup.mjs';

const BROUGHT_BACK = '- you: brought KAN-3 back';
const SENT = 'watch: back to the team — you brought KAN-3 back';
const TESTS_BOTH = session(...GOOD_WORK['qa card']);
const { progress: BUILT_WITHOUT_TWO } = cardOnBranch(AT_LANDING);
const IN_REVIEW = { card: { column: 'In Review' }, phase: 'review' };
const TO_LAND = { card: { column: 'In Progress', labels: ['ready-to-land'] }, phase: 'building', isDraft: true };

afterEach(stopWatchers);

const storyFile = (t, ticket) => join(t.state, 'cards', `${ticket}.story.json`);
const timesSent = (t) => count(t.events(), SENT);
const isSent = (t) => [t.columnNow('s'), timesSent(t), count(progressOf(t), BROUGHT_BACK)];
const SENT_ONCE = ['In Progress', 1, 1];
const historiesRead = () => fake.requests.filter(({ path, url }) => String(url ?? path).includes('/activity/')).length;
const refuse = (t, isRefused) => {
  t.fetch = async (url, init) => (isRefused(init?.method ?? 'GET', String(url))
    ? new Response('{"message":"broken"}', { status: 500 }) : globalThis.fetch(url, init));
};

function keepFinished(t, key, ticket, finished) {
  memoOf(t.opts).finishedCards.set(t.tasks[key].id, finished);
  const place = placeOfFinished({ secrets: () => [] }, { ticket }, finished);
  writeFileSync(storyFile(t, ticket), JSON.stringify({ ...newStory(0), ...place }));
}

// A finished card of which Export (KAN-2) is built, and Import (KAN-3) and Print (KAN-4) were taken out. No role starts.
async function builtWithoutTwo({ second = 'Ready', third = 'Backlog', ...options } = {}) {
  const { t } = await heldCard({ ...IN_REVIEW, ...options });
  addSubTicket(t, 'first', 'Done');
  addSubTicket(t, 'second', 'Backlog', { n: 2 });
  addSubTicket(t, 'third', 'Backlog', { n: 3 });
  keepFinished(t, 's', 'KAN-1', { ...heldOf(t), progress: BUILT_WITHOUT_TWO });
  await t.move('second', second);
  await t.move('third', third);
  writePause(t.home, 'update');
  return t;
}

const buildAtWork = (t, card) => ({
  card, claimedOn: { projectId: t.kan.project.id }, isRunning: () => true, isFinished: () => false, isOver: () => false, hasWorktree: () => true, waitsFor: () => null,
  async backUp() {}, async moveSubTickets() {}, tick: async () => 'working',
  current: () => ({ ticket: card.ticket, phase: 'a role is at work', startedAt: new Date().toISOString(), doing: 'QA' }),
});

for (const [where, parent] of [['waits to land', TO_LAND], ['is in In Review', IN_REVIEW]]) {
  for (const column of ['Ready', 'In Progress']) {
    test(`a piece that comes back to ${column} while its parent ${where} sends the parent to the team once`, async () => {
      const t = await builtWithoutTwo({ ...parent, second: column });
      await polls(t, 4);
      assert.deepEqual(isSent(t), SENT_ONCE);
      assert.equal(t.labelsNow('s').includes('ready-to-land'), false);
      assert.equal(now(t), 'you brought KAN-3 back, and temper builds it with this card');
      assert.equal(t.comments('s').filter((text) => text.endsWith('Back to the team: you brought KAN-3 back')).length, where === 'waits to land' ? 0 : 1);
      assert.deepEqual([t.columnNow('second'), t.needsYou('s')], [column, []]);
    });
  }
}

for (const [what, parent, isRefused] of [
  ['the move', IN_REVIEW, (t) => (method, url) => method === 'PUT' && url.endsWith(`/task/status/${t.tasks.s.id}`)],
  ['the label', TO_LAND, () => (method, url) => method === 'DELETE' && url.includes('/label/')],
]) {
  test(`a parent that Kaneo refuses at ${what} is sent at a later poll`, async () => {
    const t = await builtWithoutTwo(parent);
    refuse(t, isRefused(t));
    await polls(t, 2);
    assert.equal(count(progressOf(t), BROUGHT_BACK), 1);
    assert.equal(timesSent(t), 0);
    refuse(t, () => false);
    await polls(t, 2);
    assert.deepEqual(isSent(t), SENT_ONCE);
    assert.equal(t.labelsNow('s').includes('ready-to-land'), false);
  });
}

test('two pieces that come back at once while another card is built send their parent once', async () => {
  const t = await builtWithoutTwo({ third: 'Ready' });
  memoOf(t.opts).build = buildAtWork(t, { id: 'another', ticket: 'KAN-9' });
  await polls(t, 4);
  assert.deepEqual(isSent(t), SENT_ONCE);
  assert.equal(count(t.events(), 'back to the team'), 1);
});

test('a piece that temper took along to Backlog with its finished parent comes back with it', async () => {
  const t = await builtWithoutTwo({ second: 'Backlog' });
  await polls(t, 2);
  assert.equal(timesSent(t), 0);
  await moveAndPoll(t, 's', 'Backlog');
  await moveAndPoll(t, 'second', 'Ready');
  assert.deepEqual([t.columnNow('second'), timesSent(t)], ['Backlog', 0]);
  await moveAndPoll(t, 's', 'In Review');
  assert.deepEqual(isSent(t), SENT_ONCE);
});

test('a parent whose branch is gone is Blocked once with the reason, though two pieces came back, and Ready tries again', async () => {
  const t = await builtWithoutTwo({ card: { column: 'In Progress' }, phase: 'ci', second: 'Backlog' });
  await polls(t, 1);
  assert.equal(t.columnNow('s'), 'In Review');
  await kill(t);
  git(['-C', t.clone(), 'worktree', 'remove', '--force', worktreeOf(t)]);
  git(['-C', t.clone(), 'branch', '-D', BRANCH]);
  git(['--git-dir', t.repos['o/app'].remote, 'update-ref', '-d', `refs/heads/${BRANCH}`]);
  await t.move('second', 'Ready');
  await t.move('third', 'Ready');
  await polls(t, 4);
  assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, recordOf(t).phase], ['Blocked', 1, 'blocked']);
  assert.match(t.needsYou('s')[0], /You brought KAN-3 back, and temper could not go on with this card\.\n[^\n]*(branch|worktree)/);
  await moveAndPoll(t, 's', 'Ready');
  assert.deepEqual([t.columnNow('s'), t.needsYou('s').length], ['Blocked', 2]);
});

test('a parent that waits to land and cannot be read back is Blocked, and no longer waits to land', async () => {
  const t = await builtWithoutTwo(TO_LAND);
  await kill(t);
  await polls(t);
  assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, t.labelsNow('s').includes('ready-to-land')], ['Blocked', 1, false]);
  assert.equal(now(t), 'temper has stopped, and the card waits for you');
  assert.match(t.needsYou('s')[0], /You brought KAN-3 back, and .*\n.*PROGRESS comment/);
});

for (const [column, phase] of [['Testing', 'review'], ['Blocked', 'blocked']]) {
  test(`a piece that comes back while its finished parent is in ${column} waits until the parent is back`, async () => {
    const t = await builtWithoutTwo({ card: { column }, phase });
    const before = t.comments('s');
    await polls(t);
    assert.deepEqual([t.columnNow('s'), t.columnNow('second'), t.comments('s')], [column, 'Ready', before]);
    await moveAndPoll(t, 's', 'In Review');
    assert.deepEqual(isSent(t), SENT_ONCE);
  });
}

test('a parent that Kaneo always fails on does not keep another one from its piece', async () => {
  const t = await builtWithoutTwo();
  const { id: projectId } = t.kan.project;
  t.tasks.other = fake.state.addTask({ projectId, title: 'Another card', column: 'In Review', labels: ['type:story'] });
  addSubTicket(t, 'ofOther', 'Ready', { parent: 'KAN-5' });
  const progress = JSON.parse(JSON.stringify(BUILT_WITHOUT_TWO).replaceAll('KAN-3', 'KAN-6'));
  const [branch, url] = ['feat/KAN-5-another', 'https://github.com/o/app/pull/2'];
  keepFinished(t, 'other', 'KAN-5', { ...heldOf(t), progress, names: { ...heldOf(t).names, branch } });
  t.setGh({ prs: [...pullRequests(t), { ...pullRequests(t)[0], number: 2, url, head: branch }] });
  prStore(join(t.state, 'prs.json')).track({
    cardId: t.tasks.other.id, projectId, repo: 'o/app', number: 2, url, branch, kind: 'ticket', phase: 'review',
  });
  refuse(t, (_, asked) => asked.includes(t.tasks.s.id));
  await polls(t);
  assert.deepEqual([t.columnNow('s'), t.columnNow('other')], ['In Review', 'In Progress']);
});

test('a parent that the user merges in the same poll ends in Done, and its piece follows and says that it was not built', async () => {
  const t = await builtWithoutTwo();
  setPullRequest(t, { state: 'MERGED' });
  await polls(t, 2);
  assert.deepEqual(columnsNow(t, ['s', 'second']), { s: 'Done', second: 'Done' });
  assert.match(t.comments('second').at(-1), /Moved to Done\n\nKAN-1 is in Done, .* It was not built, or only in part\./);
});

describe('nothing is sent', () => {
  const leaveStopped = (t) => {
    const now = { kind: 'stopped', tip: null, answersBefore: null };
    const place = placeOnCard({ o: { secrets: () => [] }, card: { ticket: 'KAN-1' }, branch: BRANCH }, { progress: BUILT_WITHOUT_TWO, now, next: null });
    writeFileSync(storyFile(t, 'KAN-1'), JSON.stringify({ ...newStory(0), ...place }));
  };
  for (const [what, options, prepare] of [
    ['for a finished piece that is dragged to Ready', { second: 'Backlog' }, (t) => t.move('first', 'Ready')],
    ['below a parent in Done', { card: { column: 'Done' } }],
    ['below a parent in Backlog', { card: { column: 'Backlog' }, phase: 'blocked' }],
    ['below a parent that is not finished', {}, leaveStopped],
    ['below a parent that temper knows nothing of', {}, (t) => writeFileSync(storyFile(t, 'KAN-1'), JSON.stringify(newStory(0)))],
    ['for a piece that came back and was built', {}, (t) => {
      const { plan, events } = moved(BUILT_WITHOUT_TWO, 'KAN-3', 'back');
      keepFinished(t, 's', 'KAN-1', { ...heldOf(t), progress: { plan, events: [...events, events.findLast(({ kind }) => kind === 'round')] } });
    }],
  ]) {
    test(what, async () => {
      const t = await builtWithoutTwo(options);
      await prepare?.(t);
      const column = t.columnNow('s');
      await polls(t);
      assert.deepEqual([t.columnNow('s'), count(t.events(), 'back to the team')], [column, 0]);
    });
  }

  test('for a piece that stays out, and Kaneo is asked once for each', async () => {
    const t = await builtWithoutTwo({ second: 'Backlog' });
    const before = historiesRead();
    await polls(t);
    assert.deepEqual([t.columnNow('s'), historiesRead() - before], ['In Review', 2]);
  });

  test('in a poll in which temper could not look for the pull request of the parent', async () => {
    const t = await builtWithoutTwo();
    prStore(join(t.state, 'prs.json')).drop(t.tasks.s.id);
    fake.state.failOnce.push('GET comment');
    await polls(t, 1);
    assert.deepEqual([t.columnNow('s'), timesSent(t), fake.state.failOnce], ['In Review', 0, []]);
  });

  test('while the parent is built, as its build takes the piece in', async () => {
    const t = await builtWithoutTwo();
    memoOf(t.opts).build = buildAtWork(t, await t.card('s'));
    await polls(t);
    assert.equal(timesSent(t), 0);
    memoOf(t.opts).build = null;
    await polls(t);
    assert.deepEqual(isSent(t), SENT_ONCE);
  });
});

describe('after a new start', () => {
  const BUILT_FIRST = {
    'engineer 1': [[HANG], BUILDS_FIRST], 'engineer 2': BUILDS_SECOND, 'qa card': [TESTS_FIRST, TESTS_BOTH],
    'check card': [CHECKS, cleanCheckOf(GATE)],
  };
  const FIRST_ROLES = [...PLANNED, 'engineer 1', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];

  async function builtWithoutSecond(work = {}) {
    const t = await splitCardAt('engineer 1', { ...BUILT_FIRST, ...work });
    await moveAndPoll(t, 'second', 'Backlog');
    await t.move('first', 'Ready');
    return t;
  }

  // The piece comes back, Kaneo refuses this once PROGRESS has it, and temper is killed.
  async function cutShort(t, isRefused) {
    refuse(t, isRefused);
    await moveAndPoll(t, 'second', 'Ready');
    assert.equal(count(progressOf(t), BROUGHT_BACK), 1);
    await kill(t);
    refuse(t, () => false);
  }

  test('a parent whose move was refused is sent, and the piece is built on the same pull request', async () => {
    const t = await builtWithoutSecond();
    await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
    const { number } = pullRequests(t)[0];
    await cutShort(t, (method, url) => method === 'PUT' && url.endsWith(`/task/status/${t.tasks.s.id}`));
    assert.equal(t.columnNow('s'), 'In Review');
    await pollUntil(t, () => t.columnNow('s') === 'In Progress', 'the card to be with the team');
    await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review again');
    assert.deepEqual(rolesThatRan(t), [
      ...FIRST_ROLES, 'tech-lead card', 'engineer 2', 'reviewer 2', 'tech-writer card', 'qa card', 'check card',
    ]);
    assert.deepEqual([count(progressOf(t), BROUGHT_BACK), t.needsYou('s')], [1, []]);
    assert.deepEqual(columnsNow(t, ['first', 'second']), { first: 'Done', second: 'Done' });
    assert.deepEqual(pullRequests(t).map((pr) => pr.number), [number]);
  });

  test('a parent whose label for landing was still on is sent, and does not land without the piece', async () => {
    const t = await builtWithoutSecond({ 'tech-lead card': [splits(), [HANG], plansSecond()] });
    await pollUntil(t, () => t.labelsNow('s').includes('ready-to-land'), 'the card to wait for landing');
    await cutShort(t, (method, url) => method === 'DELETE' && url.includes('/label/'));
    assert.equal(t.labelsNow('s').includes('ready-to-land'), true);
    await untilRole(t, 'tech-lead card', 2);
    assert.deepEqual([count(progressOf(t), BROUGHT_BACK), t.labelsNow('s').includes('ready-to-land')], [1, false]);
    assert.deepEqual([timesRan(t, 'check card'), entriesOf(t, 's', 'temper: landing')], [1, []]);
  });
});
