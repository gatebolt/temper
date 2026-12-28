import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { designPath, planPath } from '../lib/team/core/card-files.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { readStopSteps } from '../lib/watch/stop-steps.ts';
import { alive } from './helpers/alive.mjs';
import {
  architectOf, bash, cleanReview, CODE, commit, engineerOf, GATE, GOOD_WORK, HANG, planOf, report, SKILLS, teamScript, TEST,
  TWO_TASKS, workOnTwoTasks, writeFile,
} from './helpers/build-rig.mjs';
import { atEachWrite } from './helpers/each-write.mjs';
import { asksUser, edit, session } from './helpers/fix-sessions.mjs';
import { longCall, MINUTE } from './helpers/quiet-role.mjs';
import { gate } from './helpers/role-rig.mjs';
import { DOWN, moveUnseen, watchUntilStopped } from './helpers/stopped-watcher.mjs';
import { kill, pullRequests, rolesThatRan, stopWatchers } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, git, setup, story } from './helpers/watch-setup.mjs';

const SLUG = 'kan-1-export-csv';
const SIZE = 210_000;
const FULL = { compact: SIZE };
const FILLS_UP = [FULL, HANG];
const TRIES = { tries: 300 };
const KILLED = 'temper was killed';
const SPLIT_REPORT = 6;
const REPORT_WITHOUT_FAILING_TEST = 3;
const HALF = "export const toCsv = () => 'half';";
const [FIRST, SECOND] = TWO_TASKS;
const QUOTES = { code: 'lib/export/quotes.ts', test: 'test/export-quotes.test.ts', criteria: 'C2' };
const PLANNED = ['architect card', 'tech-lead card'];
const LEFT_BY_REVIEWER = 'export const tried = true;';
const DESIGN_FOR_TWO = workOnTwoTasks()['architect card'];

afterEach(stopWatchers);

const poll = (t) => runCycle(t.opts);
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
const timesRan = (t, worker) => rolesThatRan(t).filter((ran) => ran === worker).length;
const untilRole = (t, worker, times = 1) =>
  pollUntil(t, () => timesRan(t, worker) === times, `${worker} to start for time ${times}`);
const isLetGo = (t) => memoOf(t.opts).build === null;
const untilBlocked = (t, needsYou = 1) =>
  pollUntil(t, () => t.columnNow('s') === 'Blocked' && isLetGo(t) && t.needsYou('s').length === needsYou, 'the card to be Blocked');
const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', SLUG);
const progressOf = (t) => t.comment('s', 'PROGRESS');
const statusOf = (t) => t.comment('s', 'STATUS');
const notesOf = (t) => t.comment('s', 'NOTES');
const fullOnCard = (t) => count(progressOf(t), '- temper: memory full');
const whatTemperDid = (t) =>
  [...t.events().matchAll(/note — the memory of (.*) was full, at 210000 tokens: (.*)$/gm)].map(([, who, did]) => `${who}: ${did}`);
const untilFull = (t, times) => pollUntil(t, () => whatTemperDid(t).length === times, `full memory ${times}`);
const roundsOf = (t, worker) => t.prompts()
  .map((prompt) => /\/handoffs\/[^./]+\.[^./]+\.r(\d+)\./.exec(prompt)[1])
  .filter((_, i) => rolesThatRan(t)[i] === worker);
const savedAt = (t) => /memory full, .* tokens, [\da-f]+\.\.([\da-f]+)/.exec(progressOf(t))[1];
const inRepo = (t, ...args) => git(['-C', worktreeOf(t), ...args]);
const setScript = (t, work) => writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));

async function building(work) {
  const t = await setup({ cards: [story()], gates: GATE });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  setScript(t, typeof work === 'function' ? work(t) : work);
  return t;
}

const splitsInto = (into, ...tasks) => session(
  writeFile(planPath(SLUG), planOf(...tasks)), commit(planPath(SLUG)),
  report(SPLIT_REPORT, ['tasks: 4', `tasks: ${tasks.length}`], ['split-into: 2', `split-into: ${into}`]),
);

// Its code was on the branch before this session, so its test can no longer fail before code.
const finishes = (task) =>
  [...engineerOf(task).slice(0, -1), report(REPORT_WITHOUT_FAILING_TEST, [TEST, task.test])];

// The Engineer of the only task fills up before its first commit, and the Tech lead splits the task in two.
const splitCard = (engineerAfter, techLeadAfter = [splitsInto(2, FIRST, SECOND)]) => ({
  'architect card': DESIGN_FOR_TWO,
  'tech-lead card': [session(...GOOD_WORK['tech-lead card']), ...techLeadAfter],
  'engineer 1': [[writeFile(CODE, HALF), ...FILLS_UP], ...engineerAfter],
  'reviewer 1': [HANG],
});

describe('an Engineer whose memory is full', { concurrency: 1 }, () => {
  test('its task is split, and the card ends in a pull request with every task reviewed', async () => {
    const t = await building({
      ...workOnTwoTasks(),
      'architect card': session(...architectOf(...TWO_TASKS, QUOTES)),
      'tech-lead card': [workOnTwoTasks()['tech-lead card'], splitsInto(2, ...TWO_TASKS, QUOTES)],
      'engineer 2': [[writeFile(SECOND.code, HALF), ...FILLS_UP], session(...finishes(SECOND))],
      'engineer 3': session(...engineerOf(QUOTES)),
      'reviewer 3': session(...cleanReview),
    });
    await untilRole(t, 'reviewer 3');
    const saved = savedAt(t);
    assert.equal(inRepo(t, 'show', `${saved}:${SECOND.code}`), HALF);
    const [, commits] = /Memory full:\n[^`]*size: 210000 tokens\ncommits: \S+\.\.(\S+)/.exec(notesOf(t));
    assert.ok(commits.startsWith(saved) || saved.startsWith(commits), `${commits} in the note, ${saved} in PROGRESS`);
    await pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
    assert.deepEqual(rolesThatRan(t), [
      ...PLANNED, 'engineer 1', 'reviewer 1', 'engineer 2', 'tech-lead card', 'engineer 2', 'reviewer 2', 'engineer 3',
      'reviewer 3', 'tech-writer card', 'qa card', 'check card',
    ]);
    assert.deepEqual(roundsOf(t, 'engineer 2'), ['1', '1']);
    assert.match(progressOf(t), /- temper: memory full, engineer, task 2, round 1, at 210000 tokens, .*, then split\n- tech-lead, .*: answered, /);
    assert.match(statusOf(t), /The Engineer \(task 2\): was stopped by temper, as its memory was full/);
    assert.deepEqual(whatTemperDid(t), ['the Engineer (task 2): split']);
    assert.deepEqual([t.needsYou('s').length, pullRequests(t).length], [0, 1]);
  });

  test('on a split task without a commit, the user is asked, and the answer lets it carry on', async () => {
    const until = {};
    const t = await building((rig) => {
      until.answered = gate(rig);
      return splitCard([FILLS_UP, session(FULL, until.answered.closed, ...finishes(FIRST))]);
    });
    await untilBlocked(t);
    assert.match(t.needsYou('s')[0], /The Engineer \(task 1, round 1\) filled its memory, at 210000 tokens\. A session's memory was full before/);
    assert.match(t.needsYou('s')[0], /Answer:/);
    await t.say('s', 'Answer: Leave the quotes out.');
    await untilFull(t, 3);
    until.answered.open();
    await untilRole(t, 'reviewer 1');
    assert.deepEqual(whatTemperDid(t).map((said) => said.split(': ')[1]), ['split', 'ask-user', 'carry-on']);
    assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'tech-lead card', 'engineer 1', 'engineer 1', 'reviewer 1']);
    assert.deepEqual(roundsOf(t, 'engineer 1'), ['1', '1', '1']);
    assert.match(notesOf(t), /answer: Leave the quotes out\./);
    assert.equal(t.needsYou('s').length, 1);
  });

  test('when the user is asked, its uncommitted files are saved, and the answer brings the same round on', async () => {
    const more = "export const toCsv = () => 'more of it';";
    const t = await building(splitCard([[writeFile(CODE, more), ...FILLS_UP], [HANG]]));
    await untilBlocked(t);
    assert.equal(inRepo(t, 'show', `HEAD:${CODE}`), more);
    assert.doesNotMatch(inRepo(t, 'log', '-1', '--format=%B'), /Temper-Sessions/);
    assert.equal(inRepo(t, 'status', '--porcelain'), '');
    await t.say('s', 'Answer: Go on.');
    await untilRole(t, 'engineer 1', 3);
    assert.deepEqual(roundsOf(t, 'engineer 1'), ['1', '1', '1']);
    assert.match(progressOf(t), /- temper: stopped a round, since /);
  });

  test('on a split task with a commit of its own, the task is split again', async () => {
    const commits = [writeFile(CODE, `${HALF}\n`), commit(CODE), ...FILLS_UP];
    const t = await building(splitCard([commits], [splitsInto(2, FIRST, SECOND), [HANG]]));
    await untilRole(t, 'tech-lead card', 3);
    assert.deepEqual(whatTemperDid(t).map((said) => said.split(': ')[1]), ['split', 'split']);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('the user lets a task go on as it is, and the Tech lead leaves it whole', async () => {
    const leavesIt = session(report(SPLIT_REPORT, ['tasks: 4', 'tasks: 1'], ['split-into: 2', 'split-into: 1']));
    const t = await building(splitCard([[HANG]], [session(asksUser('tech-lead', 'Can task 1 go on as it is?')), leavesIt]));
    await untilBlocked(t);
    assert.match(t.needsYou('s')[0], /The Tech lead asks you:[^]*Can task 1 go on as it is\?/);
    await t.say('s', 'Answer: Go on as it is.');
    await untilRole(t, 'engineer 1', 2);
    assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'tech-lead card', 'tech-lead card', 'engineer 1']);
    assert.deepEqual(roundsOf(t, 'engineer 1'), ['1', '1']);
    assert.equal(count(notesOf(t), 'Split task:'), 1);
    assert.equal(t.needsYou('s').length, 1);
  });
});

describe('a role other than the Engineer whose memory is full', { concurrency: 1 }, () => {
  test('a fresh Reviewer goes on in the same round, and no try is counted', async () => {
    const t = await building({ 'reviewer 1': [FILLS_UP, session(...cleanReview)], 'tech-writer card': [HANG] });
    await untilRole(t, 'tech-writer card');
    assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'reviewer 1', 'reviewer 1', 'tech-writer card']);
    assert.deepEqual(roundsOf(t, 'reviewer 1'), ['1', '1']);
    assert.match(notesOf(t), /Memory full:\nfrom: watcher\nto: reviewer\n/);
    assert.match(progressOf(t), /memory full, reviewer, task 1, round 1, .*, then fresh\n- reviewer, task 1, round 1: passed/);
    assert.doesNotMatch(progressOf(t), /, failed /);
    assert.doesNotMatch(statusOf(t), /second try/);
  });

  test('a fresh Tech writer that fills up twice with a change in between finishes in that session, and the next role is judged afresh', async () => {
    const until = {};
    const t = await building((rig) => {
      Object.assign(until, { first: gate(rig), second: gate(rig) });
      const writes = report(0, ['- docs/export.md\n', ''], edit('tech-writer', /findings:\n- .*\n/, ''));
      return {
        'tech-writer card': [FILLS_UP, session(FULL, until.first.closed, writeFile('README.md', '# exports CSV'), FULL,
          until.second.closed, commit('README.md'), writes)],
        'qa card': [FILLS_UP, [HANG]],
      };
    });
    await untilFull(t, 2);
    until.first.open();
    await untilFull(t, 3);
    until.second.open();
    await untilRole(t, 'qa card', 2);
    assert.match(progressOf(t), /- tech-writer, .*round 1: passed/);
    assert.deepEqual(whatTemperDid(t), [
      'the Tech writer: fresh', 'the Tech writer: carry-on', 'the Tech writer: carry-on', 'QA: fresh',
    ]);
    assert.equal(timesRan(t, 'tech-writer card'), 2);
    assert.deepEqual([fullOnCard(t), t.needsYou('s').length], [2, 0]);
  });

  test('a fresh Reviewer that fills up twice with nothing new stops the card', async () => {
    const until = {};
    const t = await building((rig) => {
      until.first = gate(rig);
      return { 'reviewer 1': [FILLS_UP, [FULL, until.first.closed, ...FILLS_UP]] };
    });
    await untilFull(t, 2);
    until.first.open();
    await untilBlocked(t);
    assert.match(t.needsYou('s')[0],
      /The Reviewer \(task 1, round 1\) filled its memory again, at 210000 tokens\. Since the time before it has made no new commit and changed no file\./);
    assert.match(t.needsYou('s')[0], /Answer:/);
    assert.deepEqual(whatTemperDid(t).map((said) => said.split(': ')[1]), ['fresh', 'carry-on', 'ask-user']);
  });

  for (const [what, putsBack, assertThen] of [
    ['puts back the test file that the full one changed, and the card goes on', [bash(`git checkout -- ${TEST}`)], async (t) => {
      await untilRole(t, 'tech-writer card');
      assert.deepEqual(t.needsYou('s'), []);
    }],
    ['leaves the test file that the full one changed, and the card stops and names it', [], async (t) => {
      await untilBlocked(t);
      assert.match(t.needsYou('s')[0], /After the Reviewer \(task 1\), these files are changed but not committed/);
      assert.ok(t.needsYou('s')[0].includes(TEST));
      assert.equal(timesRan(t, 'tech-writer card'), 0);
    }],
  ]) {
    test(`a fresh Reviewer ${what}`, async () => {
      const t = await building({
        'reviewer 1': [[writeFile(TEST, LEFT_BY_REVIEWER), ...FILLS_UP], session(...putsBack, ...cleanReview)],
        'tech-writer card': [HANG],
      });
      await untilRole(t, 'reviewer 1', 2);
      assert.match(notesOf(t), /Put back each file with uncommitted changes that your role may not change\./);
      await assertThen(t);
    });
  }
});

describe('a role that is done or gone when its memory is seen to be full', { concurrency: 1 }, () => {
  const LOCK = { sh: 'touch "$(git rev-parse --git-path index.lock)"' };
  const ENDS_WELL = (t) => ({ onTerm: { file: join(t.base, 'ended'), ms: 0, code: 0 } });
  test('the report of an Engineer that still prints its last lines counts, and its task is not split', async () => {
    const t = await building({
      'engineer 1': [...SKILLS, ...GOOD_WORK['engineer 1'], ...FILLS_UP],
      'reviewer 1': [HANG],
    });
    await untilRole(t, 'reviewer 1');
    assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'reviewer 1']);
    assert.match(statusOf(t), /The Engineer \(task 1\): Added the CSV export/);
    assert.deepEqual(whatTemperDid(t), ['the Engineer (task 1): split']);
    assert.deepEqual([fullOnCard(t), t.needsYou('s').length], [0, 0]);
  });

  for (const [what, first, last] of [
    ['leaves the lock of git behind', () => [], [LOCK]],
    ['ends with code 0 as temper stops it', (t) => [ENDS_WELL(t)], []],
  ]) {
    test(`its report counts when it ${what}`, async () => {
      const t = await building((rig) => ({
        'engineer 1': [session(...GOOD_WORK['engineer 1']), [HANG]],
        'reviewer 1': [...SKILLS, ...first(rig), report(), ...last, ...FILLS_UP],
      }));
      // The note for its next round is a commit, which needs the lock.
      await untilRole(t, 'engineer 1', 2);
      assert.deepEqual(rolesThatRan(t), [...PLANNED, 'engineer 1', 'reviewer 1', 'engineer 1']);
      assert.deepEqual(roundsOf(t, 'engineer 1'), ['1', '2']);
      assert.match(progressOf(t), /- reviewer, task 1, round 1: blocking R1, /);
      assert.match(statusOf(t), /The Reviewer \(task 1\): The export does not quote a comma/);
      assert.doesNotMatch(statusOf(t), /was stopped by temper/);
      assert.equal(whatTemperDid(t).length, 1);
      assert.deepEqual([fullOnCard(t), t.needsYou('s').length], [0, 0]);
    });
  }

  test('a crash before temper saw the full memory is settled as a crash', async () => {
    const t = await building({ 'engineer 1': [[FULL, { exit: 1 }], [HANG]] });
    await untilRole(t, 'engineer 1');
    await waitFor(() => !memoOf(t.opts).build.isRunning(), 'the Engineer to crash');
    await untilRole(t, 'engineer 1', 2);
    assert.match(notesOf(t), /Crashed:\n[^`]*attempt: 2 of 2/);
    assert.deepEqual([fullOnCard(t), whatTemperDid(t)], [0, []]);
  });
});

describe('temper, Kaneo or the user gets in between', { concurrency: 1 }, () => {
  async function killedWhen(t, isReached, what) {
    t.fetch = async (url, init) => {
      if (isReached()) throw new Error(KILLED);
      return globalThis.fetch(url, init);
    };
    await waitFor(() => poll(t).then(() => false, isReached), what, TRIES);
    await kill(t);
    t.fetch = globalThis.fetch;
  }

  const SPLIT = { work: splitCard([[HANG]], [[HANG]]), full: 'engineer 1', next: 'tech-lead card' };
  const FRESH = { work: { 'architect card': [FILLS_UP, [HANG]] }, full: 'architect card', next: 'architect card' };
  for (const [then, { work, full, next }] of [['split', SPLIT], ['fresh', FRESH]]) {
    test(`killed before the event is on the card, then ${then}: the same role goes on in the same round`, async () => {
      const t = await building(work);
      await killedWhen(t, () => whatTemperDid(t).length === 1, 'the role to be stopped');
      assert.equal(fullOnCard(t), 0);
      await untilBlocked(t);
      assert.match(t.needsYou('s')[0], /temper stopped while .* was at work\./);
      await t.move('s', 'Ready');
      await untilRole(t, full, 2);
      assert.deepEqual(roundsOf(t, full), ['1', '1']);
      assert.match(notesOf(t), /Cut off:/);
      assert.equal(fullOnCard(t), 0);
    });

    test(`killed once the event is on the card, then ${then}: it goes on from there, and the event is there once`, async () => {
      const t = await building(work);
      await killedWhen(t, () => fullOnCard(t) === 1, 'the event to be on the card');
      const ran = timesRan(t, next);
      await untilBlocked(t);
      assert.match(t.needsYou('s')[0], /temper stopped between two steps\./);
      await t.move('s', 'Ready');
      await untilRole(t, next, ran + 1);
      assert.equal(rolesThatRan(t).at(-1), next);
      assert.match(notesOf(t), /Memory full:/);
      assert.equal(fullOnCard(t), 1);
    });
  }

  test('Kaneo refuses each write once from the stop on: one event, and one note for the next role', async () => {
    const until = {};
    const t = await building((rig) => {
      until.refusing = gate(rig);
      return { 'architect card': [[until.refusing.closed, ...FILLS_UP], [HANG]] };
    });
    await untilRole(t, 'architect card');
    const refused = atEachWrite(t, async () => new Response('{"message":"down"}', { status: 503 }));
    until.refusing.open();
    // As the watcher does, which polls again after an outage.
    const pollAgain = () => poll(t).catch((err) => { if (err.status !== 503) throw err; });
    await waitFor(async () => (await pollAgain(), timesRan(t, 'architect card') === 2), 'the fresh Architect to start', TRIES);
    assert.ok(refused.size > 3, [...refused].join('\n'));
    assert.equal(fullOnCard(t), 1);
    const notes = inRepo(t, 'log', '--format=%H', '--', `.scratch/${SLUG}/notes`).split('\n');
    assert.equal(notes.filter(Boolean).length, 1);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('the user moves the card during the stop, and from Ready the Tech lead is next', async () => {
    const t = await building((rig) => {
      const work = splitCard([[HANG]], [[HANG]]);
      const [[writes, ...fills], ...others] = work['engineer 1'];
      const endsSlowly = { onTerm: { file: join(rig.base, 'ended'), ms: 200 } };
      return { ...work, 'engineer 1': [[endsSlowly, writes, ...fills], ...others] };
    });
    let isMoved = false;
    const moving = waitFor(() => whatTemperDid(t).length === 1, 'the full memory', { everyMs: 5, tries: 12_000 }).then(() => {
      moveUnseen(t, 'Backlog');
      isMoved = true;
    });
    await pollUntil(t, () => isMoved && isLetGo(t), 'the card to be let go');
    await moving;
    assert.deepEqual([t.columnNow('s'), t.needsYou('s').length, fullOnCard(t)], ['Backlog', 0, 1]);
    assert.equal(timesRan(t, 'tech-lead card'), 1);
    await t.move('s', 'Ready');
    await untilRole(t, 'tech-lead card', 2);
    assert.equal(timesRan(t, 'engineer 1'), 1);
    assert.equal(fullOnCard(t), 1);
  });

  test('temper stop after the user is to be asked says that the work was saved already', async () => {
    const until = {};
    const t = await building((rig) => {
      Object.assign(until, { first: gate(rig), second: gate(rig) });
      const draft = writeFile(designPath(SLUG), 'half a design');
      return { 'architect card': [FILLS_UP, [FULL, until.first.closed, draft, FULL, until.second.closed, ...FILLS_UP]] };
    });
    const { net, stop } = watchUntilStopped(t);
    net.answer = () => (whatTemperDid(t).length === 4 ? DOWN() : null);
    const untilSaid = (times) => waitFor(() => whatTemperDid(t).length === times, `full memory ${times}`);
    await untilSaid(2);
    until.first.open();
    await untilSaid(3);
    until.second.open();
    await untilSaid(4);
    await waitFor(() => t.events().includes('watch: waiting — Kaneo unreachable'), 'the outage to be noticed');
    await stop();
    assert.equal(whatTemperDid(t).at(-1), 'the Architect: ask-user');
    const steps = readStopSteps(t.home).filter(({ kind }) => kind === 'step').map(({ text }) => text);
    assert.ok(steps.some((step) => step.startsWith('Saving its unfinished work... it was saved already')), steps.join('\n'));
  });
});

describe('a look of the Investigator at the role that fills up', { concurrency: 1 }, () => {
  async function lookedAtWhileFull(architectBefore, times) {
    const rig = {};
    const t = await building((made) => {
      rig.call = longCall(made);
      const before = architectBefore(made, rig);
      const quiet = [...before.actions, rig.call.action, ...FILLS_UP];
      return { 'architect card': [...before.sessions, quiet, [HANG]], 'investigator card': [HANG] };
    });
    await rig.untilQuiet?.(t);
    await pollUntil(t, rig.call.hasStarted, 'the Architect to be quiet');
    await poll(t);
    writeFileSync(t.clockFile, String(15 * MINUTE));
    await untilRole(t, 'investigator card');
    rig.call.end();
    await untilFull(t, times);
    return t;
  }
  const lookOnCard = (t) => t.comment('s', 'INVESTIGATIONS');
  const lastSessions = (t) => t.calls().slice(-2);

  test('is stopped with it, and INVESTIGATIONS says why', async () => {
    const t = await lookedAtWhileFull(() => ({ sessions: [], actions: [] }), 1);
    const stopped = lastSessions(t);
    await untilRole(t, 'architect card', 2);
    assert.deepEqual(stopped.map(({ pid }) => alive(pid)), [false, false]);
    assert.match(lookOnCard(t), /^temper did: stopped it, as its memory was full$/m);
    assert.doesNotMatch(progressOf(t), /, failed /);
  });

  test('is stopped with it when the user is asked, as temper stopped work on the card', async () => {
    const t = await lookedAtWhileFull((made, rig) => {
      const first = gate(made);
      rig.untilQuiet = async (t) => { await untilFull(t, 2); first.open(); };
      return { sessions: [FILLS_UP], actions: [FULL, first.closed] };
    }, 3);
    await untilBlocked(t);
    assert.match(lookOnCard(t), /^temper did: stopped it, as temper stopped work on this card$/m);
  });
});
