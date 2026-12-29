import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { withSplitMade } from '../lib/team/core/decisions/pieces.ts';
import { moveSubTickets } from '../lib/team/sub-ticket-columns.ts';
import { moved, stoppedAtWork } from './helpers/moved-pieces.ts';
import { BOTH_PIECES, eventsBefore, FIRST_PIECE, followSplit } from './helpers/split-card.ts';
import { isMoveOf, splitCardOnBoard } from './helpers/split-card-on-board.mjs';

const [READY, IN_PROGRESS, DONE, BACKLOG] = ['Ready', 'In Progress', 'Done', 'Backlog'];
// `isTooLate` and the moves look at no more of a role than that there is one.
const RUNNING = { kind: 'running', round: {} };
const GONE = 'KAN-3 is no longer on the board. temper still builds its part';

const progressBefore = (role, plan) => ({ plan, events: withSplitMade(eventsBefore(role, followSplit()), ['KAN-2', 'KAN-3']) });
const FIRST_IS_BUILT = progressBefore('engineer 1 r1', FIRST_PIECE);
const FIRST_IS_DONE = progressBefore('tech-lead card r2', FIRST_PIECE);
const SECOND_IS_BUILT = progressBefore('engineer 3 r1', BOTH_PIECES);
const ALL_DONE = progressBefore('tech-writer card r1', BOTH_PIECES);

const rig = ({ progress = SECOND_IS_BUILT, columns = [READY, READY], ...more } = {}) =>
  splitCardOnBoard({ progress, columns, ...more });
const move = (t) => moveSubTickets(t.build, t.ctx);
const timesSaidGone = (t) => t.timesSaid(GONE);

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
      await move(t);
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
    await move(t);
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
    await move(t);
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
    await move(t);
    assert.deepEqual([t.requests, await t.columns()], [[], [IN_PROGRESS, BACKLOG]]);
  });

  test(`one that is ${to} and gone from the board is not worth a word`, async () => {
    const t = await rig({ progress: moved(FIRST_IS_BUILT, 'KAN-3', to), columns: [IN_PROGRESS, BACKLOG] });
    t.fake.state.tasks = t.fake.state.tasks.filter((task) => task !== t.second);
    await t.readBoard();
    await move(t);
    assert.deepEqual([t.requests, timesSaidGone(t)], [[], 0]);
  });
}

for (const column of [READY, IN_PROGRESS, BACKLOG]) {
  test(`a finished one that the user drags from Done to ${column} stays there`, async () => {
    const t = await rig();
    await move(t);
    assert.deepEqual(await t.columns(), [DONE, IN_PROGRESS]);
    await t.usersBoard.moveCard(t.first.id, column);
    await t.readBoard();
    await move(t);
    assert.deepEqual(await t.columns(), [column, IN_PROGRESS]);
  });
}

test('one that the user brought back by a drag from Done to In Progress gets to Done once it is built', async () => {
  const t = await rig();
  for (const column of [DONE, IN_PROGRESS]) await t.usersBoard.moveCard(t.first.id, column);
  await t.readBoard();
  await move(t);
  assert.deepEqual(await t.columns(), [DONE, IN_PROGRESS]);
});

// The user is faster by a moment: Kaneo has their move just before temper's own.
function userMovesFirst(t, piece, column) {
  t.fetch = async (url, init, request) => {
    if (isMoveOf(piece, request)) {
      t.fetch = globalThis.fetch;
      await t.usersBoard.moveCard(piece.id, column);
    }
    return globalThis.fetch(url, init);
  };
}

for (const column of [BACKLOG, 'Grilling', DONE]) {
  test(`one that the user moves to ${column} in the same moment as temper ends there`, async () => {
    const t = await rig();
    userMovesFirst(t, t.second, column);
    await move(t);
    assert.deepEqual(await t.columns(), [DONE, column]);
    await t.readBoard();
    await move(t);
    assert.deepEqual(await t.columns(), [DONE, column]);
  });
}

test('one that the user moves to where temper puts it is not moved again', async () => {
  const t = await rig();
  userMovesFirst(t, t.second, IN_PROGRESS);
  await move(t);
  assert.deepEqual(await t.columns(), [DONE, IN_PROGRESS]);
});

describe('one that was taken out and comes back', () => {
  const LEFT_OUT = moved(FIRST_IS_DONE, 'KAN-3', 'left-out');
  const DOCS_BEGUN = stoppedAtWork(LEFT_OUT);
  const TOO_LATE = 'You brought KAN-3 back too late, as the docs of this card have begun. temper goes on without it';

  for (const column of [READY, IN_PROGRESS]) {
    test(`to ${column} once the docs have begun stays there, and STATUS says once that it is too late`, async () => {
      const t = await rig({ progress: DOCS_BEGUN, columns: [DONE, column] });
      await move(t);
      assert.deepEqual([await t.columns(), t.timesSaid(TOO_LATE)], [[DONE, column], 1]);
      for (const again of [t.readBoard, t.start]) {
        await again();
        await move(t);
        assert.deepEqual([t.requests, t.timesSaid(TOO_LATE)], [[], 1]);
      }
    });
  }

  test('too late is not said again at every poll when Kaneo refuses the comment', async () => {
    const t = await rig({ progress: DOCS_BEGUN, columns: [DONE, READY] });
    t.fetch = async (url, init, request) =>
      (request.startsWith('POST /api/comment/') ? Response.json({ message: 'No.' }, { status: 400 }) : globalThis.fetch(url, init));
    await move(t);
    assert.equal(t.notes.length, 1);
    await t.readBoard();
    await move(t);
    assert.deepEqual([t.requests, t.timesSaid(TOO_LATE)], [[], 0]);
  });

  for (const [when, progress, build] of [
    ['before the docs', LEFT_OUT, {}],
    ['while the last piece before the docs is built', moved(FIRST_IS_BUILT, 'KAN-3', 'left-out'), { phase: RUNNING }],
  ]) {
    test(`${when} is not too late`, async () => {
      const column = progress === LEFT_OUT ? DONE : IN_PROGRESS;
      const t = await rig({ progress, columns: [column, READY], build });
      await move(t);
      assert.deepEqual([t.requests, t.timesSaid(TOO_LATE)], [[], 0]);
    });
  }

  test('while the Tech writer is at work for the first time is too late', async () => {
    const t = await rig({ progress: LEFT_OUT, columns: [DONE, READY], build: { phase: RUNNING } });
    await move(t);
    assert.equal(t.timesSaid(TOO_LATE), 1);
  });
});

test('one that the user moved since the board was read stays where they put it', async () => {
  const t = await rig();
  await t.usersBoard.moveCard(t.first.id, BACKLOG);
  await move(t);
  assert.deepEqual(await t.columns(), [BACKLOG, IN_PROGRESS]);
});

test('a move that Kaneo made, and whose answer was lost, is not made again', async () => {
  const t = await rig();
  t.fetch = async (url, init, request) => {
    const res = await globalThis.fetch(url, init);
    if (isMoveOf(t.first, request)) throw new TypeError('the answer was lost');
    return res;
  };
  await assert.rejects(move(t), { status: 0 });
  t.fetch = globalThis.fetch;
  await t.readBoard();
  await move(t);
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
      await move(t);
      assert.deepEqual(await t.columns(), [READY, IN_PROGRESS]);
      assert.equal(t.notes.length, 1);
      assert.match(t.notes[0], /^KAN-2 watch: note — Kaneo fails on this card/);
    });
  }

  test('as it was deleted after temper had looked at its history', async () => {
    const t = await rig();
    let isLookedAt = false;
    t.fetch = async (url, init, request) => {
      const res = await globalThis.fetch(url, init);
      if (request === `GET /api/task/${t.first.id}` && isLookedAt) t.fake.state.tasks = t.fake.state.tasks.filter((task) => task !== t.first);
      isLookedAt ||= request === `GET /api/activity/${t.first.id}`;
      return res;
    };
    await move(t);
    assert.deepEqual(await t.columns(), [IN_PROGRESS]);
    assert.equal(t.notes.length, 1);
    assert.match(t.notes[0], /^KAN-2 watch: note — temper fails on this card/);
  });
});

describe('one that is missing', () => {
  test('from one listing is moved, and nothing is said', async () => {
    const t = await rig();
    t.missInListings(t.second, 1);
    await t.readBoard();
    await move(t);
    assert.deepEqual([await t.columns(), timesSaidGone(t), t.listings()], [[DONE, IN_PROGRESS], 0, 1]);
  });

  test('from two listings is said on the parent once, also after a new start', async () => {
    const t = await rig();
    t.missInListings(t.second, Infinity);
    await t.readBoard();
    await move(t);
    assert.deepEqual([timesSaidGone(t), t.listings()], [1, 1]);
    for (const again of [t.readBoard, t.start]) {
      await again();
      await move(t);
      assert.deepEqual([timesSaidGone(t), t.listings()], [1, 0]);
    }
  });

  test('and was built already is not worth a word', async () => {
    const t = await rig({ progress: ALL_DONE, columns: [DONE, DONE] });
    await t.usersBoard.moveCard(t.first.id, DONE);
    t.fake.state.tasks = t.fake.state.tasks.filter((task) => task !== t.second);
    await t.readBoard();
    await move(t);
    assert.deepEqual([t.requests, timesSaidGone(t)], [[], 0]);
  });

  test('from the sub-tickets alone, as the user took its label off, is still on the board', async () => {
    const t = await rig({ columns: [DONE, IN_PROGRESS] });
    t.fake.state.taskLabels = t.fake.state.taskLabels.filter(({ taskId, name }) => taskId !== t.second.id || name !== 'sub-ticket');
    await t.readBoard();
    await move(t);
    assert.deepEqual([t.requests, timesSaidGone(t)], [[], 0]);
  });
});
