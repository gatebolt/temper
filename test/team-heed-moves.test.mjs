import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heedMoves } from '../lib/team/heed-moves.ts';
import { IN_THREE, moved } from './helpers/moved-pieces.ts';
import { splitCardOnBoard } from './helpers/split-card-on-board.mjs';

const [READY, IN_PROGRESS, BACKLOG] = ['Ready', 'In Progress', 'Backlog'];
const TAKEN_OUT = 'You took KAN-3 (Import) out, so this card is built without it';
const ROUND = {
  step: { role: 'engineer', task: 1, round: 1, model: 'Sonnet', reason: 'ordinary' },
  startCommit: 'abc1234', earlierSessions: [], failedTries: [], order: { invocation: { sessionId: 's1' } },
};
const RUNNING = { kind: 'running', round: ROUND };

const rig = ({ progress = IN_THREE, phase = RUNNING, columns = [IN_PROGRESS, READY, READY] } = {}) =>
  splitCardOnBoard({ progress, columns, build: { phase, branch: 'feat/KAN-1-export-and-import' } });
const heed = (t) => heedMoves(t.build, t.ctx);
const movesOf = ({ build }) => build.progress.events.filter(({ kind }) => kind === 'piece-moved').map(({ ticket, to }) => `${ticket} ${to}`);
async function userMoves(t, piece, column) {
  await t.usersBoard.moveCard(piece.id, column);
  await t.readBoard();
}

test('a move of a piece that waits is on the card at once, and stops nobody', async () => {
  const t = await rig();
  await userMoves(t, t.second, BACKLOG);
  await heed(t);
  assert.deepEqual([movesOf(t), t.build.ending], [['KAN-3 left-out'], null]);
  assert.equal(t.timesSaid(TAKEN_OUT), 1);
  assert.equal(t.timesSaid('now: engineer, task 1, round 1, at work since abc1234'), 1);
  await heed(t);
  await t.readBoard();
  await heed(t);
  assert.deepEqual([t.requests, movesOf(t)], [[], ['KAN-3 left-out']]);
});

test('a move of the piece that is being built stops its role first, and is on the card once nobody is at work', async () => {
  const t = await rig();
  await userMoves(t, t.first, BACKLOG);
  await heed(t);
  assert.deepEqual([movesOf(t), t.build.ending], [[], { kind: 'go-on-afresh', why: 'you moved KAN-2' }]);
  Object.assign(t.build, { ending: null, phase: { kind: 'between' } });
  await heed(t);
  assert.deepEqual([movesOf(t), t.build.ending], [['KAN-2 left-out'], null]);
});

test('a piece that is put on hold while it is built Blocks the parent', async () => {
  const t = await rig();
  await userMoves(t, t.first, 'Testing');
  await heed(t);
  assert.deepEqual([movesOf(t), t.build.ending.kind, t.build.ending.needs.wayOn], [[], 'block', 'sub-ticket']);
});

for (const phase of [{ kind: 'installing' }, { kind: 'ended' }, { kind: 'saving' }]) {
  test(`a move waits while the build is in the phase ${phase.kind}`, async () => {
    const t = await rig({ phase });
    await userMoves(t, t.second, BACKLOG);
    await heed(t);
    assert.deepEqual([t.requests, movesOf(t)], [[], []]);
  });
}

test('a move whose comments Kaneo refuses counts, and STATUS has it with the next write', async () => {
  const t = await rig();
  await userMoves(t, t.second, BACKLOG);
  t.fetch = async (url, init, request) =>
    (request.startsWith('POST /api/comment/') ? Response.json({ message: 'No.' }, { status: 400 }) : globalThis.fetch(url, init));
  await heed(t);
  assert.deepEqual([movesOf(t), t.timesSaid(TAKEN_OUT)], [['KAN-3 left-out'], 0]);
  t.fetch = globalThis.fetch;
  await t.build.ticket.write({ now: 'the Engineer is at work' });
  assert.equal(t.timesSaid(TAKEN_OUT), 1);
});

test('a move is found again when Kaneo did not answer while it was written', async () => {
  const t = await rig();
  await userMoves(t, t.second, BACKLOG);
  t.fetch = async (url, init, request) => {
    if (request.startsWith('POST /api/comment/')) throw new TypeError('no answer');
    return globalThis.fetch(url, init);
  };
  await assert.rejects(heed(t), { status: 0 });
  assert.deepEqual(movesOf(t), []);
  t.fetch = globalThis.fetch;
  await heed(t);
  assert.deepEqual([movesOf(t), t.timesSaid(TAKEN_OUT)], [['KAN-3 left-out'], 1]);
});

test('Ready on the piece that is built puts it in In Progress and starts its role again, once', async () => {
  const t = await rig();
  await userMoves(t, t.first, READY);
  await heed(t);
  assert.deepEqual([t.build.ending, (await t.columns())[0]], [{ kind: 'go-on-afresh', why: 'you moved KAN-2' }, IN_PROGRESS]);
  t.build.ending = null;
  await t.readBoard();
  await heed(t);
  assert.deepEqual([t.requests, t.build.ending], [[], null]);
});

test('Ready on the piece that is built stops nobody while Kaneo refuses to move it on', async () => {
  const t = await rig();
  await userMoves(t, t.first, READY);
  t.fetch = async (url, init, request) =>
    (request.startsWith('PUT ') ? Response.json({ message: 'No.' }, { status: 500 }) : globalThis.fetch(url, init));
  await heed(t);
  assert.deepEqual([t.build.ending, (await t.columns())[0], t.notes.length], [null, READY, 1]);
});

test('Ready that is temper\'s own, as its next move failed, stops nobody', async () => {
  const t = await rig({ columns: [READY, READY, READY] });
  await heed(t);
  assert.equal(t.build.ending, null);
});

test('a card that is not split asks Kaneo nothing', async () => {
  const t = await rig({ progress: { plan: null, events: [] } });
  await heed(t);
  assert.deepEqual(t.requests, []);
});

test('a piece that is back is told, and is to be planned', async () => {
  const t = await rig({ progress: moved(IN_THREE, 'KAN-3', 'left-out') });
  await heed(t);
  assert.deepEqual(movesOf(t), ['KAN-3 left-out', 'KAN-3 back']);
  assert.equal(t.timesSaid('You brought KAN-3 (Import) back, so temper builds it with this card'), 1);
});
