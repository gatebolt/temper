import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueue, epicRollUp, goMoves, hasEnded, nextCard, pickAcross, projectBlockMove, wrapUpDue } from '../lib/workflow.mjs';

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

test('an epic rolls up to In Progress when a child starts and to Testing when every child is Done', () => {
  const epic = card({ type: 'epic', column: 'Ready' });
  assert.equal(epicRollUp(epic, [card({ column: 'Ready' })]), null);
  assert.equal(epicRollUp(epic, [card({ column: 'In Progress' }), card({})]), 'In Progress');
  assert.equal(epicRollUp(epic, [card({ column: 'Done' }), card({ column: 'Done' })]), 'Testing');
  assert.equal(epicRollUp(epic, [card({ column: 'Done' })]), 'Done');
  assert.equal(epicRollUp({ ...epic, column: 'In Progress' }, [card({ column: 'Done' }), card({ column: 'Ready' })]), null);
  assert.equal(epicRollUp({ ...epic, column: 'In Progress' }, [card({ column: 'Blocked' })]), null);
  assert.equal(epicRollUp({ ...epic, column: 'Testing' }, [card({ column: 'Done' }), card({ column: 'Done' })]), null);
  assert.equal(epicRollUp(card({ type: 'story' }), [card({ column: 'Done' })]), null);
});

test('a card has ended when labelled ready-to-land, Done, Blocked or waiting on a blocker', () => {
  const open = card({});
  assert.equal(hasEnded(card({ column: 'In Progress' }), []), false);
  assert.equal(hasEnded(card({ column: 'In Progress', labels: ['ready-to-land'] }), []), true);
  assert.equal(hasEnded(card({ column: 'Blocked' }), []), true);
  assert.equal(hasEnded(card({ column: 'In Progress', blockedBy: [open.id] }), [open]), true);
});

test('the wrap-up is due once every epic is Done and nothing of temper\'s is under way', () => {
  const initiative = card({ type: 'initiative', column: 'In Progress' });
  const epic = card({ type: 'epic', column: 'Done', parentId: initiative.id });
  const mine = (over) => card({ parentId: epic.id, ...over });
  assert.equal(wrapUpDue([initiative, epic, mine({ type: null, column: 'In Progress' })], initiative), true);
  assert.equal(wrapUpDue([initiative, epic, mine({ column: 'Ready' })], initiative), false);
  assert.equal(wrapUpDue([initiative, epic], { ...initiative, column: 'Ready' }), false);
});

test('wrapUpDue looks only at its own tree', () => {
  const initiative = card({ type: 'initiative', column: 'In Progress' });
  const epic = card({ type: 'epic', column: 'Done', parentId: initiative.id });
  const other = card({ type: 'initiative', column: 'In Progress' });
  const otherEpic = card({ type: 'epic', column: 'In Progress', parentId: other.id });
  const busy = card({ column: 'In Progress' });
  assert.equal(wrapUpDue([initiative, epic, other, otherEpic, busy], initiative), true);
});

test('projectBlockMove blocks then frees the initiative', () => {
  const init = card({ type: 'initiative', column: 'In Progress' });
  const story = card({ column: 'Blocked', parentId: init.id });
  assert.deepEqual(projectBlockMove([init, story]),
    [{ id: init.id, to: 'Blocked', note: `Paused: #${story.number} is Blocked` }]);
  const paused = { ...init, column: 'Blocked' };
  const cleared = { ...story, column: 'In Progress' };
  assert.deepEqual(projectBlockMove([paused, story]), []);
  assert.deepEqual(projectBlockMove([paused, cleared]), []);
  assert.deepEqual(projectBlockMove([paused, cleared], new Set([init.id])).map((m) => [m.id, m.to]),
    [[init.id, 'In Progress']]);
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
