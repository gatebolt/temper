import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { quietMsFrom } from '../lib/team/core/decisions/quiet-role.ts';
import { count, refuseEdits, WHY } from './helpers/build-checks.mjs';
import { closeBuildRigs, DONE, GOOD_WORK, HANG, openBuildRigs, rolesThatRan, SECRET, teamScript } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  assertRoleGoesOn, longCall, looksOnCard, looksStarted, MINUTE, nextLook, pass, pollTimes, quietArchitect, recorded, SAYS_STUCK,
  SAYS_WORKING, untilLookOnCard, untilLookStarted, untilQuietIn,
} from './helpers/quiet-role.mjs';

const ERROR = 'API Error: it said no';
const endsWith = (apiError, result = ERROR) => [{ apiError, resultEvent: { ...DONE.resultEvent, is_error: true, result } }];
const LOGGED_OUT = endsWith('authentication_failed');
const NO_CREDIT = endsWith('billing_error');
const OUTAGE = endsWith('overloaded');
const limitUntil = (resetsAt) => {
  const limit = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(resetsAt / 1000) } };
  return [{ raw: JSON.stringify(limit) }, ...endsWith('rate_limit')];
};
const COULD_NOT_LOOK = 'the Investigator could not look at it';
const LOGIN_ON_CARD =
  `the Architect is quiet, and ${COULD_NOT_LOOK}: Claude did not accept the sign-in on this machine (${ERROR}). ` +
  "To put that right: on the watcher's machine, as the watcher's user, run claude and then /login, or do what the error says. " +
  'temper looks again by itself, so leave the card where it is';
const BILLING_ON_CARD =
  `the Architect is quiet, and ${COULD_NOT_LOOK}: Claude can't be used because of a billing problem (${ERROR}). ` +
  'To put that right: check the billing of the Claude account. temper looks again by itself, so leave the card where it is';
const AT_WORK = 'the Architect is at work';

before(openBuildRigs);
after(closeBuildRigs);

const nowOnCard = (t) => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(t.comment('STATUS'))[1];
const timeOnCard = (t) => t.build.waitsFor()?.until?.slice(0, 16).replace('T', ' ');
const cannotLook = (t, why) =>
  `the Architect is quiet, and the Investigator can't look at it before ${timeOnCard(t)} UTC: ${why}. temper leaves the role alone meanwhile`;
const outageOnCard = (t) => cannotLook(t, `Claude took no requests (${ERROR})`);
const minutesLeft = (t) => Math.round((Date.parse(t.build.waitsFor().until) - t.o.now()) / MINUTE);
const untilRecorded = (t, times) =>
  t.pollUntil(() => recorded(t, 'result').length === times, `look ${times} in the record`);
const untilNow = (t, text) => t.pollUntil(() => nowOnCard(t) === text, `STATUS to say: ${text}`);

async function loggedOutLook(options) {
  const quiet = await quietArchitect([LOGGED_OUT], options);
  await nextLook(quiet.t, 1);
  await untilNow(quiet.t, LOGIN_ON_CARD);
  return quiet;
}

function assertNamedNowhere(t) {
  assert.equal(count(t.comment('STATUS'), COULD_NOT_LOOK), 0);
  assert.equal(t.build.waitsFor(), null);
}

describe('looks that meet a problem which only the user can put right', { concurrency: 2 }, () => {
  for (const [what, onCard, ends] of [
    ['login', LOGIN_ON_CARD, LOGGED_OUT],
    ['billing', BILLING_ON_CARD, NO_CREDIT],
  ]) {
    test(`${what}: it is named once, the role goes on, and a look that works finds it stuck`, async () => {
      const { t } = await quietArchitect([...Array(5).fill(ends), SAYS_STUCK], { then: [[HANG]] });
      for (let times = 1; times <= 5; times += 1) {
        await nextLook(t, times);
        await untilNow(t, onCard);
        assert.equal(count(t.comment('STATUS'), COULD_NOT_LOOK), 1);
        assert.deepEqual(t.build.waitsFor(), { what, until: null, ticket: 'KAN-1' });
        assert.equal(t.m.claudeHold, null);
        await assertRoleGoesOn(t);
      }
      pass(t, 15);
      const architects = () => rolesThatRan(t).filter((worker) => worker === 'architect card').length;
      await t.pollUntil(() => architects() === 2, 'the second try of the Architect');
      await untilLookOnCard(t, 6);
      assertNamedNowhere(t);
      assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
    });
  }
});

describe('the problem is no longer named', { concurrency: 3 }, () => {
  test('once a later look works', async () => {
    const { t } = await quietArchitect([LOGGED_OUT, SAYS_WORKING]);
    await nextLook(t, 1);
    await untilNow(t, LOGIN_ON_CARD);
    await nextLook(t, 2);
    await untilNow(t, AT_WORK);
    assertNamedNowhere(t);
  });

  test('once a later look meets an outage, which is named in its place', async () => {
    const { t } = await quietArchitect([LOGGED_OUT, OUTAGE]);
    await nextLook(t, 1);
    await untilNow(t, LOGIN_ON_CARD);
    await nextLook(t, 2);
    await untilNow(t, outageOnCard(t));
    assert.equal(count(t.comment('STATUS'), COULD_NOT_LOOK), 0);
  });

  test('once the role speaks', async () => {
    const { t, calls: [first, second] } = await loggedOutLook({ commands: ['make one', 'make two'] });
    pass(t, 1);
    first.end();
    await untilQuietIn(t, second);
    await untilNow(t, AT_WORK);
    assertNamedNowhere(t);
  });

  test('once the role ends', async () => {
    const { t, calls: [call] } = await loggedOutLook({ lastly: session(...GOOD_WORK['architect card']) });
    call.end();
    await t.pollUntil(() => rolesThatRan(t).includes('tech-lead card'), 'the Tech lead to start');
    assertNamedNowhere(t);
  });

  test('once temper stops', async () => {
    const { t } = await loggedOutLook();
    await t.build.stop(t.ctx, WHY);
    assertNamedNowhere(t);
    assert.equal(await t.column(), 'Blocked');
  });

  test('once the user moves the card', async () => {
    const { t } = await loggedOutLook();
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await t.finish();
    assertNamedNowhere(t);
  });
});

describe('looks that Claude takes no requests for', { concurrency: 3 }, () => {
  test('a usage limit: the card and the status say until when, and the look after the reset ends that', async () => {
    const { t } = await quietArchitect([limitUntil(Date.now() + 240 * MINUTE), SAYS_WORKING]);
    await nextLook(t, 1);
    await t.poll();
    assert.equal(nowOnCard(t), cannotLook(t, 'your usage limit was reached'));
    const { what, ticket } = t.build.waitsFor();
    assert.deepEqual([what, ticket, minutesLeft(t)], ['limit-at-look', 'KAN-1', 226]);
    assert.equal(t.m.claudeHold, null);
    await assertRoleGoesOn(t);
    pass(t, 225);
    await pollTimes(t, 2);
    assert.equal(looksStarted(t), 1);
    pass(t, 2);
    await untilLookOnCard(t, 2);
    await untilNow(t, AT_WORK);
    assert.equal(t.build.waitsFor(), null);
  });

  test('a role that speaks and is quiet again before the reset gets a look, which names the limit again', async () => {
    const limit = limitUntil(Date.now() + 7 * 24 * 60 * MINUTE);
    const { t, calls: [first, second] } = await quietArchitect([limit, limit], { commands: ['make one', 'make two'] });
    await nextLook(t, 1);
    await t.poll();
    const onCard = nowOnCard(t);
    assert.equal(onCard, cannotLook(t, 'your usage limit was reached'));
    pass(t, 1);
    first.end();
    await untilQuietIn(t, second);
    await untilNow(t, AT_WORK);
    assert.equal(t.build.waitsFor(), null);
    pass(t, 14);
    await pollTimes(t, 2);
    assert.equal(looksStarted(t), 1);
    pass(t, 1);
    await untilLookOnCard(t, 2);
    await untilNow(t, onCard);
    assert.equal(t.build.waitsFor().what, 'limit-at-look');
    pass(t, 600);
    await pollTimes(t, 3);
    assert.deepEqual([nowOnCard(t), looksStarted(t)], [onCard, 2]);
    await assertRoleGoesOn(t);
  });

  test('a limit that resets before the next look is due: the time of that look is named', async () => {
    const { t } = await quietArchitect([limitUntil(Date.now() + 20 * MINUTE)]);
    await nextLook(t, 1);
    await t.poll();
    assert.deepEqual([nowOnCard(t), minutesLeft(t)], [cannotLook(t, 'your usage limit was reached'), 15]);
  });

  test('an outage: each look names the next, and STATUS has one line for all of them', async () => {
    const { t } = await quietArchitect([OUTAGE, OUTAGE, OUTAGE, SAYS_WORKING]);
    for (let times = 1; times <= 3; times += 1) {
      pass(t, 15);
      await untilRecorded(t, times);
      await t.poll();
      assert.equal(nowOnCard(t), outageOnCard(t));
      assert.deepEqual([t.build.waitsFor().what, minutesLeft(t)], ['outage-at-look', 15]);
      assert.equal(looksOnCard(t), 1);
      await assertRoleGoesOn(t);
    }
    assert.match(t.comment('STATUS'), /quiet for 45 minutes: failed, Claude could not be used: API Error: it said no\. 3 looks in a row met this outage \$/);
    await nextLook(t, 2);
    await untilNow(t, AT_WORK);
    assert.equal(t.build.waitsFor(), null);
  });

  test('with a stall time of 1 minute, the looks during an outage come further and further apart', async () => {
    const { t } = await quietArchitect([OUTAGE, OUTAGE, OUTAGE], { limits: { quietMs: quietMsFrom(1) } });
    for (const [times, minutesBefore, minutesAfter] of [[1, 1, 1], [2, 1, 2], [3, 2, 4]]) {
      pass(t, minutesBefore);
      await untilRecorded(t, times);
      assert.equal(minutesLeft(t), minutesAfter);
    }
  });

  test('with a stall time of 1 minute, a role that speaks during an outage starts the waits again', async () => {
    const { t, calls: [first, second] } = await quietArchitect([OUTAGE, OUTAGE, OUTAGE], {
      commands: ['make one', 'make two'], limits: { quietMs: quietMsFrom(1) },
    });
    pass(t, 1);
    await untilRecorded(t, 1);
    pass(t, 1);
    await untilRecorded(t, 2);
    first.end();
    await untilQuietIn(t, second);
    pass(t, 1);
    await untilRecorded(t, 3);
    assert.equal(minutesLeft(t), 1);
  });

  test('while the next look is at work, it is not said that there can be none', async () => {
    const { t } = await quietArchitect([OUTAGE, [HANG]]);
    await nextLook(t, 1);
    await t.poll();
    assert.equal(nowOnCard(t), outageOnCard(t));
    pass(t, 15);
    await untilLookStarted(t, 2);
    await untilNow(t, AT_WORK);
    assert.equal(t.build.waitsFor(), null);
  });

  test('once the role speaks, it is no longer called quiet', async () => {
    const { t, calls: [first, second] } = await quietArchitect([OUTAGE], { commands: ['make one', 'make two'] });
    await nextLook(t, 1);
    await t.poll();
    assert.equal(nowOnCard(t), outageOnCard(t));
    pass(t, 1);
    first.end();
    await untilQuietIn(t, second);
    await untilNow(t, AT_WORK);
    assert.equal(t.build.waitsFor(), null);
  });

  test('a secret in the error is not on the card', async () => {
    const { t } = await quietArchitect([endsWith('overloaded', `${'x'.repeat(495)}${SECRET}`)]);
    await nextLook(t, 1);
    await t.poll();
    assert.match(nowOnCard(t), /can't look at it .*x{495}/);
    assert.ok(!t.comment('STATUS').includes(SECRET.slice(0, 5)), t.comment('STATUS'));
  });
});

test('a role that speaks during such a look is not called quiet', async () => {
  const { t, calls: [first, second] } = await quietArchitect([HANG], { commands: ['make one', 'make two'] });
  const look = longCall(t);
  t.script(teamScript('KAN-1', { work: { 'investigator card': [look.action, ...LOGGED_OUT] } }));
  pass(t, 15);
  await untilQuietIn(t, look);
  pass(t, 1);
  first.end();
  await untilQuietIn(t, second);
  look.end();
  await untilLookOnCard(t);
  await t.poll();
  assert.equal(nowOnCard(t), AT_WORK);
  assertNamedNowhere(t);
});

test('Kaneo is down when the problem is to be named: the role goes on, and STATUS names it later', async () => {
  const { t } = await quietArchitect([LOGGED_OUT]);
  const down = new KaneoError({ status: 503, code: 'DOWN', message: 'no answer' });
  let refused = 0;
  const kaneoIsBack = refuseEdits(t, down, (text) => {
    const isRefused = text.includes(COULD_NOT_LOOK);
    if (isRefused) refused += 1;
    return isRefused;
  });
  pass(t, 15);
  await t.pollUntil(() => refused > 1, 'Kaneo to refuse it twice', { retryOutages: true });
  assert.equal(t.build.waitsFor().what, 'login');
  assert.equal(nowOnCard(t), AT_WORK);
  kaneoIsBack();
  await untilNow(t, LOGIN_ON_CARD);
  await untilLookOnCard(t);
  await assertRoleGoesOn(t);
});

test('a secret in the error is not on the card', async () => {
  const { t } = await quietArchitect([endsWith('authentication_failed', `${'x'.repeat(495)}${SECRET}`)]);
  await nextLook(t, 1);
  await t.poll();
  assert.match(nowOnCard(t), /x{495}/);
  assert.ok(!t.comment('STATUS').includes(SECRET.slice(0, 5)), t.comment('STATUS'));
});
