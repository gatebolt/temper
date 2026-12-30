import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { withSplitMade } from '../lib/team/core/decisions/pieces.ts';
import { progressLines } from '../lib/team/core/ticket/progress.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { placeOnCard } from '../lib/team/progress-on-card.ts';
import { progressOnCard } from '../lib/team/ticket-writer.ts';
import { claimed, refuseEdits, sessionIds } from './helpers/build-checks.mjs';
import {
  BRANCH, closeBuildRigs, FAILS, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, SKILLS, DONE,
} from './helpers/build-rig.mjs';
import { commitFiles, git } from './helpers/card-repo.mjs';
import { asksUser, session } from './helpers/fix-sessions.mjs';
import { eventsBefore, FIRST_PIECE, followSplit, splitInto } from './helpers/split-card.ts';
import { waitFor } from './helpers/wait-for.mjs';
import { planWith } from './helpers/follow-card.ts';

before(openBuildRigs);
after(closeBuildRigs);

const KANEO_DOWN = new KaneoError({ status: 503, code: undefined, message: 'Kaneo is down' });
const TEAM = ['architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];
const ARCHITECT = GOOD_WORK['architect card'];
const ARCHITECT_ASKS = session(asksUser('architect'));
const ARCHITECT_REFUSED = [...SKILLS, ...ARCHITECT.slice(0, 2), report(0, ['files: 4', 'files: 4\ncolour: red']), DONE];
const NOW_ARCHITECT = { role: 'architect', task: 'card', round: 1 };

const short = (commit) => commit.slice(0, 12);
const held = (t) => t.m.stoppedCards.get(t.task.id);
const workersIn = (events) => events.filter(({ kind }) => kind === 'round').map(({ name }) => `${name.role} ${name.task}`);
const lineIn = (lines, key) => lines.find((line) => line.startsWith(`${key}: `));

function read(lines) {
  assert.ok(lines, 'there is a PROGRESS');
  const place = readProgress(lines);
  assert.equal(place.refused, undefined);
  return place;
}

const linesOnCard = (t) => progressOnCard(t.fake.state.comments, t.o.keys.botUser().id);
const placeNow = (t) => read(linesOnCard(t));

// As they are once they have been on a card.
const recorded = (events) =>
  read(progressLines({ ticket: 'KAN-1', branch: BRANCH, events, now: { kind: 'temper' }, because: '', next: '' })).events;

// Each PROGRESS that Kaneo took, with the roles that had run by then.
function recordProgress(t) {
  const written = [];
  const { board } = t.ctx;
  for (const method of ['comment', 'editComment']) {
    const send = board[method];
    board[method] = async (id, text) => {
      const answer = await send(id, text);
      if (text.includes('**PROGRESS**')) written.push({ lines: linesOnCard(t), roles: rolesThatRan(t) });
      return answer;
    };
  }
  return written;
}

async function pollInOutage(t, times) {
  for (let i = 0; i < times; i += 1) await assert.rejects(t.poll(), /Kaneo/);
}

const untilOutage = (t) => waitFor(() => t.poll().then(() => false, () => true), 'temper to meet the outage');

async function goesOn(t) {
  await t.usersBoard.moveCard(t.task.id, 'In Progress');
  assert.notEqual(await t.claim(), null);
}

function refuseMovesToBlocked(t, times) {
  const { board } = t.ctx;
  const { moveCard } = board;
  const seen = [];
  board.moveCard = async (id, column, why) => {
    if (column !== 'Blocked' || seen.length === times) return moveCard(id, column, why);
    seen.push(linesOnCard(t));
    throw KANEO_DOWN;
  };
  return seen;
}

test('PROGRESS is right after every step of a whole build', async () => {
  const t = await claimed();
  const written = recordProgress(t);
  await t.finish();
  assert.deepEqual(rolesThatRan(t), TEAM);
  for (const [index, worker] of TEAM.entries()) {
    const atStart = written.findLast(({ roles }) => roles.length === index);
    const { events, now } = read(atStart.lines);
    assert.deepEqual([now.kind, `${now.worker?.role} ${now.worker?.task}`], ['role', worker]);
    assert.deepEqual(now.soFar.sessions, [sessionIds(t)[index]]);
    assert.deepEqual(workersIn(events), TEAM.slice(0, index));
  }
  assert.equal(lineIn(written[0].lines, 'because'), 'because: temper has claimed the card');
  assert.equal(lineIn(written[0].lines, 'next'), 'next: the Architect');
  assert.equal(read(written[0].lines).now.kind, 'temper');

  const finished = t.m.finishedCards.get(t.task.id);
  const { ticket, branch, events, now } = placeNow(t);
  assert.deepEqual([ticket, branch], ['KAN-1', BRANCH]);
  assert.deepEqual(events, recorded(finished.progress.events));
  assert.deepEqual(new Set(events.map(({ kind }) => kind)), new Set(['round', 'base-merged', 'scratch-cleared']));
  assert.deepEqual(now, { kind: 'done', tip: short(finished.tipAtHandOver.commit) });
  assert.equal(lineIn(linesOnCard(t), 'next'), 'next: you merge the pull request');
});

describe('while Kaneo fails', { concurrency: 3 }, () => {
  test('a step that Kaneo has half taken stays in PROGRESS, and no next role starts', async () => {
    const t = await claimed({ work: { 'tech-lead card': [HANG] } });
    await t.untilRunning('architect card');
    const kaneoIsBack = refuseEdits(t, KANEO_DOWN, (text) => text.includes('**REPORTS**'));
    await untilOutage(t);
    for (let i = 0; i < 3; i += 1) {
      assert.deepEqual(workersIn(placeNow(t).events), ['architect card']);
      await pollInOutage(t, 1);
    }
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    kaneoIsBack();
    await t.untilRunning('tech-lead card');
    assert.deepEqual(workersIn(placeNow(t).events), ['architect card']);
  });

  test('a step that Kaneo has half taken stays in PROGRESS and in the story file when the user then moves the card', async () => {
    const t = await claimed();
    await t.untilRunning('architect card');
    const editsWorkAgain = refuseEdits(t, KANEO_DOWN, (text) => text.includes('**REPORTS**'));
    await untilOutage(t);
    assert.deepEqual(workersIn(placeNow(t).events), ['architect card']);
    editsWorkAgain();
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    const { board } = t.ctx;
    const { columnOf } = board;
    board.columnOf = async () => {
      throw KANEO_DOWN;
    };
    const written = recordProgress(t);
    for (let i = 0; i < 3; i += 1) {
      await pollInOutage(t, 1);
      assert.match(t.comment('REPORTS'), /from the Architect/);
      assert.deepEqual(workersIn(placeNow(t).events), ['architect card']);
      assert.deepEqual(workersIn(read(JSON.parse(readFileSync(t.storyFile, 'utf8')).progress).events), ['architect card']);
    }
    board.columnOf = columnOf;
    await t.finish();
    for (const { lines } of written) assert.deepEqual(workersIn(read(lines).events), ['architect card']);
    assert.equal(placeNow(t).now.kind, 'stopped');
  });

  test('after a role, no next role starts, and PROGRESS is right once Kaneo is back', async () => {
    const t = await claimed({ work: { 'tech-lead card': [HANG] } });
    await t.untilRunning('architect card');
    const kaneoIsBack = refuseEdits(t, KANEO_DOWN);
    await untilOutage(t);
    await pollInOutage(t, 2);
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    assert.deepEqual(placeNow(t).now.worker, NOW_ARCHITECT);
    kaneoIsBack();
    await t.untilRunning('tech-lead card');
    const { events, now } = placeNow(t);
    assert.deepEqual([workersIn(events), now.worker.role], [['architect card'], 'tech-lead']);
  });
});

test('a second try has the refused one under now, and says why there is one', async () => {
  const t = await claimed({ work: { 'architect card': [ARCHITECT_REFUSED, [HANG]] } });
  await t.pollUntil(() => rolesThatRan(t).length === 2, 'the second try to start');
  const { events, now } = placeNow(t);
  assert.deepEqual([events, now.worker, now.soFar.sessions], [[], NOW_ARCHITECT, sessionIds(t)]);
  assert.deepEqual(now.soFar.failedTries.map(({ sessionId }) => sessionId), sessionIds(t).slice(0, 1));
  assert.match(now.soFar.failedTries[0].why, /colour/);
  assert.equal(lineIn(linesOnCard(t), 'because'), 'because: its last report was refused');
});

describe('a stop writes what temper holds', { concurrency: 3 }, () => {
  const AS_NEEDS_YOU_SAYS = 'because: temper stopped, as its NEEDS YOU comment says';
  const toBacklog = (t) => t.usersBoard.moveCard(t.task.id, 'Backlog');
  for (const [what, architect, move, isAsked, because] of [
    ['in Blocked with a question', ARCHITECT_ASKS, () => {}, true, AS_NEEDS_YOU_SAYS],
    ['in Blocked without one', [FAILS], () => {}, false, AS_NEEDS_YOU_SAYS],
    ['when the user moves the card', [HANG], toBacklog, false, 'because: the card was moved to Backlog'],
  ]) {
    test(what, async () => {
      const t = await claimed({ work: { 'architect card': architect } });
      await t.say('Answer: to something else.');
      const older = t.fake.state.comments.at(-1).id;
      await t.untilRunning('architect card');
      await move(t);
      await t.finish();
      const { events, now } = placeNow(t);
      assert.deepEqual(events, recorded(held(t).progress.events));
      assert.equal(events.at(-1).kind, 'stopped');
      assert.deepEqual(now, { kind: 'stopped', tip: short(held(t).tipAtStop.commit), answersBefore: isAsked ? [older] : null });
      assert.equal(lineIn(linesOnCard(t), 'because'), because);
      assert.equal(lineIn(linesOnCard(t), 'next'), 'next: nothing');
    });
  }
});

describe('when the move to Blocked fails', { concurrency: 2 }, () => {
  test('PROGRESS is there before it, and is not sent again', async () => {
    const t = await claimed({ work: { 'architect card': [FAILS] } });
    const written = recordProgress(t);
    const seen = refuseMovesToBlocked(t, 2);
    await t.pollUntil((said) => said === 'finished', 'the build to finish', { retryOutages: true });
    assert.deepEqual(seen.map((lines) => read(lines).now.kind), ['stopped', 'stopped']);
    assert.equal(written.filter(({ lines }) => read(lines).now.kind === 'stopped').length, 1);
    assert.equal(placeNow(t).events.filter(({ kind }) => kind === 'stopped').length, 1);
    assert.equal(t.needsYou().length, 1);
  });

  test('and the user then moves the card, PROGRESS does not say that the question was put to the user', async () => {
    const t = await claimed({ work: { 'architect card': ARCHITECT_ASKS } });
    const seen = refuseMovesToBlocked(t, 1);
    await untilOutage(t);
    assert.deepEqual(read(seen[0]).now.answersBefore, []);
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await t.finish();
    assert.deepEqual([held(t).wayOn, placeNow(t).now.answersBefore], ['user-moved', null]);
  });
});

describe('a stopped card that goes on', { concurrency: 3 }, () => {
  test('and stops again before the commits of others count, keeps the commit of the first stop', async () => {
    const t = await claimed({ work: { 'tech-lead card': [FAILS] } });
    await t.finish();
    const { tip } = placeNow(t).now;
    const theirs = join(t.base, 'the-users-clone');
    git(t.base, 'clone', '-q', '-b', BRANCH, t.host.remote, theirs);
    const pushed = commitFiles(theirs, { 'lib/user.ts': 'export const theirs = 1;\n' }, 'fix: the user helps');
    git(theirs, 'push', '-q');
    t.github.setState({ fail: { 'pr ready': 'GraphQL: something is not allowed' } });
    await goesOn(t);
    await t.finish();
    assert.match(t.needsYou().at(-1), /something is not allowed/);
    assert.equal(git(t.worktree, 'rev-parse', 'HEAD'), pushed);
    assert.equal(placeNow(t).now.tip, tip);
    assert.deepEqual(placeNow(t).events.map(({ kind }) => kind), ['round', 'stopped', 'retried', 'stopped']);
  });

  test('is Blocked all the same when its next step can not be worked out', async () => {
    const t = await claimed({ work: { 'architect card': [FAILS] } });
    await t.finish();
    const ended = (role) => ({
      kind: 'round', startCommit: git(t.worktree, 'rev-parse', 'HEAD'), endCommit: git(t.worktree, 'rev-parse', 'HEAD'),
      handoff: { kind: 'done', role, task: 'card', round: 1, sessionId: sessionIds(t)[0], summary: 'Did it.', fields: {}, proof: [], findings: [], previous: [] },
    });
    held(t).progress = { plan: null, events: [ended('architect'), ended('tech-lead')] };
    await goesOn(t);
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou().at(-1), /there is no plan/);
    assert.deepEqual(placeNow(t).events.map(({ kind }) => kind), ['round', 'round', 'retried', 'stopped']);
  });

  test("names the answer's comment before the role starts, also when an earlier report was refused", async () => {
    const t = await claimed({ work: { 'architect card': [ARCHITECT_REFUSED, ARCHITECT_ASKS, [HANG]] } });
    await t.finish();
    await t.say('Answer: all of them.');
    const { id } = t.fake.state.comments.at(-1);
    const written = recordProgress(t);
    await goesOn(t);
    await t.pollUntil(() => rolesThatRan(t).length === 3, 'the Architect to go on');
    const beforeIt = written.filter(({ roles }) => roles.length === 2).map(({ lines }) => read(lines));
    assert.deepEqual(beforeIt.map(({ now }) => now.kind), ['temper', 'role']);
    for (const { events } of beforeIt) assert.deepEqual(events.at(-1), { kind: 'user-answered', comments: [id] });
    assert.equal(placeNow(t).now.soFar.failedTries.length, 1);
    assert.equal(lineIn(linesOnCard(t), 'because'), 'because: you answered');
  });
});

test('a card without a worktree has no PROGRESS', async () => {
  const t = await claimed();
  mkdirSync(join(t.ctx.clone, '.claude', 'worktrees', 'kan-1-export-csv'), { recursive: true });
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.equal(linesOnCard(t), null);
  assert.equal(t.comment('PROGRESS'), '');
});

test('a secret in a landing failure is not in PROGRESS, also when the text is cut inside it', () => {
  const on = { o: { secrets: () => [SECRET] }, card: { ticket: 'KAN-1' }, branch: BRANCH };
  const lengths = new Set();
  for (let before = 3_400; before <= 3_700; before += 1) {
    const failure = { reason: 'land-failed', detail: `${'x'.repeat(before)}${SECRET}${'y'.repeat(500)}` };
    const events = [{ kind: 'landing-failed', failure }];
    const { progress } = placeOnCard(on, { progress: { plan: null, events }, now: { kind: 'temper' }, next: null });
    assert.doesNotMatch(progress.join('\n'), /xh|hunter/);
    lengths.add(/x+/.exec(lineIn(progress, '- temper'))[0].length);
  }
  assert.ok(lengths.has(3_600) && !lengths.has(3_601), 'some are cut before the secret, some inside it and some after it');
});

const ON_CARD = { o: { secrets: () => [SECRET] }, card: { ticket: 'KAN-1' }, branch: BRANCH };
const piecesAfter = (events) =>
  placeOnCard(ON_CARD, { progress: { plan: planWith(FIRST_PIECE), events }, now: { kind: 'temper' }, next: null }).pieces;

test('the sub-tickets are on the card once they are made, and a card that is not split has none', () => {
  const walk = followSplit();
  assert.equal(piecesAfter(eventsBefore('tech-lead card r1', walk)), undefined);
  const split = eventsBefore('engineer 1 r1', walk);
  assert.equal(piecesAfter(split), undefined);
  assert.deepEqual(piecesAfter(withSplitMade(split, ['KAN-2', 'KAN-3'])), [
    { ticket: 'KAN-2', name: 'Export', state: 'being-built' },
    { ticket: 'KAN-3', name: 'Import', state: 'waiting' },
  ]);
});

test("a secret in a sub-ticket's name is not on the card", () => {
  const fields = splitInto(`2 points — Export ${SECRET} — C1, C2`, '3 points — Import — C3');
  const split = eventsBefore('engineer 1 r1', followSplit({ rounds: { 'tech-lead card r1': { fields } } }));
  const [{ name }] = piecesAfter(withSplitMade(split, ['KAN-2', 'KAN-3']));
  assert.match(name, /^Export ./);
  assert.ok(!name.includes(SECRET), name);
});
