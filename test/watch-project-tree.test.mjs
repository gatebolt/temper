import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { MOVE_MARKER } from '../lib/board.ts';
import { ANSWER_CANNOT_HELP } from '../lib/watch/answers.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import {
  BOT_PASSWORD, count, fake, git, lastQaCard, leaveOut, MIN, project, setup as setUpBoards, testsNaming,
} from './helpers/watch-setup.mjs';

const RIGHT = testsNaming(['KAN-3', 'KAN-4']);
const NO_CARDS_LINE = RIGHT.replace(/^Cards: .*\n/m, '');
const DONE = { column: 'Done' };

// A test can put its own `t.fetch` between the watcher and Kaneo at any time.
async function setup(options) {
  const t = await setUpBoards(options);
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  return t;
}
const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await runCycle(t.opts); };
const taskOf = (t, key) => fake.state.tasks.find(({ id }) => id === t.tasks[key].id);
const describeAs = (t, key, description) => { taskOf(t, key).description = description; };
const setClock = (t, ms) => writeFileSync(t.clockFile, String(ms));
const restart = (t) => { t.opts = { ...t.opts }; };
const questionsOn = (t, key) => t.needsYou(key).length;
// The tickets have nothing to build in them, so temper Blocks each one that it takes up.
const isTakenUp = (t, key) => t.columnNow(key) === 'Blocked' && questionsOn(t, key) === 1;

// `changes` are by key, and null leaves the card out.
const projectWith = (changes, extra = []) =>
  project(extra).filter(({ key }) => changes[key] !== null).map((card) => ({ ...card, ...changes[card.key] }));
const withoutQaCard = () => projectWith({ qa: null, lastQa: { tests: ['a', 'b'] } });

// The user links the new card and writes its tests.
function addQaCard(t, { column = 'Ready', linked = ['a', 'b'] } = {}) {
  const { id: projectId } = t.kan.project;
  const qa = fake.state.addTask({ projectId, title: 'Test it', column, labels: ['type:qa'], description: RIGHT });
  fake.state.addRelation(t.tasks.epic.id, qa.id, 'subtask');
  for (const key of linked) fake.state.addRelation(t.tasks[key].id, qa.id, 'blocks');
  return { ...qa, projectId };
}

async function askedOnQaCard(description = '') {
  const t = await setup({ cards: projectWith({ qa: { description } }) });
  await polls(t, 1);
  setClock(t, MIN);
  await polls(t, 1);
  assert.deepEqual([t.columnNow('qa'), questionsOn(t, 'qa')], ['Blocked', 1]);
  return t;
}

describe('a project without a QA card in its Epic', () => {
  test('nothing starts, and the user is asked once, after a minute', async () => {
    const t = await setup({ cards: withoutQaCard() });
    await polls(t, 1);
    setClock(t, MIN / 2);
    await polls(t, 1);
    assert.deepEqual([t.columnNow('init'), questionsOn(t, 'init')], ['In Progress', 0]);
    setClock(t, MIN);
    await polls(t, 4);
    assert.deepEqual([t.columnNow('init'), questionsOn(t, 'init'), t.columnNow('a')], ['Blocked', 1, 'Ready']);
    assert.match(t.needsYou('init')[0], /The Epic \[KAN-2: epic\]\(http\S+\) has more than one ticket and no QA card/);
    assert.deepEqual(t.status().waitsForUser, [{ ticket: 'KAN-1', needs: 'none' }]);
  });

  test('temper goes on by itself once the user has made one', async () => {
    const t = await setup({ cards: withoutQaCard() });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 1);
    addQaCard(t);
    await polls(t, 1);
    assert.deepEqual([t.columnNow('init'), isTakenUp(t, 'a')], ['In Progress', true]);
    const freed = `${MOVE_MARKER} Moved to In Progress\n\nNothing holds this project up any more: temper goes on with it`;
    assert.equal(t.comments('init').at(-1), freed);
  });

  test('one that the user makes in Backlog without its links is asked about too', async () => {
    const t = await setup({ cards: withoutQaCard() });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 1);
    t.tasks.qa = addQaCard(t, { column: 'Backlog', linked: [] });
    await polls(t, 1);
    assert.equal(t.columnNow('init'), 'In Progress');
    setClock(t, 2 * MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('qa'), questionsOn(t, 'qa'), t.columnNow('a')], ['Blocked', 1, 'Ready']);
    assert.match(t.needsYou('qa')[0], /This QA card doesn't wait for all the cards that it tests/);
    assert.deepEqual(t.status().waitsForUser, [{ ticket: 'KAN-6', needs: 'none' }]);
  });

  test('an answer does not help, and temper says so', async () => {
    const t = await setup({ cards: withoutQaCard() });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 1);
    await t.say('init', 'Answer: just build it');
    await polls(t, 2);
    assert.equal(t.comments('init').filter((text) => text.includes(ANSWER_CANNOT_HELP)).length, 1);
  });
});

describe('a mistake on a QA card', () => {
  test('the card goes back to where it was once it is right, also after a restart, and nothing is asked twice', async () => {
    const t = await askedOnQaCard();
    restart(t);
    await polls(t, 1);
    setClock(t, 2 * MIN);
    await polls(t, 2);
    assert.equal(questionsOn(t, 'qa'), 1);
    describeAs(t, 'qa', RIGHT);
    await polls(t, 1);
    assert.deepEqual([t.columnNow('qa'), isTakenUp(t, 'a')], ['Ready', true]);
  });

  test('the first line is put right and another is wrong: temper asks about that one', async () => {
    const t = await askedOnQaCard(NO_CARDS_LINE.replace('| 2 ', '| 5 '));
    assert.match(t.needsYou('qa')[0], /J1 has no "Cards:/);
    describeAs(t, 'qa', RIGHT.replace('| 2 ', '| 5 '));
    await polls(t, 1);
    assert.equal(questionsOn(t, 'qa'), 1, 'the user can still be writing');
    setClock(t, 2 * MIN);
    await polls(t, 3);
    assert.equal(questionsOn(t, 'qa'), 2);
    assert.match(t.needsYou('qa')[1], /expected step 2, got "\| 5 /);
  });

  test('a secret in a line that is wrong is not shown, and a restart still finds the question', async () => {
    const t = await askedOnQaCard(`${RIGHT}\n\nLog in with ${BOT_PASSWORD}`);
    assert.match(t.needsYou('qa')[0], /not part of a test: "Log in with \*\*\*"/);
    restart(t);
    await polls(t, 1);
    setClock(t, 2 * MIN);
    await polls(t, 2);
    assert.equal(questionsOn(t, 'qa'), 1);
  });

  test('other cards are not linked than those that temper asked about: it asks again, and names them', async () => {
    const t = await setup({ cards: projectWith({ qa: { blockedBy: [] } }) });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 1);
    fake.state.addRelation(t.tasks.a.id, t.tasks.qa.id, 'blocks');
    await polls(t, 1);
    setClock(t, 2 * MIN);
    await polls(t, 2);
    const linksIn = t.needsYou('qa').map((text) => /as blockers: (.*)/.exec(text)[1].match(/KAN-\d+/g));
    assert.deepEqual(linksIn, [['KAN-3', 'KAN-4'], ['KAN-4']]);
  });

  test('one that is put right and is wrong again later: the user has a minute again', async () => {
    const t = await setup({ cards: projectWith({ a: { column: 'Backlog' }, b: { column: 'Backlog' }, qa: { description: '' } }) });
    await polls(t, 1);
    describeAs(t, 'qa', RIGHT);
    await polls(t, 1);
    describeAs(t, 'qa', '');
    setClock(t, MIN);
    await polls(t, 2);
    assert.equal(questionsOn(t, 'qa'), 0);
    setClock(t, 2 * MIN);
    await polls(t, 1);
    assert.equal(questionsOn(t, 'qa'), 1);
  });

  test('the question on it leaves what the other Blocked cards need as it was', async () => {
    const t = await setup({ cards: projectWith({ qa: { description: '' } }, [{ key: 'alone', type: 'story' }]) });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 1);
    assert.deepEqual(t.status().waitsForUser, [{ ticket: 'KAN-5', needs: 'none' }, { ticket: 'KAN-7', needs: 'none' }]);
  });

  test('one that the user moves out of Blocked and back in stays there once it is right', async () => {
    const t = await askedOnQaCard();
    await t.move('qa', 'Ready');
    await t.move('qa', 'Blocked');
    describeAs(t, 'qa', RIGHT);
    await polls(t, 2);
    assert.equal(t.columnNow('qa'), 'Blocked');
  });

  test('one that the user moves out of Blocked as it is: temper asks again after a minute', async () => {
    const t = await askedOnQaCard();
    await t.move('qa', 'Ready');
    await polls(t, 2);
    assert.deepEqual([t.columnNow('qa'), questionsOn(t, 'qa')], ['Ready', 1]);
    setClock(t, 2 * MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('qa'), questionsOn(t, 'qa')], ['Blocked', 2]);
  });

  for (const [what, changes] of [
    ['that the user Blocked', { qa: { column: 'Blocked', description: '' } }],
    ['in a project that is Paused', { qa: { description: '' }, init: { labels: ['Paused'] } }],
  ]) {
    test(`nobody is asked about a card ${what}`, async () => {
      const t = await setup({ cards: projectWith(changes) });
      const before = changes.qa.column ?? 'Ready';
      await polls(t, 1);
      setClock(t, MIN);
      await polls(t, 2);
      assert.deepEqual([t.columnNow('qa'), questionsOn(t, 'qa')], [before, 0]);
    });
  }

  test('one in Backlog that holds up tickets in Ready is asked about, and goes back to Backlog once it is right', async () => {
    const t = await setup({ cards: projectWith({ qa: { column: 'Backlog', description: '' } }) });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('qa'), questionsOn(t, 'qa'), t.columnNow('a')], ['Blocked', 1, 'Ready']);
    describeAs(t, 'qa', RIGHT);
    await polls(t, 1);
    assert.deepEqual([t.columnNow('qa'), isTakenUp(t, 'a')], ['Backlog', true]);
  });
});

describe('a mistake on an Epic in Backlog', () => {
  const epic = { key: 'epic', type: 'epic', column: 'Backlog' };

  test('without an Initiative, with a ticket in Ready: the user is asked, and the ticket is not started', async () => {
    const t = await setup({ cards: [epic, { key: 's', type: 'story', parent: 'epic' }] });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('epic'), questionsOn(t, 'epic'), t.columnNow('s')], ['Blocked', 1, 'Ready']);
    assert.match(t.needsYou('epic')[0], /1\. Put this Epic under an Initiative\n/);
    assert.deepEqual(t.status().waitsForUser, [{ ticket: 'KAN-1', needs: 'none' }]);
  });

  test('an empty one holds nothing in Ready: nobody is asked, and the log says once what is wrong', async () => {
    const t = await setup({ cards: projectWith({ lastQa: { blockedBy: ['epic', 'epic2'] } },
      [{ ...epic, key: 'epic2', parent: 'init' }]) });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('epic2'), t.comments('epic2')], ['Backlog', []]);
    const note = 'KAN-7 watch: note — temper asks nothing on this card while it is in Backlog: This Epic has no cards';
    assert.equal(count(t.events(), note), 1, t.events());
  });
});

describe('Kaneo fails while temper asks', () => {
  async function aboutToAsk() {
    const t = await setup({ cards: projectWith({ qa: { description: '' } }) });
    await polls(t, 1);
    setClock(t, MIN);
    return t;
  }

  test('it moves the card and refuses the comment: the question comes at the next poll, once', async () => {
    const t = await aboutToAsk();
    let refusals = 0;
    t.fetch = async (url, init) => {
      if (refusals > 0 || !String(init?.body).includes('NEEDS YOU')) return globalThis.fetch(url, init);
      refusals += 1;
      return new Response('{"message":"not now"}', { status: 503 });
    };
    await polls(t, 1);
    assert.deepEqual([refusals, t.columnNow('qa'), questionsOn(t, 'qa')], [1, 'Blocked', 0]);
    await polls(t, 3);
    assert.equal(questionsOn(t, 'qa'), 1);
  });

  test('it posts the comment and the reply is lost: there is one question', async () => {
    const t = await aboutToAsk();
    fake.state.loseCommentAnswerTo = 'POST';
    await runCycle(t.opts).catch(() => {});
    assert.deepEqual([fake.state.loseCommentAnswerTo, t.columnNow('qa'), questionsOn(t, 'qa')], [null, 'Blocked', 1]);
    await polls(t, 3);
    assert.equal(questionsOn(t, 'qa'), 1);
    describeAs(t, 'qa', RIGHT);
    await polls(t, 1);
    assert.equal(t.columnNow('qa'), 'Ready');
  });
});

describe('a list that lacks a card', () => {
  test('in one poll: nobody is asked about it', async () => {
    const t = await setup({ cards: projectWith({ a: { column: 'Backlog' }, b: { column: 'Backlog' } }) });
    leaveOut(t, 'qa');
    await polls(t, 2);
    setClock(t, MIN);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), questionsOn(t, 'init')], ['In Progress', 0]);
  });

  test('in two polls a minute apart: the board is listed once more before the question', async () => {
    const t = await setup({ cards: project() });
    leaveOut(t, 'lastQa');
    await polls(t, 1);
    setClock(t, MIN);
    leaveOut(t, 'lastQa');
    await polls(t, 1);
    assert.deepEqual([t.columnNow('init'), questionsOn(t, 'init')], ['In Progress', 0]);
  });

  test('that temper Blocked: it is freed later all the same', async () => {
    const t = await askedOnQaCard();
    describeAs(t, 'qa', RIGHT);
    leaveOut(t, 'qa');
    await polls(t, 1);
    assert.equal(t.columnNow('qa'), 'Blocked');
    await polls(t, 1);
    assert.equal(t.columnNow('qa'), 'Ready');
  });

  test('with the mistake: the project is not freed', async () => {
    const t = await setup({ cards: withoutQaCard() });
    await polls(t, 1);
    setClock(t, MIN);
    await polls(t, 1);
    leaveOut(t, 'epic');
    await polls(t, 1);
    assert.deepEqual([t.columnNow('init'), questionsOn(t, 'init')], ['Blocked', 1]);
  });

  test('that is not Done: its Epic does not go to Done', async () => {
    const t = await setup({ cards: projectWith({ epic: { column: 'In Progress' }, a: DONE, b: { column: 'Backlog' }, qa: DONE }) });
    leaveOut(t, 'b');
    await polls(t, 1);
    assert.equal(t.columnNow('epic'), 'In Progress');
  });

  for (const [how, times] of [['once', 1], ['each time that it is asked', Infinity]]) {
    test(`a Paused Initiative that it lacks ${how}: its ticket is not started`, async () => {
      const t = await setup({ cards: [
        { key: 'init', type: 'initiative', column: 'In Progress', labels: ['Paused'] },
        { key: 's', type: 'story', parent: 'init' }, lastQaCard(['s']),
      ] });
      leaveOut(t, 'init', times);
      assert.equal(await runCycle(t.opts), 'idle');
      assert.equal(t.columnNow('s'), 'Ready');
    });
  }

  test('an Epic that waits for another card: its ticket is not started', async () => {
    const t = await setup({ cards: projectWith({ epic: { blockedBy: ['first'] } },
      [{ key: 'first', type: 'story', column: 'Backlog' }]) });
    leaveOut(t, 'epic');
    await polls(t, 1);
    assert.deepEqual([t.columnNow('a'), t.columnNow('b')], ['Ready', 'Ready']);
  });

  test('a blocker: the card that waits for it is not started', async () => {
    const t = await setup({ cards: [{ key: 'first', type: 'story', column: 'Backlog' },
      { key: 's', type: 'story', blockedBy: ['first'] }] });
    leaveOut(t, 'first');
    await polls(t, 1);
    assert.equal(t.columnNow('s'), 'Ready');
  });
});

describe('a blocker that is archived', () => {
  const askedAbout = (t, key) =>
    fake.requests.filter(({ method, path }) => method === 'GET' && path === `/api/task/${t.tasks[key].id}`).length;

  test('holds nothing up, and Kaneo is asked about it once', async () => {
    const t = await setup({ cards: [{ key: 'gone', type: 'story' }, { key: 'other', type: 'story', column: 'Backlog' },
      { key: 's', type: 'story', blockedBy: ['gone', 'other'] }] });
    taskOf(t, 'gone').status = 'archived';
    await polls(t, 3);
    assert.deepEqual([askedAbout(t, 'gone'), t.columnNow('s')], [1, 'Ready']);
    await t.move('other', 'Done');
    await polls(t, 1);
    assert.equal(isTakenUp(t, 's'), true);
  });

  test('of an Epic in Backlog does not hold up the tickets in it', async () => {
    const t = await setup({ cards: projectWith({ epic: { column: 'Backlog', blockedBy: ['gone'] } }, [{ key: 'gone', type: 'story' }]) });
    taskOf(t, 'gone').status = 'archived';
    await polls(t, 1);
    assert.equal(isTakenUp(t, 'a'), true);
  });

  test('holds the card up again once it is back on the board', async () => {
    const t = await setup({ cards: [{ key: 'gone', type: 'story', column: 'Backlog' }, { key: 'other', type: 'story', column: 'Backlog' },
      { key: 's', type: 'story', blockedBy: ['gone', 'other'] }] });
    const { status } = taskOf(t, 'gone');
    taskOf(t, 'gone').status = 'archived';
    await polls(t, 1);
    taskOf(t, 'gone').status = status;
    await t.move('other', 'Done');
    await polls(t, 1);
    leaveOut(t, 'gone');
    await polls(t, 1);
    assert.equal(t.columnNow('s'), 'Ready');
  });
});

describe('a blocker that temper can not follow holds its card up, and the rest of the board goes on', () => {
  async function waitsForElsewhere() {
    const t = await setup({ other: [{ key: 'elsewhere', type: 'story', column: 'Backlog' }],
      cards: [{ key: 's', type: 'story' }, { key: 'free', type: 'story' }] });
    fake.state.addRelation(t.tasks.elsewhere.id, t.tasks.s.id, 'blocks');
    return t;
  }
  function assertOnlyTheFreeOneIsTakenUp(t, why) {
    assert.deepEqual([t.columnNow('s'), questionsOn(t, 's'), isTakenUp(t, 'free')], ['Ready', 0, true]);
    assert.equal(count(t.events(), `KAN-1 watch: note — ${why}, so temper does not start this one while it is linked`), 1, t.events());
  }

  test('it is on another board', async () => {
    const t = await waitsForElsewhere();
    await polls(t, 4);
    assertOnlyTheFreeOneIsTakenUp(t, 'a card that it waits for is on another board');
  });

  test('Kaneo refuses to show it to the bot', async () => {
    const t = await waitsForElsewhere();
    t.fetch = async (url, init) => (String(url).endsWith(`/task/${t.tasks.elsewhere.id}`)
      ? new Response('{"message":"no"}', { status: 403 }) : globalThis.fetch(url, init));
    await polls(t, 4);
    assertOnlyTheFreeOneIsTakenUp(t, 'Kaneo does not show the bot a card that it waits for');
    assert.doesNotMatch(t.events(), /skipped/);
  });
});

describe('how a project goes on', () => {
  const secondEpic = (over = {}) => [
    { key: 'epic2', type: 'epic', parent: 'init', ...over }, { key: 'c', type: 'story', parent: 'epic2' },
  ];
  const LAST = { blockedBy: ['epic', 'epic2'] };

  test('an Initiative in Ready goes to In Progress, and an Epic in Ready waits for its first ticket', async () => {
    const t = await setup({ cards: projectWith({ init: { column: 'Ready' }, a: { column: 'Backlog' }, b: { column: 'Backlog' } }) });
    await polls(t, 2);
    assert.deepEqual([t.columnNow('init'), t.columnNow('epic')], ['In Progress', 'Ready']);
    await t.move('a', 'Ready');
    await polls(t, 2);
    assert.deepEqual([isTakenUp(t, 'a'), t.columnNow('epic')], [true, 'In Progress']);
  });

  test('a Blocked ticket holds up what waits for it alone, and the Initiative stays In Progress', async () => {
    const t = await setup({ cards: projectWith({ a: { column: 'Blocked' }, b: { blockedBy: ['a'] }, lastQa: LAST }, secondEpic()) });
    await polls(t, 3);
    assert.deepEqual([t.columnNow('b'), isTakenUp(t, 'c'), t.columnNow('init')], ['Ready', true, 'In Progress']);
  });

  test('a QA card is refused, and Done by hand it brings on its Epic and the next one in the same poll', async () => {
    const t = await setup({ cards: projectWith({ a: DONE, b: DONE, lastQa: LAST }, secondEpic({ blockedBy: ['epic'] })) });
    await polls(t, 2);
    assert.deepEqual([t.columnNow('qa'), t.columnNow('epic'), t.columnNow('c')], ['Blocked', 'In Progress', 'Ready']);
    assert.match(t.needsYou('qa')[0], /temper can't run a QA card yet/);
    await t.move('qa', 'Done');
    await polls(t, 1);
    assert.deepEqual([t.columnNow('epic'), isTakenUp(t, 'c')], ['Done', true]);
  });

  test('an Epic in Ready with a branch of its own is left alone', async () => {
    const t = await setup({ cards: projectWith({ a: { column: 'Backlog' }, b: { column: 'Backlog' } }) });
    await polls(t, 1);
    git(['-C', t.clone(), 'branch', '-q', 'feat/KAN-2-epic', 'origin/main']);
    await polls(t, 2);
    assert.deepEqual([t.columnNow('epic'), t.comments('epic')], ['Ready', []]);
  });
});
