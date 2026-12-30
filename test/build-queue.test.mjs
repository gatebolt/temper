import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueue, nextCard, pickAcross } from '../lib/build-queue.ts';

let n = 0;
const card = (over) => ({
  id: `t${++n}`, number: n, type: 'story', column: 'Ready', labels: [], blockedBy: [], parentId: null, ...over });

test('In Progress resumes before Ready, an epic in Testing comes last, and In Review is never picked', () => {
  const ready = card({});
  const review = card({ column: 'In Review' });
  const going = card({ column: 'In Progress' });
  const epic = card({ type: 'epic', column: 'Testing' });
  assert.equal(nextCard([epic, ready, review, going]), going);
  assert.equal(nextCard([epic, ready, review]), ready);
  assert.equal(nextCard([epic, review]), epic);
  assert.equal(nextCard([review]), null);
});

test('buildQueue lists every buildable card in the order nextCard takes them', () => {
  const ready = card({ position: 2 });
  const top = card({ position: 1 });
  const going = card({ column: 'In Progress' });
  const epic = card({ type: 'epic', column: 'Testing' });
  const held = card({ blockedBy: [epic.id] });
  assert.deepEqual(buildQueue([epic, ready, held, top, going]), [going, top, ready, epic]);
});

test('the top of the column goes first', () => {
  const low = card({ position: 5 });
  const top = card({ position: 0 });
  assert.equal(nextCard([low, top]), top);
});

test('a Blocked story stalls only its own project', () => {
  const a = card({ type: 'initiative', column: 'In Progress' });
  const b = card({ type: 'initiative', column: 'In Progress' });
  const blocked = card({ column: 'Blocked', parentId: a.id });
  const stuck = card({ parentId: a.id });
  const free = card({ parentId: b.id });
  assert.equal(nextCard([a, b, blocked, stuck, free]), free);
});

test('a Paused ticket is skipped; a Paused initiative skips its tree', () => {
  const paused = card({ labels: ['Paused'] });
  const init = card({ type: 'initiative', column: 'In Progress', labels: ['Paused'] });
  const inTree = card({ parentId: init.id });
  const free = card({});
  assert.equal(nextCard([paused, init, inTree]), null);
  assert.equal(nextCard([paused, init, inTree, free]), free);
});

test('round-robin across boards', () => {
  const board = (projectId) => ({ projectId, cards: [card({ position: 0 }), card({ position: 1 })] });
  const boards = [board('A'), board('B')];
  const [a1, a2] = boards[0].cards;
  const [b1] = boards[1].cards;
  assert.deepEqual(pickAcross(boards, null), { projectId: 'A', card: a1 });
  assert.deepEqual(pickAcross(boards, 'A'), { projectId: 'B', card: b1 });
  boards[0].cards.shift();
  assert.deepEqual(pickAcross(boards, 'B'), { projectId: 'A', card: a2 });
  assert.equal(pickAcross([{ projectId: 'A', cards: [] }], null), null);
});

test('pickAcross resumes In Progress on any board before Ready, and epics in Testing last', () => {
  const going = card({ column: 'In Progress' });
  const epic = card({ type: 'epic', column: 'Testing' });
  const boards = [{ projectId: 'A', cards: [card({})] }, { projectId: 'B', cards: [going] }];
  assert.equal(pickAcross(boards, null).card, going);
  assert.equal(pickAcross([{ projectId: 'A', cards: [epic] }, { projectId: 'B', cards: [card({})] }], null).projectId, 'B');
});

test('nextCard skips blocked, labelled and untyped cards', () => {
  const blocker = card({ column: 'Backlog' });
  const cards = [blocker, card({ blockedBy: [blocker.id] }), card({ labels: ['ready-to-land'] }), card({ type: null })];
  assert.equal(nextCard(cards), null);
  const free = card({});
  assert.equal(nextCard([...cards, free]), free);
});
