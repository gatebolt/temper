import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { HANG } from './helpers/build-rig.mjs';
import { building, isLetGo, poll, pollUntil, untilRole } from './helpers/full-memory.mjs';
import { BUILDS_FIRST, moveAndPoll, polls, splitCardAt } from './helpers/moved-sub-tickets.mjs';
import { TWO_PIECES } from './helpers/split-card-work.mjs';
import { addSubTicket, columnsNow } from './helpers/sub-tickets-on-board.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';
import { fake, setup, story } from './helpers/watch-setup.mjs';

const BOTH = ['first', 'second'];

afterEach(stopWatchers);

// A split card, while the Engineer works on its first piece.
async function firstPieceAtWork() {
  const t = await building({ ...TWO_PIECES, 'engineer 1': [HANG] });
  await untilRole(t, 'engineer 1');
  const made = fake.state.tasks.filter(({ id }) => id !== t.tasks.s.id);
  BOTH.forEach((key, index) => Object.assign(t.tasks, { [key]: made[index] }));
  assert.deepEqual(columnsNow(t, BOTH), { first: 'In Progress', second: 'Ready' });
  return t;
}

async function moveParentAway(t, column) {
  await t.move('s', column);
  await pollUntil(t, () => isLetGo(t), 'the parent to be let go');
}

async function bringParentBack(t) {
  await t.move('s', 'Ready');
  await untilRole(t, 'engineer 1', 2);
}

test('a sub-ticket goes to Backlog and comes back with its parent, and one that the user took out stays there', async () => {
  const t = await firstPieceAtWork();
  await t.move('second', 'Backlog');
  await poll(t);
  await moveParentAway(t, 'Backlog');
  assert.deepEqual(columnsNow(t, BOTH), { first: 'Backlog', second: 'Backlog' });
  const movedToBacklog = t.comments('first').filter((text) => text.includes('Moved to Backlog'));
  assert.equal(movedToBacklog.length, 1);
  assert.match(movedToBacklog[0], /Moved to Backlog\n\nKAN-1 is in Backlog, and this sub-ticket goes with it$/);
  await bringParentBack(t);
  assert.deepEqual(columnsNow(t, BOTH), { first: 'In Progress', second: 'Backlog' });
});

test('sub-tickets go to Done with their parent, and come back with it after a new start', async () => {
  const t = await firstPieceAtWork();
  await moveParentAway(t, 'Done');
  assert.deepEqual(columnsNow(t, BOTH), { first: 'Done', second: 'Done' });
  await kill(t);
  await bringParentBack(t);
  assert.deepEqual(columnsNow(t, BOTH), { first: 'In Progress', second: 'Ready' });
});

test('sub-tickets follow a parent that went to Backlog while temper was off', async () => {
  const t = await firstPieceAtWork();
  await kill(t);
  await t.move('s', 'Backlog');
  await poll(t);
  assert.deepEqual(columnsNow(t, BOTH), { first: 'Backlog', second: 'Backlog' });
});

test('of the sub-tickets of a parent in Done, only one that temper left unfinished goes there', async () => {
  const t = await setup({ cards: [story({ column: 'Done' })] });
  const columns = { takenOut: 'Backlog', onHold: 'Grilling', unfinished: 'In Progress' };
  Object.entries(columns).forEach(([key, column], index) => addSubTicket(t, key, column, { n: index + 1 }));
  await poll(t);
  assert.deepEqual(columnsNow(t, Object.keys(columns)), { ...columns, unfinished: 'Done' });
});

test('a sub-ticket that the user links under another card goes on with the parent that its text names', async () => {
  const t = await setup({ cards: [story({ column: 'In Review' }), story({ key: 'other', column: 'Backlog' })] });
  addSubTicket(t, 'piece', 'Ready');
  fake.state.relations = [];
  fake.state.addRelation(t.tasks.other.id, t.tasks.piece.id, 'subtask');
  await poll(t);
  assert.equal(t.columnNow('piece'), 'Ready');
});

test('one that the user puts in Ready goes to Backlog with its parent', async () => {
  const t = await setup({ cards: [story({ column: 'Backlog' })] });
  addSubTicket(t, 'piece', 'In Progress');
  await poll(t);
  await t.move('piece', 'Ready');
  await poll(t);
  assert.equal(t.columnNow('piece'), 'Backlog');
});

test('one that was not built goes to Done with its parent from where the user put it, and its comment says so', async () => {
  const t = await firstPieceAtWork();
  await moveParentAway(t, 'Done');
  await t.move('second', 'Ready');
  await poll(t);
  assert.equal(t.columnNow('second'), 'Done');
  const NOT_BUILT = 'KAN-1 is in Done, and this sub-ticket goes with it. It was not built, or only in part. If KAN-1 is merged, it needs a card of its own';
  assert.ok(t.comments('second').at(-1).endsWith(`Moved to Done\n\n${NOT_BUILT}`), t.comments('second').at(-1));
});

for (const [what, takesOut] of [['waits for its turn', false], ['was taken out', true]]) {
  for (const [when, restart] of [['', async () => {}], [', also after a new start', kill]]) {
    test(`one that ${what} and is put in Ready beside a parent in Backlog is built once that is back${when}`, async () => {
      const t = await splitCardAt('engineer 1', { 'engineer 1': [[HANG], BUILDS_FIRST], 'engineer 2': [HANG] });
      if (takesOut) await moveAndPoll(t, 'second', 'Backlog');
      await moveParentAway(t, 'Backlog');
      await t.move('second', 'Ready');
      await poll(t);
      assert.equal(t.columnNow('second'), 'Backlog');
      await restart(t);
      await t.move('s', 'Ready');
      await untilRole(t, 'engineer 2');
      assert.deepEqual(columnsNow(t, BOTH), { first: 'Done', second: 'In Progress' });
    });
  }
}

const historiesRead = () => fake.requests.filter(({ path, url }) => String(url ?? path).includes('/activity/')).length;

test('a finished one that the user puts in Ready below a parent in Done stays there, and Kaneo is asked once', async () => {
  const t = await setup({ cards: [story({ column: 'Done' })] });
  addSubTicket(t, 'piece', 'Done');
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  const pieces = [{ ticket: 'KAN-2', name: 'Export', state: 'done' }];
  writeFileSync(join(t.state, 'cards', 'KAN-1.story.json'), JSON.stringify({ ...newStory(0), pieces }));
  await t.move('piece', 'Ready');
  const [before, comments] = [historiesRead(), t.comments('piece')];
  await polls(t);
  assert.deepEqual([t.columnNow('piece'), t.comments('piece'), historiesRead() - before], ['Ready', comments, 1]);
});

test('one whose first line the user changed goes with the parent that it is linked to', async () => {
  const t = await setup({ cards: [story({ column: 'Backlog' })] });
  addSubTicket(t, 'piece', 'Ready');
  const piece = fake.state.tasks.find(({ id }) => id === t.tasks.piece.id);
  piece.description = piece.description.replace(/^.*\n/, 'My own words\n');
  await poll(t);
  assert.equal(t.columnNow('piece'), 'Backlog');
});
