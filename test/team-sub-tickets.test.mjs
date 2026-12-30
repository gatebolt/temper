import assert from 'node:assert/strict';
import { afterEach, before, describe, test } from 'node:test';
import { createBoard } from '../lib/board.ts';
import { createClient } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { cardTicket, savedStory } from '../lib/team/card-ticket.ts';
import { cardSplitIn, splitToMake } from '../lib/team/core/decisions/pieces.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { failureForTheWatcher } from '../lib/team/failures.ts';
import { makeSubTickets } from '../lib/team/sub-tickets.ts';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { cardOnBranch } from './helpers/going-on.ts';
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { eventsBefore, FIRST_PIECE, followSplit, splitInto } from './helpers/split-card.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { planWith } from './helpers/follow-card.ts';

const TOKEN = 'tok-owner';
const SECRET = 'hunter2-secret';
const THEN = { kind: 'between', lastAtWork: 'the Tech lead' };
const DESCRIPTION = '## Acceptance criteria\n\n- [ ] C1: a header row\n- [ ] C2: commas\n  - quoted\n- [ ] C3: reads a file\n';
const LOST = 'the answer was lost';
const IMPORT = '3 points — Import — C3';
// `to-do` is Backlog, which was renamed.
const WRITES_OF_ONE = [
  'POST task to-do', 'POST label sub-ticket', 'POST label type:story', 'POST task-relation', 'PUT task/status ready', 'POST comment',
];

const open = [];

before(sealProcessEnv);
afterEach(() => Promise.all(open.splice(0).map((fake) => fake.close())));

// The Tech lead's report is accepted, and the Engineer has not started. Another name of a piece is another split.
function justSplit(...pieces) {
  const script = pieces.length === 0 ? {} : { rounds: { 'tech-lead card r1': { fields: splitInto(...pieces) } } };
  return cardOnBranch({ plan: planWith(FIRST_PIECE), events: eventsBefore('engineer 1 r1', followSplit(script)) }).progress;
}

function splitAgain() {
  const { plan, events } = justSplit();
  const changed = events.map((event) =>
    (event.handoff?.role === 'tech-lead' ? { ...event, handoff: { ...event.handoff, sessionId: 'another-session' } } : event));
  return { plan, events: changed };
}

function writeInWords(url, { method = 'GET', body } = {}) {
  if (method === 'GET') return null;
  const [, , head, field] = new URL(url).pathname.split('/');
  const { name, status } = JSON.parse(body);
  const what = `${method} ${head}` === 'PUT task' ? `task/${field}` : head;
  return [method, what, name ?? status].filter(Boolean).join(' ');
}

async function rig(progress = justSplit()) {
  const fake = await startFakeKaneo({ token: TOKEN, keyRequestsPerMinute: Infinity });
  open.push(fake);
  const project = fake.state.addProject({ slug: 'kan' });
  const boardWith = (fetch) => createBoard({
    client: createClient({ url: fake.url, token: TOKEN, perMinute: Infinity, fetch }), projectId: project.id, workspaceId: 'ws1',
  });
  const usersBoard = boardWith(globalThis.fetch);
  await usersBoard.ensureColumns();
  fake.state.addTask({ projectId: project.id, title: 'Export and import', description: DESCRIPTION, column: 'In Progress', labels: ['type:story'] });
  const [card] = await usersBoard.listCards();
  const notes = [];
  const note = (line) => notes.push(line);
  const o = { now: Date.now, secrets: () => [SECRET], paths: statePaths(tempDir('temper-sub-tickets-')), post: note, noteOnce: note };
  const t = {
    fake, usersBoard, card, o, notes, writes: [], fetch: globalThis.fetch,
    // As a new start of temper: what it knew of the board is gone, and the card goes on from the same place.
    start(from = progress) {
      const board = boardWith(async (url, init) => {
        const write = writeInWords(url, init);
        if (write !== null) t.writes.push(write);
        return t.fetch(url, init, write);
      });
      const ticket = cardTicket(o, board, card, savedStory(o, card.ticket) ?? newStory(0));
      t.build = { o, card, branch: 'feat/KAN-1-export', progress: from, ticket };
      t.ctx = { board };
      t.phase = { kind: 'making-sub-tickets', made: [], then: THEN };
    },
    async step() {
      const { phase, changes } = await makeSubTickets(t.build, t.ctx, t.phase);
      Object.assign(t.build, changes);
      t.phase = phase;
    },
    async makeAll() {
      while (t.phase.kind === 'making-sub-tickets') await t.step();
    },
    subTickets: async () => (await usersBoard.listCards()).filter(({ id }) => id !== card.id),
    columns: async () => Object.fromEntries((await t.subTickets()).map(({ ticket, column }) => [ticket, column])),
    commentsOf: (id) => fake.state.comments.filter(({ taskId }) => taskId === id).map(({ content }) => content),
    comment: (title) => t.commentsOf(card.id).filter((text) => text.includes(`**${title}**`)).join('\n'),
  };
  t.start();
  return t;
}

// Without the ids, which are others on each board.
const onBoard = async (t) => ({
  subTickets: (await t.subTickets()).map(({ ticket, title, column, labels, parentId }) =>
    ({ ticket, title, column, labels, isLinked: parentId === t.card.id })),
  links: t.fake.state.relations.length,
});

// Fails the write with this number: before Kaneo does it, or once it is done.
function failWrite(t, number, isDone) {
  let count = 0;
  t.fetch = async (url, init, write) => {
    if (write === null || ++count !== number) return globalThis.fetch(url, init);
    if (isDone) await globalThis.fetch(url, init);
    throw new TypeError(LOST);
  };
}

test('makes one sub-ticket for each piece, in order, and each is in Ready only once it has all the rest', async () => {
  const t = await rig();
  await t.usersBoard.updateCard(t.card.id, { description: DESCRIPTION.replace('- [ ] C3: reads a file\n', '') });
  const { session } = splitToMake(t.build.progress.events);
  await t.makeAll();
  const [first, second] = await t.subTickets();
  const [labels, parentId] = [['sub-ticket', 'type:story'], t.card.id];
  const about = 'temper builds it on the branch of KAN-1, where all pieces share one pull request and all questions are asked.';
  for (const [card, ticket, title, lines] of [
    [first, 'KAN-2', 'Export', [`Piece 1 of KAN-1, made by temper (split ${session}).`, about, '', 'Points: 2', '',
      '## Acceptance criteria', '', '- [ ] C1: a header row', '- [ ] C2: commas', '  - quoted']],
    [second, 'KAN-3', 'Import', [`Piece 2 of KAN-1, made by temper (split ${session}).`, about, '', 'Points: 3', '',
      '## Acceptance criteria', '', '- [ ] C3: its text is no longer on KAN-1']],
  ]) {
    assert.deepEqual([card.ticket, card.title, card.column, card.labels, card.parentId], [ticket, title, 'Ready', labels, parentId]);
    assert.deepEqual(card.description.split('\n'), lines);
  }
  assert.deepEqual(t.writes.slice(0, 12), [...WRITES_OF_ONE, ...WRITES_OF_ONE]);
  assert.deepEqual(t.phase, THEN);
});

test('gives each sub-ticket the type that the card was started as, whatever its label says now', async () => {
  const { plan, events } = justSplit();
  const t = await rig({ plan, events: [{ kind: 'built-as', type: 'bug', docsOnly: false }, ...events] });
  assert.equal(t.card.type, 'story');
  await t.makeAll();
  assert.deepEqual((await t.subTickets()).map(({ labels }) => labels), [['sub-ticket', 'type:bug'], ['sub-ticket', 'type:bug']]);
});

test('says on the card what it was split into, and PROGRESS and the notes name the sub-tickets', async () => {
  const t = await rig();
  await t.makeAll();
  const said = 'Split into KAN-2 (Export, 2 points) and KAN-3 (Import, 3 points), because it was 8 points';
  assert.ok(t.comment('STATUS').includes(said), t.comment('STATUS'));
  assert.match(t.comment('PROGRESS'), /^- temper: split into KAN-2 KAN-3$/m);
  assert.deepEqual(cardSplitIn(t.build.progress).pieces.map(({ ticket }) => ticket), ['KAN-2', 'KAN-3']);
  assert.equal(splitToMake(t.build.progress.events), null);
});

describe('ends with one sub-ticket for each piece, whichever write fails', () => {
  let clean;
  before(async () => {
    const t = await rig();
    await t.makeAll();
    clean = { board: await onBoard(t), writes: t.writes };
  });

  for (const [how, isDone] of [['is not done', false], ['is done and its answer is lost', true]]) {
    for (const [then, startAgain] of [['the step is done again', () => {}], ['temper starts again', (t) => t.start()]]) {
      test(`a write ${how}, and ${then}`, async () => {
        assert.ok(clean.writes.length > 2 * WRITES_OF_ONE.length, clean.writes.join('\n'));
        for (const [index, write] of clean.writes.entries()) {
          const t = await rig();
          failWrite(t, index + 1, isDone);
          await assert.rejects(t.makeAll(), (err) => err.message.includes(LOST) && failureForTheWatcher(err) !== null);
          assert.equal(t.writes.at(-1), write);
          startAgain(t);
          await t.makeAll();
          assert.deepEqual(await onBoard(t), clean.board, `${index + 1}: ${write}`);
          assert.equal(t.comment('PROGRESS').split('split into KAN-2 KAN-3').length, 2, write);
        }
      });
    }
  }
});

for (const column of ['Backlog', 'Done', 'Grilling']) {
  test(`leaves a sub-ticket in ${column} when the user put it there and temper starts again`, async () => {
    const t = await rig();
    await t.step();
    const [first] = await t.subTickets();
    await t.usersBoard.moveCard(first.id, column);
    t.start();
    await t.makeAll();
    assert.deepEqual(await t.columns(), { 'KAN-2': column, 'KAN-3': 'Ready' });
  });
}

test('leaves a sub-ticket under the card that the user put it under', async () => {
  const t = await rig();
  await t.step();
  const [first] = await t.subTickets();
  const [{ id: projectId }] = t.fake.state.projects;
  const other = t.fake.state.addTask({ projectId, title: 'Another card', column: 'Backlog' });
  t.fake.state.relations = [];
  await t.usersBoard.link(other.id, first.id, 'subtask');
  t.start();
  await t.makeAll();
  assert.deepEqual(t.fake.state.relations.filter(({ targetTaskId }) => targetTaskId === first.id).map(({ sourceTaskId }) => sourceTaskId), [other.id]);
});

// So many of the next listings leave the card out, as when it falls between two pages.
function missInListings(t, id, times) {
  let left = times;
  t.fetch = async (url, init) => {
    const res = await globalThis.fetch(url, init);
    if (!String(url).includes('/task/tasks/') || left === 0) return res;
    left -= 1;
    const page = await res.json();
    for (const column of page.data.columns) column.tasks = column.tasks.filter((task) => task.id !== id);
    return Response.json(page);
  };
}

test('makes no second one when a listing misses the first', async () => {
  const t = await rig();
  await t.step();
  const [first] = await t.subTickets();
  t.start();
  missInListings(t, first.id, 1);
  await t.makeAll();
  assert.deepEqual(await t.columns(), { 'KAN-2': 'Ready', 'KAN-3': 'Ready' });
});

test('keeps the older of two for the same piece, and puts the other in Backlog with the reason', async () => {
  const t = await rig();
  await t.step();
  const [first] = await t.subTickets();
  t.start();
  missInListings(t, first.id, 2);
  await t.step();
  t.start();
  await t.makeAll();
  assert.deepEqual(await t.columns(), { 'KAN-2': 'Ready', 'KAN-3': 'Backlog', 'KAN-4': 'Ready' });
  const [, second] = await t.subTickets();
  assert.match(t.commentsOf(second.id).at(-1), /Moved to Backlog\n\nNot built: KAN-1 is now split into KAN-2, KAN-4$/);
});

describe('a card that is split again', () => {
  async function splitTwice() {
    const t = await rig();
    await t.makeAll();
    const older = await t.subTickets();
    t.start(splitAgain());
    return { t, older };
  }

  test('gets new sub-tickets, and the older ones that would be built go to Backlog', async () => {
    const { t, older: [, second] } = await splitTwice();
    await t.usersBoard.moveCard(second.id, 'Done');
    await t.makeAll();
    assert.deepEqual(await t.columns(), { 'KAN-2': 'Backlog', 'KAN-3': 'Done', 'KAN-4': 'Ready', 'KAN-5': 'Ready' });
  });

  // `status` is what Kaneo answers to the move of KAN-2.
  function refuseMove({ t, older: [first] }, status) {
    t.fetch = async (url, init, write) =>
      (write?.startsWith('PUT task/status') && String(url).includes(first.id)
        ? Response.json({ message: 'No.' }, { status }) : globalThis.fetch(url, init));
  }

  test('goes on with a note when Kaneo refuses to move an older one for good', async () => {
    const split = await splitTwice();
    const { t } = split;
    refuseMove(split, 400);
    await t.makeAll();
    assert.deepEqual(await t.columns(), { 'KAN-2': 'Ready', 'KAN-3': 'Backlog', 'KAN-4': 'Ready', 'KAN-5': 'Ready' });
    assert.deepEqual(t.notes, ['KAN-2 watch: note — it is not built any more, and temper could not move it to Backlog: No.']);
  });

  test('waits for Kaneo when it is down at the move of an older one', async () => {
    const split = await splitTwice();
    const { t } = split;
    refuseMove(split, 503);
    await assert.rejects(t.makeAll(), { status: 503 });
    t.fetch = globalThis.fetch;
    await t.makeAll();
    assert.deepEqual(await t.columns(), { 'KAN-2': 'Backlog', 'KAN-3': 'Backlog', 'KAN-4': 'Ready', 'KAN-5': 'Ready' });
  });
});

test('leaves the cards of other parents and of people as they are', async () => {
  const t = await rig();
  const { session } = splitToMake(t.build.progress.events);
  const [{ id: projectId }] = t.fake.state.projects;
  for (const description of [`Piece 1 of KAN-10, made by temper (split ${session}).`, 'Piece 1 of KAN-1, as we agreed.']) {
    t.fake.state.addTask({ projectId, title: 'Export', description, column: 'Ready' });
  }
  await t.makeAll();
  assert.deepEqual(await t.columns(), { 'KAN-2': 'Ready', 'KAN-3': 'Ready', 'KAN-4': 'Ready', 'KAN-5': 'Ready' });
  assert.deepEqual((await t.subTickets()).map(({ parentId }) => parentId), [null, null, t.card.id, t.card.id]);
});

test('puts no secret of the parent in the criteria of a sub-ticket', async () => {
  const t = await rig();
  await t.usersBoard.updateCard(t.card.id, { description: DESCRIPTION.replace('commas', `commas, as in ${SECRET}`) });
  await t.makeAll();
  const [first] = await t.subTickets();
  assert.match(first.description, /^- \[ \] C2: commas, as in \*\*\*$/m);
  assert.ok(!first.description.includes(SECRET));
});

test('puts no secret in the name of a piece on the board', async () => {
  const t = await rig(justSplit(`2 points — Export ${SECRET} — C1, C2`, IMPORT));
  await t.makeAll();
  const [first] = await t.subTickets();
  assert.equal(first.title, 'Export ***');
  assert.ok(t.comment('STATUS').includes('KAN-2 (Export \\*\\*\\*, 2 points)'), t.comment('STATUS'));
  assert.ok(!JSON.stringify([t.fake.state.tasks, t.fake.state.comments]).includes(SECRET));
});
