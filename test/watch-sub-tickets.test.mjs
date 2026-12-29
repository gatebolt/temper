import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { building, killedWhen, PLANNED, progressOf, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import { TWO_PIECES } from './helpers/split-card-work.mjs';
import { rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { fake } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

test('temper that is killed once Kaneo has the first sub-ticket makes one for each piece in the end', async () => {
  const t = await building({ ...TWO_PIECES, 'engineer 1': [HANG] });
  const subTickets = () => fake.state.tasks.filter(({ id }) => id !== t.tasks.s.id);
  const titles = () => subTickets().map(({ title }) => title);
  await killedWhen(t, () => subTickets().length === 1, 'the first sub-ticket to be there');
  assert.deepEqual(titles(), ['Export to CSV']);
  await untilBlocked(t);
  assert.deepEqual(titles(), ['Export to CSV']);
  await t.move('s', 'Ready');
  await untilRole(t, 'engineer 1');
  assert.deepEqual(titles(), ['Export to CSV', 'Import from CSV']);
  assert.deepEqual(subTickets().map(({ status }) => status), ['in-progress', 'ready']);
  assert.equal(fake.state.relations.length, 2);
  assert.match(progressOf(t), /^- temper: split into KAN-2 KAN-3$/m);
  assert.deepEqual([rolesThatRan(t), t.needsYou('s').length], [[...PLANNED, 'engineer 1'], 1]);
});

test('temper that is killed with the first sub-ticket in Ready asks for the parent alone, and Ready brings it on', async () => {
  const t = await building({ ...TWO_PIECES, 'engineer 1': [HANG] });
  const subTickets = () => fake.state.tasks.filter(({ id }) => id !== t.tasks.s.id);
  const statuses = () => subTickets().map(({ status }) => status);
  await killedWhen(t, () => statuses()[0] === 'ready', 'the first sub-ticket to be in Ready');
  await untilBlocked(t);
  assert.deepEqual(statuses(), ['ready']);
  assert.equal(fake.state.comments.filter(({ content }) => content.includes('**NEEDS YOU**')).length, 1);
  await t.move('s', 'Ready');
  await untilRole(t, 'engineer 1');
  assert.equal(statuses().length, 2);
  assert.deepEqual([rolesThatRan(t), t.needsYou('s').length], [[...PLANNED, 'engineer 1'], 1]);
});
