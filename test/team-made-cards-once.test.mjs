import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { createBoard } from '../lib/board.ts';
import { createClient } from '../lib/kaneo.ts';
import { makeCardOnce } from '../lib/team/made-cards.ts';
import { bootBoard } from './helpers/board-fixture.mjs';
import { atEachWrite } from './helpers/each-write.mjs';

const TOKEN = 'tok-MADE-SECRET-123';
const MARKER = 'Made for a test, number 1';
let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });

// `t.fetch` stands between temper and Kaneo.
async function project() {
  const booted = await bootBoard(TOKEN, { prefix: 'temper-made-cards-', events: () => {} });
  ({ fake } = booted);
  const { board: usersBoard, project: { id: projectId } } = booted;
  const add = (title, type, column) => fake.state.addTask({ projectId, title, column, labels: [`type:${type}`] }).id;
  const ids = { init: add('Ship it', 'initiative', 'In Progress'), qa: add('Test it', 'qa', 'Done') };
  const t = { ids, usersBoard, fetch: globalThis.fetch };
  const fetch = (...request) => t.fetch(...request);
  const client = createClient({ url: fake.url, token: TOKEN, perMinute: Infinity, fetch, sleep: async () => {} });
  const board = createBoard({ client, projectId, workspaceId: 'ws1', fetch });
  t.make = async (over = {}) => {
    const cards = await usersBoard.listCards();
    const byId = (id) => cards.find((card) => card.id === id);
    return makeCardOnce(board, {
      isIt: ({ description }) => description.startsWith(MARKER), type: 'chore', title: 'Made',
      description: `${MARKER}\n\nThe text.`, parent: byId(ids.init), blocks: byId(ids.qa), reopensDone: ({ ticket, title }) => `[${ticket}: ${title}](link)`, ...over,
    });
  };
  t.made = async () => (await usersBoard.listCards()).filter(({ description }) => description.startsWith(MARKER));
  t.columnOf = (id) => usersBoard.columnOf(id);
  return t;
}

async function assertMadeOnce(t, when) {
  const [card, ...others] = await t.made();
  assert.deepEqual(others, [], when);
  const { type, parentId, column } = card;
  assert.deepEqual({ type, parentId, column }, { type: 'chore', parentId: t.ids.init, column: 'Ready' }, when);
  const qaCard = await t.usersBoard.getCard(t.ids.qa);
  assert.deepEqual([qaCard.blockedBy, qaCard.column], [[card.id], 'Ready'], when);
  return card;
}

test('the card is in Ready under its parent, and the card that it blocks has its turn again after it', async () => {
  const t = await project();
  const returned = await t.make();
  assert.equal(returned.id, (await assertMadeOnce(t)).id);
  const said = fake.state.comments.filter(({ taskId }) => taskId === t.ids.qa).map(({ content }) => content);
  assert.match(said.join('\n'), /Moved to Ready\n\n\[KAN-3: Made\]\(link\) changes the project, so its tests run again after it/);
});

test('it can block nothing, and have labels', async () => {
  const t = await project();
  await t.make({ blocks: null, labels: ['docs-only'] });
  const [{ labels }] = await t.made();
  assert.deepEqual(labels.sort(), ['docs-only', 'type:chore']);
  assert.equal(await t.columnOf(t.ids.qa), 'Done');
});

test('a card that is Done stays there when it is not to have its turn again', async () => {
  const t = await project();
  await t.make({ reopensDone: null });
  const [{ id, column }] = await t.made();
  const qaCard = await t.usersBoard.getCard(t.ids.qa);
  assert.deepEqual([column, qaCard.blockedBy, qaCard.column], ['Ready', [id], 'Done']);
});

test('it can have no parent', async () => {
  const t = await project();
  await t.make({ parent: null });
  const [{ parentId, column, type }, ...others] = await t.made();
  assert.deepEqual([parentId, column, type, others], [null, 'Ready', 'chore', []]);
  assert.equal(await t.columnOf(t.ids.qa), 'Ready');
});

test('one list that lacks the card does not make a second one', async () => {
  const t = await project();
  const { id } = await t.make();
  let isLeftOut = false;
  t.fetch = async (url, init) => {
    const answer = await globalThis.fetch(url, init);
    if (isLeftOut || !String(url).includes('/task/tasks/')) return answer;
    isLeftOut = true;
    const page = await answer.json();
    for (const column of page.data.columns) column.tasks = column.tasks.filter((task) => task.id !== id);
    return Response.json(page);
  };
  await t.make();
  assert.equal(isLeftOut, true);
  await assertMadeOnce(t);
});

describe('Kaneo fails at each write, and temper asks again', () => {
  for (const [how, instead] of [
    ['does nothing', async () => { throw new TypeError('ECONNREFUSED'); }],
    ['does it, and the answer is lost', async (...request) => {
      await globalThis.fetch(...request);
      throw new TypeError('socket hang up');
    }],
  ]) {
    test(`Kaneo ${how}: one card, as it should be`, async () => {
      const t = await project();
      const seen = atEachWrite(t, instead);
      let tries = 1;
      while (!(await t.make().then(() => true, () => false))) {
        tries += 1;
        assert.ok(tries < 20, 'it never ends');
      }
      assert.ok(tries > 5, `${tries} tries: ${[...seen].join('\n')}`);
      await assertMadeOnce(t, [...seen].join('\n'));
    });
  }
});

describe('what the user changes by hand stays', () => {
  test('the columns of the card and of the one that it blocks', async () => {
    const t = await project();
    const { id } = await t.make();
    await t.usersBoard.moveCard(t.ids.qa, 'Done');
    await t.usersBoard.moveCard(id, 'Backlog');
    assert.equal((await t.make()).id, id);
    assert.deepEqual([await t.columnOf(id), await t.columnOf(t.ids.qa)], ['Backlog', 'Done']);
  });

  test('its type, its parent and its link, each taken off or changed', async () => {
    const t = await project();
    const { id } = await t.make();
    await t.usersBoard.unlabel(id, 'type:chore');
    fake.state.relations.splice(0);
    await t.make();
    const [{ type, parentId }, ...others] = await t.made();
    assert.deepEqual([type, parentId, others], [null, null, []]);
    assert.deepEqual((await t.usersBoard.getCard(t.ids.qa)).blockedBy, []);
    await t.usersBoard.label(id, 'type:bug');
    await t.make();
    assert.deepEqual((await t.made()).map(({ labels }) => labels), [['type:bug']]);
  });

  test('the column of a half-made card, which still gets its type and its links', async () => {
    const t = await project();
    atEachWrite(t, async () => { throw new TypeError('ECONNREFUSED'); });
    while ((await t.made()).length === 0) await t.make().catch(() => {});
    t.fetch = globalThis.fetch;
    const [{ id }] = await t.made();
    await t.usersBoard.moveCard(id, 'Grilling');
    fake.state.activity.findLast(({ type }) => type === 'status_changed').userId = 'u_alice';
    await t.make();
    const [{ type, parentId, column }] = await t.made();
    assert.deepEqual([type, parentId, column], ['chore', t.ids.init, 'Grilling']);
  });
});
