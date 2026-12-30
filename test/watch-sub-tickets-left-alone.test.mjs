import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { FAILS } from './helpers/build-rig.mjs';
import { poll } from './helpers/full-memory.mjs';
import { addSubTicket } from './helpers/sub-tickets-on-board.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';
import { everyRole, fake, finishCard, sessionTickets, setup, story } from './helpers/watch-setup.mjs';
import { COLUMNS } from '../lib/workflow.ts';

afterEach(stopWatchers);

async function pollTimes(t, times) {
  for (let i = 0; i < times; i++) await poll(t);
}

// All that the board has about these cards.
function allAbout(t, keys) {
  const ids = keys.map((key) => t.tasks[key].id);
  const { tasks, comments, activity, taskLabels } = fake.state;
  return structuredClone({
    tasks: tasks.filter(({ id }) => ids.includes(id)),
    others: [comments, activity, taskLabels].map((rows) => rows.filter(({ taskId }) => ids.includes(taskId))),
  });
}

for (const [where, cards] of [
  ['is Blocked', [story({ column: 'Blocked' })]],
  ['is in In Review', [story({ column: 'In Review' })]],
  ['is gone', []],
]) {
  test(`leaves sub-tickets alone in every column, also after a new start, when their parent ${where}`, async () => {
    const t = await setup({ cards });
    COLUMNS.forEach((column, index) => addSubTicket(t, column, column, { n: index + 1 }));
    const before = allAbout(t, COLUMNS);
    await pollTimes(t, 3);
    await kill(t);
    await pollTimes(t, 3);
    assert.deepEqual(allAbout(t, COLUMNS), before);
    assert.deepEqual(t.calls(), []);
  });
}

test('a sub-ticket that has no label yet is not Blocked for its type, and another card without one is', async () => {
  const t = await setup({ cards: [story({ column: 'Blocked' })] });
  addSubTicket(t, 'half-made', 'Ready', { labels: [] });
  t.tasks.untyped = fake.state.addTask({ projectId: t.kan.project.id, title: 'By a person', column: 'Ready' });
  await poll(t);
  assert.deepEqual([t.columnNow('half-made'), t.columnNow('untyped')], ['Ready', 'Blocked']);
  assert.deepEqual([t.comments('half-made').length, t.needsYou('untyped').length], [0, 1]);
});

test('a Story that a person put under a card is still Blocked, as temper builds no such tree', async () => {
  const t = await setup({ cards: [story({ column: 'In Review' }), story({ key: 'child', parent: 's' })] });
  await poll(t);
  assert.equal(t.columnNow('child'), 'Blocked');
  assert.match(t.needsYou('child')[0], /This card is above or below another card that is no Epic or Initiative/);
  assert.deepEqual(t.calls(), []);
});

test('a Story that a person put under a sub-ticket is Blocked, and not built on main', async () => {
  const t = await setup({ cards: [story({ column: 'In Review' }), story({ key: 'child' })] });
  addSubTicket(t, 'piece', 'Ready');
  fake.state.addRelation(t.tasks.piece.id, t.tasks.child.id, 'subtask');
  await poll(t);
  assert.equal(t.columnNow('child'), 'Blocked');
  assert.match(t.needsYou('child')[0], /This card is above or below another card that is no Epic or Initiative/);
  assert.deepEqual(t.calls(), []);
});

test('a card that waits for a sub-ticket is built once that is Done, and one that waits for the parent once that is', async () => {
  const t = await setup({ cards: [story({ column: 'In Review' }), story({ key: 'waitsForPiece' }), story({ key: 'waitsForParent' })] });
  everyRole(t, [FAILS]);
  addSubTicket(t, 'piece', 'Ready');
  fake.state.addRelation(t.tasks.piece.id, t.tasks.waitsForPiece.id, 'blocks');
  fake.state.addRelation(t.tasks.s.id, t.tasks.waitsForParent.id, 'blocks');
  await pollTimes(t, 2);
  assert.deepEqual(sessionTickets(t), []);
  await t.move('piece', 'Done');
  await poll(t);
  await finishCard(t.opts);
  await pollTimes(t, 2);
  assert.deepEqual([...new Set(sessionTickets(t))], ['KAN-2']);
  await t.move('s', 'Done');
  await poll(t);
  await finishCard(t.opts);
  assert.deepEqual([...new Set(sessionTickets(t))], ['KAN-2', 'KAN-3']);
});
