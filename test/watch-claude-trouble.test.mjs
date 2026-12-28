import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { readStopSteps } from '../lib/watch/stop-steps.ts';
import { alive } from './helpers/alive.mjs';
import { DONE, FAILS, GATE, GOOD_WORK, HANG, SKILLS, teamScript, TEST, writeFile } from './helpers/build-rig.mjs';
import { git, write } from './helpers/card-repo.mjs';
import { heldCard, setPullRequest } from './helpers/finished-card.mjs';
import { noteFileOf, session } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { kill, now, roleStarted, rolesThatRan, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, MIN, sessionIdOf, sessionTickets, setup, story } from './helpers/watch-setup.mjs';

const ERROR = 'API Error: it said no';
const endsWith = (apiError) => ({ apiError, resultEvent: { ...DONE.resultEvent, is_error: true, result: ERROR } });
const OUTAGE = [endsWith('overloaded')];
const THROTTLE = [endsWith('rate_limit')];
const LOGGED_OUT = [endsWith('authentication_failed')];
const NO_CREDIT = [endsWith('billing_error')];
const usageLimit = (resetsAt) => [
  { raw: JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt } }) }, ...THROTTLE,
];
const crash = (error) => [{ stderr: error }, { exit: 3 }];
const GOOD_ARCHITECT = session(...GOOD_WORK['architect card']);
const TWO_HOURS = 120 * MIN;
const BACK = '- temper: Claude answers again';

afterEach(stopWatchers);

const poll = (t) => runCycle(t.opts);
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what);
const untilSessions = (t, times) => pollUntil(t, () => t.calls().length === times, `session ${times} to start`);
const untilColumn = (t, key, column) => pollUntil(t, () => t.columnNow(key) === column, `${key} in ${column}`);
const waitsFor = (t) => t.status().waitsFor;
const untilWaiting = (t) => pollUntil(t, () => waitsFor(t) !== null, 'temper to wait for Claude');
const inUtc = (iso) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
const progressOf = (t) => t.comment('s', 'PROGRESS');
const startCommitOf = (t) => /^now: .* at work since (\w+)/m.exec(progressOf(t))[1];
const inCard = (t) => ({ worktree: join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv') });
const newestNote = (t) => noteFileOf(inCard(t), sessionIdOf(t.calls().at(-1)));

let ahead = 0;
function moveClock(t, ms) {
  ahead += ms;
  writeFileSync(t.clockFile, String(ahead));
}
const minutesLeft = (t) => (Date.parse(waitsFor(t).until) - t.opts.now()) / MIN;

// `works` has what the roles of each card do. A card without any has an Architect that hangs.
async function watched(works, { cards = [], other = [] } = {}) {
  ahead = 0;
  const t = await setup({ cards: [story(), ...cards], other, gates: GATE });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  setWork(t, works);
  return t;
}
function setWork(t, works) {
  const all = { 'KAN-2': { 'architect card': [HANG] }, 'KAN-3': { 'architect card': [HANG] }, 'APP-1': { 'architect card': [HANG] }, ...works };
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(
    Object.assign({}, ...Object.entries(all).map(([ticket, work]) => teamScript(ticket, { work })))));
}
const architects = (...sessions) => ({ 'KAN-1': { 'architect card': sessions, 'tech-lead card': [HANG] } });

describe('temper waits for Claude', () => {
  test('at a usage limit the card waits and goes on by itself', async () => {
    const engineer = GOOD_WORK['engineer 1'];
    const resetsAt = Math.floor((Date.now() + TWO_HOURS) / 1000);
    const t = await watched({}, { cards: [story({ key: 'b' })] });
    const { closed, open: letItReport } = gate(t);
    setWork(t, { 'KAN-1': {
      'engineer 1': [[...SKILLS, ...engineer.slice(0, -1), ...usageLimit(resetsAt)], [closed, engineer.at(-1), DONE]],
      'reviewer 1': [HANG],
    } });
    await untilWaiting(t);
    const until = new Date(resetsAt * 1000 + MIN).toISOString();
    assert.deepEqual(waitsFor(t), { what: 'limit', until, ticket: 'KAN-1' });
    assert.equal(now(t), `temper waits for your usage limit to reset, and goes on at ${inUtc(until)}`);
    assert.match(t.comment('s', 'STATUS'), /\*\*Next:\*\* the Engineer \(task 1\)\./);
    assert.match(progressOf(t), new RegExp(`^because: temper waits for Claude until ${inUtc(until)}\nnext: the Engineer \\(task 1\\)$`, 'm'));
    const startCommit = startCommitOf(t);
    moveClock(t, TWO_HOURS);
    const writesOnCard = () => fake.requests.filter(({ method, path }) => method !== 'GET' && path.includes('/comment/')).length;
    const written = writesOnCard();
    assert.ok(written > 0);
    await polls(t, 3);
    assert.equal(writesOnCard(), written, 'the same words are written once');
    assert.equal(t.calls().length, 3);
    assert.deepEqual([t.columnNow('s'), t.columnNow('b'), t.needsYou('s')], ['In Progress', 'Ready', []]);
    moveClock(t, 2 * MIN);
    await untilSessions(t, 4);
    assert.equal(waitsFor(t), null);
    assert.equal(startCommitOf(t), startCommit);
    assert.equal(count(progressOf(t), BACK), 1);
    assert.match(progressOf(t), /^because: Claude answers again$/m);
    assert.doesNotMatch(progressOf(t), /, failed /);
    assert.match(newestNote(t), /^Cut off:/);
    letItReport();
    await untilSessions(t, 5);
    assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'engineer 1', 'reviewer 1'], 'the first session proved the work');
  });

  test("a throttle is not called your usage limit", async () => {
    const t = await watched(architects(THROTTLE, [HANG]));
    await untilWaiting(t);
    const { what, until } = waitsFor(t);
    assert.equal(what, 'outage');
    assert.equal(now(t), `Claude takes no requests now, and temper tries again at ${inUtc(until)}: ${ERROR}`);
  });

  test('a finished pull request is followed while temper waits', async () => {
    ahead = 0;
    const { t } = await heldCard({ others: [story({ key: 'b' })] });
    setWork(t, { 'KAN-2': { 'architect card': OUTAGE } });
    await untilWaiting(t);
    setPullRequest(t, { state: 'MERGED' });
    await untilColumn(t, 's', 'Done');
    assert.equal(waitsFor(t).ticket, 'KAN-2');
  });

  test('an outage is tried again, each time later, and the time starts anew after a role that ended well', async () => {
    const t = await watched({ 'KAN-1': { 'architect card': [OUTAGE, OUTAGE, GOOD_ARCHITECT], 'tech-lead card': OUTAGE } });
    for (const [sessions, minutes] of [[1, 1], [2, 2], [4, 1]]) {
      await pollUntil(t, () => t.calls().length === sessions && waitsFor(t) !== null, `the wait after session ${sessions}`);
      const left = minutesLeft(t);
      assert.ok(left > minutes - 0.5 && left <= minutes, `${left} minutes after session ${sessions}`);
      moveClock(t, minutes * MIN);
    }
  });

  test('eight failed tries in an outage leave one line in PROGRESS and one note to the role', async () => {
    const t = await watched(architects(...Array(8).fill(OUTAGE), [HANG]));
    for (let sessions = 1; sessions <= 8; sessions += 1) {
      await pollUntil(t, () => t.calls().length === sessions && waitsFor(t) !== null, `the wait after session ${sessions}`);
      moveClock(t, 16 * MIN);
    }
    await untilSessions(t, 9);
    assert.deepEqual([count(progressOf(t), BACK), count(progressOf(t), '- temper: stopped a round')], [1, 1]);
    assert.equal(count(newestNote(t), 'Cut off:'), 1);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('a role that crashed, then met the limit, and crashes again is Blocked', async () => {
    const t = await watched(architects(crash('no memory'), OUTAGE, crash('no disk'), [HANG]));
    await untilWaiting(t);
    moveClock(t, 2 * MIN);
    await untilColumn(t, 's', 'Blocked');
    assert.equal(t.calls().length, 3);
    assert.match(t.needsYou('s')[0], /try 1: it crashed: no memory\ntry 2: it crashed: no disk/);
  });

  test('a file that the role may not commit does not stop the card at a limit', async () => {
    const t = await watched(architects([writeFile('coverage/left.txt', 'x'), ...OUTAGE], [HANG]));
    await untilWaiting(t);
    moveClock(t, 2 * MIN);
    await untilSessions(t, 2);
    assert.deepEqual([t.columnNow('s'), t.needsYou('s')], ['In Progress', []]);
  });

  test('`temper stop` during the wait Blocks the card like any stop', async () => {
    const t = await watched(architects(OUTAGE, [HANG]));
    const watcher = watch(t);
    await waitFor(() => existsSync(join(t.state, 'status.json')) && waitsFor(t), 'temper to wait');
    await watcher.stop();
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.match(t.needsYou('s')[0], /temper stopped while the Architect was at work/);
    assert.deepEqual([t.calls().length, waitsFor(t)], [1, null]);
  });

  const HALF_A_TEST = writeFile(TEST, 'half a test');
  const SAVED_ALREADY = 'it was saved already, on the branch and on GitHub.';
  const waits = (t) => waitsFor(t) !== null && /^Claude takes no requests/.test(now(t));
  const isAtWork = (worker) => (t) => now(t) === `${worker} is at work`;
  for (const [what, work, sessions, isThere, line] of [
    ['in the first wait', { 'engineer 1': [[HALF_A_TEST, ...OUTAGE], [HANG]] }, 3, waits, SAVED_ALREADY],
    ['in the second wait of one outage', { 'engineer 1': [[HALF_A_TEST, ...OUTAGE], OUTAGE, [HANG]] }, 4, waits, SAVED_ALREADY],
    ['in a wait of a role that left nothing', { 'architect card': [OUTAGE, [HANG]] }, 1, waits, 'there was none.'],
    ['once the role is at work again', { 'engineer 1': [[HALF_A_TEST, ...OUTAGE], [HANG]] }, 4,
      isAtWork('the Engineer (task 1)'), SAVED_ALREADY],
    ['once the role has new files', { 'engineer 1': [[HALF_A_TEST, ...OUTAGE], [writeFile(TEST, 'more of it'), HANG]] }, 4,
      (t) => readFileSync(join(inCard(t).worktree, TEST), 'utf8').includes('more of it'),
      'saved on the branch and on GitHub.'],
    ['in the second try after a wait and a crash', { 'engineer 1': [[HALF_A_TEST, ...OUTAGE], crash('no memory'), [HANG]] }, 5,
      isAtWork('the Engineer (task 1, try 2 of 2)'), SAVED_ALREADY],
    ['in the second try after a crash alone', { 'engineer 1': [[HALF_A_TEST, ...crash('no memory')], [HANG]] }, 4,
      isAtWork('the Engineer (task 1, try 2 of 2)'), SAVED_ALREADY],
    ['at the next role', { 'engineer 1': [[HALF_A_TEST, ...OUTAGE], session(...GOOD_WORK['engineer 1'])], 'reviewer 1': [HANG] }, 5,
      isAtWork('the Reviewer (task 1)'), 'there was none.'],
  ]) {
    test(`what \`temper stop\` says of unfinished work ${what}`, async () => {
      const t = await watched({ 'KAN-1': work });
      const watcher = watch(t);
      await waitFor(() => {
        const isReady = existsSync(join(t.state, 'status.json')) && t.calls().length > 0;
        if (!isReady) return false;
        if (t.calls().length === sessions) return isThere(t);
        if (waitsFor(t) !== null && minutesLeft(t) > 0) moveClock(t, 3 * MIN);
        return false;
      }, `session ${sessions}`);
      await watcher.stop();
      const said = readStopSteps(t.home).flatMap(({ kind, text }) => (kind === 'step' && text.startsWith('Saving') ? [text] : []));
      assert.deepEqual(said, [`Saving its unfinished work... ${line}`]);
    });
  }

  test("a user's move away ends the wait", async () => {
    const t = await watched(architects(OUTAGE, [HANG]));
    await untilWaiting(t);
    await t.move('s', 'Backlog');
    await pollUntil(t, () => waitsFor(t) === null, 'the wait to end');
    assert.equal(now(t), 'temper has stopped, as the card was moved to Backlog');
    moveClock(t, 2 * MIN);
    await polls(t, 2);
    assert.deepEqual([t.calls().length, t.needsYou('s')], [1, []]);
  });

  test('temper is killed during the wait: the card is Blocked, and Ready starts the role', async () => {
    const t = await watched({ 'KAN-1': { 'engineer 1': [[writeFile(TEST, 'half a test'), ...OUTAGE], [HANG]] } });
    await untilWaiting(t);
    await kill(t);
    await untilColumn(t, 's', 'Blocked');
    const saves = git(inCard(t).worktree, 'log', '--format=%s').split('\n').filter((line) => line.includes('save the unfinished work'));
    assert.equal(saves.length, 1);
    moveClock(t, 2 * MIN);
    await polls(t, 2);
    assert.equal(t.calls().length, 3);
    await t.move('s', 'Ready');
    await untilSessions(t, 4);
    assert.equal(count(newestNote(t), 'Cut off:'), 1);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('temper is killed after the role went on: PROGRESS is read back, with the failed try', async () => {
    const t = await watched(architects(crash('no memory'), OUTAGE, [HANG], [HANG]));
    await untilWaiting(t);
    moveClock(t, 2 * MIN);
    await untilSessions(t, 3);
    await poll(t);
    await kill(t);
    await untilColumn(t, 's', 'Blocked');
    assert.match(t.needsYou('s')[0], /temper stopped while the Architect \(try 2 of 2\) was at work/);
    assert.equal(count(progressOf(t), BACK), 1);
    assert.match(progressOf(t), /, failed \[\[/);
    await t.move('s', 'Ready');
    await untilSessions(t, 4);
    assert.equal(rolesThatRan(t).at(-1), 'architect card');
    assert.doesNotMatch(progressOf(t), /could not tell where the card was/);
  });

  test('Kaneo fails while the wait is told: the wait goes on, and the role starts once', async () => {
    const t = await watched(architects(OUTAGE, [HANG]));
    let refused = 0;
    t.fetch = async (url, init) => {
      if (!String(init?.body).includes('temper tries again at')) return globalThis.fetch(url, init);
      refused += 1;
      return new Response('{}', { status: 503 });
    };
    await waitFor(async () => (await poll(t).catch(() => {}), refused > 1), 'Kaneo to fail twice');
    assert.equal(waitsFor(t).what, 'outage');
    t.fetch = globalThis.fetch;
    await poll(t);
    assert.match(now(t), /^Claude takes no requests now/);
    assert.equal(t.calls().length, 1);
    moveClock(t, 2 * MIN);
    await untilSessions(t, 2);
    await polls(t, 3);
    assert.equal(t.calls().length, 2);
  });
});

describe('only the user can put Claude right', () => {
  const B_AND_C = { cards: [story({ key: 'b' }), story({ key: 'c' })] };
  const HOLD = { what: 'login', until: null, ticket: 'KAN-1' };
  const waitsForHold = (ticket) => `temper goes on with this card once Claude can be used again: see ${ticket}`;
  const heldBy = async (works, options) => {
    const t = await watched(works, options);
    await untilColumn(t, 's', 'Blocked');
    await poll(t);
    return t;
  };
  const assertNobodyStarts = async (t, sessions) => {
    await polls(t, 3);
    assert.equal(t.calls().length, sessions);
  };

  test('logged out: one card is Blocked and no other starts', async () => {
    const t = await heldBy(architects(LOGGED_OUT), B_AND_C);
    await assertNobodyStarts(t, 1);
    assert.deepEqual([t.columnNow('b'), t.columnNow('c')], ['Ready', 'Ready']);
    assert.deepEqual(waitsFor(t), HOLD);
    assert.equal(t.needsYou('s').length, 1);
    assert.match(t.needsYou('s')[0], /Claude did not accept the sign-in on this machine:\n```text\nAPI Error: it said no/);
    assert.match(t.comment('s', 'STATUS'), /The Architect: stopped, as Claude could not be used/);
    assert.doesNotMatch(t.events(), /nothing Ready/);
  });

  test('a billing problem holds the cards too', async () => {
    const t = await heldBy(architects(NO_CREDIT), B_AND_C);
    await assertNobodyStarts(t, 1);
    assert.deepEqual(waitsFor(t), { ...HOLD, what: 'billing' });
    assert.match(t.needsYou('s')[0], /Claude can't be used because of a billing problem/);
  });

  test('Ready brings on that card, and then the others', async () => {
    const t = await heldBy(architects(LOGGED_OUT, [FAILS]), B_AND_C);
    await t.move('s', 'Ready');
    await untilSessions(t, 3);
    assert.deepEqual(sessionTickets(t), ['KAN-1', 'KAN-1', 'KAN-2']);
    assert.equal(waitsFor(t), null);
  });

  for (const [what, away] of [
    ['moved to Backlog', (t) => t.move('s', 'Backlog')],
    ['deleted', (t) => { fake.state.tasks = fake.state.tasks.filter(({ id }) => id !== t.tasks.s.id); }],
  ]) {
    test(`the Blocked card is ${what}: the next Ready card is tried once, and holds in its turn`, async () => {
      const t = await heldBy({ ...architects(LOGGED_OUT), 'KAN-2': { 'architect card': LOGGED_OUT } }, B_AND_C);
      await away(t);
      await untilColumn(t, 'b', 'Blocked');
      await assertNobodyStarts(t, 2);
      assert.equal(t.columnNow('c'), 'Ready');
      assert.deepEqual(waitsFor(t), { ...HOLD, ticket: 'KAN-2' });
    });
  }

  test('a finished card that needs a fix waits for the hold too, and its STATUS says so', async () => {
    ahead = 0;
    const { t } = await heldCard({ others: [story({ key: 'b' })] });
    setWork(t, { 'KAN-1': { 'engineer card': [HANG] }, 'KAN-2': { 'architect card': LOGGED_OUT } });
    await untilColumn(t, 'b', 'Blocked');
    setPullRequest(t, { checks: ['fail'] });
    await untilColumn(t, 's', 'In Progress');
    await assertNobodyStarts(t, 1);
    assert.equal(now(t), waitsForHold('KAN-2'));
    await t.move('b', 'Backlog');
    await untilSessions(t, 2);
    assert.equal(sessionTickets(t).at(-1), 'KAN-1');
  });

  test('a stopped card moved to Ready says that it waits for the hold, once', async () => {
    const t = await watched({ ...architects([FAILS], [HANG]), 'KAN-2': { 'architect card': LOGGED_OUT } }, { cards: [story({ key: 'b' })] });
    await untilColumn(t, 'b', 'Blocked');
    const timesTold = () => fake.requests.filter(({ body }) => JSON.stringify(body ?? '').includes(waitsForHold('KAN-2'))).length;
    for (const times of [1, 2]) {
      await t.move('s', 'Ready');
      await assertNobodyStarts(t, 2);
      assert.equal(now(t), waitsForHold('KAN-2'));
      assert.equal(timesTold(), times, 'once for each move');
    }
  });

  describe('once the hold is over, a card that still waits says so no more', () => {
    const GOES_ON = 'temper goes on with this card after KAN-1, which is being built';
    // KAN-1 and KAN-2 have stopped and are told to wait for the card `c`.
    const twoCardsWait = async ({ isOnAnotherBoard = false } = {}) => {
      const c = [story({ key: 'c', column: 'Backlog' })];
      const boards = isOnAnotherBoard ? { cards: [story({ key: 'b' })], other: c } : { cards: [story({ key: 'b' }), ...c] };
      const holder = isOnAnotherBoard ? 'APP-1' : 'KAN-3';
      const stopsOnce = { 'architect card': [[FAILS], [HANG]] };
      const t = await watched({ 'KAN-1': stopsOnce, 'KAN-2': stopsOnce, [holder]: { 'architect card': LOGGED_OUT } }, boards);
      await untilColumn(t, 's', 'Blocked');
      await untilColumn(t, 'b', 'Blocked');
      await t.move('c', 'Ready');
      await untilColumn(t, 'c', 'Blocked');
      for (const key of ['s', 'b']) await t.move(key, 'Ready');
      await assertNobodyStarts(t, 3);
      assert.deepEqual([now(t, 's'), now(t, 'b')], [waitsForHold(holder), waitsForHold(holder)]);
      return t;
    };
    const writesOf = (text) => fake.requests.filter(({ body }) => JSON.stringify(body ?? '').includes(text)).length;

    for (const [what, options, end] of [
      ['its card left Blocked', {}, (t) => t.move('c', 'Backlog')],
      ['its board is no longer watched', { isOnAnotherBoard: true },
        (t) => write(t.home, { '.config/temper/watch.json': JSON.stringify({ watch: ['Home/kan'] }) })],
    ]) {
      test(`as ${what}`, async () => {
        const t = await twoCardsWait(options);
        await end(t);
        await untilSessions(t, 4);
        await polls(t, 3);
        assert.deepEqual([sessionTickets(t).at(-1), now(t, 'b')], ['KAN-1', GOES_ON]);
        assert.equal(writesOf(GOES_ON), 1);
      });
    }

    test('also when Kaneo fails at first, which stops nothing else', async () => {
      const t = await twoCardsWait();
      let refused = 0;
      t.fetch = async (url, init) => {
        if (!String(init?.body).includes(GOES_ON)) return globalThis.fetch(url, init);
        refused += 1;
        return new Response('{}', { status: 500 });
      };
      await t.move('c', 'Backlog');
      await untilSessions(t, 4);
      await polls(t, 2);
      assert.ok(refused > 0);
      assert.deepEqual([waitsFor(t), memoOf(t.opts).build.isRunning()], [null, true]);
      t.fetch = globalThis.fetch;
      await poll(t);
      assert.equal(now(t, 'b'), GOES_ON);
    });
  });

  test('after a restart the first card tests it', async () => {
    const t = await heldBy({ ...architects(LOGGED_OUT), 'KAN-2': { 'architect card': LOGGED_OUT } }, B_AND_C);
    await kill(t);
    await untilColumn(t, 'b', 'Blocked');
    await assertNobodyStarts(t, 2);
    assert.deepEqual([t.columnNow('c'), waitsFor(t).ticket], ['Ready', 'KAN-2']);
  });

  const ON_ANOTHER_BOARD = { other: [story({ key: 'b' })] };

  test('a board that sits a cycle out, or a listing without the card, does not end the hold', async () => {
    const t = await heldBy(architects(LOGGED_OUT), ON_ANOTHER_BOARD);
    const { id, projectId } = t.tasks.s;
    t.fetch = async (url, init) => {
      const answer = await globalThis.fetch(url, init);
      if (!new URL(url).pathname.endsWith(`/task/tasks/${projectId}`)) return answer;
      const list = await answer.json();
      for (const column of list.data.columns) column.tasks = column.tasks.filter((task) => task.id !== id);
      return new Response(JSON.stringify(list));
    };
    await assertNobodyStarts(t, 1);
    t.fetch = globalThis.fetch;
    writeFileSync(join(t.clone(), 'left.txt'), 'x');
    await assertNobodyStarts(t, 1);
    assert.match(t.events(), /watch: waiting — KAN .*uncommitted changes/);
    assert.deepEqual(waitsFor(t), HOLD);
  });

  test('a board that is no longer watched ends the hold', async () => {
    const t = await heldBy(architects(LOGGED_OUT), ON_ANOTHER_BOARD);
    write(t.home, { '.config/temper/watch.json': JSON.stringify({ watch: ['Home/app'] }) });
    await untilSessions(t, 2);
    assert.deepEqual([sessionTickets(t).at(-1), waitsFor(t)], ['APP-1', null]);
  });

  test('the card moved away while its role ends holds nobody', async () => {
    const t = await watched({}, { cards: [story({ key: 'b' })] });
    const { closed, open } = gate(t);
    setWork(t, architects([closed, ...LOGGED_OUT]));
    await untilSessions(t, 1);
    await t.move('s', 'Backlog');
    open();
    await waitFor(() => !memoOf(t.opts).build.isRunning(), 'the role to end');
    await poll(t);
    assert.equal(memoOf(t.opts).claudeHold, null);
    await untilSessions(t, 2);
    assert.deepEqual([sessionTickets(t).at(-1), t.columnNow('s')], ['KAN-2', 'Backlog']);
  });
});

describe('the program claude is missing', () => {
  // The clock moves only while the watcher sleeps without the program.
  async function gone() {
    const t = await watched({});
    const { closed, open } = gate(t);
    setWork(t, architects([closed, ...GOOD_ARCHITECT]));
    const away = `${t.opts.claude}.away`;
    const since = { ms: null };
    const sleep = async (ms) => {
      if (existsSync(away)) {
        since.ms = (since.ms ?? 0) + ms;
        moveClock(t, ms);
        if (since.ms >= since.backAfter) renameSync(away, t.opts.claude);
      }
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    };
    const watcher = watch(t, { sleep, pollMs: () => 30_000 });
    await roleStarted(t, 'architect card');
    const takeAway = (backAfter) => { since.backAfter = backAfter; renameSync(t.opts.claude, away); };
    return { t, watcher, open, since, takeAway };
  }

  test('for 5 minutes, and comes back: the build goes on', async () => {
    const { t, open, since, takeAway } = await gone();
    const seen = [];
    const sampler = setInterval(() => { try { seen.push(waitsFor(t)); } catch { /* it is being written */ } }, 1);
    takeAway(5 * MIN);
    await waitFor(() => since.ms >= 5 * MIN && waitsFor(t) === null, 'claude to be back').finally(() => clearInterval(sampler));
    const missing = seen.find((one) => one?.what === 'claude-missing');
    assert.equal(missing.ticket, null);
    assert.ok(Date.parse(missing.until) - t.opts.now() < 6 * MIN, missing.until);
    open();
    await roleStarted(t, 'tech-lead card');
    assert.deepEqual([t.needsYou('s'), rolesThatRan(t)], [[], ['architect card', 'tech-lead card']]);
    assert.equal(count(t.events(), 'watch: waiting — the program claude is missing'), 1);
  });

  test('for 11 minutes: the watcher stops as today', async () => {
    const { t, watcher, since, takeAway } = await gone();
    const [{ pid }] = t.calls();
    takeAway(11 * MIN);
    await assert.rejects(watcher.ended, { name: 'ClaudeMissing' });
    assert.ok(since.ms >= 10 * MIN && since.ms < 11 * MIN, `${since.ms / MIN} minutes`);
    assert.equal(alive(pid), false);
    assert.equal(t.columnNow('s'), 'Blocked');
    assert.match(t.needsYou('s')[0], /claude not found/);
  });
});
