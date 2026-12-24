import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { refusedForGood, ticketWriter } from '../lib/team/ticket-writer.ts';
import { bootBoard } from './helpers/board-fixture.mjs';

const STARTED_AT = Date.UTC(2026, 11, 23, 10, 1);
const BUILD = 'build started 2026-12-23 10:01 UTC';
const STATUS = `🔧 temper: ▶️ **STATUS** — ${BUILD}`;
const NOTES = `🔧 temper: ✉️ **NOTES** — ${BUILD}`;
const REPORTS = `🔧 temper: 📄 **REPORTS** — ${BUILD}`;
const NOTHING_MORE = 'There is nothing more in this part.';

let kaneo;

afterEach(async () => {
  await kaneo?.fake.close();
  kaneo = undefined;
});

async function openCard({ secrets = [] } = {}) {
  const events = [];
  kaneo = await bootBoard('tok-SECRET-123', { prefix: 'ticket-writer-', events: (line) => events.push(line) });
  const { fake, board, project } = kaneo;
  const card = fake.state.addTask({ projectId: project.id, column: 'Ready' });
  const newWriter = () => ticketWriter(board, card.id, () => secrets);
  return { fake, board, card, events, newWriter, writer: newWriter() };
}

function story(changes = {}) {
  return { ...newStory(STARTED_AT), ...changes };
}

function report(text, changes = {}) {
  return { at: STARTED_AT, from: 'the Architect', text, ending: [], links: [], ...changes };
}

function manySteps(count) {
  return Array.from({ length: count }, (_, i) => ({ at: STARTED_AT, text: `step ${i} ${'x'.repeat(80)}`, cost: 'none' }));
}

function firstLines(fake) {
  return fake.state.comments.map(({ content }) => content.split('\n')[0]);
}

function contentOf(fake, firstLine) {
  const found = fake.state.comments.filter(({ content }) => content.split('\n')[0] === firstLine);
  assert.equal(found.length, 1, firstLine);
  return found[0].content;
}

function commentBy(userId, card, content) {
  const at = new Date().toISOString();
  return { id: `m_${userId}`, taskId: card.id, userId, content, createdAt: at, updatedAt: at };
}

async function requestsDuring(fake, work) {
  const before = fake.requests.length;
  await work();
  return fake.requests.slice(before).map(({ method, path }) => `${method} ${path}`);
}

test('a first write makes the three comments', async () => {
  const { fake, writer } = await openCard();
  await writer.write(story());
  assert.deepEqual(firstLines(fake), [STATUS, NOTES, REPORTS]);
});

test('a write edits only the comment that changed, and logs nothing', async () => {
  const { fake, events, writer } = await openCard();
  await writer.write(story());
  const logged = events.length;
  const requests = await requestsDuring(fake, () => writer.write(story({ now: 'the Engineer is building' })));
  assert.deepEqual(requests, [`PUT /api/comment/${fake.state.comments[0].id}`]);
  assert.match(contentOf(fake, STATUS), /the Engineer is building/);
  assert.equal(events.length, logged);
});

test('the same story twice sends nothing the second time', async () => {
  const { fake, writer } = await openCard();
  await writer.write(story());
  assert.equal(fake.state.comments.length, 3);
  assert.deepEqual(await requestsDuring(fake, () => writer.write(story())), []);
});

test('a comment stored just before the connection dropped is found again, not made twice', async () => {
  const { fake, writer } = await openCard();
  fake.state.loseCommentAnswerTo = 'POST';
  await assert.rejects(writer.write(story()), KaneoError);
  assert.equal(fake.state.comments.length, 1);
  await writer.write(story());
  assert.deepEqual(firstLines(fake), [STATUS, NOTES, REPORTS]);
});

test('a later part stored just before the connection dropped is found again too', async () => {
  const { fake, writer } = await openCard();
  await writer.write(story());
  const long = story({ reports: [report('y'.repeat(15_000))] });
  fake.state.loseCommentAnswerTo = 'POST';
  await assert.rejects(writer.write(long), KaneoError);
  await writer.write(long);
  assert.deepEqual(firstLines(fake), [STATUS, NOTES, REPORTS, `${REPORTS}, part 2`]);
});

test('an edit whose answer was lost is not trusted when the story goes back to what it was', async () => {
  const { fake, writer } = await openCard();
  await writer.write(story({ now: 'first' }));
  fake.state.loseCommentAnswerTo = 'PUT';
  await assert.rejects(writer.write(story({ now: 'second' })), KaneoError);
  assert.match(contentOf(fake, STATUS), /second/);
  await writer.write(story({ now: 'first' }));
  assert.match(contentOf(fake, STATUS), /first/);
});

test('a new writer finds each comment by its whole heading', async () => {
  const { fake, writer, newWriter } = await openCard();
  const reports = [report('y'.repeat(15_000))];
  await writer.write(story({ reports }));
  // Kaneo promises oldest first, but part 2 standing before part 1 must not matter.
  fake.state.comments.reverse();
  await newWriter().write(story({ reports, now: 'the Engineer is building' }));
  assert.deepEqual(firstLines(fake), [`${REPORTS}, part 2`, REPORTS, NOTES, STATUS]);
  assert.match(contentOf(fake, STATUS), /the Engineer is building/);
});

test('a second build of the same card leaves the comments of the first as they were', async () => {
  const { fake, writer, newWriter } = await openCard();
  await writer.write(story());
  const before = structuredClone(fake.state.comments);
  await newWriter().write(story({ startedAt: STARTED_AT + 60_000 }));
  assert.equal(fake.state.comments.length, 6);
  assert.deepEqual(fake.state.comments.slice(0, 3), before);
});

for (const [how, content] of [
  ['starts with the same line', `${STATUS}\nLooks slow to me.`],
  ['quotes it', `> ${STATUS}\n\nLooks slow to me.`],
  ['starts with the line of a later part', `${STATUS}, part 2\nLooks slow to me.`],
]) {
  test(`a comment by a person that ${how} is left alone`, async () => {
    const { fake, card, writer } = await openCard();
    fake.state.comments.push(commentBy('u_person', card, content));
    await writer.write(story());
    assert.equal(fake.state.comments[0].content, content);
    assert.deepEqual(firstLines(fake).slice(1), [STATUS, NOTES, REPORTS]);
  });
}

test('a comment that a person deleted is made again', async () => {
  const { fake, writer } = await openCard();
  await writer.write(story());
  fake.state.comments.shift();
  await writer.write(story({ now: 'the Engineer is building' }));
  assert.match(contentOf(fake, STATUS), /the Engineer is building/);
  assert.equal(fake.state.comments.length, 3);
});

test('a part that STATUS no longer needs says there is nothing more in it, until it is needed again', async () => {
  const { fake, writer } = await openCard();
  const long = story({ steps: manySteps(150) });
  await writer.write(long);
  const secondPart = `${STATUS}, part 2`;
  assert.match(contentOf(fake, secondPart), /step 149/);
  await writer.write(story());
  assert.equal(contentOf(fake, secondPart), `${secondPart}\n${NOTHING_MORE}`);
  assert.deepEqual(await requestsDuring(fake, () => writer.write(story())), []);
  await writer.write(long);
  assert.match(contentOf(fake, secondPart), /step 149/);
});

test('a new writer clears a part left over from before the restart, even after a failed try', async () => {
  const { fake, writer, newWriter } = await openCard();
  await writer.write(story({ steps: manySteps(150) }));
  const secondPart = `${STATUS}, part 2`;
  const restarted = newWriter();
  fake.state.loseCommentAnswerTo = 'PUT';
  await assert.rejects(restarted.write(story()), KaneoError);
  await restarted.write(story());
  assert.equal(contentOf(fake, secondPart), `${secondPart}\n${NOTHING_MORE}`);
});

test('no secret reaches Kaneo, whole, escaped or cut in half between two parts', async () => {
  const token = 'ghp-0123456789-abcdefghij';
  const password = 'pass"word\\with-quotes';
  const { fake, writer } = await openCard({ secrets: [token, password] });
  const escaped = JSON.stringify(password).slice(1, -1);
  await writer.write(
    story({
      now: `using ${token}`,
      notes: [{ at: STARTED_AT, to: 'the Architect', text: `use ${password}`, links: [{ name: 'log', url: `https://x/${token}` }] }],
      reports: [report(token.repeat(5_000), { ending: [`error: ${escaped}`] })],
    }),
  );
  const sent = JSON.stringify(fake.requests.map(({ body }) => body?.content));
  assert.match(sent, /part 2/);
  assert.doesNotMatch(sent, /ghp-|0123|abcdef|pass|quotes/);
});

test('a write that Kaneo cannot take now throws, and the same write later succeeds', async () => {
  const { fake, writer } = await openCard();
  fake.state.commentRefusal = 503;
  await assert.rejects(writer.write(story()), (err) => err.status === 503 && !refusedForGood(err));
  fake.state.commentRefusal = null;
  await writer.write(story());
  assert.deepEqual(firstLines(fake), [STATUS, NOTES, REPORTS]);
});

test('a dropped connection is not a refusal for good', async () => {
  const { fake, writer } = await openCard();
  fake.state.loseCommentAnswerTo = 'GET';
  await assert.rejects(writer.write(story()), (err) => err instanceof KaneoError && !refusedForGood(err));
});

test('only 400, 404, 413, 415 and 422 from Kaneo are refusals for good', () => {
  const statuses = [0, 400, 401, 403, 404, 408, 409, 413, 415, 422, 429, 500, 502, 503];
  const forGood = statuses.filter((status) => refusedForGood(new KaneoError({ status, code: undefined, message: 'no' })));
  assert.deepEqual(forGood, [400, 404, 413, 415, 422]);
  assert.equal(refusedForGood(new TypeError('fetch failed')), false);
  assert.equal(refusedForGood(undefined), false);
});

test('storage refusing an upload is for good at 413 and not at 503', async () => {
  const { fake, card, board } = await openCard();
  const refusalAt = async (status) => {
    fake.state.storageRefusal = status;
    return board.upload(card.id, { name: 'log.gz', bytes: Buffer.from('log') }).then(assert.fail, (err) => err);
  };
  assert.equal(refusedForGood(await refusalAt(413)), true);
  assert.equal(refusedForGood(await refusalAt(503)), false);
});
