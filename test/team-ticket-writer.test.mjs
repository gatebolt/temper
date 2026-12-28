import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { progressChangedAt, progressOnCard, refusedForGood, ticketWriter } from '../lib/team/ticket-writer.ts';
import { bootBoard } from './helpers/board-fixture.mjs';

const STARTED_AT = Date.UTC(2026, 11, 23, 10, 1);
const BUILD = 'build started 2026-12-23 10:01 UTC';
const STATUS = `🔧 temper: ▶️ **STATUS** — ${BUILD}`;
const NOTES = `🔧 temper: ✉️ **NOTES** — ${BUILD}`;
const REPORTS = `🔧 temper: 📄 **REPORTS** — ${BUILD}`;
const PROGRESS = `🔧 temper: 📍 **PROGRESS** — ${BUILD}`;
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

test('a second build of the same card leaves the comments of the first that are still true as they were', async () => {
  const { fake, writer, newWriter } = await openCard();
  await writer.write(story({ now: 'temper has stopped, and the card waits for you' }));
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

const progressWith = (events) => ['card: KAN-1', 'done:', ...Array.from({ length: events }, (_, i) => `- event ${i} ${'x'.repeat(120)}`), '', 'now: temper'];

test('the same PROGRESS sends nothing', async () => {
  const { fake, writer } = await openCard();
  await writer.write(story({ progress: progressWith(2) }));
  assert.deepEqual(firstLines(fake), [PROGRESS, STATUS, NOTES, REPORTS]);
  assert.deepEqual(await requestsDuring(fake, () => writer.write(story({ progress: progressWith(2) }))), []);
});

test('a new writer leaves a comment that says the same as it is, and PROGRESS keeps the time of its last change', async () => {
  const { fake, writer, newWriter } = await openCard();
  await writer.write(story({ progress: ['now: here'] }));
  const { userId } = fake.state.comments[0];
  const changedAt = progressChangedAt(fake.state.comments, userId);
  assert.equal(changedAt, Date.parse(fake.state.comments[0].updatedAt));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const requests = await requestsDuring(fake, () => newWriter().write(story({ progress: ['now: here'], now: 'later' })));
  assert.equal(requests.filter((request) => request.startsWith('PUT')).length, 1);
  assert.equal(progressChangedAt(fake.state.comments, userId), changedAt);
  await writer.write(story({ progress: ['now: there'] }));
  assert.ok(progressChangedAt(fake.state.comments, userId) > changedAt);
  assert.equal(progressChangedAt([], userId), null);
});

describe('the comments of an older build that say that a role is at work', () => {
  const MOVED = 'This part is from another computer. The newest is below.';
  const AT_WORK = ['card: KAN-1', '', 'now: temper, between two steps'];
  const WORKING = { now: 'the Engineer is at work', progress: AT_WORK };
  const NEW_BUILD = { startedAt: STARTED_AT + 60_000, progress: AT_WORK };
  const isEditOf = (id) => ({ method, path }) => method === 'PUT' && path === `/api/comment/${id}`;
  const idOf = (fake, heading) => fake.state.comments.find(({ content }) => content.startsWith(`${heading}\n`)).id;

  async function withOlderBuild() {
    const t = await openCard();
    await t.writer.write(story({ ...WORKING, steps: manySteps(2) }));
    return t;
  }

  test('say that the newest is below, once that is written', async () => {
    const { fake, newWriter } = await withOlderBuild();
    const requests = await requestsDuring(fake, () => newWriter().write(story(NEW_BUILD)));
    const edits = [PROGRESS, STATUS].map((heading) => `PUT /api/comment/${idOf(fake, heading)}`);
    assert.deepEqual(requests.slice(-2), edits);
    assert.deepEqual(requests.filter((request) => request.startsWith('PUT')), edits);
    for (const heading of [PROGRESS, STATUS]) assert.ok(contentOf(fake, heading).includes(`\n${MOVED}`));
    assert.match(contentOf(fake, STATUS), /step 0 .*\n.*step 1 /);
  });

  test('are put right once by one writer, and not again by the next', async () => {
    const { fake, newWriter } = await withOlderBuild();
    const writer = newWriter();
    await writer.write(story(NEW_BUILD));
    const changed = { ...NEW_BUILD, now: 'the Reviewer is at work' };
    assert.equal((await requestsDuring(fake, () => writer.write(story(changed)))).length, 1);
    const again = await requestsDuring(fake, () => newWriter().write(story(changed)));
    assert.deepEqual(again.filter((request) => request.startsWith('PUT')), []);
  });

  test('stay when temper is killed before all of the new ones are there, and the old PROGRESS still reads', async () => {
    const { fake, newWriter } = await withOlderBuild();
    const before = structuredClone(fake.state.comments);
    fake.state.commentRefusal = 503;
    await assert.rejects(newWriter().write(story(NEW_BUILD)), KaneoError);
    assert.deepEqual(fake.state.comments.slice(0, before.length), before);
    assert.deepEqual(progressOnCard(before, before[0].userId), AT_WORK);
  });

  test('are put right at the next write when Kaneo was out of reach', async () => {
    const { fake, newWriter } = await withOlderBuild();
    const writer = newWriter();
    fake.state.loseCommentAnswerTo = 'PUT';
    await assert.rejects(writer.write(story(NEW_BUILD)), KaneoError);
    await writer.write(story(NEW_BUILD));
    for (const heading of [PROGRESS, STATUS]) assert.ok(contentOf(fake, heading).includes(MOVED));
  });

  test('stay when Kaneo refuses that for good, and the write counts', async () => {
    const { fake, board, newWriter } = await withOlderBuild();
    const { editComment } = board;
    let refusals = 0;
    board.editComment = async (id, text) => {
      if (!text.includes(MOVED)) return editComment(id, text);
      refusals += 1;
      throw new KaneoError({ status: 400, code: undefined, message: 'no' });
    };
    const writer = newWriter();
    await writer.write(story(NEW_BUILD));
    await writer.write(story({ ...NEW_BUILD, now: 'the Reviewer is at work' }));
    assert.equal(refusals, 2, 'each is tried once');
    assert.match(contentOf(fake, STATUS), /the Engineer is at work/);
    assert.match(contentOf(fake, STATUS.replace('10:01', '10:02')), /the Reviewer is at work/);
  });

  test("that somebody else copied stay in the copy, and temper's own is put right", async () => {
    const { fake, card, newWriter } = await withOlderBuild();
    const own = fake.state.comments.find(({ content }) => content.startsWith(STATUS));
    const copy = commentBy('u_person', card, `${own.content}\nMy copy.`);
    fake.state.comments.unshift(copy);
    const before = copy.content;
    await newWriter().write(story(NEW_BUILD));
    assert.equal(copy.content, before);
    assert.ok(own.content.includes(MOVED));
    assert.doesNotMatch(own.content, /My copy/);
    assert.ok(fake.requests.some(isEditOf(own.id)));
  });
});

describe('progressOnCard', () => {
  const EXPLANATION = 'Where this card is. temper goes on from here.';
  const LATER_BUILD = PROGRESS.replace('10:01', '10:02');
  let ids = 0;
  const comment = (heading, lines, { userId = 'u_bot', updatedAt = '2026-12-23T10:05:00.000Z' } = {}) =>
    ({ id: `m${(ids += 1)}`, userId, content: [heading, EXPLANATION, '', ...lines].join('\n'), createdAt: '2026-12-23T10:01:00.000Z', updatedAt });
  const emptied = (heading, updatedAt) => ({ ...comment(heading, [], { updatedAt }), content: `${heading}\n${NOTHING_MORE}` });
  const read = (...comments) => progressOnCard(comments, 'u_bot');

  test('a long PROGRESS goes on in a second part, and is read back as the same lines', async () => {
    const { fake, writer } = await openCard();
    const progress = progressWith(90);
    await writer.write(story({ progress }));
    assert.deepEqual(firstLines(fake).slice(0, 3), [PROGRESS, `${PROGRESS}, part 2`, STATUS]);
    const [{ userId }] = fake.state.comments;
    const kept = fake.state.comments.flatMap(({ content }) => content.split('\n')).filter((line) => line.startsWith('- event'));
    assert.deepEqual(kept, progress.filter((line) => line.startsWith('- event')), 'no line is cut in two');
    assert.deepEqual(progressOnCard(fake.state.comments.toReversed(), userId), progress);
  });

  test('without any, there is none', () => {
    assert.equal(read(), null);
    assert.equal(read(comment(STATUS, ['card: KAN-1'])), null);
  });

  test('one by somebody else is ignored', () => {
    const theirs = comment(LATER_BUILD, ['theirs'], { userId: 'u_person' });
    assert.equal(read(theirs), null);
    assert.deepEqual(read(comment(PROGRESS, ['ours']), theirs), ['ours']);
  });

  test('of two builds the newer one counts, with its own parts only', () => {
    assert.deepEqual(
      read(comment(LATER_BUILD, ['new']), comment(PROGRESS, ['old']), comment(`${PROGRESS}, part 2`, ['old, too'])),
      ['new'],
    );
  });

  test('of two for the same part, the one that was updated last counts', () => {
    const inUse = comment(PROGRESS, ['in use'], { updatedAt: '2026-12-23T10:09:00.000Z' });
    const leftOver = comment(PROGRESS, ['left over']);
    assert.deepEqual(read(inUse, leftOver), ['in use']);
    assert.deepEqual(read(leftOver, inUse), ['in use']);
  });

  test('with a part missing there is none', () => {
    const third = comment(`${PROGRESS}, part 3`, ['third']);
    assert.equal(read(comment(PROGRESS, ['first']), third), null);
    assert.equal(read(comment(`${PROGRESS}, part 2`, ['second'])), null);
  });

  test('a part that was emptied is left out, also when an older comment for it has text', () => {
    const first = comment(PROGRESS, ['first']);
    const second = `${PROGRESS}, part 2`;
    assert.deepEqual(read(first, comment(second, ['second']), emptied(second, '2026-12-23T10:09:00.000Z')), ['first']);
  });

  test('parts are joined in the order of their numbers', () => {
    const parts = Array.from({ length: 11 }, (_, i) => comment(i === 0 ? PROGRESS : `${PROGRESS}, part ${i + 1}`, [`line ${i + 1}`]));
    assert.deepEqual(read(...parts.toReversed()), parts.map((_, i) => `line ${i + 1}`));
  });
});
