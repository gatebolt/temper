import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isFreedByMove, newMoves } from '../lib/team/piece-moves.ts';
import { asks, roleAfter } from './helpers/split-card.ts';
import { IMPORT_PLANNED, IN_THREE, moved, stoppedAtWork, upTo } from './helpers/moved-pieces.ts';
import { splitCardOnBoard } from './helpers/split-card-on-board.mjs';

const [READY, IN_PROGRESS, DONE, BACKLOG] = ['Ready', 'In Progress', 'Done', 'Backlog'];
const [EXPORT, IMPORT, PRINT] = ['KAN-2', 'KAN-3', 'KAN-4'];
const NOT_BUILT_FROM = ['Grilling', 'Blocked', 'In Review', 'Testing'];
const EVERY_COLUMN = [BACKLOG, DONE, READY, IN_PROGRESS, ...NOT_BUILT_FROM];
// What the history of a card costs: the card, its history and the columns.
const HISTORY = 3;

const AT_PLAN_OF_IMPORT = upTo('tech-lead card r2', IN_THREE);
const AT_WORK = { isRoleAtWork: true };
const BETWEEN = { isRoleAtWork: false };

const rig = (progress, columns = {}) =>
  splitCardOnBoard({ progress, columns: [EXPORT, IMPORT, PRINT].map((ticket) => columns[ticket] ?? 'In Review') });
const pieceOf = (t, ticket) => t.pieces[[EXPORT, IMPORT, PRINT].indexOf(ticket)];
const movesIn = (t, { isRoleAtWork } = BETWEEN) => newMoves(t.build.progress, { o: t.o, m: t.m, ctx: t.ctx, isRoleAtWork });

// Of this sub-ticket alone: the others stand where nothing about them is new.
const REST = { [EXPORT]: IN_PROGRESS, [IMPORT]: READY, [PRINT]: READY };
async function movedTo(column, { ticket, progress, at, by = 'the user', columns = REST }) {
  const startsIn = column === 'Grilling' ? 'Testing' : 'Grilling';
  const t = await rig(progress, { ...columns, [ticket]: startsIn });
  await (by === 'the user' ? t.usersBoard : t.board).moveCard(pieceOf(t, ticket).id, column);
  await t.readBoard();
  const moves = await movesIn(t, at);
  return { t, moves };
}

const all = (columns, to) => Object.fromEntries(columns.map((column) => [column, to]));
const STATES = [
  {
    state: 'waiting', ticket: IMPORT, progress: IN_THREE, at: AT_WORK,
    means: { ...all([BACKLOG, DONE], 'left-out'), ...all(NOT_BUILT_FROM, 'held') },
  },
  {
    state: 'being built', ticket: EXPORT, progress: IN_THREE, at: AT_WORK,
    means: { ...all([BACKLOG, DONE], 'left-out'), ...all(NOT_BUILT_FROM, 'held') },
  },
  {
    state: 'being planned', ticket: IMPORT, progress: AT_PLAN_OF_IMPORT, at: AT_WORK, wasBeingPlanned: true,
    means: { ...all([BACKLOG, DONE], 'left-out'), ...all(NOT_BUILT_FROM, 'held') },
  },
  {
    state: 'held', ticket: IMPORT, progress: moved(IN_THREE, IMPORT, 'held'), at: AT_WORK,
    means: { ...all([BACKLOG, DONE], 'left-out'), ...all([READY, IN_PROGRESS], 'back') },
  },
  {
    state: 'left out', ticket: IMPORT, progress: moved(IN_THREE, IMPORT, 'left-out'), at: AT_WORK,
    means: all([READY, IN_PROGRESS], 'back'),
  },
  { state: 'finished', ticket: EXPORT, progress: AT_PLAN_OF_IMPORT, at: AT_WORK, means: {} },
];

for (const { state, ticket, progress, at, means, wasBeingPlanned = false } of STATES) {
  describe(`the sub-ticket of a piece that is ${state}`, () => {
    for (const column of EVERY_COLUMN) {
      const to = means[column];
      const mayBeTempers = [BACKLOG, DONE].includes(column) && state !== 'finished';
      const requests = mayBeTempers ? HISTORY : 0;
      test(`moved by the user to ${column} means ${to ?? 'nothing'}, for ${requests} requests`, async () => {
        const { t, moves } = await movedTo(column, { ticket, progress, at });
        assert.deepEqual(moves, to === undefined ? [] : [{ kind: 'piece-moved', ticket, to, wasBeingPlanned }]);
        assert.equal(t.requests.length, requests);
      });
    }

    for (const column of [BACKLOG, DONE]) {
      test(`moved by temper to ${column} means nothing`, async () => {
        const { moves } = await movedTo(column, { ticket, progress, at, by: 'temper' });
        assert.deepEqual(moves, []);
      });
    }
  });
}

test('the last place that the user chose counts, although temper has moved the sub-ticket since', async () => {
  const t = await rig(IN_THREE, REST);
  const { id } = pieceOf(t, IMPORT);
  await t.usersBoard.moveCard(id, BACKLOG);
  await t.board.moveCard(id, READY);
  await t.board.moveCard(id, BACKLOG);
  await t.readBoard();
  assert.deepEqual((await movesIn(t)).map(({ to }) => to), ['left-out']);
});

test('a move that Kaneo made by itself is nobody\'s', async () => {
  const t = await rig(IN_THREE, REST);
  await t.usersBoard.moveCard(pieceOf(t, IMPORT).id, BACKLOG);
  t.fake.state.activity.at(-1).userId = null;
  await t.readBoard();
  assert.deepEqual(await movesIn(t), []);
});

test('moves of two sub-tickets are both found, in the order of the pieces', async () => {
  const t = await rig(IN_THREE, { ...REST, [IMPORT]: 'Grilling', [PRINT]: 'Blocked' });
  assert.deepEqual((await movesIn(t)).map(({ ticket, to }) => [ticket, to]), [[IMPORT, 'held'], [PRINT, 'held']]);
});

test('one that comes back while another piece is planned counts once that plan is there', async () => {
  const progress = moved(AT_PLAN_OF_IMPORT, PRINT, 'left-out');
  const t = await rig(progress, { ...REST, [EXPORT]: DONE });
  for (const at of [AT_WORK, BETWEEN]) {
    const isPlanning = at.isRoleAtWork;
    assert.deepEqual((await movesIn(t, at)).map(({ to }) => to), isPlanning ? [] : ['back']);
  }
  const asked = { ...progress, events: [...progress.events, asks(roleAfter(progress), 'user')] };
  for (const begun of [stoppedAtWork(progress), asked]) {
    assert.deepEqual(await movesIn(await rig(begun, { ...REST, [EXPORT]: DONE })), []);
  }
  const planned = await rig(upTo('engineer 2 r1', progress, IMPORT_PLANNED), { ...REST, [EXPORT]: DONE, [IMPORT]: IN_PROGRESS });
  assert.deepEqual((await movesIn(planned, AT_WORK)).map(({ ticket, to }) => [ticket, to]), [[PRINT, 'back']]);
});

test('one that is half built comes back at once, though its round is paused and a later piece waits', async () => {
  const held = moved(stoppedAtWork(IN_THREE), EXPORT, 'held');
  const t = await rig(held, { ...REST, [EXPORT]: READY });
  assert.deepEqual((await movesIn(t)).map(({ ticket, to }) => [ticket, to]), [[EXPORT, 'back']]);
  assert.equal(await isFreedByMove(t.o, t.m, t.ctx, { wayOn: 'sub-ticket', progress: held }), true);
});

describe('a piece that was taken out', () => {
  const ONLY_EXPORT = moved(moved(AT_PLAN_OF_IMPORT, IMPORT, 'left-out'), PRINT, 'left-out');
  const columns = { ...REST, [EXPORT]: DONE, [PRINT]: BACKLOG };

  for (const [role, progress] of [
    ['the Tech writer', ONLY_EXPORT],
    ['QA', upTo('qa card r1', ONLY_EXPORT)],
    ['the Check', upTo('check card r1', ONLY_EXPORT)],
  ]) {
    test(`comes back between two roles, and not before ${role} has ended`, async () => {
      const between = await rig(progress, columns);
      assert.deepEqual((await movesIn(between)).map(({ ticket, to }) => [ticket, to]), [[IMPORT, 'back']]);
      assert.deepEqual(await movesIn(between, AT_WORK), []);
      const asked = { ...progress, events: [...progress.events, asks(roleAfter(progress), 'user')] };
      for (const begun of [stoppedAtWork(progress), asked]) {
        assert.deepEqual(await movesIn(await rig(begun, columns)), []);
      }
    });
  }

  for (const column of [BACKLOG, DONE]) {
    test(`stays out in ${column} when the user put it there, and Kaneo is asked once`, async () => {
      const { t, moves } = await movedTo(column, { ticket: IMPORT, progress: ONLY_EXPORT, columns });
      const asked = t.requests.length;
      assert.deepEqual([moves, await movesIn(t), t.requests.length - asked], [[], [], 0]);
    });

    test(`comes back from ${column} when the user put it in Ready and temper took it along`, async () => {
      const t = await rig(ONLY_EXPORT, { ...columns, [IMPORT]: 'Grilling' });
      const { id } = pieceOf(t, IMPORT);
      await t.usersBoard.moveCard(id, READY);
      await t.board.moveCard(id, column);
      await t.readBoard();
      assert.deepEqual((await movesIn(t)).map(({ ticket, to }) => [ticket, to]), [[IMPORT, 'back']]);
    });
  }

  test('costs no request in Backlog while QA works', async () => {
    const { t, moves } = await movedTo(BACKLOG, {
      ticket: IMPORT, progress: upTo('qa card r1', ONLY_EXPORT), at: AT_WORK, columns,
    });
    assert.deepEqual([moves, t.requests], [[], []]);
  });
});

for (const status of [400, 500]) {
  test(`a history that Kaneo answers ${status} for is one note, and the move counts at the next poll`, async () => {
    const t = await rig(IN_THREE, REST);
    await t.usersBoard.moveCard(pieceOf(t, IMPORT).id, BACKLOG);
    await t.readBoard();
    t.fetch = async (url, init, request) =>
      (request.startsWith('GET /api/activity/') ? Response.json({ message: 'No.' }, { status }) : globalThis.fetch(url, init));
    assert.deepEqual(await movesIn(t), []);
    assert.equal(t.notes.length, 1);
    assert.match(t.notes[0], /^KAN-3 watch: note — Kaneo fails on this card/);
    t.fetch = globalThis.fetch;
    assert.deepEqual((await movesIn(t)).map(({ to }) => to), ['left-out']);
  });
}

test('a held one that is missing from one listing stays held, and one missing from two is back', async () => {
  const t = await rig(moved(IN_THREE, IMPORT, 'held'), { ...REST, [IMPORT]: 'Grilling' });
  t.missInListings(pieceOf(t, IMPORT), 1);
  await t.readBoard();
  assert.deepEqual([await movesIn(t), t.listings()], [[], 1]);
  t.missInListings(pieceOf(t, IMPORT), 2);
  await t.readBoard();
  assert.deepEqual((await movesIn(t)).map(({ to }) => to), ['back']);
});

for (const [state, progress] of [['waiting', IN_THREE], ['left out', moved(IN_THREE, IMPORT, 'left-out')]]) {
  test(`a deleted one of a piece that is ${state} is no move`, async () => {
    const t = await rig(progress, REST);
    t.missInListings(pieceOf(t, IMPORT), Infinity);
    await t.readBoard();
    assert.deepEqual(await movesIn(t), []);
  });
}

describe('a parent in Blocked', () => {
  const HALF_BUILT = stoppedAtWork(IN_THREE);
  const ASKED = { ...IN_THREE, events: [...IN_THREE.events, asks(roleAfter(IN_THREE), 'user')] };
  const isFreed = (t, wayOn) => isFreedByMove(t.o, t.m, t.ctx, { wayOn, progress: t.build.progress });

  for (const [what, { wayOn, progress, column, isFree, requests }] of Object.entries({
    'that waits for a held sub-ticket still waits': { wayOn: 'sub-ticket', progress: HALF_BUILT, column: 'Grilling', isFree: false, requests: 0 },
    'that waits for a held sub-ticket goes on once it is in Ready': { wayOn: 'sub-ticket', progress: HALF_BUILT, column: READY, isFree: true, requests: 0 },
    'that waits for a held sub-ticket goes on once it is taken out': { wayOn: 'sub-ticket', progress: HALF_BUILT, column: BACKLOG, isFree: true, requests: 2 * HISTORY },
    'with a question goes on once its piece is taken out': { wayOn: 'answer', progress: ASKED, column: DONE, isFree: true, requests: HISTORY },
    'with a question still waits when its piece is held': { wayOn: 'answer', progress: ASKED, column: 'Grilling', isFree: false, requests: 0 },
    'with a question still waits when its piece goes to Ready': { wayOn: 'answer', progress: ASKED, column: READY, isFree: false, requests: 0 },
    'for another reason is not brought on': { wayOn: 'ready', progress: HALF_BUILT, column: BACKLOG, isFree: false, requests: 0 },
  })) {
    test(what, async () => {
      const t = await rig(progress, { ...REST, [EXPORT]: column === 'Grilling' ? 'Testing' : 'Grilling' });
      await t.usersBoard.moveCard(pieceOf(t, EXPORT).id, column);
      await t.readBoard();
      assert.equal(await isFreed(t, wayOn), isFree);
      assert.ok(t.requests.length <= requests, t.requests.join());
    });
  }

  for (const [wayOn, progress, exportIn] of [['sub-ticket', HALF_BUILT, 'Grilling'], ['answer', ASKED, IN_PROGRESS]]) {
    test(`with the way on ${wayOn} asks nothing about a move that cannot bring it on`, async () => {
      const t = await rig(progress, { ...REST, [EXPORT]: exportIn });
      await t.usersBoard.moveCard(pieceOf(t, IMPORT).id, BACKLOG);
      await t.readBoard();
      assert.deepEqual([await isFreed(t, wayOn), t.requests], [false, []]);
    });
  }

  test('is not brought on by a sub-ticket that temper itself put in Backlog', async () => {
    const t = await rig(ASKED, REST);
    await t.board.moveCard(pieceOf(t, EXPORT).id, BACKLOG);
    await t.readBoard();
    assert.equal(await isFreed(t, 'answer'), false);
  });

  test('that waits for a sub-ticket goes on once that is missing from two listings', async () => {
    const t = await rig(HALF_BUILT, { ...REST, [EXPORT]: 'Grilling' });
    t.missInListings(pieceOf(t, EXPORT), 1);
    await t.readBoard();
    assert.equal(await isFreed(t, 'sub-ticket'), false);
    t.missInListings(pieceOf(t, EXPORT), 2);
    await t.readBoard();
    assert.equal(await isFreed(t, 'sub-ticket'), true);
  });

  const EXPORT_DROPPED = { kind: 'piece-dropped', ticket: EXPORT, tasks: [1], undone: null };
  const exportOut = moved(IN_THREE, EXPORT, 'left-out');
  const WITHOUT_EXPORT = { ...exportOut, events: [...exportOut.events, EXPORT_DROPPED] };
  const importHeld = (print) => moved(moved(WITHOUT_EXPORT, IMPORT, 'held'), PRINT, print);

  for (const [what, { print, by, isFree }] of Object.entries({
    'whose last held sub-ticket is taken out goes on, to ask what to do now': { print: 'left-out', by: 'the user', isFree: true },
    'whose last held sub-ticket was put in Backlog by temper still waits': { print: 'left-out', by: 'temper', isFree: false },
    'that waits for two held sub-tickets still waits once one is taken out': { print: 'held', by: 'the user', isFree: false },
  })) {
    test(what, async () => {
      const printIn = print === 'held' ? 'Grilling' : BACKLOG;
      const { t } = await movedTo(BACKLOG, { ticket: IMPORT, progress: importHeld(print), by, columns: { [EXPORT]: BACKLOG, [PRINT]: printIn } });
      assert.equal(await isFreed(t, 'sub-ticket'), isFree);
    });
  }

  test('with every piece taken out goes on once one is back', async () => {
    const allOut = moved(importHeld('left-out'), IMPORT, 'left-out');
    const t = await rig(allOut, { [EXPORT]: BACKLOG, [IMPORT]: DONE, [PRINT]: BACKLOG });
    assert.equal(await isFreed(t, 'sub-ticket'), false);
    await t.usersBoard.moveCard(pieceOf(t, IMPORT).id, READY);
    await t.readBoard();
    assert.equal(await isFreed(t, 'sub-ticket'), true);
  });
});
