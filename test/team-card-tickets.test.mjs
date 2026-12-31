import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { storyFile, writeStopped } from '../lib/team/card-ticket.ts';
import { attachLogOfCutOffRole } from '../lib/team/cut-off-card.ts';
import { roleWorksOn, subTicketOfRole, whereRoleWorks } from '../lib/team/core/ticket/split-story.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { takeOldRolesOff } from '../lib/watch/sub-tickets.ts';
import { splitCardOnBoard } from './helpers/split-card-on-board.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { count } from './helpers/watch-setup.mjs';

const COST = 0.25;
const BEHIND = /KAN-2 is not up to date: No\./;

const rig = () => splitCardOnBoard({ progress: { plan: null, events: [] }, columns: ['In Progress', 'Ready'] });
const parentOf = (t) => t.fake.state.tasks.find(({ title }) => title === 'Export and import');
const commentsOn = (t, { id }) => t.fake.state.comments.filter(({ taskId }) => taskId === id).map(({ content }) => content);
const timesOn = (t, card, text) => count(commentsOn(t, card).join('\n'), text);
const labelsOn = (t, { id }) => t.fake.state.taskLabels.filter(({ taskId }) => taskId === id).map(({ name }) => name);
const requestsAbout = (t, { id }) => t.requests.filter((request) => request.includes(id));
function deleteCard({ fake: { state } }, { id }) {
  state.tasks = state.tasks.filter((task) => task.id !== id);
  state.comments = state.comments.filter(({ taskId }) => taskId !== id);
}

// One more step with a cost, of a role that works on KAN-2.
function stepOnFirst({ build: { ticket } }, text) {
  const on = roleWorksOn(ticket.story(), 'KAN-2');
  const story = { ...ticket.story(), ...on };
  const ofRole = whereRoleWorks(story, ({ steps }) => ({ now: `after ${text}`, steps: [...steps, { at: 1, text, cost: COST }] }));
  return { ...on, ...ofRole };
}
const writeStep = (t, text) => t.build.ticket.write(stepOnFirst(t, text));
const writeAgain = (t) => t.build.ticket.write({});

const answer = (status) => Response.json({ message: 'No.' }, { status });
function isAboutComments(t, card, request) {
  const [, id] = /\/api\/comment\/(\S+)$/.exec(request) ?? [];
  return id === card.id || t.fake.state.comments.some((comment) => comment.id === id && comment.taskId === card.id);
}
// Kaneo answers so to each request about the comments of this card, until the function given back is called.
function failComments(t, card, status) {
  t.fetch = async (url, init, request) => (isAboutComments(t, card, request) ? answer(status) : globalThis.fetch(url, init));
  return () => { t.fetch = globalThis.fetch; };
}
// As a kill at the first request about the comments of this card: nothing of temper goes on after it.
async function killedAtComments(t, card, work) {
  await new Promise((reached) => {
    let isKilled = false;
    t.fetch = async (url, init, request) => {
      isKilled ||= isAboutComments(t, card, request);
      if (!isKilled) return globalThis.fetch(url, init);
      reached();
      return new Promise(() => {});
    };
    work();
  });
  t.fetch = globalThis.fetch;
  await t.start();
}
function failLabels(t, method) {
  t.fetch = async (url, init, request) =>
    (request.startsWith(`${method} /api/label`) ? answer(500) : globalThis.fetch(url, init));
  return () => { t.fetch = globalThis.fetch; };
}

describe('the story of a split card on its tickets', () => {
  test('the sub-ticket is written first, and then the parent with the cost of its step', async () => {
    const t = await rig();
    await writeStep(t, 'built');
    const written = t.fake.state.comments.map(({ taskId }) => taskId);
    const [KAN_1, KAN_2] = [parentOf(t).id, t.first.id];
    assert.deepEqual(written, [KAN_2, KAN_2, KAN_2, KAN_1, KAN_1, KAN_1]);
    assert.match(commentsOn(t, t.first)[0], /\*\*Now:\*\* KAN-1 says what happens now/);
    assert.match(commentsOn(t, parentOf(t))[0], /\*\*Now:\*\* after built\.[^]* KAN-2: built \$0\.25[^]*so far:\*\* \$0\.25$/);
    assert.deepEqual(commentsOn(t, t.second), []);
  });

  test('a later step edits one comment on each, and one of the card itself asks nothing about the sub-ticket', async () => {
    const t = await rig();
    await writeStep(t, 'built');
    t.requests = [];
    await writeStep(t, 'built more');
    assert.deepEqual(t.requests.map((request) => request.split('/')[0]), ['PUT ', 'PUT ']);
    t.requests = [];
    await t.build.ticket.write({ now: 'at work' });
    assert.equal(t.requests.length, 1);
  });

  test('Kaneo fails on the sub-ticket only: the parent goes on, and the next write brings the sub-ticket up to date', async () => {
    const t = await rig();
    const works = failComments(t, t.first, 500);
    await writeStep(t, 'built');
    await writeStep(t, 'reviewed');
    assert.deepEqual([timesOn(t, parentOf(t), 'KAN-2: built'), timesOn(t, parentOf(t), 'KAN-2: reviewed')], [1, 1]);
    assert.deepEqual(commentsOn(t, t.first), []);
    assert.match(t.notes[0], BEHIND);
    works();
    await writeAgain(t);
    assert.deepEqual([timesOn(t, t.first, ' built $'), timesOn(t, t.first, ' reviewed $')], [1, 1]);
    t.requests = [];
    await writeAgain(t);
    assert.deepEqual(t.requests, []);
  });

  test('temper that ends while the sub-ticket is behind brings it up to date after the start', async () => {
    const t = await rig();
    const works = failComments(t, t.first, 500);
    await writeStep(t, 'built');
    works();
    await t.start();
    await writeAgain(t);
    assert.deepEqual([timesOn(t, t.first, ' built $'), timesOn(t, parentOf(t), 'KAN-2: built')], [1, 1]);
  });

  for (const [where, cardOf] of [['the sub-ticket', ({ first }) => first], ['its parent', parentOf]]) {
    test(`temper that is killed before it writes on ${where} loses nothing: each ticket has the step and the report once`, async () => {
      const t = await rig();
      await writeStep(t, 'starts');
      const { ticket } = t.build;
      const ended = whereRoleWorks(ticket.story(), ({ steps }) => ({
        steps: [...steps, { at: 2, text: 'built', cost: COST }],
        reports: [{ at: 2, from: 'the Engineer', text: 'It is built.', ending: [], links: [] }],
      }));
      await killedAtComments(t, cardOf(t), () => ticket.write(ended));
      await writeAgain(t);
      assert.deepEqual([timesOn(t, t.first, ' built $'), timesOn(t, t.first, 'It is built.')], [1, 1]);
      assert.deepEqual([timesOn(t, parentOf(t), 'KAN-2: built $'), timesOn(t, parentOf(t), 'It is built.')], [1, 0]);
    });
  }

  test('a comment on the sub-ticket of which the answer is lost is there once', async () => {
    const t = await rig();
    t.fake.state.loseCommentAnswerTo = 'POST';
    await writeStep(t, 'built');
    assert.equal(commentsOn(t, t.first).length, 1);
    await writeAgain(t);
    assert.deepEqual([commentsOn(t, t.first).length, timesOn(t, t.first, ' built $')], [3, 1]);
  });

  for (const [what, meetIt] of [
    ['that Kaneo refuses for good', (t) => failComments(t, t.first, 400)],
    ['that is deleted while Kaneo fails', (t) => {
      deleteCard(t, t.first);
      failComments(t, t.first, 500);
    }],
    ['that is deleted', (t) => deleteCard(t, t.first)],
  ]) {
    test(`the details of a sub-ticket ${what} are on its parent, and it is asked for no more`, async () => {
      const t = await rig();
      await writeStep(t, 'built');
      meetIt(t);
      await writeStep(t, 'reviewed');
      const onParent = () => ['built', 'reviewed', 'fixed'].map((text) => timesOn(t, parentOf(t), `KAN-2: ${text} $`));
      assert.deepEqual(onParent(), [1, 1, 0]);
      t.requests = [];
      await writeStep(t, 'fixed');
      assert.deepEqual([onParent(), requestsAbout(t, t.first)], [[1, 1, 1], []]);
      await t.start();
      await writeAgain(t);
      assert.deepEqual([onParent(), requestsAbout(t, t.first), t.listings()], [[1, 1, 1], [], 0]);
    });
  }

  test('a sub-ticket that one listing leaves out is written, and one that two leave out is gone', async () => {
    const t = await rig();
    t.missInListings(t.first, 1);
    await writeStep(t, 'built');
    assert.equal(timesOn(t, t.first, ' built $'), 1);
    const gone = await rig();
    gone.missInListings(gone.first, 2);
    await writeStep(gone, 'built');
    assert.deepEqual(commentsOn(gone, gone.first), []);
    const { details } = gone.build.ticket.story().subTickets;
    assert.equal(details['KAN-2'].isOnParent, true);
  });

  test('the parent fails once the sub-ticket is written: the same step again is on each of them once', async () => {
    const t = await rig();
    const works = failComments(t, parentOf(t), 500);
    await assert.rejects(writeStep(t, 'built'), { status: 500 });
    assert.equal(timesOn(t, t.first, ' built $'), 1);
    works();
    await writeStep(t, 'built');
    assert.deepEqual([timesOn(t, t.first, ' built $'), timesOn(t, parentOf(t), 'KAN-2: built')], [1, 1]);
  });

  test('what temper waits for is said on the parent, though Kaneo fails on the sub-ticket', async () => {
    const t = await rig();
    failComments(t, t.first, 500);
    await writeStep(t, 'built');
    await t.build.ticket.sayMeanwhile('temper waits for GitHub');
    assert.match(commentsOn(t, parentOf(t))[0], /\*\*Now:\*\* temper waits for GitHub/);
  });

  test('the story of a card that is not split has no new part, and one saved before the update is written', async () => {
    const t = await rig();
    await t.build.ticket.write({ now: 'at work', ...roleWorksOn(t.build.ticket.story(), null) });
    const file = storyFile(t.o, 'KAN-1');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(Object.keys(saved).toSorted(), Object.keys(newStory(0)).toSorted());
    delete saved.fullMemory;
    writeFileSync(file, JSON.stringify(saved));
    await t.start();
    await t.build.ticket.write({ now: 'the pull request is merged' });
    assert.match(commentsOn(t, parentOf(t))[0], /\*\*Now:\*\* the pull request is merged/);
  });
});

test('a story from before its sub-tickets had test runs is written, with none for them', async () => {
  const t = await rig();
  await writeStep(t, 'built');
  const file = storyFile(t.o, 'KAN-1');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  delete saved.testRuns;
  for (const details of Object.values(saved.subTickets.details)) delete details.testRuns;
  writeFileSync(file, JSON.stringify(saved));
  await t.start();
  await writeStep(t, 'reviewed');
  assert.deepEqual([timesOn(t, t.first, ' built $'), timesOn(t, t.first, ' reviewed $')], [1, 1]);
  assert.deepEqual([timesOn(t, t.first, 'TEST RUNS'), timesOn(t, parentOf(t), 'TEST RUNS')], [0, 0]);
});

describe('the log of a role on a sub-ticket that was cut off', () => {
  const SESSION = '0b7c6a52-6b1e-4f0e-9c55-1f0f3a1b2c3d';
  const AT_WORK = {
    kind: 'role', worker: { role: 'engineer', task: 1, round: 1 },
    soFar: { startCommit: 'a', sessions: [SESSION], failedTries: [], model: 'Sonnet', reason: 'it fits' },
  };

  const NOTHING_KNOWN = { worktree: '/work/repo', gates: [], tasks: [] };

  async function withoutLog() {
    const t = await rig();
    const home = tempDir('temper-cut-off-log-');
    const limits = { uploadLimitBytes: 1024 * 1024, treeLimitBytes: 1024 * 1024 };
    return { ...t, o: { ...t.o, home, env: { HOME: home }, limits } };
  }
  async function withLog() {
    const t = await withoutLog();
    const logs = join(t.o.home, '.claude', 'projects', 'app');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, `${SESSION}.jsonl`), '{}\n');
    return t;
  }
  // As the hook leaves it before the first command of the session.
  function leaveSnapshots({ o }) {
    mkdirSync(o.paths.cards, { recursive: true });
    writeFileSync(roleSessionFiles(o, SESSION).snapshots, '');
  }
  async function attach({ o, ctx, build: { card } }) {
    await writeStopped(o, ctx.board, card, await attachLogOfCutOffRole(o, ctx, card, AT_WORK, NOTHING_KNOWN));
  }
  async function writeReport(t) {
    const report = { at: 1, from: 'the Engineer (task 1)', sessionId: SESSION, text: 'done', ending: [], links: [] };
    const on = roleWorksOn(t.build.ticket.story(), 'KAN-2');
    await t.build.ticket.write(whereRoleWorks({ ...t.build.ticket.story(), ...on }, () => ({ reports: [report] })));
  }
  const timesAttached = (t) => timesOn(t, t.first, `Attached: [${SESSION}.jsonl.gz]`);

  test('is there with the entry that says so, once, and only its step is on the parent', async () => {
    const t = await withLog();
    await writeStep(t, 'starts');
    for (let n = 0; n < 2; n += 1) await attach(t);
    assert.deepEqual([timesAttached(t), timesOn(t, t.first, ', from the Engineer (task 1):')], [1, 1]);
    assert.deepEqual([timesOn(t, parentOf(t), 'KAN-2: The Engineer (task 1): was cut off'), timesOn(t, parentOf(t), ', from ')], [1, 0]);
  });

  test('is added to the report that is there without it', async () => {
    const t = await withLog();
    await writeReport(t);
    await attach(t);
    assert.deepEqual([timesAttached(t), timesOn(t, t.first, ', from the Engineer (task 1):')], [1, 1]);
  });

  const timesUnread = (t) => timesOn(t, t.first, `The log of this session can't be read: no log for session ${SESSION}.`);

  test('is said to be unread, once, when it is gone though the role ran a command', async () => {
    const t = await withoutLog();
    await writeStep(t, 'starts');
    leaveSnapshots(t);
    for (let n = 0; n < 2; n += 1) await attach(t);
    assert.deepEqual([timesUnread(t), timesOn(t, parentOf(t), 'TEST RUNS')], [1, 0]);
  });

  test('is not missed when this machine has nothing of the session, or when its test runs came with its report', async () => {
    const elsewhere = await withoutLog();
    await writeStep(elsewhere, 'starts');
    await attach(elsewhere);
    const t = await withoutLog();
    leaveSnapshots(t);
    await writeReport(t);
    await attach(t);
    assert.deepEqual([elsewhere, t].map((one) => timesOn(one, one.first, 'TEST RUNS')), [0, 0]);
  });
});

describe('the label of a role on a sub-ticket', () => {
  const isShown = (t) => labelsOn(t, t.first).includes('role:engineer');

  test('is on the sub-ticket only, and goes with the role', async () => {
    const t = await rig();
    await t.build.ticket.showRole('engineer', 'KAN-2');
    assert.deepEqual([isShown(t), labelsOn(t, parentOf(t))], [true, ['type:story']]);
    t.requests = [];
    await t.build.ticket.showRole('engineer', 'KAN-2');
    assert.deepEqual(t.requests, []);
    await t.build.ticket.hideRole();
    assert.equal(isShown(t), false);
  });

  test('that Kaneo fails to set or to take off is a note, and is tried again', async () => {
    const t = await rig();
    const { ticket } = t.build;
    const sets = failLabels(t, 'POST');
    await ticket.showRole('engineer', 'KAN-2');
    assert.equal(isShown(t), false);
    sets();
    await ticket.showRole('engineer', 'KAN-2');
    assert.equal(isShown(t), true);
    const takesOff = failLabels(t, 'DELETE');
    await ticket.hideRole();
    assert.equal(isShown(t), true);
    assert.equal(t.notes.filter((note) => /the label role:engineer on KAN-2 is not right: No\./.test(note)).length, 2);
    takesOff();
    await ticket.hideRole();
    assert.equal(isShown(t), false);
  });

  test('stops nothing when the sub-ticket is deleted', async () => {
    const t = await rig();
    await t.build.ticket.showRole('engineer', 'KAN-2');
    deleteCard(t, t.first);
    await t.build.ticket.hideRole();
    await t.build.ticket.showRole('reviewer', 'KAN-2');
    await t.build.ticket.hideRole();
  });

  test('goes to the parent when the details do in the middle of the role, and goes with the role there too', async () => {
    const t = await rig();
    const { ticket } = t.build;
    const showWhereItWorks = () => ticket.showRole('engineer', subTicketOfRole(ticket.story()));
    await writeStep(t, 'starts');
    await showWhereItWorks();
    assert.equal(isShown(t), true);
    failComments(t, t.first, 400);
    await writeStep(t, 'has filled its memory');
    await showWhereItWorks();
    assert.deepEqual([isShown(t), labelsOn(t, parentOf(t))], [false, ['type:story', 'role:engineer']]);
    await ticket.hideRole();
    assert.deepEqual(labelsOn(t, parentOf(t)), ['type:story']);
  });

  test('that an ended temper left is taken off, but not while its parent is being built', async () => {
    const t = await rig();
    for (const { id } of t.pieces) t.fake.state.addRelation(parentOf(t).id, id, 'subtask');
    await t.build.ticket.showRole('engineer', 'KAN-2');
    await t.readBoard();
    const { build } = t;
    await takeOldRolesOff(t.o, { build }, t.ctx);
    await takeOldRolesOff(t.o, { build }, { ...t.ctx, cards: [] });
    assert.equal(isShown(t), true, 'also when one listing leaves the parent out');
    await takeOldRolesOff(t.o, { build: null }, t.ctx);
    assert.deepEqual(labelsOn(t, t.first), ['sub-ticket', 'type:story']);
  });
});
