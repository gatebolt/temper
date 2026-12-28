import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { count, refuseEdits, WHY } from './helpers/build-checks.mjs';
import { closeBuildRigs, DONE, GOOD_WORK, HANG, openBuildRigs, rolesThatRan, SECRET, teamScript } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  assertRoleGoesOn, longCall, nextLook, pass, quietArchitect, SAYS_STUCK, SAYS_WORKING, untilLookOnCard, untilQuietIn,
} from './helpers/quiet-role.mjs';

const ERROR = 'API Error: it said no';
const endsWith = (apiError, result = ERROR) => [{ apiError, resultEvent: { ...DONE.resultEvent, is_error: true, result } }];
const LOGGED_OUT = endsWith('authentication_failed');
const NO_CREDIT = endsWith('billing_error');
const OUTAGE = endsWith('overloaded');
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
  for (const [what, investigator] of [['works', SAYS_WORKING], ['meets an outage', OUTAGE]]) {
    test(`once a later look ${what}`, async () => {
      const { t } = await quietArchitect([LOGGED_OUT, investigator]);
      await nextLook(t, 1);
      await untilNow(t, LOGIN_ON_CARD);
      await nextLook(t, 2);
      await untilNow(t, AT_WORK);
      assertNamedNowhere(t);
    });
  }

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
