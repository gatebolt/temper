import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { engineerOf, HANG, TWO_TASKS } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  building, killedWhen, PLANNED, poll, pollUntil, progressOf, statusOf, untilBlocked, untilRole,
} from './helpers/full-memory.mjs';
import { gate } from './helpers/role-rig.mjs';
import { TWO_PIECES } from './helpers/split-card-work.mjs';
import { rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { count, fake } from './helpers/watch-setup.mjs';

const [FIRST_TASK] = TWO_TASKS;
const FIRST_PIECE_BUILT = [...PLANNED, 'engineer 1', 'reviewer 1'];
const SECOND_PIECE_BUILT = [...FIRST_PIECE_BUILT, 'tech-lead card', 'engineer 2', 'reviewer 2'];
const REVIEWED = /^- reviewer, task 1, round 1: passed/m;

afterEach(stopWatchers);

const subTickets = (t) => fake.state.tasks.filter(({ id }) => id !== t.tasks.s.id);
const columnsOf = (t) => {
  const nameOf = new Map(fake.state.columns.filter(({ projectId }) => projectId === t.kan.project.id).map(({ slug, name }) => [slug, name]));
  return subTickets(t).map(({ status }) => nameOf.get(status)).join(', ');
};
const untilColumns = (t, columns) => pollUntil(t, () => columnsOf(t) === columns, `the sub-tickets in ${columns}`);

test('each sub-ticket is in the column of its piece, before the next role starts', async () => {
  const t = await building({ ...TWO_PIECES, 'tech-writer card': [HANG] });
  const seen = [];
  await pollUntil(t, () => {
    const columns = columnsOf(t);
    if (subTickets(t).length === 2 && seen.at(-1)?.columns !== columns) seen.push({ columns, rolesBefore: rolesThatRan(t) });
    return rolesThatRan(t).includes('tech-writer card');
  }, 'the Tech writer to start');
  assert.deepEqual(seen, [
    { columns: 'In Progress, Ready', rolesBefore: PLANNED },
    { columns: 'Done, Ready', rolesBefore: FIRST_PIECE_BUILT },
    { columns: 'Done, In Progress', rolesBefore: [...FIRST_PIECE_BUILT, 'tech-lead card'] },
    { columns: 'Done, Done', rolesBefore: SECOND_PIECE_BUILT },
  ]);
});

test('a move to Done that temper was killed before is made once the parent goes on', async () => {
  const t = await building({ ...TWO_PIECES, 'tech-lead card': [TWO_PIECES['tech-lead card'][0], HANG] });
  await killedWhen(t, () => REVIEWED.test(progressOf(t)), 'the review of the first task to be on the card');
  await untilBlocked(t);
  assert.equal(columnsOf(t), 'In Progress, Ready');
  await t.move('s', 'Ready');
  await untilColumns(t, 'Done, Ready');
});

test('a sub-ticket that Kaneo moves no more keeps no piece from being built, and is one note', async () => {
  const t = await building({ ...TWO_PIECES, 'tech-writer card': [HANG] });
  await untilColumns(t, 'In Progress, Ready');
  const [first] = subTickets(t);
  t.fetch = async (url, init) =>
    (String(url).endsWith(`/task/status/${first.id}`) ? Response.json({ message: 'No.' }, { status: 500 }) : globalThis.fetch(url, init));
  await untilRole(t, 'tech-writer card');
  assert.deepEqual([columnsOf(t), t.columnNow('s'), t.needsYou('s')], ['In Progress, Done', 'In Progress', []]);
  assert.equal(count(t.events(), 'KAN-2 watch: note — Kaneo fails on this card'), 1);
});

test('one that the user deletes is said on the parent once, and its piece is built all the same', async () => {
  let engineer;
  const t = await building((rig) => {
    engineer = gate(rig);
    return { ...TWO_PIECES, 'engineer 1': [session(engineer.closed, ...engineerOf(FIRST_TASK))], 'engineer 2': [HANG] };
  });
  const timesSaid = () => count(statusOf(t), 'KAN-3 is no longer on the board. temper still builds its part');
  await untilRole(t, 'engineer 1');
  const [, second] = subTickets(t);
  await t.client.request('DELETE', `/task/${second.id}`);
  await poll(t);
  assert.equal(timesSaid(), 1);
  engineer.open();
  await untilRole(t, 'engineer 2');
  assert.deepEqual([timesSaid(), columnsOf(t), t.needsYou('s')], [1, 'Done', []]);
});
