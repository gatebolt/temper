import { test } from 'node:test';
import assert from 'node:assert/strict';
import { epicRollUp, goMoves, hasEnded, isFixRound, nextCard, wrapUpDue } from '../lib/workflow.mjs';

let n = 0;
const card = (over) => ({ id: `t${++n}`, number: n, type: 'story', column: 'Ready', labels: [], blockedBy: [], parentId: null, ...over });

test('nextCard takes interrupted work before Ready, and an epic in Testing last', () => {
  const ready = card({});
  const review = card({ column: 'In Review' });
  const epic = card({ type: 'epic', column: 'Testing' });
  assert.equal(nextCard([epic, ready, review]), review);
  assert.equal(nextCard([epic, ready]), ready);
  assert.equal(nextCard([epic]), epic);
});

test('nextCard skips blocked, labelled and untyped cards, and stops on a Paused Initiative', () => {
  const blocker = card({ column: 'Backlog' });
  const cards = [blocker, card({ blockedBy: [blocker.id] }), card({ labels: ['ready-to-land'] }), card({ type: null })];
  assert.equal(nextCard(cards), null);
  const free = card({});
  assert.equal(nextCard([...cards, free]), free);
  assert.equal(nextCard([card({ type: 'initiative', column: 'In Progress', labels: ['Paused'] }), free]), null);
});

test('nextCard passes over the cards it is told are claimed', () => {
  const first = card({ column: 'In Progress' });
  const second = card({});
  assert.equal(nextCard([first, second], new Set([first.id])), second);
  assert.equal(nextCard([first, second], new Set([first.id, second.id])), null);
});

test('an epic rolls up to In Progress when a child starts and to Testing when every child is Done', () => {
  const epic = card({ type: 'epic', column: 'Ready' });
  assert.equal(epicRollUp(epic, [card({ column: 'Ready' })]), null);
  assert.equal(epicRollUp(epic, [card({ column: 'In Progress' }), card({})]), 'In Progress');
  assert.equal(epicRollUp(epic, [card({ column: 'Done' })]), 'Testing');
  assert.equal(epicRollUp({ ...epic, column: 'In Progress' }, [card({ column: 'Blocked' })]), null);
  assert.equal(epicRollUp({ ...epic, column: 'Testing' }, [card({ column: 'Done' })]), null);
  assert.equal(epicRollUp(card({ type: 'story' }), [card({ column: 'Done' })]), null);
});

test('a card has ended when labelled ready-to-land, Done, Blocked or waiting on a blocker', () => {
  const open = card({});
  assert.equal(hasEnded(card({ column: 'In Progress' }), []), false);
  assert.equal(hasEnded(card({ column: 'In Progress', labels: ['ready-to-land'] }), []), true);
  assert.equal(hasEnded(card({ column: 'Blocked' }), []), true);
  assert.equal(hasEnded(card({ column: 'In Progress', blockedBy: [open.id] }), [open]), true);
});

test('only a move back to In Progress from In Review or Testing is a fix round', () => {
  assert.equal(isFixRound('Testing', 'In Progress'), true);
  assert.equal(isFixRound('In Review', 'In Progress'), true);
  assert.equal(isFixRound('Ready', 'In Progress'), false);
  assert.equal(isFixRound('Testing', 'Done'), false);
});

test('the wrap-up is due once every epic is Done and nothing of temper\'s is under way', () => {
  const initiative = card({ type: 'initiative', column: 'In Progress' });
  const epic = card({ type: 'epic', column: 'Done' });
  assert.equal(wrapUpDue([initiative, epic, card({ type: null, column: 'In Progress' })], initiative), true);
  assert.equal(wrapUpDue([initiative, epic, card({ column: 'Ready' })], initiative), false);
  assert.equal(wrapUpDue([initiative, epic], { ...initiative, column: 'Ready' }), false);
});

test('goMoves readies only the Backlog cards of the Initiative\'s own tree, and starts it only before a go', () => {
  const initiative = card({ type: 'initiative', column: 'Grilling' });
  const epic = card({ type: 'epic', column: 'Backlog', parentId: initiative.id });
  const story = card({ column: 'Backlog', parentId: epic.id });
  const moved = card({ column: 'Ready', parentId: epic.id });
  const other = card({ column: 'Backlog' });
  const cards = [other, story, moved, epic, initiative];
  assert.deepEqual(goMoves(cards, initiative), { ready: [epic, story], start: true });
  assert.deepEqual(goMoves(cards, { ...initiative, column: 'In Progress' }).start, false);
  assert.deepEqual(goMoves([other, { ...story, column: 'Ready' }, moved, { ...epic, column: 'Ready' }], initiative).ready, []);
});

test('goMoves readies the Backlog cards of temper\'s that block the tree, and their blockers too', () => {
  const initiative = card({ type: 'initiative', column: 'Grilling' });
  const docker = card({ type: 'chore', column: 'Backlog' });
  const gates = card({ type: 'chore', column: 'Backlog', blockedBy: [docker.id] });
  const users = card({ type: null, column: 'Backlog' });
  const epic = card({ type: 'epic', column: 'Backlog', parentId: initiative.id, blockedBy: [gates.id, users.id] });
  assert.deepEqual(goMoves([initiative, epic, gates, docker, users], initiative).ready, [docker, gates, epic].sort((a, b) => a.number - b.number));
});
