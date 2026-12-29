import assert from 'node:assert/strict';
import { afterEach, before, describe, test } from 'node:test';
import { createBoard } from '../lib/board.ts';
import { createClient } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.ts';
import { cardTicket, savedStory } from '../lib/team/card-ticket.ts';
import { withSplitMade } from '../lib/team/core/decisions/pieces.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { moveSubTickets } from '../lib/team/sub-ticket-columns.ts';
import { cardsOn } from '../lib/watch/sub-tickets.ts';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { moved } from './helpers/moved-pieces.ts';
import { BOTH_PIECES, eventsBefore, FIRST_PIECE, followSplit } from './helpers/split-card.ts';
import { tempDir } from './helpers/temp-dir.ts';

const [USERS_KEY, BOTS_KEY] = ['tok-owner', 'kan_bot-key'];
const [READY, IN_PROGRESS, DONE, BACKLOG] = ['Ready', 'In Progress', 'Done', 'Backlog'];
const GONE = 'KAN-3 is no longer on the board. temper still builds its part';

const progressBefore = (role, plan) => ({ plan, events: withSplitMade(eventsBefore(role, followSplit()), ['KAN-2', 'KAN-3']) });
const FIRST_IS_BUILT = progressBefore('engineer 1 r1', FIRST_PIECE);
const FIRST_IS_DONE = progressBefore('tech-lead card r2', FIRST_PIECE);
const SECOND_IS_BUILT = progressBefore('engineer 3 r1', BOTH_PIECES);
const ALL_DONE = progressBefore('tech-writer card r1', BOTH_PIECES);

const open = [];

before(sealProcessEnv);
afterEach(() => Promise.all(open.splice(0).map((fake) => fake.close())));

// A split card in In Progress, with its two sub-tickets in these columns.
async function rig({ progress = SECOND_IS_BUILT, columns = [READY, READY], build = {} } = {}) {
  const fake = await startFakeKaneo({ token: USERS_KEY, keyRequestsPerMinute: Infinity });
  open.push(fake);
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws1', BOT_ROLE, `${resource}:${action}`);
  }
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  fake.state.keys.push({ id: 'k_bot', userId: 'u_bot', name: 'bot', key: BOTS_KEY, expiresAt });
  const project = fake.state.addProject({ slug: 'kan' });
  const boardWith = (token, fetch) => createBoard({
    client: createClient({ url: fake.url, token, perMinute: Infinity, fetch }), projectId: project.id, workspaceId: 'ws1',
  });
  const usersBoard = boardWith(USERS_KEY);
  await usersBoard.ensureColumns();
  const add = (title, column, labels) => fake.state.addTask({ projectId: project.id, title, column, labels });
  add('Export and import', IN_PROGRESS, ['type:story']);
  const [first, second] = columns.map((column) => add(`Piece in ${column}`, column, ['sub-ticket', 'type:story']));
  const notes = [];
  const note = (line) => notes.push(line);
  const o = {
    now: Date.now, secrets: () => [], paths: statePaths(tempDir('temper-sub-ticket-columns-')), post: note, noteOnce: note,
    keys: { botUser: () => ({ id: 'u_bot', name: 'AI Snr Dev' }) },
  };
  const t = {
    fake, first, second, notes, usersBoard, requests: [], fetch: globalThis.fetch,
    async readBoard() {
      t.ctx = { board: t.board, ...(await cardsOn(t.board)) };
      t.requests = [];
    },
    // As a new start of temper: only what is on the disk and on the board is left.
    async start() {
      t.board = boardWith(BOTS_KEY, (url, init = {}) => {
        const request = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
        t.requests.push(request);
        return t.fetch(url, init, request);
      });
      await t.readBoard();
      const card = t.ctx.cards.find(({ ticket }) => ticket === 'KAN-1');
      const ticket = cardTicket(o, t.board, card, savedStory(o, 'KAN-1') ?? newStory(0));
      t.build = { o, card, progress, phase: { kind: 'between' }, ending: null, ticket, ...build };
    },
    move: () => moveSubTickets(t.build, t.ctx),
    listings: () => t.requests.filter((request) => request.includes('/task/tasks/')).length,
    columns: async () => (await usersBoard.listCards()).filter(({ ticket }) => ticket !== 'KAN-1').map(({ column }) => column),
    timesSaid: () => fake.state.comments.map(({ content }) => content.split(GONE).length - 1).reduce((sum, times) => sum + times, 0),
  };
  await t.start();
  return t;
}

// The first is wanted in In Progress or Done, the second in Ready. The other one is where it belongs.
const WANTED = {
  [READY]: { progress: FIRST_IS_BUILT, at: 1, columns: (from) => [IN_PROGRESS, from] },
  [IN_PROGRESS]: { progress: FIRST_IS_BUILT, at: 0, columns: (from) => [from, READY] },
  [DONE]: { progress: FIRST_IS_DONE, at: 0, columns: (from) => [from, READY] },
};
const [ALWAYS, ONLY_AFTER_ITS_OWN, NEVER] = [['temper', 'the user'], ['temper'], []];

for (const [from, to, isMovedAfter] of [
  [READY, IN_PROGRESS, ALWAYS],
  [READY, DONE, ALWAYS],
  [IN_PROGRESS, DONE, ALWAYS],
  [IN_PROGRESS, READY, ONLY_AFTER_ITS_OWN],
  [BACKLOG, READY, ONLY_AFTER_ITS_OWN],
  [BACKLOG, IN_PROGRESS, ONLY_AFTER_ITS_OWN],
  [BACKLOG, DONE, ONLY_AFTER_ITS_OWN],
  [DONE, READY, ONLY_AFTER_ITS_OWN],
  [DONE, IN_PROGRESS, ONLY_AFTER_ITS_OWN],
  ['Grilling', IN_PROGRESS, NEVER],
  ['Testing', IN_PROGRESS, NEVER],
  ['In Review', DONE, NEVER],
  ['Blocked', READY, NEVER],
]) {
  for (const mover of ALWAYS) {
    const isMoved = isMovedAfter.includes(mover);
    test(`one that ${mover} put in ${from} and belongs in ${to} ${isMoved ? 'is moved' : 'stays'}`, async () => {
      const { progress, at, columns } = WANTED[to];
      const somewhereElse = from === 'Grilling' ? 'Testing' : 'Grilling';
      const t = await rig({ progress, columns: columns(somewhereElse) });
      const board = mover === 'temper' ? t.board : t.usersBoard;
      await board.moveCard([t.first, t.second][at].id, from);
      await t.readBoard();
      await t.move();
      assert.deepEqual(await t.columns(), columns(isMoved ? to : from));
    });
  }
}

test('asks Kaneo nothing when each is where it belongs', async () => {
  for (const [progress, columns] of [
    [FIRST_IS_BUILT, [IN_PROGRESS, READY]],
    [FIRST_IS_DONE, [DONE, READY]],
    [SECOND_IS_BUILT, [DONE, IN_PROGRESS]],
    [ALL_DONE, [DONE, DONE]],
  ]) {
    const t = await rig({ progress, columns });
    await t.move();
    assert.deepEqual(t.requests, [], columns.join());
  }
});

test('asks Kaneo nothing for a build that has ended or has no sub-tickets', async () => {
  const split = eventsBefore('engineer 1 r1', followSplit());
  for (const [what, options] of [
    ['has an ending', { build: { ending: { kind: 'leave', column: BACKLOG } } }],
    ['is finished', { build: { phase: { kind: 'finished' } } }],
    ['is not split', { progress: { plan: null, events: [] } }],
    ['has no sub-tickets yet', { progress: { plan: FIRST_PIECE, events: split } }],
  ]) {
    const t = await rig(options);
    await t.move();
    assert.deepEqual([t.requests, await t.columns()], [[], [READY, READY]], what);
  }
});

for (const to of ['held', 'left-out']) {
  test(`one that is ${to} is moved nowhere, and nothing is asked about it`, async () => {
    const progress = moved(FIRST_IS_BUILT, 'KAN-3', to);
    const t = await rig({ progress, columns: [IN_PROGRESS, BACKLOG] });
    await t.usersBoard.moveCard(t.second.id, DONE);
    await t.board.moveCard(t.second.id, BACKLOG);
    await t.readBoard();
    await t.move();
    assert.deepEqual([t.requests, await t.columns()], [[], [IN_PROGRESS, BACKLOG]]);
  });

  test(`one that is ${to} and gone from the board is not worth a word`, async () => {
    const t = await rig({ progress: moved(FIRST_IS_BUILT, 'KAN-3', to), columns: [IN_PROGRESS, BACKLOG] });
    t.fake.state.tasks = t.fake.state.tasks.filter((task) => task !== t.second);
    await t.readBoard();
    await t.move();
    assert.deepEqual([t.requests, t.timesSaid()], [[], 0]);
  });
}

test('one that the user moved since the board was read stays where they put it', async () => {
  const t = await rig();
  await t.usersBoard.moveCard(t.first.id, BACKLOG);
  await t.move();
  assert.deepEqual(await t.columns(), [BACKLOG, IN_PROGRESS]);
});

const isMoveOf = ({ id }, request) => request === `PUT /api/task/status/${id}`;

test('a move that Kaneo made, and whose answer was lost, is not made again', async () => {
  const t = await rig();
  t.fetch = async (url, init, request) => {
    const res = await globalThis.fetch(url, init);
    if (isMoveOf(t.first, request)) throw new TypeError('the answer was lost');
    return res;
  };
  await assert.rejects(t.move(), { status: 0 });
  t.fetch = globalThis.fetch;
  await t.readBoard();
  await t.move();
  assert.deepEqual(await t.columns(), [DONE, IN_PROGRESS]);
  const moves = t.fake.state.activity.filter(({ taskId, type }) => taskId === t.first.id && type === 'status_changed');
  assert.equal(moves.length, 1);
});

describe('one that cannot be moved is a note, and the next one is moved', () => {
  for (const status of [400, 500]) {
    test(`as Kaneo answers ${status}`, async () => {
      const t = await rig();
      t.fetch = async (url, init, request) =>
        (isMoveOf(t.first, request) ? Response.json({ message: 'No.' }, { status }) : globalThis.fetch(url, init));
      await t.move();
      assert.deepEqual(await t.columns(), [READY, IN_PROGRESS]);
      assert.equal(t.notes.length, 1);
      assert.match(t.notes[0], /^KAN-2 watch: note — Kaneo fails on this card/);
    });
  }

  test('as it was deleted a moment ago', async () => {
    const t = await rig();
    t.fetch = async (url, init, request) => {
      const res = await globalThis.fetch(url, init);
      if (request === `GET /api/task/${t.first.id}`) t.fake.state.tasks = t.fake.state.tasks.filter((task) => task !== t.first);
      return res;
    };
    await t.move();
    assert.deepEqual(await t.columns(), [IN_PROGRESS]);
    assert.equal(t.notes.length, 1);
    assert.match(t.notes[0], /^KAN-2 watch: note — temper fails on this card/);
  });
});

describe('one that is missing', () => {
  const isListing = (request) => request.includes('/task/tasks/');

  // So many of the next listings leave the card out, as when it falls between two pages.
  function missInListings(t, { id }, times) {
    let left = times;
    t.fetch = async (url, init, request) => {
      const res = await globalThis.fetch(url, init);
      if (!isListing(request) || left === 0) return res;
      left -= 1;
      const page = await res.json();
      for (const column of page.data.columns) column.tasks = column.tasks.filter((task) => task.id !== id);
      return Response.json(page);
    };
  }

  test('from one listing is moved, and nothing is said', async () => {
    const t = await rig();
    missInListings(t, t.second, 1);
    await t.readBoard();
    await t.move();
    assert.deepEqual([await t.columns(), t.timesSaid(), t.listings()], [[DONE, IN_PROGRESS], 0, 1]);
  });

  test('from two listings is said on the parent once, also after a new start', async () => {
    const t = await rig();
    missInListings(t, t.second, Infinity);
    await t.readBoard();
    await t.move();
    assert.deepEqual([t.timesSaid(), t.listings()], [1, 1]);
    for (const again of [t.readBoard, t.start]) {
      await again();
      await t.move();
      assert.deepEqual([t.timesSaid(), t.listings()], [1, 0]);
    }
  });

  test('and was built already is not worth a word', async () => {
    const t = await rig({ progress: ALL_DONE, columns: [DONE, DONE] });
    await t.usersBoard.moveCard(t.first.id, DONE);
    t.fake.state.tasks = t.fake.state.tasks.filter((task) => task !== t.second);
    await t.readBoard();
    await t.move();
    assert.deepEqual([t.requests, t.timesSaid()], [[], 0]);
  });

  test('from the sub-tickets alone, as the user took its label off, is still on the board', async () => {
    const t = await rig({ columns: [DONE, IN_PROGRESS] });
    t.fake.state.taskLabels = t.fake.state.taskLabels.filter(({ taskId, name }) => taskId !== t.second.id || name !== 'sub-ticket');
    await t.readBoard();
    await t.move();
    assert.deepEqual([t.requests, t.timesSaid()], [[], 0]);
  });
});
