import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { architectOf, engineerOf, HANG, TWO_TASKS } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { FILLS_UP, killedWhen, QUOTES, splitsInto, untilBlocked, untilRole } from './helpers/full-memory.mjs';
import { polls, splitCardAt } from './helpers/moved-sub-tickets.mjs';
import {
  costOn, ENGINEER, ENGINEER_ENDED, hasRoleLabel, reportedOn, timesInStatus, toldOn,
} from './helpers/split-card-story.mjs';
import { splits } from './helpers/split-card-work.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';
import { count } from './helpers/watch-setup.mjs';

const [FIRST_TASK, SECOND_TASK] = TWO_TASKS;
const CUT_OFF = 'was cut off';

afterEach(stopWatchers);

test('temper ends while Kaneo fails, with the report on the sub-ticket only: after the start the parent has its step, and nobody was cut off', async () => {
  const t = await splitCardAt('engineer 1', { 'reviewer 1': [HANG] });
  await killedWhen(t, () => reportedOn(t, 'first').length === 1, 'the report on the sub-ticket');
  assert.equal(timesInStatus(t, 's', ENGINEER_ENDED), 0, 'the parent does not have it yet');
  await untilBlocked(t);
  await polls(t);
  assert.deepEqual([reportedOn(t, 'first'), timesInStatus(t, 's', ENGINEER_ENDED), costOn(t, 's')], [[ENGINEER], 1, '$0.75']);
  for (const key of ['s', 'first']) assert.equal(count(t.comments(key).join('\n'), CUT_OFF), 0, key);
  await t.move('s', 'Ready');
  await untilRole(t, 'reviewer 1');
  assert.deepEqual([reportedOn(t, 'first'), timesInStatus(t, 's', ENGINEER_ENDED)], [[ENGINEER], 1]);
});

test('temper is killed while the Engineer works: its label is off the sub-ticket, which has the log once', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [HANG] });
  assert.equal(hasRoleLabel(t, 'first'), true);
  await kill(t);
  await untilBlocked(t);
  await polls(t);
  assert.equal(hasRoleLabel(t, 'first'), false);
  assert.deepEqual([reportedOn(t, 'first'), reportedOn(t, 's').includes(ENGINEER)], [[ENGINEER], false]);
  assert.equal(count(t.comment('first', 'REPORTS'), '.jsonl.gz]('), 1);
  assert.deepEqual([timesInStatus(t, 'first', CUT_OFF), timesInStatus(t, 's', CUT_OFF)], [1, 1]);
});

test('the memory of the Engineer is full: its sub-ticket says so, with the split of its task, and its parent does not', async () => {
  const t = await splitCardAt('engineer 1', {
    'architect card': session(...architectOf(...TWO_TASKS, QUOTES)),
    'engineer 1': [FILLS_UP, [HANG]],
    'tech-lead card': [splits(), splitsInto(2, FIRST_TASK, { ...QUOTES, criteria: 'C1' })],
  });
  await untilRole(t, 'engineer 1', 2);
  assert.match(t.comment('first', 'FULL MEMORY'), /^result: task 1 became tasks 1 and 2$/m);
  assert.equal(t.comment('s', 'FULL MEMORY'), '');
  assert.deepEqual(reportedOn(t, 'first'), [ENGINEER, 'the Tech lead']);
});

test('a question about the second piece is asked and answered on the parent', async () => {
  const t = await splitCardAt('engineer 2', { 'engineer 2': [session(asksUser('engineer')), session(...engineerOf(SECOND_TASK))], 'reviewer 2': [HANG] });
  await untilBlocked(t);
  assert.match(t.needsYou('s')[0], /The Engineer \(task 2\), at work on KAN-3 \(Import from CSV\), asks you:/);
  assert.deepEqual(['first', 'second'].map((key) => t.needsYou(key)), [[], []]);
  await t.say('s', 'Answer: Name and price.');
  await untilRole(t, 'reviewer 2');
  assert.match(t.comment('second', 'NOTES'), /Name and price\./);
  assert.doesNotMatch(t.comment('s', 'NOTES'), /Name and price\./);
  assert.equal(toldOn(t, 'second').filter((name) => name.startsWith('the Engineer')).length, 2);
});
