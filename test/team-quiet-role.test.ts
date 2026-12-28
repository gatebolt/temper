import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  afterLook,
  isTimeToLook,
  looksSince,
  quietMsFrom,
  type Looks,
  type Verdict,
} from '../lib/team/core/decisions/quiet-role.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SPOKE = Date.UTC(2026, 11, 28, 12, 0);
const NEVER: Looks = { withoutProgress: 0, lastLookAt: null, lastLook: null, notBefore: null, waitsInARow: 0 };
const CAUSE = 'the import test printed nothing';

const verdict = (result: Verdict['result']): Verdict => ({ result, cause: CAUSE, evidence: ['ps -ax — nothing'] });

function isTimeAfter(minutes: number, { stall = null, looks = NEVER }: { stall?: number | null; looks?: Looks } = {}) {
  const now = SPOKE + minutes * MINUTE;
  return isTimeToLook({ now, lastActivityAt: SPOKE, quietMs: quietMsFrom(stall) }, looks);
}

type LookAt = { started: number; ended?: number; spoke?: number; notBefore?: number | null };

// Minutes after the role last spoke, or a later `spoke`.
function look(
  looks: Looks,
  result: Verdict['result'],
  { started, ended = started + 2, spoke = 0, notBefore = null }: LookAt,
) {
  return afterLook(looks, verdict(result), {
    startedAt: SPOKE + started * MINUTE,
    now: SPOKE + ended * MINUTE,
    lastActivityAt: SPOKE + spoke * MINUTE,
    notBefore,
  });
}

function threeWithoutProgress(): Looks {
  return [15, 32, 49].reduce((looks, started) => look(looks, 'no progress', { started }).looks, NEVER);
}

describe('how long a role is quiet before temper looks', () => {
  for (const [stall, minutes] of [
    [null, 15],
    [1, 1],
    [5, 5],
    [60, 60],
  ] as const)
    test(`a stall limit of ${stall ?? 'none'} means ${minutes} minutes`, () => {
      assert.equal(quietMsFrom(stall), minutes * MINUTE);
    });
});

describe('when temper looks at a quiet role', () => {
  test('not after 14 minutes, and after 15', () => {
    assert.deepEqual(
      [14, 15].map((minutes) => isTimeAfter(minutes)),
      [false, true],
    );
  });

  test('with a stall limit of 60, not after 59 minutes, and after 60', () => {
    assert.deepEqual(
      [59, 60].map((minutes) => isTimeAfter(minutes, { stall: 60 })),
      [false, true],
    );
  });

  test('the next look comes one stall time after the last one ended', () => {
    const { looks } = look(NEVER, 'working', { started: 60, ended: 70 });
    for (const [stall, next] of [
      [1, 71],
      [null, 85],
      [60, 130],
    ] as const)
      assert.deepEqual(
        [next - 1, next].map((minutes) => isTimeAfter(minutes, { stall, looks })),
        [false, true],
        `stall ${stall}`,
      );
  });

  test('a role that spoke after the last look has its full quiet time again', () => {
    const looks: Looks = { ...NEVER, lastLookAt: SPOKE - MINUTE };
    assert.deepEqual(
      [59, 60].map((minutes) => isTimeAfter(minutes, { stall: 60, looks })),
      [false, true],
    );
    assert.deepEqual(
      [0, 1].map((minutes) => isTimeAfter(minutes, { stall: 1, looks })),
      [false, true],
    );
  });

  test('not before Claude takes requests again', () => {
    const { looks } = look(NEVER, 'failed', { started: 15, notBefore: SPOKE + 4 * HOUR });
    assert.deepEqual(
      [32, 239, 240].map((minutes) => isTimeAfter(minutes, { looks })),
      [false, false, true],
    );
    assert.deepEqual(
      [32, 239, 240].map((minutes) => isTimeAfter(minutes, { stall: 1, looks })),
      [false, false, true],
    );
  });

  test('a role that spoke shows that Claude answers, so its next silence gets a look before that', () => {
    const { looks } = look(NEVER, 'failed', { started: -10, spoke: -30, notBefore: SPOKE + 4 * HOUR });
    assert.deepEqual(
      [14, 15].map((minutes) => isTimeAfter(minutes, { looks })),
      [false, true],
    );
  });

  test('a role that spoke during the look that failed gets the next one 15 minutes after it', () => {
    const { looks } = look(NEVER, 'failed', { started: -1, ended: 1, notBefore: SPOKE + 4 * HOUR });
    assert.deepEqual(
      [15, 16].map((minutes) => isTimeAfter(minutes, { looks })),
      [false, true],
    );
  });
});

describe('what a look means', () => {
  test('progress starts the count again', () => {
    const { looks, stopBecause } = look(threeWithoutProgress(), 'working', { started: 66, ended: 68 });
    assert.equal(stopBecause, null);
    assert.deepEqual(looks, {
      withoutProgress: 0,
      lastLookAt: SPOKE + 68 * MINUTE,
      lastLook: `working, ${CAUSE}`,
      notBefore: null,
      waitsInARow: 0,
    });
  });

  test('the fourth look in a row without progress stops the role, and none before it', () => {
    let looks = NEVER;
    const seen = [15, 32, 49, 66].map((started) => {
      const after = look(looks, 'no progress', { started });
      looks = after.looks;
      return [after.looks.withoutProgress, after.stopBecause];
    });
    assert.deepEqual(seen, [
      [1, null],
      [2, null],
      [3, null],
      [4, `it made no progress in 4 looks in a row: ${CAUSE}`],
    ]);
    assert.equal(looks.lastLook, `no progress, ${CAUSE}`);
  });

  test('a role that spoke between two looks starts the count again', () => {
    const before = threeWithoutProgress();
    assert.equal(looksSince(before, SPOKE).lastLook, `no progress, ${CAUSE}`);
    assert.deepEqual(looksSince(before, SPOKE + 60 * MINUTE), { ...before, withoutProgress: 0, lastLook: null });
    const { looks, stopBecause } = look(before, 'no progress', { started: 75, spoke: 60 });
    assert.deepEqual([looks.withoutProgress, stopBecause], [1, null]);
  });

  test('stuck stops the role with the cause', () => {
    assert.equal(look(NEVER, 'stuck', { started: 15 }).stopBecause, CAUSE);
  });

  for (const result of ['stuck', 'no progress', 'working', 'failed'] as const)
    test(`after a look that is "${result}", a role that spoke during it goes on, and nothing of the looks counts`, () => {
      const { looks, stopBecause } = look(threeWithoutProgress(), result, { started: 66, ended: 70, spoke: 68 });
      assert.deepEqual([looks.withoutProgress, looks.lastLook, stopBecause], [0, null, null]);
    });

  test('a failed look changes only when it ended, when the next one may start and how many waits there were', () => {
    const before = threeWithoutProgress();
    const notBefore = SPOKE + 4 * HOUR;
    const { looks, stopBecause } = look(before, 'failed', { started: 66, ended: 67, notBefore });
    assert.equal(stopBecause, null);
    assert.deepEqual(looks, { ...before, lastLookAt: SPOKE + 67 * MINUTE, notBefore, waitsInARow: 1 });
  });

  test('a failed look after the role spoke does not bring the old count back', () => {
    const failed = look(threeWithoutProgress(), 'failed', { started: 75, ended: 76, spoke: 60 }).looks;
    assert.deepEqual([failed.withoutProgress, failed.lastLook], [0, null]);
  });
});

describe('how many looks in a row Claude took no requests for', () => {
  const failedLook = (looks: Looks, started: number, spoke = 0) =>
    look(looks, 'failed', { started, spoke, notBefore: SPOKE + 4 * HOUR }).looks;
  const twoWaits = () => failedLook(failedLook(NEVER, 15), 32);

  test('each such look adds 1', () => {
    assert.equal(failedLook(NEVER, 15).waitsInARow, 1);
    assert.equal(twoWaits().waitsInARow, 2);
  });

  for (const result of ['working', 'failed'] as const)
    test(`a look that is "${result}" and has nothing to wait for starts the count again`, () => {
      assert.equal(look(twoWaits(), result, { started: 49 }).looks.waitsInARow, 0);
    });

  test('a role that speaks during such a look starts the count again', () => {
    assert.equal(failedLook(twoWaits(), 49, 50).waitsInARow, 0);
  });

  test('a role that spoke since the last look starts the count again', () => {
    assert.equal(looksSince(twoWaits(), SPOKE).waitsInARow, 2);
    assert.equal(looksSince(twoWaits(), SPOKE + 40 * MINUTE).waitsInARow, 0);
    assert.equal(failedLook(twoWaits(), 49, 40).waitsInARow, 1);
  });
});
