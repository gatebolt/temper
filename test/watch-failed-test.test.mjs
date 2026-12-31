import assert from 'node:assert/strict';
import { rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { stopBuild } from '../lib/watch/building.ts';
import { memoOf, resolveOptions } from '../lib/watch/options.ts';
import { atEachWrite, nameOfWrite } from './helpers/each-write.mjs';
import { HANG, report } from './helpers/build-rig.mjs';
import { asksUser, FINDS_CAUSE, session } from './helpers/fix-sessions.mjs';
import {
  fails, finishMadeCards, headingsOf, isBlocked, isComment, isDone, isLetGo, isMoveOf, killBeforeTheMove, madeCards, noAnswer,
  passes, poll, polls, pollThrough, pollUntil, projectToTest, QA_SLUG, qaSessions, runsOn, script, testsTitled, untilWaiting,
} from './helpers/qa-card.mjs';
import { kill, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, fake, MIN, sessionTickets } from './helpers/watch-setup.mjs';

const ALL = ['J1', 'J2', 'J3'];
const THREE_TESTS = { qa: { description: testsTitled('A click is counted', 'A link is deleted', 'A link has a name') } };
const attemptOf = ({ description }) => /^Try: (\d of 2)$/m.exec(description)[1];
const ticketsOf = (cards) => cards.map(({ ticket }) => ticket);

afterEach(stopWatchers);

const linkOf = (t, { ticket, title, key = ticket }) =>
  `[${ticket}: ${title}](${fake.url}/dashboard/workspace/ws1/project/${t.kan.project.id}/task/${t.tasks[key].id})`;
const isNumbered = (t, runs) => runsOn(t).length === runs;

// J1 fails in each run, and somebody finishes the card of each run before the next one.
async function failedTimes(t, runs) {
  for (let run = 1; run <= runs; run += 1) {
    await untilWaiting(t, run);
    await finishMadeCards(t);
  }
}

async function askedAfterThirdFailure(t) {
  await failedTimes(t, 2);
  await pollUntil(t, () => isBlocked(t) && isNumbered(t, 3), 'the question');
  return t.needsYou('qa').at(-1);
}

// Kaneo refuses all that is asked about the comments of the QA card once it has that many runs.
const refuseAfterRun = (t, runs) => {
  t.fetch = async (url, init) => (runsOn(t).length >= runs && String(url).endsWith(`/comment/${t.tasks.qa.id}`)
    ? Response.json({ message: 'it is 500' }, { status: 500 })
    : globalThis.fetch(url, init));
};

// Before temper has asked anything or made a card.
async function killAfterRun(t, runs) {
  refuseAfterRun(t, runs);
  await pollThrough(t, () => runsOn(t).length === runs, 'the run on the card');
  await polls(t, 2).catch(() => {});
  await kill(t);
}

describe('a failed test', { concurrency: 1 }, () => {
  test('two of three tests fail: two Bug cards under the Epic, both in Ready, and the QA card waits for them', async () => {
    const t = await projectToTest({ changes: THREE_TESTS });
    script(t, { 'KAN-5 qa card': [fails(t, { failed: ['J1', 'J3'], ids: ALL }), passes(t, { ids: ALL })] });
    const cards = await untilWaiting(t, 1);
    const [first, second] = cards.map((card) => linkOf(t, card));
    const known = { column: 'Ready', labels: ['type:bug'], parentId: t.tasks.epic.id, blocks: [t.tasks.qa.id] };
    assert.deepEqual(cards.map(({ description: _, ...card }) => card), [
      { ticket: 'KAN-7', title: 'Bug: A click is counted fails at step 2', ...known },
      { ticket: 'KAN-8', title: 'Bug: A link has a name fails at step 2', ...known },
    ]);
    assert.match(cards[0].description, /^Found by: \[KAN-5: Test the Epic\]\(\S+\) \(run 1, J1\)\n\nTry: 1 of 2\n[^]*\nScreenshots: `j1-step-2\.png`\n/);
    const [run] = runsOn(t);
    assert.ok(run.includes(`| J1: A click is counted | fail | step 2 | example.com opens | \`clicks: 0\` | ${first} |`), run);
    assert.ok(run.includes(`| \`clicks: 0\` | ${second} |`), run);
    const why = `Moved to Ready\n\nRun 1 failed: ${first} and ${second} are to fix it. All tests run again after them`;
    assert.ok(t.comments('qa').some((text) => text.includes(why)), t.comments('qa').join('\n'));
    const status = t.comment('qa', 'STATUS');
    assert.ok(status.includes(`the e2e tests failed: run 1. **Next:** the tests run again once ${first} and ${second} are Done`), status);
    assert.deepEqual(t.needsYou('qa'), []);
    await t.move('KAN-7', 'Done');
    await polls(t, 3);
    assert.deepEqual([t.columnNow('qa'), qaSessions(t)], ['Ready', 1]);
    await finishMadeCards(t);
    await pollUntil(t, () => isDone(t), 'the second run');
    assert.match(runsOn(t)[1], /## Run 2: passed[^]*\| J1: [^]*\| J2: [^]*\| J3: /);
    assert.equal(madeCards(t).length, 2);
  });

  test('its Bug card starts with the Investigator', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': fails(t), 'KAN-7 investigator card': [HANG] });
    await untilWaiting(t, 1);
    await pollUntil(t, () => sessionTickets(t).includes('KAN-7'), 'the Bug card to start');
    assert.deepEqual([sessionTickets(t), rolesThatRan(t)[1]], [['KAN-5', 'KAN-7'], 'investigator card']);
  });

  test('that fails again, also after a card that the user closed without a fix, is on its second try', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), fails(t)] });
    await failedTimes(t, 1);
    const [first, second] = await untilWaiting(t, 2);
    assert.deepEqual([attemptOf(first), attemptOf(second)], ['1 of 2', '2 of 2']);
    assert.ok(second.description.includes(`- Run 1: failed at step 2, and QA saw: \\\`clicks: 0\\\`. ${linkOf(t, first)} was to fix it.`), second.description);
  });

  test('that fails again after its card was deleted is on its second try, and the QA card did not wait for ever', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), fails(t)] });
    await untilWaiting(t, 1);
    await t.client.request('DELETE', `/task/${t.tasks['KAN-7'].id}`);
    const [second, ...others] = await untilWaiting(t, 2);
    assert.deepEqual([others, attemptOf(second)], [[], '2 of 2']);
    assert.match(second.description, /KAN-7 \(no longer on the board\) was to fix it\./);
  });

  test('of the docs alone is a docs-only Chore', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t, { docs: 'fail — README.md names no command' }) });
    const [{ title, labels, parentId, description }, ...others] = await untilWaiting(t, 1);
    assert.deepEqual([title, labels, parentId, others],
      ['Put the docs right that QA found wrong on KAN-5', ['docs-only', 'type:chore'], t.tasks.epic.id, []]);
    assert.match(description, /```text\nREADME\.md names no command\n```/);
    assert.match(runsOn(t)[0], /\| J1: [^|]+\| pass \|[^]*\| The docs \| fail \| +\| +\| README\.md names no command \| \[KAN-7: /);
  });

  test('of the last QA card gets a card under the Initiative, the Epic stays Done, and its earlier failure does not count', async () => {
    const t = await projectToTest({ changes: { lastQa: { column: 'Ready' } } });
    script(t, {
      'KAN-5 qa card': [fails(t), passes(t)],
      'KAN-6 qa card': fails(t, { failed: ['KAN-5.J1'], slug: 'kan-6-test-the-project' }),
    });
    await failedTimes(t, 1);
    const [, bug, ...others] = await untilWaiting(t, 1, 'lastQa');
    assert.deepEqual([bug.parentId, bug.blocks, others], [t.tasks.init.id, [t.tasks.lastQa.id], []]);
    assert.match(bug.description, /^Found by: \[KAN-6: Test the project\]\(\S+\) \(run 1, KAN-5\.J1\)\n\nTry: 1 of 2\n/);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('epic'), t.columnNow('qa')], ['Done', 'Done']);
  });

  test('has no secret on its card that stands in the test or in what QA saw', async () => {
    const t = await projectToTest({ changes: { qa: { description: testsTitled(`A click of ${BOT_PASSWORD}`) } } });
    script(t, { 'KAN-5 qa card': fails(t, { saw: `the password ${BOT_PASSWORD}` }) });
    const [{ title, description }] = await untilWaiting(t, 1);
    assert.match(title, /^Bug: A click of \*\*\* fails/);
    assert.match(description, /the password \*\*\*/);
    assert.equal(description.includes(BOT_PASSWORD), false, description);
  });
});

describe('what the terminal printed at the failed step', { concurrency: 1 }, () => {
  const PRINTED = `clicks: 0\nfor ${BOT_PASSWORD}`;
  const evidenceOf = ({ description }) => description.split('## Evidence\n\n')[1].split('\n\n## ')[0];
  const hasOutput = (card) => evidenceOf(card).includes('`j1-step-2.txt`:\n\n> ```text\n> clicks: 0\n> for ***\n> ```');

  async function failedWithOutput() {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': fails(t, { printed: PRINTED }) });
    return t;
  }

  test('stands on the Bug card without its secret', async () => {
    const [card] = await untilWaiting(await failedWithOutput(), 1);
    assert.ok(hasOutput(card), card.description);
  });

  test('is only named when it is a picture', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': fails(t) });
    const [card] = await untilWaiting(t, 1);
    assert.match(evidenceOf(card), /\nScreenshots: `j1-step-2\.png`\n\nQA's whole report/);
  });

  for (const [what, change, isShown] of [
    ['stands there after a restart too', () => {}, true],
    ['is only named when its worktree is gone', (_file, folder) => rmSync(folder, { recursive: true }), false],
    ['is only named when its file is gone', (file) => rmSync(file), false],
    ['is only named when it is not UTF-8', (file) => writeFileSync(file, Buffer.from([0x63, 0xe9, 0x0a])), false],
    ['is only named when a link leads out of the folder', (file, folder) => {
      rmSync(file);
      writeFileSync(`${folder}.txt`, 'not of QA');
      symlinkSync(`${folder}.txt`, file);
    }, false],
  ]) {
    test(what, async () => {
      const t = await failedWithOutput();
      await killAfterRun(t, 1);
      const folder = join(t.clone(), '.claude/worktrees', QA_SLUG);
      change(join(folder, `.scratch/${QA_SLUG}/qa/j1-step-2.txt`), folder);
      t.fetch = globalThis.fetch;
      const [card, ...others] = await untilWaiting(t, 1);
      assert.deepEqual([hasOutput(card), others, t.needsYou('qa')], [isShown, [], []], card.description);
      assert.match(evidenceOf(card), /\nScreenshots: `j1-step-2\.txt`\n/);
      assert.equal(card.description.includes('not of QA'), false);
    });
  }
});

describe('a test that fails a third time', { concurrency: 1 }, () => {
  test('Blocks the QA card with both cards, and the answer starts the count again and is on the next card', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), fails(t), fails(t), fails(t)] });
    const needsYou = await askedAfterThirdFailure(t);
    const [first, second, ...others] = madeCards(t);
    assert.deepEqual(others, []);
    const what = `Run 3 failed again, after ${linkOf(t, first)} and ${linkOf(t, second)}:\n\`\`\`text\nJ1: A click is counted: failed at step 2.`;
    assert.ok(needsYou.includes(what), needsYou);
    assert.match(needsYou, /\*\*Built so far:\*\* 4 of 4 tickets of this project are Done\./);
    await t.say('qa', `Answer: Count it in stats, with ${BOT_PASSWORD}`);
    const third = (await untilWaiting(t, 4)).at(-1);
    assert.deepEqual([third.ticket, attemptOf(third), t.needsYou('qa').length], ['KAN-9', '1 of 2', 1]);
    assert.match(third.description, /- Run 3: [^\n]* temper asked the user\.\n- The user said: Count it in stats, with \\\*\\\*\\\*\n/);
  });

  test('is asked about after a restart too, and the answer brings the card on', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), fails(t), fails(t), passes(t)] });
    await failedTimes(t, 2);
    await killAfterRun(t, 3);
    t.fetch = globalThis.fetch;
    await pollUntil(t, () => isBlocked(t), 'the question');
    await polls(t, 2);
    assert.equal(t.needsYou('qa').length, 1);
    await t.say('qa', 'Answer: Count it in stats');
    await pollUntil(t, () => isDone(t), 'run 4');
    assert.deepEqual([headingsOf(t).at(-1), t.needsYou('qa').length], ['Run 4: passed', 1]);
  });

  test('is named when Kaneo moves the card after a restart and its answer is lost', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), fails(t), fails(t)] });
    await failedTimes(t, 2);
    await killBeforeTheMove(t, 'qa', 3);
    let isLost = false;
    t.fetch = async (url, init) => {
      const answer = await globalThis.fetch(url, init);
      if (isLost || !isMoveOf(t, 'qa', url, init)) return answer;
      isLost = true;
      return noAnswer();
    };
    await pollThrough(t, () => isBlocked(t) && t.needsYou('qa').length > 0, 'the question');
    await polls(t, 3);
    assert.deepEqual([isLost, t.needsYou('qa').length], [true, 1]);
    assert.match(t.needsYou('qa')[0], /Run 3 failed again, after [^]*J1: A click is counted: failed at step 2/);
  });

  test('beside one that fails for the first time: that one gets its card, and the user is asked about the other', async () => {
    const ids = ALL.slice(0, 2);
    const t = await projectToTest({ changes: { qa: { description: testsTitled('A click is counted', 'A link is deleted') } } });
    const failsWith = (...failed) => fails(t, { failed, ids });
    script(t, { 'KAN-5 qa card': [failsWith('J1'), failsWith('J1'), failsWith('J1', 'J2')] });
    const needsYou = await askedAfterThirdFailure(t);
    const third = madeCards(t).at(-1);
    assert.deepEqual([third.ticket, attemptOf(third), third.title], ['KAN-9', '1 of 2', 'Bug: A link is deleted fails at step 2']);
    assert.ok(needsYou.includes(`${linkOf(t, third)} is for what else failed in this run.`), needsYou);
    assert.doesNotMatch(needsYou, /J2: /);
    await pollUntil(t, () => sessionTickets(t).includes('KAN-9'), 'the other card to be built meanwhile');
    assert.equal(t.columnNow('qa'), 'Blocked');
  });
});

describe('the second Bug card', { concurrency: 1 }, () => {
  const LOOK_EXAMPLE = ROLE_SPECS['tech-lead'].examples.findIndex(({ facts }) => facts.note?.reason === 'fix-did-not-help');
  const LOOKS = session(report(LOOK_EXAMPLE));
  const NAMES_SECRET = session(report(LOOK_EXAMPLE, ['Double each quote', `Double each quote of ${BOT_PASSWORD}`]));
  const ADVICE = /\n### Why the first fix did not help\n\n[^\n]*lib\/export\/csv\.ts:12[^\n]*\n\n### What to do differently\n\nDouble each quote [^\n]*\n\n## Acceptance criteria\n/;
  const SECOND = 'KAN-8';
  const secondCard = (t) => madeCards(t).find(({ ticket }) => ticket === SECOND);
  const timesAdvised = (t) => secondCard(t).description.split('### Why the first fix did not help').length - 1;
  const rolesOnSecond = (t) => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === SECOND);
  const untilOnSecond = (t, ...roles) =>
    pollThrough(t, () => rolesOnSecond(t).join() === roles.join(), `${roles.join(', ')} on the second card`);
  const isAdvice = (url, init) => init?.method === 'PUT' && String(url).includes('/task/description/')
    && String(init.body).includes('### Why the first fix did not help');

  async function secondCardWith(work) {
    const t = await projectToTest();
    script(t, {
      'KAN-5 qa card': [fails(t), fails(t)],
      [`${SECOND} investigator card`]: [HANG],
      ...Object.fromEntries(Object.entries(work).map(([worker, sessions]) => [`${SECOND} ${worker}`, sessions])),
    });
    await failedTimes(t, 1);
    await untilWaiting(t, 2);
    return t;
  }

  test('gets one look of the Tech lead, and its advice is on the card before the Investigator starts', async () => {
    const t = await secondCardWith({ 'tech-lead card': [NAMES_SECRET, [HANG]], 'investigator card': FINDS_CAUSE });
    const before = [];
    t.fetch = async (url, init) => {
      if (isAdvice(url, init)) before.push(rolesOnSecond(t));
      return globalThis.fetch(url, init);
    };
    await untilOnSecond(t, 'tech-lead card', 'investigator card', 'tech-lead card');
    assert.deepEqual(before, [['tech-lead card']]);
    assert.match(secondCard(t).description, ADVICE);
    assert.match(secondCard(t).description, /Double each quote of \\\*\\\*\\\* in /);
    assert.match(t.comment(SECOND, 'PROGRESS'), /^done:\n- temper: builds it as a bug\n- temper: the first fix did not help\n- tech-lead, /m);
    const prompts = t.prompts().filter((_, i) => sessionTickets(t)[i] === SECOND);
    assert.deepEqual(prompts.map((prompt) => prompt.includes('This card is the second try at a bug.')), [true, false, false]);
  });

  test('has the advice once when Kaneo took it, its answer was lost and temper was killed there', async () => {
    const t = await secondCardWith({ 'tech-lead card': [LOOKS] });
    let isLost = false;
    t.fetch = async (url, init) => {
      const answer = await globalThis.fetch(url, init);
      if (!isAdvice(url, init)) return answer;
      isLost = true;
      return noAnswer();
    };
    await pollThrough(t, () => isLost, 'the advice');
    await kill(t);
    t.fetch = globalThis.fetch;
    await pollUntil(t, () => isBlocked(t, SECOND), 'the card to be cut off');
    await t.move(SECOND, 'Ready');
    await untilOnSecond(t, 'tech-lead card', 'investigator card');
    assert.equal(timesAdvised(t), 1);
    assert.match(secondCard(t).description, ADVICE);
  });

  test('is Blocked when the look asks, the QA card waits in Ready, and the answer brings no second look', async () => {
    const t = await secondCardWith({ 'tech-lead card': [session(asksUser('tech-lead', 'What is right?')), LOOKS] });
    await pollUntil(t, () => isBlocked(t, SECOND), 'the question of the look');
    assert.deepEqual([t.columnNow('qa'), timesAdvised(t)], ['Ready', 0]);
    assert.match(t.needsYou(SECOND)[0], /The Tech lead asks you:\n```text\nWhat is right\?/);
    await t.say(SECOND, 'Answer: Each click counts');
    await untilOnSecond(t, 'tech-lead card', 'tech-lead card', 'investigator card');
    assert.deepEqual([t.columnNow('qa'), timesAdvised(t)], ['Ready', 1]);
  });
});

describe('what counts as a try', { concurrency: 1 }, () => {
  test('not a run whose end was given up, with no card made', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), fails(t)] });
    await killAfterRun(t, 1);
    await polls(t, 5);
    writeFileSync(t.clockFile, String(15 * MIN));
    await polls(t, 2);
    t.fetch = globalThis.fetch;
    await pollUntil(t, () => isBlocked(t), 'the card to be cut off');
    assert.deepEqual(madeCards(t), []);
    await t.move('qa', 'Ready');
    const [card, ...others] = await untilWaiting(t, 2);
    assert.deepEqual([others, attemptOf(card)], [[], '1 of 2']);
  });

  test("a run before QA's own question, whose answer does not start the count again", async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': [fails(t), session(asksUser('qa', 'Which browser?')), fails(t)] });
    await failedTimes(t, 1);
    await pollUntil(t, () => isBlocked(t), "QA's question");
    await t.say('qa', 'Answer: Firefox');
    const cards = await untilWaiting(t, 2);
    assert.deepEqual(cards.map(attemptOf), ['1 of 2', '2 of 2']);
  });
});

test('the user moves the QA card to Backlog while its cards are made: it stays there', async () => {
  const t = await projectToTest();
  script(t, { 'KAN-5 qa card': fails(t) });
  let isMoved = false;
  t.fetch = async (url, init) => {
    if (!isMoved && isComment(init, 'Bug: A click is counted')) {
      isMoved = true;
      await t.move('qa', 'Backlog');
    }
    return globalThis.fetch(url, init);
  };
  await pollUntil(t, () => isMoved && isLetGo(t), 'the end of the run');
  await polls(t, 2);
  assert.deepEqual([t.columnNow('qa'), ticketsOf(madeCards(t)), t.needsYou('qa')], ['Backlog', ['KAN-7'], []]);
});

describe('the user moves the QA card to Done while its card is made', { concurrency: 1 }, () => {
  const isLinkToQaCard = (url, init) => init?.method === 'POST' && String(url).endsWith('/task-relation')
    && JSON.parse(init.body).relationType === 'blocks';

  const moveToDoneAtLink = (t) => {
    let isMoved = false;
    t.fetch = async (url, init) => {
      if (!isMoved && isLinkToQaCard(url, init)) {
        isMoved = true;
        await t.move('qa', 'Done');
      }
      return globalThis.fetch(url, init);
    };
    return () => isMoved;
  };

  async function assertStaysDone(t) {
    await polls(t, 3);
    assert.deepEqual([t.columnNow('qa'), headingsOf(t), qaSessions(t)], ['Done', ['Run 1: failed'], 1]);
    assert.doesNotMatch(t.comments('qa').join('\n'), /Moved to Ready/);
    const [{ blocks }, ...others] = madeCards(t);
    assert.deepEqual([blocks, others], [[t.tasks.qa.id], []]);
  }

  test('it stays there', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': fails(t) });
    const isMoved = moveToDoneAtLink(t);
    await pollUntil(t, () => isMoved() && isLetGo(t), 'the end of the run');
    await assertStaysDone(t);
  });

  test('after temper was killed with the card half made: it stays there', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': fails(t) });
    let isRefused = false;
    t.fetch = async (url, init) => {
      if (!isLinkToQaCard(url, init)) return globalThis.fetch(url, init);
      isRefused = true;
      return noAnswer();
    };
    await pollThrough(t, () => isRefused, 'the link');
    await kill(t);
    const isMoved = moveToDoneAtLink(t);
    await pollUntil(t, isMoved, 'the link after the restart');
    await assertStaysDone(t);
  });
});

describe('two tests fail, and something goes wrong at each write after the comment of the run', { concurrency: 1 }, () => {
  const WAYS = [
    ['Kaneo does nothing', noAnswer],
    ['Kaneo does it, and the answer is lost', async (...request) => {
      await globalThis.fetch(...request);
      return noAnswer();
    }],
  ];

  // The two cards get the same label and the same kind of links, and each of them is a write of its own.
  const nameWithBody = (url, init) =>
    `${nameOfWrite(url, init)} ${String(url).includes('/comment/') ? '' : init.body}`;

  async function failAtEachWrite(instead, afterFailure = () => {}) {
    const ids = ALL.slice(0, 2);
    const t = await projectToTest({ changes: { qa: { description: testsTitled('A click is counted', 'A link is deleted') } } });
    script(t, { 'KAN-5 qa card': fails(t, { failed: ids }) });
    let hasFailed = false;
    let seen = new Set();
    t.fetch = async (url, init) => {
      const answer = await globalThis.fetch(url, init);
      if (isComment(init, '## Run 1')) {
        seen = atEachWrite(t, (...request) => {
          hasFailed = true;
          return instead(...request);
        }, nameWithBody);
      }
      return answer;
    };
    for (let i = 0; i < 100 && !(t.columnNow('qa') === 'Ready' && runsOn(t).length > 0 && madeCards(t).length > 0); i += 1) {
      await poll(t).catch(() => {});
      if (hasFailed) await afterFailure(t);
      hasFailed = false;
    }
    assert.ok(seen.size >= 12, [...seen].join('\n'));
    return t;
  }

  function assertTwoCards(t) {
    const cards = madeCards(t);
    const known = ({ ticket, column, parentId, blocks }) => ({ ticket, column, parentId, blocks });
    const wanted = { column: 'Ready', parentId: t.tasks.epic.id, blocks: [t.tasks.qa.id] };
    assert.deepEqual(cards.map(known), [{ ticket: 'KAN-7', ...wanted }, { ticket: 'KAN-8', ...wanted }]);
    assert.deepEqual([headingsOf(t), t.columnNow('qa'), t.needsYou('qa')], [['Run 1: failed'], 'Ready', []]);
    assert.match(runsOn(t)[0], /\| J1: [^\n]*\| \[KAN-7: [^\n]*\n\| J2: [^\n]*\| \[KAN-8: /);
  }

  for (const [how, instead] of WAYS) {
    test(`${how}: two cards and one comment`, async () => {
      assertTwoCards(await failAtEachWrite(instead));
    });

    test(`${how}, and temper is killed there: two cards and one comment`, async () => {
      assertTwoCards(await failAtEachWrite(instead, kill));
    });
  }
});

test('temper stops right after the question about a Bug card: NEEDS YOU links to the card with the test', async () => {
  const t = await projectToTest();
  script(t, { 'KAN-5 qa card': [fails(t)], 'KAN-7 investigator card': session(asksUser('investigator')) });
  await untilWaiting(t, 1);
  await pollUntil(t, () => /asks you/.test(t.comment('KAN-7', 'PROGRESS')), 'the question');
  assert.equal(t.columnNow('KAN-7'), 'In Progress');
  const memo = memoOf(t.opts);
  await stopBuild(resolveOptions(t.opts, memo), memo, null);
  assert.equal(t.columnNow('KAN-7'), 'Blocked');
  const link = linkOf(t, { ticket: 'KAN-5', title: 'Test the Epic', key: 'qa' });
  const needsYou = t.needsYou('KAN-7').at(-1);
  assert.ok(needsYou.includes(`If the test is wrong, put it right on ${link}`), needsYou);
});
