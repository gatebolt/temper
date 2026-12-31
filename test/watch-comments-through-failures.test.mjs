import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { clearPause, writePause } from '../lib/vm/pause.ts';
import { atEachWrite } from './helpers/each-write.mjs';
import {
  failsOnceAtEachCall, isDraft, LEAD, doneByUser, momentsOn, readyByHand, rolesOn, said, TICKET, ticketsOf,
  understands, untilReady, untilSaid, WANTS, writes,
} from './helpers/project-comments.mjs';
import { isLetGo, pollThrough, pollUntil } from './helpers/qa-card.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';

afterEach(stopWatchers);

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
        assert.deepEqual(said(t), { tickets: [TICKET], moments: ['seen', 'read', 'ready'], onSmall: [] });
      });
    }
  }
});
