import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { planPath } from '../lib/team/core/card-files.ts';
import { commit, FAILS, HANG, planOf, report, TWO_TASKS, workOnTwoTasks, writeFile } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  building, PLANNED, pollUntil, progressOf, SLUG, timesRan, untilBlocked, untilRole,
} from './helpers/full-memory.mjs';
import { pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, fake, sessionIdOf } from './helpers/watch-setup.mjs';

const SPLIT_CARD = 1;
const PLANS_PIECE = 7;
const [FIRST, SECOND] = TWO_TASKS;
const LAST = '- 3 points — Import from CSV — C2';
const COUNTED = 'The card was split, and these are all its criteria: C1, C2. They count, whatever the card lists now.';
const TO_LANDING = ['engineer 2', 'reviewer 2', 'tech-writer card', 'qa card', 'check card'];

afterEach(stopWatchers);

const plans = (tasks, ...reported) => session(writeFile(planPath(SLUG), planOf(...tasks)), commit(planPath(SLUG)), report(...reported));
const splits = (...edits) => plans([FIRST], SPLIT_CARD, ...edits);
const plansSecond = (...edits) => plans(TWO_TASKS, PLANS_PIECE, ...edits);
const TWO_PIECES = { ...workOnTwoTasks(), 'tech-lead card': [splits(), plansSecond()] };

const inReview = (t) => pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
const promptOf = (t, worker) => t.prompts()[rolesThatRan(t).lastIndexOf(worker)];
const temperStartsAgain = (t) => { t.opts = { ...t.opts }; };

function notesOf(t, worker) {
  const folder = join(t.clone(), '.claude', 'worktrees', SLUG);
  return t.calls().filter((_, i) => rolesThatRan(t)[i] === worker).map((call) => {
    const [file] = globSync(`.scratch/${SLUG}/notes/*.${sessionIdOf(call)}.md`, { cwd: folder });
    return file === undefined ? null : readFileSync(join(folder, file), 'utf8');
  });
}

function changeCriteria(t, edit) {
  const card = fake.state.tasks.find(({ id }) => id === t.tasks.s.id);
  const changed = edit(card.description);
  assert.notEqual(changed, card.description);
  card.description = changed;
}

describe('a card that the Tech lead splits', { concurrency: 1 }, () => {
  test('is built piece by piece, and ends in one pull request', async () => {
    const t = await building(TWO_PIECES);
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'reviewer 1', 'tech-lead card', ...TO_LANDING]);
    assert.deepEqual([t.needsYou('s').length, pullRequests(t).length], [0, 1]);
    const [first, second] = notesOf(t, 'tech-lead card');
    assert.equal(first, null);
    assert.match(second, /^Split card:\n[^]*\ncriteria: C1, C2\n[^]*\n\nPlan the next piece:\n[^]*\npiece: Import from CSV — C2$/);
    for (const worker of ['tech-lead card', 'tech-writer card', 'qa card', 'check card']) {
      assert.ok(promptOf(t, worker).includes(COUNTED), worker);
    }
  });

  for (const [what, edit] of [
    ['adds a criterion', (text) => `${text}- [ ] C3: a button\n`],
    ['leaves criteria that temper cannot read', (text) => text.replace('- [ ] C1: a header row\n', '')],
  ]) {
    test(`keeps the criteria of its split when the user ${what} and temper starts again`, async () => {
      const t = await building({ ...TWO_PIECES, 'engineer 2': [[FAILS], workOnTwoTasks()['engineer 2']] });
      await untilBlocked(t);
      changeCriteria(t, edit);
      temperStartsAgain(t);
      await t.move('s', 'Ready');
      await inReview(t);
      assert.deepEqual(rolesThatRan(t), [
        ...PLANNED, 'engineer 1', 'reviewer 1', 'tech-lead card', 'engineer 2', ...TO_LANDING,
      ]);
      assert.ok(promptOf(t, 'qa card').includes(COUNTED));
      assert.equal(t.needsYou('s').length, 1);
    });
  }

  test('has a split that breaks a rule refused with the reason, and the second try counts', async () => {
    const t = await building({
      ...TWO_PIECES, 'tech-lead card': [splits([LAST, LAST.replace('C2', 'C1')]), splits()], 'engineer 1': [HANG],
    });
    await untilRole(t, 'engineer 1');
    const [, second] = notesOf(t, 'tech-lead card');
    assert.match(second, /^Handoff refused:\n[^]*\nwhy: split: C1 is there twice, and each criterion is in one piece$/);
    assert.match(progressOf(t), /- tech-lead, the whole card, round 1: /);
    assert.deepEqual([timesRan(t, 'tech-lead card'), t.needsYou('s').length], [2, 0]);
  });

  test('stops for the user when a later piece is too big, and their answer brings it on', async () => {
    const tooBig = session(report(PLANS_PIECE, ['points: 3', 'points: 8'], [`plan: ${planPath('export-csv')}\ntasks: 2\n`, '']));
    const t = await building({
      ...TWO_PIECES, 'engineer 2': [HANG],
      'tech-lead card': [splits(), tooBig, plansSecond(['points: 3', 'points: 5'])],
    });
    await untilBlocked(t);
    assert.match(t.needsYou('s')[0], /The Tech lead \(the whole card, round 2\) sized the piece that is built now at 8 points, and temper builds 5 at most\. The card is split already, and temper splits a card once:\n```text\nPlanned the import [^\n]*\n```\nYour answer can say how to make it smaller, or that it goes on as it is\./);
    await t.say('s', 'Answer: It goes on as it is.');
    await untilRole(t, 'engineer 2');
    assert.equal(timesRan(t, 'tech-lead card'), 3);
    assert.match(notesOf(t, 'tech-lead card')[2], /\nanswer: It goes on as it is\.\n[^]*\nPlan the next piece:\n/);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('has a secret in the name of a piece redacted in its notes', async () => {
    const t = await building({
      ...TWO_PIECES, 'tech-lead card': [splits(['Export to CSV — C1', `Export ${BOT_PASSWORD} — C1`]), [HANG]],
    });
    await untilRole(t, 'tech-lead card', 2);
    const [, second] = notesOf(t, 'tech-lead card');
    assert.match(second, /^- Export \*\*\* — C1$/m);
    assert.ok(!second.includes(BOT_PASSWORD));
  });
});
