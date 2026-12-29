import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { planPath } from '../lib/team/core/card-files.ts';
import { restoreCard } from '../lib/team/restored-card.ts';
import { claimed, count, WHY } from './helpers/build-checks.mjs';
import {
  closeBuildRigs, commit, GOOD_WORK, HANG, openBuildRigs, planOf, rolesThatRan, TWO_TASKS, workOnTwoTasks, writeFile,
} from './helpers/build-rig.mjs';
import { answers, asksFirst, session, sessionsBy } from './helpers/fix-sessions.mjs';
import { SLUG } from './helpers/full-memory.mjs';
import { LAST, splits } from './helpers/split-card-work.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const PLANNED = ['architect card', 'tech-lead card'];
const SPLIT_INTO = 'Split into KAN-2 (Export to CSV, 5 points) and KAN-3 (Import from CSV, 3 points), because it was 8 points';
const MADE = [['KAN-2', 'Export to CSV', 'Ready'], ['KAN-3', 'Import from CSV', 'Ready']];
const SPLIT_AT_ONCE = { ...workOnTwoTasks(), 'tech-lead card': [splits()], 'engineer 1': [HANG] };

async function subTicketsOf(t) {
  const others = (await t.usersBoard.listCards()).filter(({ id }) => id !== t.task.id);
  assert.ok(others.every(({ parentId, labels }) => parentId === t.task.id && labels.includes('sub-ticket')));
  return others.map(({ ticket, title, column }) => [ticket, title, column]);
}

const untilTimesRan = (t, worker, times) =>
  t.pollUntil(() => sessionsBy(t, ...worker.split(' ')).length === times, `${worker} to start for time ${times}`);

// Until the function given back is called.
function refuseSecond(t, status) {
  const { board } = t.ctx;
  const { createTask } = board;
  const refusal = new KaneoError({ status, code: undefined, message: 'no more cards' });
  board.createTask = async (wanted) => {
    if (wanted.title === 'Import from CSV') throw refusal;
    return createTask(wanted);
  };
  return () => {
    board.createTask = createTask;
  };
}

async function goesOn(t) {
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
}

describe('a card that is split', { concurrency: 3 }, () => {
  test('has its sub-tickets before the first task is started', async () => {
    const t = await claimed({ work: SPLIT_AT_ONCE });
    await t.untilRunning('engineer 1');
    assert.deepEqual(await subTicketsOf(t), MADE);
    const status = t.comment('STATUS');
    assert.ok(status.includes(SPLIT_INTO), status);
    assert.match(t.comment('PROGRESS'), /^- tech-lead, .*\n- temper: split into KAN-2 KAN-3\n\nnow: engineer, task 1, /m);
    assert.deepEqual([rolesThatRan(t), t.needsYou()], [[...PLANNED, 'engineer 1'], []]);
  });

  test('in an answer has its sub-tickets before the role that asked goes on in its round', async () => {
    const keys = ['points: 8', `plan: ${planPath(SLUG)}`, 'tasks: 1', 'split:', '- 5 points — Export to CSV — C1', LAST];
    const splitsInAnswer = session(
      writeFile(planPath(SLUG), planOf(TWO_TASKS[0])), commit(planPath(SLUG)), answers('tech-lead', 'Only the export.', ...keys),
    );
    const { 'tech-lead card': plansBoth } = workOnTwoTasks();
    const [asks] = asksFirst('tech-lead');
    const t = await claimed({ work: {
      ...workOnTwoTasks(), 'tech-lead card': [plansBoth, splitsInAnswer], 'engineer 1': [asks, [HANG]],
    } });
    await untilTimesRan(t, 'engineer 1', 2);
    assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'tech-lead card', 'engineer 1']);
    assert.deepEqual(await subTicketsOf(t), MADE);
    assert.match(t.comment('PROGRESS'), /: answered, .*\n- temper: split into KAN-2 KAN-3\n\nnow: engineer, task 1, round 1, /);
  });

  test('is Blocked with the reason when Kaneo refuses a sub-ticket for good, and Ready makes the rest', async () => {
    const t = await claimed({ work: SPLIT_AT_ONCE });
    const takeSecond = refuseSecond(t, 400);
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /temper could not make the sub-tickets:\n```text\nno more cards\nmade so far: KAN-2\n```/);
    assert.deepEqual(await subTicketsOf(t), MADE.slice(0, 1));
    takeSecond();
    await goesOn(t);
    await untilTimesRan(t, 'engineer 1', 1);
    assert.deepEqual(await subTicketsOf(t), MADE);
    assert.equal(count(t.comment('STATUS'), SPLIT_INTO), 1);
  });

  test('is let go when the user moves it while Kaneo is down, and gets the rest once it goes on', async () => {
    const t = await claimed({ work: SPLIT_AT_ONCE });
    const takeSecond = refuseSecond(t, 503);
    const waits = () => /\*\*Now:\*\* temper waits for Kaneo/.test(t.comment('STATUS'));
    await t.pollUntil(waits, 'temper to wait for Kaneo', { retryOutages: true });
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await t.finish();
    assert.equal(await t.column(), 'Backlog');
    takeSecond();
    assert.deepEqual([await subTicketsOf(t), t.needsYou()], [MADE.slice(0, 1), []]);
    await goesOn(t);
    await untilTimesRan(t, 'engineer 1', 1);
    assert.deepEqual(await subTicketsOf(t), MADE);
  });

  test('has the same sub-tickets found before the Architect looks, when its PROGRESS is gone', async () => {
    const t = await claimed({ work: {
      ...SPLIT_AT_ONCE, 'architect card': [workOnTwoTasks()['architect card'], [HANG]],
      'engineer 1': session(...GOOD_WORK['engineer 1']), 'reviewer 1': [HANG],
    } });
    await t.untilRunning('reviewer 1');
    await t.build.stop(t.ctx, WHY);
    t.fake.state.comments = t.fake.state.comments.filter(({ content }) => !content.includes('**PROGRESS**'));
    rmSync(t.storyFile);
    t.m.stoppedCards.clear();
    t.ctx.host.fetch();
    t.ctx.cards = await t.ctx.board.listCards();
    const { stopped } = await restoreCard(t.o, t.ctx, t.ctx.cards.find(({ id }) => id === t.task.id));
    assert.equal(stopped.progress.events.some(({ kind }) => kind === 'split-made'), false);
    t.m.stoppedCards.set(t.task.id, stopped);
    await goesOn(t);
    await untilTimesRan(t, 'architect card', 2);
    assert.deepEqual(await subTicketsOf(t), MADE);
    assert.match(t.comment('PROGRESS'), /^- tech-lead, .*\n- temper: split into KAN-2 KAN-3$/m);
  });
});
