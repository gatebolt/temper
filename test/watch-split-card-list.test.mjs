import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { architectOf, HANG, TWO_TASKS } from './helpers/build-rig.mjs';
import { asks, asksFirst, asksUser, session } from './helpers/fix-sessions.mjs';
import { untilBlocked, untilRole } from './helpers/full-memory.mjs';
import { polls, splitCardAt } from './helpers/moved-sub-tickets.mjs';
import { ENGINEER, reportedOn, subTicketsOn } from './helpers/split-card-story.mjs';
import { plansSecond, splits } from './helpers/split-card-work.mjs';
import { stopWatchers } from './helpers/team-watcher.mjs';

afterEach(stopWatchers);

test('the Tech lead who plans KAN-3 asks the user: the parent names it, and the answer brings the plan on', async () => {
  const t = await splitCardAt('engineer 1', {
    'tech-lead card': [splits(), session(asksUser('tech-lead')), plansSecond()], 'engineer 2': [HANG],
  });
  await untilBlocked(t);
  assert.match(t.needsYou('s')[0], /The Tech lead, at work on KAN-3 \(Import from CSV\), asks you:/);
  assert.deepEqual([t.needsYou('second'), t.columnNow('second'), reportedOn(t, 'second')], [[], 'Ready', ['the Tech lead']]);
  await t.say('s', 'Answer: Name and price.');
  await untilRole(t, 'engineer 2');
  await polls(t);
  assert.match(subTicketsOn(t)[1], /^- KAN-3 \(Import from CSV\): being built, \$/);
});

test('a question of the Engineer on KAN-2 comes to the user through two roles: the parent names KAN-2, which has all reports', async () => {
  const t = await splitCardAt('engineer 1', {
    'engineer 1': asksFirst('tech-lead'),
    'tech-lead card': [splits(), session(asks('tech-lead', 'architect'))],
    'architect card': [session(...architectOf(...TWO_TASKS)), session(asksUser('architect'))],
  });
  await untilBlocked(t);
  assert.match(t.needsYou('s')[0], /The Architect.*, at work on KAN-2 \(Export to CSV\), asks you:/);
  assert.deepEqual(reportedOn(t, 'first'), [ENGINEER, 'the Tech lead', 'the Architect']);
  assert.deepEqual(reportedOn(t, 's'), ['the Architect', 'the Tech lead']);
});

test('the list on the parent follows what the user does with the sub-tickets', async () => {
  const t = await splitCardAt('engineer 1', { 'engineer 1': [HANG], 'engineer 2': [HANG] });
  await polls(t);
  assert.deepEqual(subTicketsOn(t), [
    '- KAN-2 (Export to CSV): being built, $0.00 so far', '- KAN-3 (Import from CSV): waits for its turn, $0.00 so far',
  ]);
  await t.move('second', 'Backlog');
  await polls(t);
  assert.match(subTicketsOn(t)[1], /: taken out by you, /);
  await t.move('first', 'Grilling');
  await untilBlocked(t);
  assert.match(subTicketsOn(t)[0], /: on hold, as you moved it, /);
});
