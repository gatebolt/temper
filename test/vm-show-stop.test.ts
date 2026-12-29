import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { showStop } from '../lib/vm/show-stop.ts';
import type { CardAtStop, StopRecord } from '../lib/watch/stop-steps.ts';
import { fakeVm } from './helpers/fake-vm.ts';

const PID = 4242;
const TICKET = 'TEMPER-200';
const DOING = 'the Engineer is on task 2';
const BUILT = { ticket: TICKET, phase: 'the Engineer (task 2)', startedAt: '2026-12-17T11:48:00.000Z', doing: DOING };
const LANDS = { ticket: 'TEMPER-198', phase: 'land', startedAt: '2026-12-17T11:48:00.000Z' };
const FIRST = `${TICKET} is being built: ${DOING}.`;
const STOPPED = 'Stopping the Engineer... stopped.';
const SAVED = 'Saving its unfinished work... saved on the branch and on GitHub.';
const WRITTEN = 'Writing PROGRESS on the card... written.';
const MOVE_TO_READY = `${TICKET} is in Blocked. To go on: type temper start, then move the card to Ready.`;
const UNCONFIRMED = 'temper ended before it could confirm the rest. temper start puts it right.';

const step = (text: string): StopRecord => ({ kind: 'step', text });
const cardOf = (ticket = TICKET): StopRecord => ({ kind: 'card', ticket, doing: DOING });
const left = (how: CardAtStop, ticket = TICKET): StopRecord => ({ kind: 'card-left', ticket, how });
const READY = left({ kind: 'blocked', wayOn: 'ready' });
const OVER: StopRecord = { kind: 'over' };

// A watcher that runs, and the file where it writes its steps.
function watching(current: object | null, { pidInFile = PID } = {}) {
  const t = fakeVm();
  const { pid, stopSteps } = statePaths(t.home);
  mkdirSync(dirname(pid), { recursive: true });
  writeFileSync(pid, `${PID}\n`);
  t.report({ current });
  const begin = (by: number) => writeFileSync(stopSteps, `${JSON.stringify({ kind: 'watcher', pid: by })}\n`);
  begin(pidInFile);
  const write = (...records: StopRecord[]) =>
    records.forEach((record) => appendFileSync(stopSteps, `${JSON.stringify(record)}\n`));
  const show = (stop: () => void | Promise<void>, how: { isRunning?: boolean; startsAgain?: boolean } = {}) =>
    showStop(t.vm, async () => stop(), { isRunning: true, startsAgain: false, ...how });
  return { ...t, pid, stopSteps, begin, write, show };
}

async function until(isTrue: () => boolean) {
  const giveUpAt = Date.now() + 5000;
  while (!isTrue()) {
    if (Date.now() > giveUpAt) throw new Error('waited for ever');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test('each step is shown, and then how the card was left', async () => {
  const t = watching(BUILT);
  const about = await t.show(() => t.write(cardOf(), step(STOPPED), step(SAVED), step(WRITTEN), READY, OVER));
  assert.equal(t.output(), [FIRST, STOPPED, SAVED, WRITTEN].join('\n'));
  assert.deepEqual(about, [MOVE_TO_READY]);
});

test('the first line comes before the stop, and a step as soon as it is written', async () => {
  const t = watching(BUILT);
  await t.show(async () => {
    assert.equal(t.output(), FIRST);
    t.write(cardOf(), step(STOPPED));
    await until(() => t.output() === `${FIRST}\n${STOPPED}`);
    t.write(step(SAVED), READY, OVER);
  });
  assert.equal(t.output(), [FIRST, STOPPED, SAVED].join('\n'));
});

test('a watcher that does not run is stopped, and nothing is shown', async () => {
  const t = watching(BUILT);
  let isStopped = false;
  const stop = () => {
    isStopped = true;
    t.write(cardOf(), step(STOPPED), READY, OVER);
  };
  assert.deepEqual(await t.show(stop, { isRunning: false }), []);
  assert.deepEqual([isStopped, t.output()], [true, '']);
});

test('without a card there is nothing to show', async () => {
  const t = watching(null);
  assert.deepEqual(await t.show(() => t.write(OVER)), []);
  assert.equal(t.output(), '');
});

test('a card without what it is at is named all the same', async () => {
  const t = watching({ ...BUILT, doing: undefined });
  await t.show(() => t.write(OVER));
  assert.equal(t.output(), `${TICKET} is being built.`);
});

describe('how the card was left', () => {
  const notTold = (more: object): CardAtStop => ({
    kind: 'not-told',
    isBegun: true,
    isMoveTried: false,
    lastSeenIn: null,
    ...more,
  });
  const blocked = `${TICKET} is in Blocked. To go on:`;
  const rows: [string, CardAtStop, string, string][] = [
    [
      'Blocked, and Ready brings it on',
      { kind: 'blocked', wayOn: 'ready' },
      MOVE_TO_READY,
      `${blocked} move the card to Ready.`,
    ],
    [
      'Blocked with a question',
      { kind: 'blocked', wayOn: 'answer' },
      `${blocked} type temper start, then answer its question on the card.`,
      `${blocked} answer its question on the card.`,
    ],
    [
      'Blocked, and waiting for a sub-ticket',
      { kind: 'blocked', wayOn: 'sub-ticket' },
      `${blocked} type temper start, then move its sub-ticket, as its NEEDS YOU says.`,
      `${blocked} move its sub-ticket, as its NEEDS YOU says.`,
    ],
    [
      'Blocked with something else to do',
      { kind: 'blocked', wayOn: 'none' },
      `${blocked} type temper start, then do what its NEEDS YOU says.`,
      `${blocked} do what its NEEDS YOU says.`,
    ],
    ...(
      [
        ['moved', { kind: 'left', column: 'Backlog' }, `${TICKET} is in Backlog, where you moved it.`],
        [
          'its pull request had ended',
          { kind: 'pull-request-ended', column: 'Done' },
          `${TICKET}'s pull request has ended. ${TICKET} is in Done.`,
        ],
        ['deleted', { kind: 'deleted' }, `${TICKET} was deleted from the board.`],
        ['not started', { kind: 'not-started' }, `temper had not started ${TICKET} yet.`],
      ] as [string, CardAtStop, string][]
    ).map(([what, how, line]): [string, CardAtStop, string, string] => [what, how, line, line]),
    [
      'not told',
      notTold({}),
      `${TICKET} still shows In Progress. Type temper start, and temper moves it to Blocked once it reaches Kaneo.`,
      `${TICKET} still shows In Progress. temper moves it to Blocked when it runs again, once it reaches Kaneo.`,
    ],
    [
      'not told, and the move was tried',
      notTold({ isMoveTried: true }),
      `${TICKET} may still show In Progress. Type temper start, and temper moves it to Blocked once it reaches Kaneo.`,
      `${TICKET} may still show In Progress. temper moves it to Blocked when it runs again, once it reaches Kaneo.`,
    ],
    [
      'not told, and nothing was done on it',
      notTold({ isBegun: false }),
      `${TICKET} still shows In Progress, and nothing was done on it yet. Type temper start, and temper starts it.`,
      `${TICKET} still shows In Progress, and nothing was done on it yet. temper starts it when it runs again.`,
    ],
    [
      'not told, and last seen elsewhere',
      notTold({ lastSeenIn: 'Backlog' }),
      `${TICKET} was in Backlog when temper last read the board. Type temper start, and temper looks again.`,
      `${TICKET} was in Backlog when temper last read the board. temper looks again when it runs again.`,
    ],
  ];
  for (const [what, how, atStop, whenItStartsAgain] of rows) {
    test(what, async () => {
      for (const [startsAgain, line] of [
        [false, atStop],
        [true, whenItStartsAgain],
      ] as const) {
        const t = watching(BUILT);
        assert.deepEqual(await t.show(() => t.write(cardOf(), left(how), OVER), { startsAgain }), [line]);
      }
    });
  }
});

describe('a stop that did not go as usual', () => {
  test('temper was killed halfway: the steps so far, and that the rest is not confirmed', async () => {
    const t = watching(BUILT);
    assert.deepEqual(await t.show(() => t.write(cardOf(), step(STOPPED))), [UNCONFIRMED]);
    assert.equal(t.output(), `${FIRST}\n${STOPPED}`);
    const again = watching(BUILT);
    assert.deepEqual(await again.show(() => again.write(cardOf()), { startsAgain: true }), [
      'temper ended before it could confirm the rest. temper puts it right when it runs again.',
    ]);
  });

  test('how the card was left is missing, though the stop is over: the rest is not confirmed', async () => {
    const t = watching(BUILT);
    assert.deepEqual(await t.show(() => t.write(cardOf(), step(STOPPED), OVER)), [UNCONFIRMED]);
  });

  test('killed after the card was left: what is known of the card is told', async () => {
    const t = watching(BUILT);
    assert.deepEqual(await t.show(() => t.write(cardOf(), READY)), [MOVE_TO_READY]);
  });

  test('the card had ended by itself by then', async () => {
    const t = watching(BUILT);
    assert.deepEqual(await t.show(() => t.write(OVER)), [
      `temper had finished with ${TICKET} by then. Its card says how it ended.`,
    ]);
  });

  test('a second try to stop the card repeats steps: each is shown once, and the last try counts', async () => {
    const t = watching(BUILT);
    const failed = left({ kind: 'not-told', isBegun: true, isMoveTried: false, lastSeenIn: null });
    const about = await t.show(() =>
      t.write(cardOf(), step(STOPPED), step(SAVED), failed, cardOf(), step(SAVED), READY, OVER),
    );
    assert.equal(t.output(), [FIRST, STOPPED, SAVED].join('\n'));
    assert.deepEqual(about, [MOVE_TO_READY]);
  });

  test('a last line that is still being written is not shown', async () => {
    const t = watching(BUILT);
    await t.show(() => {
      t.write(cardOf());
      appendFileSync(t.stopSteps, JSON.stringify(step(STOPPED)));
    });
    assert.equal(t.output(), FIRST);
  });

  test('the stop fails: its error, and nothing more is shown', async () => {
    const t = watching(BUILT);
    const failing = t.show(() => {
      t.write(cardOf(), step(STOPPED));
      throw new Error('Access denied');
    });
    await assert.rejects(failing, /^Error: Access denied$/);
    assert.equal(t.output(), FIRST);
  });

  for (const [what, spoil] of [
    ['the file of the steps is a folder', ({ stopSteps }) => (rmSync(stopSteps), mkdirSync(stopSteps))],
    ['a record is no record', ({ stopSteps }) => appendFileSync(stopSteps, 'null\n7\n{"kind":"card-left"}\n')],
    ['the report names no ticket', ({ report }) => report({ current: {} })],
    [
      'the screen is gone',
      ({ vm }) =>
        void (vm.out = () => {
          throw new Error('EPIPE');
        }),
    ],
  ] as [string, (t: ReturnType<typeof watching>) => void][]) {
    test(`temper is stopped all the same when ${what}`, async () => {
      const t = watching(BUILT);
      spoil(t);
      let isStopped = false;
      await t.show(() => void (isStopped = true));
      assert.equal(isStopped, true);
      assert.doesNotMatch(t.output(), /undefined/);
    });
  }
});

describe('what an older watcher left', () => {
  test('its steps are not shown', async () => {
    const t = watching(BUILT, { pidInFile: 11 });
    t.write(cardOf('TEMPER-7'), step(STOPPED), left({ kind: 'deleted' }, 'TEMPER-7'), OVER);
    assert.deepEqual(await t.show(() => {}), [UNCONFIRMED]);
    assert.equal(t.output(), FIRST);
  });

  test('nor those of a watcher that starts meanwhile', async () => {
    const t = watching(BUILT);
    const about = await t.show(async () => {
      t.write(cardOf(), step(STOPPED), READY);
      await until(() => t.output().includes(STOPPED));
      t.begin(PID + 1);
      t.write(cardOf('TEMPER-7'), step(SAVED), left({ kind: 'deleted' }, 'TEMPER-7'), OVER);
    });
    assert.equal(t.output(), `${FIRST}\n${STOPPED}`);
    assert.deepEqual(about, [MOVE_TO_READY]);
  });

  test('its report does not say that a card is being built now', async () => {
    for (const [startsAgain, line] of [
      [false, `temper had ended by itself while ${TICKET} was being built. temper start puts it right.`],
      [true, `temper had ended by itself while ${TICKET} was being built. temper puts it right when it runs again.`],
    ] as const) {
      const t = watching(null);
      t.report({ updatedAt: '2026-12-17T11:59:00.000Z', current: BUILT });
      const begunAt = new Date('2026-12-17T12:00:00.000Z');
      utimesSync(t.pid, begunAt, begunAt);
      const stop = () => {
        t.report({ updatedAt: '2026-12-17T12:00:01.000Z', current: null });
        t.write(OVER);
      };
      assert.deepEqual(await t.show(stop, { startsAgain }), [line]);
      assert.equal(t.output(), '');
    }
  });
});

describe('a pull request that is being opened', () => {
  const OPENED_LATER = "TEMPER-198's pull request is opened once temper runs again.";

  test('it is named, and what comes of it', async () => {
    const t = watching(LANDS);
    assert.deepEqual(await t.show(() => t.write(OVER)), [OPENED_LATER]);
    assert.equal(t.output(), "TEMPER-198's pull request is being opened.");
  });

  test('while another card is built: both are told', async () => {
    const t = watching(LANDS);
    const about = await t.show(() => t.write(cardOf(), step(STOPPED), READY, OVER));
    assert.equal(t.output(), ["TEMPER-198's pull request is being opened.", FIRST, STOPPED].join('\n'));
    assert.deepEqual(about, [OPENED_LATER, MOVE_TO_READY]);
  });
});
