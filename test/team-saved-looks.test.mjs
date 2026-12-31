import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { cardTicket, savedStory } from '../lib/team/card-ticket.ts';
import { roleWorksOn, storyOnParent, storyOnSubTicket } from '../lib/team/core/ticket/split-story.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { NOTHING_SEEN } from '../lib/team/full-memory.ts';
import { NO_LOOK } from '../lib/team/quiet-look.ts';
import { saveOldestLook } from '../lib/team/saved-looks.ts';
import { claimed, refuseEdits, sessionIds, WHY } from './helpers/build-checks.mjs';
import { closeBuildRigs, COST, GOOD_WORK, HANG, openBuildRigs, rolesThatRan } from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  assertRoleGoesOn, logOf, looksOnCard, looksStarted, nextLook, pass, pollTimes, quietArchitect, reportsFrom, SAYS_WORKING,
  stateOfCard, untilLookStarted,
} from './helpers/quiet-role.mjs';

const GOOD_ARCHITECT = session(...GOOD_WORK['architect card']);
const INVESTIGATOR = 'the Investigator, about the Architect';
const DOWN = new KaneoError({ status: 503, code: 'DOWN', message: 'Kaneo is down' });
const TOO_LARGE = new KaneoError({ status: 413, code: 'TOO_LARGE', message: 'too large' });
const LOOK_LEFT_OUT = /KAN-1 watch: note — the look at the Architect is not on the card: too large; its log is kept at (?<log>\S+)$/m;

before(openBuildRigs);
after(closeBuildRigs);

const isAboutALook = (text) => text.includes('Investigator');
const filesOf = (t, sessionId) => globSync(`${sessionId}.*`, { cwd: t.o.paths.cards });
const timeEntries = (t) => t.fake.state.timeEntries.length;

test("Kaneo fails while the look's log is uploaded", async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  const { upload } = t.ctx.board;
  let failed = 0;
  t.ctx.board.upload = async (cardId, file) => {
    if (file.name.endsWith('.jsonl.gz') && failed < 3) {
      failed += 1;
      throw new KaneoError({ status: 503, code: 'DOWN', message: 'Kaneo is down' });
    }
    return upload(cardId, file);
  };
  pass(t, 15);
  await t.pollUntil(() => looksOnCard(t) === 1, 'the look on the card', { retryOutages: true });
  await pollTimes(t, 2);
  assert.equal(failed, 3);
  assert.deepEqual([looksStarted(t), looksOnCard(t)], [1, 1]);
  assert.equal(reportsFrom(t, 'the Investigator, about the Architect'), 1);
  assert.equal(stateOfCard(t).costUsd, COST);
  await assertRoleGoesOn(t);
});

test('a look that Kaneo refuses for good is left out, and the role that it looked at goes on to its end', async () => {
  const { t, calls: [call] } = await quietArchitect(SAYS_WORKING, { lastly: GOOD_ARCHITECT });
  refuseEdits(t, TOO_LARGE, isAboutALook);
  pass(t, 15);
  await t.pollUntil(() => LOOK_LEFT_OUT.test(logOf(t)), 'the refusal');
  await assertRoleGoesOn(t);
  assert.ok(existsSync(LOOK_LEFT_OUT.exec(logOf(t)).groups.log));
  const [, look] = sessionIds(t);
  assert.equal(timeEntries(t), 1, 'the look did run');
  assert.deepEqual(filesOf(t, look), [`${look}.snapshots.jsonl`]);
  call.end();
  await t.untilRunning('tech-lead card');
  assert.deepEqual(rolesThatRan(t), ['architect card', 'investigator card', 'tech-lead card']);
  assert.deepEqual([reportsFrom(t, 'the Architect'), reportsFrom(t, INVESTIGATOR), looksOnCard(t)], [1, 0, 0]);
  assert.match(t.comment('PROGRESS'), /the Architect has finished/);
  assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
});

test('a look that is refused takes no other look with it', async () => {
  let story = newStory(0);
  const ticket = {
    story: () => story,
    write: async (changes) => {
      if (changes.steps.some(({ text }) => text.includes('the Architect'))) throw TOO_LARGE;
      story = { ...story, ...changes };
    },
    dropUnwritten() {},
  };
  const lookAt = (worker) => ({
    at: 0, worker, about: { role: 'engineer', task: 1 }, quietMinutes: 15, running: null,
    verdict: { result: 'failed', cause: 'no disk', evidence: [] }, stopBecause: null, temperDid: 'left-alone', session: null,
  });
  const posts = [];
  const build = {
    ticket, card: { ticket: 'KAN-1' }, o: { post: (line) => posts.push(line), secrets: () => [] }, m: {},
    look: { ...NO_LOOK, unsaved: [lookAt('the Architect'), lookAt('the Engineer')] }, seenMemory: NOTHING_SEEN,
  };
  while (build.look.unsaved.length > 0) build.look = await saveOldestLook(build, {}, { isLastChance: false });
  assert.deepEqual(story.steps.map(({ text }) => text), ['The Investigator looked at the Engineer, quiet for 15 minutes: failed, no disk']);
  assert.equal(story.investigations.length, 2, 'the card, and one look');
  assert.deepEqual(posts, ['KAN-1 watch: note — the look at the Architect is not on the card: too large']);
});

test('a look at a role that works on a sub-ticket is on that one, and only its cost is on the parent', async () => {
  let story = { ...newStory(0), ...roleWorksOn(newStory(0), 'KAN-2') };
  const ticket = { story: () => story, write: async (changes) => { story = { ...story, ...changes }; } };
  const ended = {
    exit: { code: 0, signal: null }, stoppedByWatcher: false, reportedError: false, errorText: '', versions: null, keys: [],
    usage: { input_tokens: 1, output_tokens: 1, cost_usd: COST }, startedAt: 0, endedAt: 1,
    context: { peakTokens: 0, windowTokens: null, compactions: [] },
  };
  const invocation = { sessionId: 'a-look', note: null, retryNotes: [] };
  const run = { at: 0, command: 'npm test', result: 'passed', isHidden: false };
  const testRuns = { at: 1, from: 'the Investigator, about the Engineer (task 1)', sessionId: 'a-look', runs: [run], problem: null };
  const look = {
    at: 0, worker: 'the Engineer (task 1)', about: { role: 'engineer', task: 1 }, quietMinutes: 15, running: null,
    verdict: { result: 'working', cause: 'a slow test', evidence: [] }, stopBecause: null, temperDid: 'left-alone',
    metOutage: false, session: { order: { invocation }, startMessage: 'look', ended, report: 'it works', log: null, testRuns },
  };
  const noFiles = async () => ({ links: [], missing: [] });
  const build = {
    ticket, card: { id: 'c1', ticket: 'KAN-1' }, o: { post() {}, secrets: () => [] }, m: { timeEntries: new Map() },
    files: { attachStartMessage: noFiles, attachHistory: noFiles, deleteLocalCopies() {} },
    look: { ...NO_LOOK, unsaved: [look] }, seenMemory: NOTHING_SEEN,
  };
  await saveOldestLook(build, { board: { timeEntry: async () => {} } }, { isLastChance: false });
  const onSubTicket = storyOnSubTicket('KAN-1', story, 'KAN-2');
  assert.equal(onSubTicket.investigations[0], 'card: KAN-2');
  assert.deepEqual([onSubTicket.investigations.length, onSubTicket.notes.length, onSubTicket.reports.length], [2, 1, 1]);
  assert.deepEqual(onSubTicket.testRuns, [testRuns]);
  const { steps, notes, reports, investigations } = storyOnParent('KAN-1', story);
  assert.deepEqual([steps.map(({ cost }) => cost), notes, reports, investigations], [[COST], [], [], []]);
  assert.match(steps[0].text, /^KAN-2: The Investigator looked at the Engineer \(task 1\)/);
});

test('a look that Kaneo refuses for good does not come back when the card is stopped right after it', async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  refuseEdits(t, TOO_LARGE, isAboutALook);
  pass(t, 15);
  await t.pollUntil(() => LOOK_LEFT_OUT.test(logOf(t)), 'the refusal');
  assert.doesNotMatch(readFileSync(t.storyFile, 'utf8'), /Investigator/, 'before anything else is written');
  const { unlabel } = t.ctx.board;
  let failed = 0;
  t.ctx.board.unlabel = async (...args) => {
    failed += 1;
    if (failed === 1) throw DOWN;
    return unlabel(...args);
  };
  await t.build.stop(t.ctx, WHY);
  assert.ok(failed > 0);
  assert.equal(reportsFrom(t, 'the Architect'), 1);
  assert.match(t.comment('PROGRESS'), /^now: stopped at /m);
  assert.doesNotMatch(readFileSync(t.storyFile, 'utf8'), /Investigator/);
  assert.equal(await t.column(), 'Blocked');
});

test('what Kaneo refuses for good takes no newer PROGRESS with it', async () => {
  const t = await claimed();
  const [card] = t.ctx.cards;
  const ticket = cardTicket(t.o, t.ctx.board, card, newStory(0));
  await ticket.write({ progress: ['now: the Architect'] });
  const kaneoIsBack = refuseEdits(t, DOWN);
  await assert.rejects(ticket.write({ progress: ['now: the Tech lead'] }), DOWN);
  kaneoIsBack();
  refuseEdits(t, TOO_LARGE);
  await assert.rejects(ticket.write({ now: 'the refused text' }), TOO_LARGE);
  ticket.dropUnwritten();
  const { progress, now } = savedStory(t.o, 'KAN-1');
  assert.deepEqual([progress, now], [['now: the Tech lead'], newStory(0).now]);
});

test('a saved look has its time entry, and its files are deleted', async () => {
  const { t } = await quietArchitect(SAYS_WORKING);
  await nextLook(t, 1);
  assert.equal(timeEntries(t), 1);
  assert.deepEqual(filesOf(t, sessionIds(t)[1]), []);
});

test('at a stop, a look whose files cannot be uploaded holds back neither itself nor the role', async () => {
  const { t } = await quietArchitect([HANG]);
  pass(t, 15);
  await untilLookStarted(t);
  t.ctx.board.upload = async () => { throw DOWN; };
  await t.build.stop(t.ctx, WHY);
  assert.deepEqual([reportsFrom(t, INVESTIGATOR), reportsFrom(t, 'the Architect')], [1, 1]);
  assert.match(t.comment('STATUS'), /the history of the look at the Architect is not attached: Kaneo is down\. It is kept at \S+/);
});

test('at a stop, a look that Kaneo could not take goes with the next write', async () => {
  const { t } = await quietArchitect([HANG]);
  pass(t, 15);
  await untilLookStarted(t);
  let refusals = 0;
  refuseEdits(t, DOWN, (text) => isAboutALook(text) && (refusals += 1) === 1);
  await t.build.stop(t.ctx, WHY);
  assert.match(logOf(t), /the look at the Architect is not on the card yet: Kaneo is down/);
  assert.deepEqual([looksOnCard(t), reportsFrom(t, INVESTIGATOR), reportsFrom(t, 'the Architect')], [1, 1, 1]);
  assert.equal(await t.column(), 'Blocked');
});
