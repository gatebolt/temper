import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueue } from '../lib/build-queue.ts';
import { goMoves, isInPausedTree, isUnderAnotherCard, separateSubTickets } from '../lib/workflow.ts';

let n = 0;
const card = (over) => ({
  id: `t${++n}`, number: n, type: 'story', column: 'Ready', labels: [], blockedBy: [], parentId: null, ...over });

test('goMoves readies only the Backlog cards of the Initiative\'s own tree, and starts it only before a go', () => {
  const initiative = card({ type: 'initiative', column: 'Grilling' });
  const epic = card({ type: 'epic', column: 'Backlog', parentId: initiative.id });
  const story = card({ column: 'Backlog', parentId: epic.id });
  const moved = card({ column: 'Ready', parentId: epic.id });
  const other = card({ column: 'Backlog' });
  const cards = [other, story, moved, epic, initiative];
  assert.deepEqual(goMoves(cards, initiative), { ready: [epic, story], start: true });
  assert.deepEqual(goMoves(cards, { ...initiative, column: 'In Progress' }).start, false);
  assert.deepEqual(
    goMoves([other, { ...story, column: 'Ready' }, moved, { ...epic, column: 'Ready' }], initiative).ready, []);
});

test('goMoves readies the Backlog cards of temper\'s that block the tree, and their blockers too', () => {
  const initiative = card({ type: 'initiative', column: 'Grilling' });
  const docker = card({ type: 'chore', column: 'Backlog' });
  const gates = card({ type: 'chore', column: 'Backlog', blockedBy: [docker.id] });
  const users = card({ type: null, column: 'Backlog' });
  const epic = card({ type: 'epic', column: 'Backlog', parentId: initiative.id, blockedBy: [gates.id, users.id] });
  assert.deepEqual(goMoves([initiative, epic, gates, docker, users], initiative).ready,
    [docker, gates, epic].sort((a, b) => a.number - b.number));
});

const FIRST_LINE = 'Piece 1 of KAN-1, made by temper (split 0c4f).';
const subTicket = (over) => card({ labels: ['sub-ticket', 'type:story'], description: `${FIRST_LINE}\n\nPoints: 2`, ...over });

test('a card with the label of a sub-ticket is one, whatever its text is and also without a parent', () => {
  const parent = card({ column: 'In Progress', description: '' });
  const under = subTicket({ parentId: parent.id });
  const alone = subTicket({ description: 'The user wrote this again.' });
  assert.deepEqual(separateSubTickets([under, parent, alone]), { cards: [parent], subTickets: [under, alone] });
});

test('a card without a type is a sub-ticket by its first line, and one with a type is not', () => {
  const notLabelledYet = card({ type: null, description: `${FIRST_LINE}\n` });
  const labelTakenOff = card({ description: FIRST_LINE });
  const byAPerson = card({ type: null, description: 'Piece 1 of KAN-1, as we agreed.' });
  assert.deepEqual(separateSubTickets([notLabelledYet, labelTakenOff, byAPerson]),
    { cards: [labelTakenOff, byAPerson], subTickets: [notLabelledYet] });
});

test('a Story that a person put under a parent stays a card', () => {
  const parent = card({ description: '' });
  const child = card({ parentId: parent.id, description: 'By hand.' });
  assert.deepEqual(separateSubTickets([parent, child]).cards, [parent, child]);
});

test('a card that waits for a sub-ticket is free once that is Done, unless it waits for another card too', () => {
  const other = card({ column: 'In Review', description: '' });
  const queueWith = (column) => {
    const piece = subTicket({ column });
    const waits = card({ title: 'waits', description: '', blockedBy: [piece.id] });
    const waitsForBoth = card({ description: '', blockedBy: [piece.id, other.id] });
    return buildQueue(separateSubTickets([piece, waits, waitsForBoth, other]).cards).map(({ title }) => title);
  };
  assert.deepEqual(queueWith('In Progress'), []);
  assert.deepEqual(queueWith('Done'), ['waits']);
});

test('a card that is above or below another card is under it, and one in an Epic or an Initiative is not', () => {
  const init = card({ type: 'initiative' });
  const epic = card({ type: 'epic', parentId: init.id });
  const [plain, inInitiative, inEpic] = [card({}), card({ parentId: init.id }), card({ parentId: epic.id })];
  const parentIsGone = card({ parentId: 'deleted' });
  const parent = card({ parentId: epic.id });
  const child = card({ parentId: parent.id });
  const cards = [init, epic, plain, inInitiative, inEpic, parentIsGone, parent, child];
  assert.deepEqual(cards.filter((one) => !['epic', 'initiative'].includes(one.type) && isUnderAnotherCard(one, cards, [])),
    [parent, child]);
});

test('a card under a sub-ticket is under another card, and a card that temper split is not', () => {
  const init = card({ type: 'initiative' });
  const split = card({ parentId: init.id });
  const piece = card({ labels: ['sub-ticket'], parentId: split.id });
  const underPiece = card({ parentId: piece.id });
  const cards = [init, split, underPiece];
  assert.equal(isUnderAnotherCard(underPiece, cards, [piece]), true);
  assert.equal(isUnderAnotherCard(split, cards, [piece]), false);
});

test('Epics that form a circle still give an answer about a card in them', () => {
  const [a, b] = [card({ type: 'epic' }), card({ type: 'epic' })];
  [a.parentId, b.parentId] = [b.id, a.id];
  const inCircle = card({ parentId: a.id });
  assert.equal(isUnderAnotherCard(inCircle, [a, b, inCircle], []), false);
});

test('Paused on an Epic or an Initiative pauses its tree, and on a ticket it does not', () => {
  const inTree = (paused) => {
    const init = card({ type: 'initiative', labels: paused === 'init' ? ['Paused'] : [] });
    const epic = card({ type: 'epic', parentId: init.id, labels: paused === 'epic' ? ['Paused'] : [] });
    const ticket = card({ parentId: epic.id, labels: paused === 'ticket' ? ['Paused'] : [] });
    const cards = [init, epic, ticket];
    return cards.map((one) => isInPausedTree(one, cards));
  };
  assert.deepEqual(inTree('init'), [true, true, true]);
  assert.deepEqual(inTree('epic'), [false, true, true]);
  assert.deepEqual(inTree('ticket'), [false, false, false]);
});
