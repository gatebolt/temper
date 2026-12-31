import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, test } from 'node:test';
import { HostError } from '../lib/githost/host-error.ts';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { HANG } from './helpers/build-rig.mjs';
import { atEachWrite } from './helpers/each-write.mjs';
import { addTicket, callsToGh } from './helpers/finished-project.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import {
  failsOnceAtEachCall, isDraft, LEAD, doneByUser, momentsOn, readyByHand, rolesOn, said, SMALL,
  smallOnesMerged, TICKET, ticketsOf, understands, untilReady, untilSaid, WANTS, writes,
} from './helpers/project-comments.mjs';
import { isLetGo, polls, pollThrough, pollUntil } from './helpers/qa-card.mjs';
import { kill, pullRequests, stopWatchers } from './helpers/team-watcher.mjs';
import { MIN } from './helpers/watch-setup.mjs';

afterEach(stopWatchers);

describe('the last pull request is not made ready while its comments are not dealt with', { concurrency: 1 }, () => {
  const DOWN = 'HTTP 502: Bad Gateway';
  const isMakingCard = (url, init) => init?.method === 'POST' && /\/api\/task\/[^/]+$/.test(String(url));
  const stateOf = (t) => [isDraft(t), t.columnNow('init'), ticketsOf(t).length];
  const HELD_BACK = [true, 'In Progress', 0];

  const timesMadeReady = (t) => callsToGh(t).filter(([a, b, ...rest]) => a === 'pr' && b === 'ready' && !rest.includes('--undo')).length;

  // Only the ticket `late` is not Done.
  async function heldDraft() {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [HANG] });
    addTicket(t, { column: 'Blocked' });
    await pollUntil(t, () => isDraft(t), 'the draft');
    return t;
  }

  function commentsFail(t) {
    const { conversation } = t.hosts['o/app'];
    const { comments } = conversation;
    conversation.comments = () => { throw new HostError(new Error(DOWN)); };
    return () => { conversation.comments = comments; };
  }

  function cardsFail(t) {
    t.fetch = async (url, init) => (isMakingCard(url, init)
      ? Response.json({ message: 'it is 500' }, { status: 500 }) : globalThis.fetch(url, init));
    return () => { t.fetch = globalThis.fetch; };
  }

  for (const [what, fail] of [['GitHub does not give them', commentsFail], ['Kaneo does not take their ticket', cardsFail]]) {
    test(`as ${what}: it stays a draft until then`, async () => {
      const t = await heldDraft();
      const passes = fail(t);
      writes(t, 7, WANTS);
      await t.move('late', 'Done');
      await polls(t, 3);
      assert.deepEqual(stateOf(t), HELD_BACK);
      passes();
      await pollUntil(t, () => ticketsOf(t).length === 1, 'the ticket');
      assert.deepEqual([stateOf(t), timesMadeReady(t)], [[true, 'In Progress', 1], 0]);
    });
  }

  test('as a new computer has not read them yet', async () => {
    const t = await heldDraft();
    writes(t, 7, WANTS);
    await goToNewComputer(t);
    await t.move('late', 'Done');
    await polls(t, 3);
    assert.deepEqual([stateOf(t), timesMadeReady(t)], [[true, 'In Progress', 1], 0]);
  });

  test('for 15 minutes: the user is asked once, and it goes on when they move the Initiative to Ready', async () => {
    const t = await heldDraft();
    const passes = commentsFail(t);
    writes(t, 7, WANTS);
    await t.move('late', 'Done');
    await polls(t, 5);
    assert.deepEqual(t.needsYou('init'), []);
    writeFileSync(t.clockFile, String(15 * MIN));
    await polls(t, 4);
    assert.deepEqual([stateOf(t), t.needsYou('init').length], [[true, 'Blocked', 0], 1]);
    for (const why of [DOWN, 'the comments on https://github.com/o/app/pull/42 could not be read or made into a ticket']) {
      assert.ok(t.needsYou('init')[0].includes(why), t.needsYou('init')[0]);
    }
    passes();
    await t.move('init', 'Ready');
    await pollUntil(t, () => ticketsOf(t).length === 1, 'the ticket');
  });

  test('one that was ready before stays ready, and nobody is asked', async () => {
    const t = await readyByHand();
    commentsFail(t);
    writes(t, 7, WANTS);
    await polls(t, 5);
    writeFileSync(t.clockFile, String(15 * MIN));
    await polls(t, 3);
    assert.deepEqual([stateOf(t), t.needsYou('init')], [[false, 'In Review', 0], []]);
  });

  test('none is opened while GitHub does not list the merged small ones', async () => {
    const t = await smallOnesMerged();
    const { conversation } = t.hosts['o/app'];
    const { mergedInto } = conversation;
    conversation.mergedInto = () => { throw new HostError(new Error(DOWN)); };
    await t.move('lastQa', 'Done');
    await polls(t, 3);
    assert.deepEqual(pullRequests(t).map(({ number }) => number), [SMALL]);
    conversation.mergedInto = mergedInto;
    await untilReady(t);
  });
});

describe('GitHub and Kaneo fail once at each call and each write', { concurrency: 1 }, () => {
  const refused = () => Response.json({ message: 'it is 500' }, { status: 500 });
  const answerLost = async (url, init) => {
    await globalThis.fetch(url, init);
    throw new TypeError('ECONNRESET');
  };

  // Nothing is built meanwhile, as a build that is cut off waits for the user.
  async function failing(t, { instead, isDone, afterFailure }, isTrue, what) {
    writePause(t.home, 'user');
    const failed = failsOnceAtEachCall(t, { isDone });
    const written = atEachWrite(t, instead);
    let known = 0;
    const isThere = async () => {
      const failures = failed.size + written.size;
      if (failures > known) await afterFailure(t);
      known = failures;
      return isTrue();
    };
    await pollThrough(t, isThere, what);
    t.fetch = globalThis.fetch;
    clearPause(t.home);
    return [...failed, ...written];
  }

  for (const [how, instead, isDone] of [['refuse it', refused, false], ['do it and lose the answer', answerLost, true]]) {
    for (const [then, afterFailure] of [['temper goes on', () => {}], ['temper is killed', kill]]) {
      test(`they ${how}, and ${then}: one ticket, and one reply of each kind`, async () => {
        const t = await readyByHand({ [`${TICKET} ${LEAD}`]: understands() });
        const trouble = { instead, isDone, afterFailure };
        writes(t, 7, WANTS);
        const failed = await failing(t, trouble, () => momentsOn(t).length > 0 && isDraft(t) && t.columnNow('init') === 'In Progress', 'the ticket');
        for (const part of ['post 42', 'comments', 'markDraft', 'POST /api/task/', '/label', '/task-relation', '/task/status/']) {
          assert.ok(failed.some((name) => name.includes(part)), `${part} did not fail:\n${failed.join('\n')}`);
        }
        assert.deepEqual(ticketsOf(t).map(({ column, labels, parents }) => [column, labels, parents]),
          [['Ready', ['type:improvement'], [t.tasks.init.id]]]);
        await untilSaid(t, 'read');
        await pollUntil(t, () => rolesOn(t).includes('architect card'), 'the Architect to start');
        writePause(t.home, 'user');
        await doneByUser(t, TICKET, 43);
        await pollUntil(t, () => isLetGo(t), 'the ticket to be let go');
        await failing(t, trouble, () => momentsOn(t).includes('ready'), 'the last reply');
        await untilReady(t);
        assert.deepEqual(said(t), { tickets: [TICKET], moments: ['made', 'read', 'ready'], onSmall: [] });
      });
    }
  }
});
