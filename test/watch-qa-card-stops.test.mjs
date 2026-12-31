import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { readStopSteps } from '../lib/watch/stop-steps.ts';
import { HANG, writeFile } from './helpers/build-rig.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { goToNewComputer } from './helpers/new-computer.mjs';
import {
  commitOfProject, fails, finishMadeCards, headingsOf, isBlocked, isComment, isDone, killBeforeTheMove, leftInClone, noAnswer, noted, NOTHING_LEFT, passes, poll, polls,
  pollThrough, pollUntil, projectToTest, pushProduct, qaSessions, runsOn, script, taskOf, testedCommit, untilQaWorks, untilWaiting,
} from './helpers/qa-card.mjs';
import { watchUntilStopped } from './helpers/stopped-watcher.mjs';
import { kill, stopWatchers, watch } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { sessionTickets, testsNaming } from './helpers/watch-setup.mjs';

const ASKS = session(asksUser('qa', 'Which browser?'));
const HAS_ANSWER = { sh: 'grep -q Firefox .scratch/kan-5-*/notes/*' };
const LEAVES_FILE = writeFile('links.db', 'made by the product');

afterEach(stopWatchers);


// Kaneo takes the first request that `isIt`, and its answer is lost.
function loseAnswerTo(t, isIt) {
  let isLost = false;
  t.fetch = async (url, init) => {
    const answer = await globalThis.fetch(url, init);
    if (isLost || !isIt(url, init)) return answer;
    isLost = true;
    return noAnswer();
  };
  return () => isLost;
}

async function runKilledBeforeTheMove(qa) {
  const t = await projectToTest();
  script(t, { 'KAN-5 qa card': [qa(t), HANG] });
  await killBeforeTheMove(t);
  return t;
}

describe('temper is killed', { concurrency: 1 }, () => {
  test('while QA runs: the card says so, Ready tests from the start, and one run is on the card', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [[HANG], passes(t)] });
    await untilQaWorks(t);
    await kill(t);
    await pollUntil(t, () => isBlocked(t), 'NEEDS YOU');
    assert.match(t.needsYou('qa')[0], /\*\*What happened:\*\* temper stopped while QA was at work\./);
    assert.match(t.needsYou('qa')[0], /\*\*Built so far:\*\* 2 of 2 tickets of this project are Done\./);
    await t.move('qa', 'Ready');
    await pollUntil(t, () => isDone(t), 'the run');
    assert.deepEqual([headingsOf(t), qaSessions(t), t.needsYou('qa').length], [['Run 1: passed'], 2, 1]);
  });

  test('after the comment of a passed run and before the move: Done with no second QA', async () => {
    const t = await runKilledBeforeTheMove(passes);
    await pollUntil(t, () => t.columnNow('qa') === 'Done', 'the move');
    assert.deepEqual([headingsOf(t), qaSessions(t), t.needsYou('qa')], [['Run 1: passed'], 1, []]);
    assert.match(t.comment('qa', 'STATUS'), /the e2e tests passed: run 1/);
    assert.deepEqual([leftInClone(t), t.assignee('qa')], [NOTHING_LEFT, 'u_owner']);
  });

  test('after the comment of a failed run and before the move: Ready behind a Bug card, and all tests run again after it', async () => {
    const t = await runKilledBeforeTheMove(fails);
    script(t, { 'KAN-5 qa card': [HANG, passes(t)].map((actions) => [actions].flat()) });
    const cards = await untilWaiting(t, 1);
    assert.deepEqual([headingsOf(t), qaSessions(t), t.needsYou('qa'), cards.length], [['Run 1: failed'], 1, [], 1]);
    assert.match(cards[0].description, /\n### J1: A click is counted\n/);
    assert.match(t.comment('qa', 'STATUS'), /the e2e tests failed: run 1/);
    assert.deepEqual([leftInClone(t).branches, t.assignee('qa')], ['', 'u_owner']);
    await finishMadeCards(t);
    await pollUntil(t, () => isDone(t), 'the second run');
    assert.deepEqual([headingsOf(t), qaSessions(t)], [['Run 1: failed', 'Run 2: passed'], 2]);
  });

  test('right after the claim of a card that passed before: QA tests again', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [passes(t), passes(t)] });
    await pollUntil(t, () => isDone(t), 'the first run');
    await t.move('qa', 'Ready');
    t.fetch = (url, init) => (isComment(init, 'Claimed: QA runs its tests') ? noAnswer() : globalThis.fetch(url, init));
    await pollThrough(t, () => t.columnNow('qa') === 'In Progress', 'the claim');
    await kill(t);
    t.fetch = globalThis.fetch;
    await pollUntil(t, () => isDone(t), 'the second run');
    assert.deepEqual([headingsOf(t), qaSessions(t)], [['Run 1: passed', 'Run 2: passed'], 2]);
  });
});

describe('Kaneo loses an answer', { concurrency: 1 }, () => {
  test('about the comment of a run: there is one', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t) });
    const isLost = loseAnswerTo(t, (_, init) => isComment(init, '## Run 1'));
    await pollThrough(t, () => isDone(t), 'the run');
    assert.deepEqual([isLost(), headingsOf(t), qaSessions(t)], [true, ['Run 1: passed'], 1]);
  });

  test('about the first of two comments of a run: each is there once', async () => {
    const ids = Array.from({ length: 30 }, (_, index) => `J${index + 1}`);
    const [heading, ...test] = testsNaming(['KAN-3', 'KAN-4']).split('### J1: ');
    const description = [heading.trim(), ...ids.map((id) => `### ${id}: ${'a long title '.repeat(20)}${test.join('')}`)].join('\n\n');
    const t = await projectToTest({ changes: { qa: { description } } });
    script(t, { 'KAN-5 qa card': passes(t, { ids }) });
    const isLost = loseAnswerTo(t, (_, init) => isComment(init, '(part 1 of 2)'));
    await pollThrough(t, () => isDone(t), 'the run');
    assert.deepEqual([isLost(), headingsOf(t)], [true, ['Run 1: passed (part 1 of 2)', 'Run 1: passed (part 2 of 2)']]);
  });

  test('about the move to Done: the card stays there, and nothing says that temper stopped', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t) });
    let isLost = false;
    t.fetch = (url, init) => {
      if (isLost || !isComment(init, 'Moved to Done')) return globalThis.fetch(url, init);
      isLost = true;
      return noAnswer();
    };
    await pollThrough(t, () => isLost, 'the move');
    await polls(t, 3);
    assert.deepEqual([isDone(t), headingsOf(t), t.needsYou('qa')], [true, ['Run 1: passed'], []]);
    assert.match(t.comment('qa', 'STATUS'), /the e2e tests passed: run 1/);
    assert.doesNotMatch(t.comment('qa', 'STATUS'), /stopped/);
    assert.deepEqual(leftInClone(t), NOTHING_LEFT);
  });
});

describe("QA's question", { concurrency: 1 }, () => {
  const isAsked = (t) => isBlocked(t) && t.needsYou('qa').length === 1;

  test('Blocks the card, other Epics go on, and the answer brings it on with the product and the tests of now', async () => {
    const t = await projectToTest({
      changes: { lastQa: { column: 'Backlog', blockedBy: ['epic', 'epic2'] } },
      extra: [
        { key: 'epic2', type: 'epic', parent: 'init' },
        { key: 'c', type: 'story', parent: 'epic2', title: 'Count', description: '## Acceptance criteria\n\n- [ ] C1: it counts\n' },
      ],
    });
    script(t, { 'KAN-5 qa card': [ASKS, passes(t, { before: [HAS_ANSWER] })] });
    await pollUntil(t, () => isBlocked(t, 'c'), 'the ticket of the other Epic');
    assert.deepEqual([isAsked(t), sessionTickets(t)], [true, ['KAN-5', 'KAN-8']]);
    assert.match(t.needsYou('qa')[0], /QA asks you:\n```text\nWhich browser\?/);
    pushProduct(t, 2);
    taskOf(t, 'qa').description = testsNaming(['KAN-3', 'KAN-4']).replace('in a browser', 'in Firefox');
    await t.say('qa', 'Answer: Firefox');
    await pollUntil(t, () => isDone(t), 'the run');
    assert.match(noted(t)[0], /^clicks: 2\n[^]*Open the short link in Firefox/);
    const [run, ...others] = runsOn(t);
    assert.deepEqual([others, testedCommit(run), t.needsYou('qa').length], [[], commitOfProject(t), 1]);
    assert.doesNotMatch(run, /Changed on the card/);
  });

  test('is answered while the product has left a file: the run goes on without it', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [session(LEAVES_FILE, asksUser('qa', 'Which browser?')), passes(t, { before: [
      { sh: 'test ! -e links.db' }, LEAVES_FILE,
    ] })] });
    await pollUntil(t, () => isAsked(t), 'the question');
    assert.doesNotMatch(t.needsYou('qa')[0], /links\.db|not committed|clean worktree/);
    await t.say('qa', 'Answer: Firefox');
    await pollUntil(t, () => isDone(t), 'the run');
    assert.deepEqual([headingsOf(t), t.needsYou('qa').length], [['Run 1: passed'], 1]);
  });

  test('is answered on a new computer: the run starts again', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [ASKS, passes(t)] });
    await pollUntil(t, () => isAsked(t), 'the question');
    await goToNewComputer(t);
    await t.say('qa', 'Answer: Firefox');
    await pollUntil(t, () => t.needsYou('qa').length === 2, 'the second NEEDS YOU');
    await t.move('qa', 'Ready');
    await pollUntil(t, () => isDone(t), 'the run');
    assert.deepEqual([headingsOf(t), qaSessions(t)], [['Run 1: passed'], 2]);
  });
});

test('temper stop while QA runs says how much of the project is Done', async () => {
  const t = await projectToTest();
  script(t, { 'KAN-5 qa card': [HANG] });
  const watcher = watch(t);
  await waitFor(() => qaSessions(t) === 1, 'QA to start');
  await watcher.stop();
  assert.equal(t.columnNow('qa'), 'Blocked');
  assert.match(t.needsYou('qa')[0], /\*\*Built so far:\*\* 2 of 2 tickets of this project are Done\./);
  await poll({ ...t, opts: { ...t.opts } });
  assert.equal(t.needsYou('qa').length, 1);
});

test('temper stop, and Kaneo lists no cards then: no move to Blocked was tried', async () => {
  const t = await projectToTest();
  script(t, { 'KAN-5 qa card': [HANG] });
  const { net, stop } = watchUntilStopped(t);
  await waitFor(() => qaSessions(t) === 1, 'QA to start');
  await stop(() => { net.answer = (url) => (String(url).includes('/task/tasks/') ? noAnswer() : undefined); });
  const left = readStopSteps(t.home).filter(({ kind }) => kind === 'card-left').map(({ how }) => how);
  assert.deepEqual(left, [{ kind: 'not-told', isBegun: true, isMoveTried: false, lastSeenIn: null }]);
  assert.equal(t.columnNow('qa'), 'In Progress');
});
