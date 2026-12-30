import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQueue, nextCard, pickAcross } from '../lib/build-queue.ts';
import { JOURNEYS_EXAMPLE } from '../lib/team/core/project/journeys.ts';

let n = 0;
const card = (over) => ({
  id: `t${++n}`, number: n, type: 'story', column: 'Ready', labels: [], description: '', blockedBy: [], parentId: null, ...over });

const testsOf = (...tickets) => JOURNEYS_EXAMPLE.replace(/^Cards: .*$/m, `Cards: ${tickets.join(', ')}`);

// Two Epics with two tickets and a QA card each, and the last QA card. `changes` are by the ids of the cards.
function project(changes = {}) {
  return [
    { id: 'init', type: 'initiative', column: 'In Progress', labels: ['designed'] },
    { id: 'epic', type: 'epic', parentId: 'init' },
    { id: 'a', parentId: 'epic' },
    { id: 'b', parentId: 'epic' },
    { id: 'qa', type: 'qa', parentId: 'epic', blockedBy: ['a', 'b'], description: testsOf('KAN-3', 'KAN-4') },
    { id: 'epic2', type: 'epic', parentId: 'init' },
    { id: 'c', parentId: 'epic2' },
    { id: 'd', parentId: 'epic2' },
    { id: 'qa2', type: 'qa', parentId: 'epic2', blockedBy: ['c', 'd'], description: testsOf('KAN-7', 'KAN-8') },
    { id: 'last', type: 'qa', parentId: 'init', blockedBy: ['epic', 'epic2'] },
  ].map((one, index) => card({ ticket: `KAN-${index + 1}`, description: '', ...one, ...changes[one.id] }));
}
const queued = (cards) => buildQueue(cards).map(({ id }) => id);
const DONE = { column: 'Done' };

test('In Progress resumes before Ready, and In Review is never picked', () => {
  const ready = card({});
  const review = card({ column: 'In Review' });
  const going = card({ column: 'In Progress' });
  assert.equal(nextCard([ready, review, going]), going);
  assert.equal(nextCard([ready, review]), ready);
  assert.equal(nextCard([review]), null);
});

test('buildQueue lists every buildable card in the order nextCard takes them', () => {
  const ready = card({ position: 2 });
  const top = card({ position: 1 });
  const going = card({ column: 'In Progress' });
  const held = card({ blockedBy: [ready.id] });
  assert.deepEqual(buildQueue([ready, held, top, going]), [going, top, ready]);
});

test('an Epic or an Initiative is never picked, in any column', () => {
  for (const column of ['Grilling', 'Backlog', 'Ready', 'In Progress', 'Testing', 'In Review', 'Done', 'Blocked']) {
    const epic = card({ type: 'epic', column });
    const child = card({ ...DONE, parentId: epic.id });
    assert.deepEqual(buildQueue([epic, child, card({ type: 'initiative', column })]), [], column);
  }
});

test('the tickets of a project are picked, and no QA card before them', () => {
  assert.deepEqual(queued(project()), ['a', 'b', 'c', 'd']);
});

describe('what holds a card up', () => {
  test('a Blocked ticket holds up only what waits for it, directly or through its Epic', () => {
    const changes = { a: { column: 'Blocked' }, b: { blockedBy: ['a'] } };
    assert.deepEqual(queued(project(changes)), ['c', 'd']);
    assert.deepEqual(queued(project({ ...changes, b: {} })), ['b', 'c', 'd']);
    assert.deepEqual(queued(project({ ...changes, epic2: { blockedBy: ['a'] } })), []);
  });

  test('Paused on the card, on its Epic or on its Initiative, in any column', () => {
    const paused = { labels: ['Paused'] };
    const going = { a: { column: 'In Progress' } };
    assert.deepEqual(queued(project({ a: { ...going.a, ...paused } })), ['b', 'c', 'd']);
    assert.deepEqual(queued(project({ ...going, epic: paused })), ['c', 'd']);
    assert.deepEqual(queued(project({ ...going, init: { column: 'In Progress', ...paused } })), []);
  });

  test('its Epic or its Initiative in Blocked, in any column', () => {
    const going = { a: { column: 'In Progress' } };
    assert.deepEqual(queued(project({ ...going, epic: { column: 'Blocked' } })), ['c', 'd']);
    assert.deepEqual(queued(project({ ...going, init: { column: 'Blocked' } })), []);
  });

  for (const column of ['Grilling', 'Backlog']) {
    test(`its Initiative in ${column}, and not its Epic there`, () => {
      const going = { a: { column: 'In Progress' } };
      assert.deepEqual(queued(project({ ...going, init: { column } })), []);
      assert.deepEqual(queued(project({ ...going, epic: { column } })), ['a', 'b', 'c', 'd']);
    });
  }

  test("a blocker that isn't listed", () => {
    assert.deepEqual(queued(project({ a: { blockedBy: ['not-listed'] } })), ['b', 'c', 'd']);
    assert.deepEqual(queued(project({ epic: { blockedBy: ['not-listed'] } })), ['c', 'd']);
  });

  test('for a QA card, a ticket beside it that it has no link to', () => {
    const started = { a: DONE, b: { column: 'In Review' }, qa: { blockedBy: ['a'] } };
    assert.deepEqual(queued(project(started)), ['c', 'd']);
    assert.deepEqual(queued(project({ ...started, b: DONE })), ['qa', 'c', 'd']);
  });

  test('for the last QA card, a ticket that the user adds to an Epic that is Done', () => {
    const allDone = Object.fromEntries(['epic', 'a', 'b', 'qa', 'epic2', 'c', 'd', 'qa2'].map((id) => [id, DONE]));
    assert.deepEqual(queued(project({ ...allDone, b: { column: 'Ready' } })), ['b']);
    assert.deepEqual(queued(project({ ...allDone, b: { column: 'In Review' } })), []);
  });

  test('a QA card that stands alone waits for no other card that does', () => {
    const ticket = card({});
    const qa = card({ type: 'qa' });
    assert.deepEqual(buildQueue([ticket, qa]), [ticket, qa]);
  });

  test("a mistake in an Epic's tests holds what is in Ready in that Epic, and not what is In Progress", () => {
    const wrong = { qa: { description: '' } };
    assert.deepEqual(queued(project(wrong)), ['c', 'd']);
    assert.deepEqual(queued(project({ ...wrong, a: { column: 'In Progress' } })), ['a', 'c', 'd']);
  });

  test('a mistake on the last QA card holds that card alone', () => {
    const wrong = { last: { description: '## Journeys' } };
    assert.deepEqual(queued(project(wrong)), ['a', 'b', 'c', 'd']);
    const allDone = Object.fromEntries(['epic', 'a', 'b', 'qa', 'epic2', 'c', 'd', 'qa2'].map((id) => [id, DONE]));
    assert.deepEqual(queued(project({ ...allDone, ...wrong })), []);
    assert.deepEqual(queued(project(allDone)), ['last']);
  });

  test('no last QA card holds the whole project', () => {
    assert.deepEqual(queued(project().filter(({ id }) => id !== 'last')), []);
  });
});

test('a Paused ticket is skipped; a Paused initiative skips its tree', () => {
  const paused = card({ labels: ['Paused'] });
  const init = card({ type: 'initiative', column: 'In Progress', labels: ['Paused'] });
  const inTree = card({ parentId: init.id });
  const free = card({});
  assert.equal(nextCard([paused, init, inTree]), null);
  assert.equal(nextCard([paused, init, inTree, free]), free);
});

test('pickAcross resumes In Progress on any board before Ready', () => {
  const going = card({ column: 'In Progress' });
  const boards = [{ projectId: 'A', cards: [card({})] }, { projectId: 'B', cards: [going] }];
  assert.equal(pickAcross(boards, null).card, going);
});

test('the top of the column goes first', () => {
  const low = card({ position: 5 });
  const top = card({ position: 0 });
  assert.equal(nextCard([low, top]), top);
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

test('nextCard skips blocked, labelled and untyped cards', () => {
  const blocker = card({ column: 'Backlog' });
  const cards = [blocker, card({ blockedBy: [blocker.id] }), card({ labels: ['ready-to-land'] }), card({ type: null })];
  assert.equal(nextCard(cards), null);
  const free = card({});
  assert.equal(nextCard([...cards, free]), free);
});
