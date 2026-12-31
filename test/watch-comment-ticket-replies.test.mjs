import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { writePause } from '../lib/vm/pause.ts';
import { HANG } from './helpers/build-rig.mjs';
import { callsToGh, moveToOtherProject, restart, setPullRequest } from './helpers/finished-project.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import {
  asks, asksForNothing, deletesComment, editsComment, LEAD, doneByUser, momentsOn, nothingMoreHappens, quoting,
  readyByHand, readyToMerge, repliesOn, replyAt, rolesOn, runsOfLastQa, said, TICKET, ticketsOf, understands, untilReady,
  untilSaid, VAGUE, WANTS, writes,
} from './helpers/project-comments.mjs';
import { isLetGo, poll, polls, pollUntil } from './helpers/qa-card.mjs';
import { stopWatchers } from './helpers/team-watcher.mjs';
import { fake } from './helpers/watch-setup.mjs';

const ONE_RUN = ['Run 1: passed'];

afterEach(stopWatchers);

describe('no second ticket is made', { concurrency: 1 }, () => {
  for (const [when, starting] of [['after a restart', restart], ['on a new computer', goToNewComputer]]) {
    test(when, async () => {
      const t = await readyByHand({ [`${TICKET} ${LEAD}`]: asks() });
      writes(t, 7, VAGUE);
      await untilSaid(t, 'stopped');
      await starting(t);
      const [before, after] = await nothingMoreHappens(t, () => said(t));
      assert.deepEqual([before, after.moments], [after, ['made', 'stopped']]);
    });
  }

  test('when the user deletes it before the Tech lead has looked, also after a restart', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [[HANG]] });
    writes(t, 7, WANTS);
    await poll(t);
    ticketsOf(t);
    await t.client.request('DELETE', `/task/${t.tasks[TICKET].id}`);
    await polls(t, 2);
    restart(t);
    await polls(t, 3);
    assert.deepEqual(said(t), { tickets: [], moments: ['made'], onSmall: [] });
  });

  test('when the user closes it by hand, and the pull request says that nothing was changed', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: asks() });
    writes(t, 7, VAGUE);
    await untilSaid(t, 'stopped');
    await t.move(TICKET, 'Done');
    await untilSaid(t, 'ready');
    assert.match(replyAt(t, 'ready'), /is Done, and nothing was changed for it\.\n/);
    await polls(t, 3);
    assert.deepEqual(said(t), { tickets: [TICKET], moments: ['made', 'stopped', 'ready'], onSmall: [] });
  });

  test('when the user moves it to another project, and nothing more is said about it here', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: asks() });
    writes(t, 7, VAGUE);
    await untilSaid(t, 'stopped');
    moveToOtherProject(t, TICKET);
    await t.move(TICKET, 'Done');
    restart(t);
    await polls(t, 4);
    assert.deepEqual(said(t), { tickets: [TICKET], moments: ['made', 'stopped'], onSmall: [] });
  });

  test('when the user moves it to Backlog, where it stays as it is', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: asks() });
    writes(t, 7, VAGUE);
    await untilSaid(t, 'stopped');
    await t.move(TICKET, 'Backlog');
    restart(t);
    await polls(t, 4);
    assert.deepEqual([said(t).tickets, t.columnNow(TICKET)], [[TICKET], 'Backlog']);
  });

  test('when the comment is edited or deleted', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [[HANG]] });
    writes(t, 7, WANTS);
    await untilSaid(t, 'made');
    const [{ description }] = ticketsOf(t);
    editsComment(t, 7, 'Something else');
    await polls(t, 3);
    deletesComment(t, 7);
    await polls(t, 3);
    assert.deepEqual(ticketsOf(t).map((one) => one.description), [description]);
  });
});

describe('a comment that asks for nothing', { concurrency: 1 }, () => {
  const isDone = (t) => ticketsOf(t)[0]?.column === 'Done' && isLetGo(t);

  test('is Done after one look, the tests do not run again, and the pull request is ready again', async () => {
    const t = await readyToMerge({ [`${TICKET} ${LEAD}`]: asksForNothing });
    writes(t, 7, 'Thanks!');
    await untilSaid(t, 'ready');
    await untilReady(t);
    assert.match(replyAt(t, 'ready'), /nothing was changed for it\. You only say that the export works well\./);
    assert.deepEqual([rolesOn(t), runsOfLastQa(t), momentsOn(t)], [[LEAD], ONE_RUN, ['made', 'ready']]);
    assert.ok(!t.comments('lastQa').some((text) => text.includes('run again after')));
  });

  test('is built once the user says on the ticket what they want, and the pull request says that too', async () => {
    const answer = 'say which file it wrote, by its name';
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [asksForNothing, quoting(answer)] });
    writes(t, 7, 'Thanks!');
    await pollUntil(t, () => isDone(t) && momentsOn(t).length === 2, 'the first look');
    await t.say(TICKET, `Answer: ${answer}`);
    await t.move(TICKET, 'Ready');
    await untilSaid(t, 'read');
    await doneByUser(t, TICKET, 43);
    await untilSaid(t, 'ready', { times: 2 });
    await polls(t, 3);
    assert.deepEqual(momentsOn(t), ['made', 'ready', 'read', 'ready']);
    assert.match(replyAt(t, 'ready'), /is in the project now\./);
  });
});

describe('a ticket that needs the user', { concurrency: 1 }, () => {
  test('its question stands on the pull request, and so does the next one', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [asks(), asks('Which file?')] });
    writes(t, 7, VAGUE);
    await untilSaid(t, 'stopped');
    assert.match(replyAt(t, 'stopped'),
      /> This doesn't feel right\.\n\n🔧 temper: before anything is built, I need an answer from you: What should be different\? Answer on \[KAN-4: /);
    await t.say(TICKET, 'Answer: the message');
    await untilSaid(t, 'stopped', { times: 2 });
    assert.match(replyAt(t, 'stopped'), /I need an answer from you: Which file\? Answer on /);
    await polls(t, 3);
    assert.deepEqual(momentsOn(t), ['made', 'stopped', 'stopped']);
  });

  test('of a failed install only the card says what is wrong', async () => {
    const t = await readyByHand({}, { files: { '.claude/temper.md': '# temper\n\n- Install: ls /home/vm-secret\n- Gates: true\n' } });
    writes(t, 7, WANTS);
    await untilSaid(t, 'stopped');
    assert.match(t.needsYou(TICKET)[0], /vm-secret/);
    assert.match(replyAt(t, 'stopped'), /\[KAN-4: [^\n]* has stopped and needs you\. Its NEEDS YOU says why\./);
    assert.ok(!repliesOn(t).join('\n').includes('vm-secret'));
  });
});

test('a ticket that the user moves to Done while its pull request is open: what became of it is said once that has ended', async () => {
  const t = await readyByHand({ [`${TICKET} ${LEAD}`]: understands() });
  writes(t, 7, WANTS);
  await untilSaid(t, 'read');
  await doneByUser(t, TICKET, 43, 'OPEN');
  await polls(t, 4);
  assert.deepEqual(momentsOn(t), ['made', 'read']);
  const readsOfComments = () => callsToGh(t).filter(([, route]) => route.startsWith('repos/o/app/issues/')).length;
  const before = readsOfComments();
  await polls(t, 2);
  assert.equal(readsOfComments(), before);
  setPullRequest(t, 43, { state: 'MERGED' });
  await untilSaid(t, 'ready');
  const { url } = fake;
  const qaCard = `[KAN-3: Test the project](${url}/dashboard/workspace/ws1/project/${t.kan.project.id}/task/${t.tasks.lastQa.id})`;
  assert.ok(replyAt(t, 'ready').includes(`is in the project now. ${qaCard} stays in Done, as you moved it there, so the e2e tests don't run again. ` +
    'To run them, move that card to Ready.\n'), replyAt(t, 'ready'));
});

test('a ticket whose reply fails does not keep the next one from its own', async () => {
  const t = await readyByHand();
  writePause(t.home, 'user');
  for (const id of [7, 8]) {
    writes(t, id, WANTS);
    await untilSaid(t, 'made', { times: id - 6 });
  }
  const { description } = await t.card(TICKET);
  await t.kan.board.updateCard(t.tasks[TICKET].id, { description: `PR: https://github.com/o/app/pull/999\n\n${description}` });
  await t.move(TICKET, 'Done');
  await t.move('KAN-5', 'Done');
  await untilSaid(t, 'ready');
  assert.match(replyAt(t, 'ready'), /<!-- temper:pr-reply ready comment-8 -->$/);
});
