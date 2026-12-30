import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { assertStopped, claimed, count, refuseEdits, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  BRANCH, closeBuildRigs, commit, COST, DONE, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, SKILLS,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';

const KANEO_DOWN = new KaneoError({ status: 503, code: undefined, message: 'comments are refused' });
const ARCHITECT = GOOD_WORK['architect card'];
const DESIGN_ONLY = ARCHITECT.slice(0, 2);
const GOOD = [...SKILLS, ...ARCHITECT, DONE];
const designThen = (...actions) => [...SKILLS, ...DESIGN_ONLY, ...actions, DONE];
const withKey = (key) => report(0, ['files: 4', `files: 4\n${key}: red`]);
const REFUSED = designThen(withKey('colour'));
const REFUSED_OTHERWISE = designThen(withKey('shape'));
const NO_REPORT = [DONE];
const TWO_ARCHITECTS = ['architect card', 'architect card'];
const BETWEEN_TRIES = 'between two tries of the Architect';

before(openBuildRigs);
after(closeBuildRigs);

const architects = (...sessions) => ({ work: { 'architect card': sessions, 'tech-lead card': [HANG] } });
// From the commit that added it, as .scratch/ is taken out of the branch later on.
const noteFileOf = (t, sessionId) => {
  const added = git(t.worktree, 'log', '--diff-filter=A', '--format=%H', '--name-only', '--', `.scratch/*/notes/*.${sessionId}.md`);
  const [commit, file] = added.split('\n').filter(Boolean);
  return git(t.worktree, 'show', `${commit}:${file}`);
};
const notAccepted = (t) => t.comment('REPORTS').split('\n').filter((line) => line.startsWith('report not accepted: '));
const localFilesOf = (t, sessionId) => readdirSync(t.o.paths.cards).filter((name) => name.startsWith(sessionId));

async function untilBetweenTries(t) {
  await t.pollUntil(() => t.build.current().phase === BETWEEN_TRIES, 'the first try to be over');
  assert.deepEqual(rolesThatRan(t), ['architect card']);
}

test('refused, then good: the card is ready to land, and the second session had the refusal above its job', async () => {
  const [qaReport] = GOOD_WORK['qa card'];
  const badReport = { ...qaReport, edits: [...qaReport.edits, ['docs: ', 'colour: red\ndocs: ']] };
  const t = await claimed({ work: { 'qa card': [[...SKILLS, badReport, DONE], [...SKILLS, qaReport, DONE]] } });
  await t.finish();
  assert.deepEqual(t.needsYou(), []);
  assert.deepEqual(await t.labels(), ['type:story', 'ready-to-land']);
  assert.deepEqual(rolesThatRan(t).slice(-3), ['qa card', 'qa card', 'check card']);
  const [firstNote, secondNote] = sessionIds(t).slice(-3, -1).map((id) => noteFileOf(t, id));
  assert.match(firstNote, /^QA level: 1\n/);
  assert.match(secondNote, /^Handoff refused:\n[^]*\nattempt: 2 of 2\nwhy: qa handoff: .*colour/);
  assert.ok(secondNote.endsWith(`\n\n${firstNote}`), secondNote);
  const notes = t.comment('NOTES');
  assert.ok(notes.includes(`, to QA:\n\`\`\`text\n${firstNote}\n`), notes);
  assert.ok(notes.includes(`, to QA (try 2 of 2):\n\`\`\`text\n${secondNote}\n`), notes);
});

describe('two tries that both fail stop the card with both reasons', { concurrency: 3 }, () => {
  const START = 'The Architect \\(the whole card, round 1\\) had two tries, and neither gave a report that temper can accept:\n```text\n';
  const NONE = 'it ended without writing a report';
  for (const [what, sessions, reasons] of [
    ['refused twice in different ways', [REFUSED, REFUSED_OTHERWISE], 'try 1: .*colour.*\ntry 2: .*shape.*'],
    ['refused, then no report', [REFUSED, NO_REPORT], `try 1: .*colour.*\ntry 2: ${NONE}`],
    ['refused, then a crash', [REFUSED, [{ stderr: 'it broke' }, { exit: 3 }]], 'try 1: .*colour.*\ntry 2: it crashed: it broke'],
    ['no report twice', [NO_REPORT, NO_REPORT], `try 1: ${NONE}\ntry 2: ${NONE}`],
  ]) {
    test(what, async () => {
      const t = await claimed(architects(...sessions, GOOD));
      await assertStopped(t, new RegExp(`${START}${reasons}\n\`\`\``));
      assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
      const refusals = reasons.split('\n').filter((reason) => !reason.includes('it crashed'));
      const told = refusals.map((reason) => reason.replace(/^try \d/, 'report not accepted')).join('\n');
      assert.match(notAccepted(t).join('\n'), new RegExp(`^${told}$`));
    });
  }
});

test('a reason over many lines is one line under the report', async () => {
  const [writeTest, runTest, ...rest] = GOOD_WORK['engineer 1'];
  const hidesResult = { bash: `${runTest.bash}\necho over` };
  const work = [writeTest, hidesResult, ...rest.map((action) => (action.bash === runTest.bash ? hidesResult : action))];
  const t = await claimed({ work: { 'engineer 1': [[...SKILLS, ...work, DONE], [HANG]] } });
  await t.pollUntil(() => rolesThatRan(t).length === 4, 'the second try to start');
  assert.match(notAccepted(t).join('\n'), /^report not accepted: .*you ran "node --test \S+ echo over", .*in a call of its own/);
});

describe('the second try', { concurrency: 4 }, () => {
  test('after no report lets the card go on', async () => {
    const t = await claimed(architects(NO_REPORT, GOOD));
    await t.untilRunning('tech-lead card');
    assert.deepEqual(rolesThatRan(t), [...TWO_ARCHITECTS, 'tech-lead card']);
    assert.match(t.comment('NOTES'), /to the Architect \(try 2 of 2\):\n```text\nHandoff refused:\n[^]*why: it ended without writing a report\n```/);
  });

  test('starts although the first one left a file uncommitted', async () => {
    const leavesFile = [...REFUSED.slice(0, -1), { sh: 'echo x > left.txt' }, DONE];
    const t = await claimed(architects(leavesFile, [{ sh: 'rm left.txt' }, ...GOOD]));
    await t.untilRunning('tech-lead card');
    assert.deepEqual(rolesThatRan(t), [...TWO_ARCHITECTS, 'tech-lead card']);
  });

  test('undoes code that is on GitHub already with a new commit, and the card goes on', async () => {
    const strayCode = [{ sh: 'mkdir -p lib && echo 1 > lib/one.ts && echo 2 > lib/two.ts' }, commit('lib')];
    const revertIt = { bash: 'git revert --no-edit $(git log -1 --format=%H -- lib/one.ts)' };
    const t = await claimed(architects(
      [...SKILLS, ...DESIGN_ONLY, ...strayCode, report(), DONE], [...SKILLS, revertIt, report(), DONE],
    ));
    const libOnGithub = () => git(t.host.remote, 'ls-tree', '-r', '--name-only', BRANCH, 'lib');
    await untilBetweenTries(t);
    await t.build.backUp();
    assert.equal(libOnGithub(), 'lib/one.ts\nlib/two.ts');
    assert.match(notAccepted(t).join('\n'), /undo your changes to lib\/one\.ts, lib\/two\.ts with a new commit, such as git revert <commit>/);
    await t.untilRunning('tech-lead card');
    await t.build.backUp();
    assert.equal(libOnGithub(), '');
    assert.deepEqual(t.needsYou(), []);
    assert.deepEqual(rolesThatRan(t), [...TWO_ARCHITECTS, 'tech-lead card']);
  });

  test('that loads no skill and corrects only the report lets the card go on', async () => {
    const t = await claimed(architects(REFUSED, [report(), DONE]));
    await t.untilRunning('tech-lead card');
    assert.deepEqual(rolesThatRan(t), [...TWO_ARCHITECTS, 'tech-lead card']);
    assert.deepEqual(t.needsYou(), []);
  });

  test('may prove its work with what the first one ran, whose files leave the VM after that', async () => {
    const work = GOOD_WORK['engineer 1'];
    const goodReport = work.at(-1);
    const badReport = { ...goodReport, edits: [...goodReport.edits, ['summary: ', 'colour: red\nsummary: ']] };
    const t = await claimed({ work: {
      'engineer 1': [[...SKILLS, ...work.slice(0, -1), badReport, DONE], [...SKILLS, goodReport, DONE]],
      'reviewer 1': [HANG],
    } });
    await t.untilRunning('reviewer 1');
    const [first, second] = sessionIds(t).slice(2);
    assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'engineer 1', 'reviewer 1']);
    assert.deepEqual([localFilesOf(t, first), localFilesOf(t, second)], [[], []]);
    assert.match(t.comment('STATUS'), /The Engineer \(task 1, try 2 of 2\): Added the CSV export/);
  });

  for (const [what, actions, reason] of [
    ['leaves a log that cannot be read', [
      { transcript: null }, { sh: 'rm -rf "$HOME/.claude/projects" && touch "$HOME/.claude/projects"' }, DONE,
    ], /could not check its report:\n```text\nENOTDIR/],
    ['is stuck', [
      { bash: 'false' }, report(0, ['design: .scratch/export-csv/design.md\nfiles: 4', 'command: false\nstuck: it exits 1']), DONE,
    ], /got stuck\..*:\n```text\ncommand: false/],
  ]) {
    test(`that ${what} stops the card with that problem`, async () => {
      const t = await claimed(architects(REFUSED, actions, GOOD));
      await assertStopped(t, reason);
      assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
      assert.doesNotMatch(t.needsYou()[0], /two tries/);
    });
  }

  test('that asks the user a question stops the card with that question', async () => {
    const asks = report(0, ['to: watcher', 'to: user'], ['design: .scratch/export-csv/design.md\nfiles: 4', 'question: Which columns?']);
    const t = await claimed(architects(REFUSED, [asks, DONE], GOOD));
    await t.finish();
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /The Architect asks you:\n```text\nWhich columns\?\n```\n\*\*Built so far:\*\* Nothing yet\.\n\n\*\*What you can do/);
    assert.match(t.comment('STATUS'), /The Architect \(try 2 of 2\) asked you: Which columns\?/);
    assert.deepEqual(rolesThatRan(t), TWO_ARCHITECTS);
  });

  test('is told on the ticket next to the first one, each with its note, report, log and cost', async () => {
    const t = await claimed(architects(REFUSED, GOOD));
    await untilBetweenTries(t);
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper is getting the next step ready\. \*\*Next:\*\* the Architect \(try 2 of 2\)\./);
    await t.untilRunning('tech-lead card');
    const [status, notes, reports] = ['STATUS', 'NOTES', 'REPORTS'].map(t.comment);
    const steps = status.split('\n').filter((line) => line.includes('The Architect')).map((line) => line.replace(/^- \S+ /, ''));
    assert.deepEqual(steps.map((line) => line.replace(/: Designed.*\. /, ': Designed. ')), [
      'The Architect starts, on Opus: every later step builds on the design',
      'The Architect: its report was refused $0.25',
      'The Architect (try 2 of 2) starts, on Opus: every later step builds on the design',
      'The Architect (try 2 of 2): Designed. $0.25',
    ]);
    const [first, second] = sessionIds(t);
    for (const [worker, id] of [['the Architect', first], ['the Architect (try 2 of 2)', second]]) {
      const [, note] = notes.split(`, to ${worker}:`);
      const [, ended] = reports.split(`, from ${worker}:`);
      assert.ok(note.slice(note.indexOf('Attached: ')).startsWith(`Attached: [${id}.start-message.md]`), note);
      assert.match(ended.slice(0, ended.indexOf('Attached: ')), /from: architect[^]*exit: code 0[^]*cost: \$0\.25/);
      assert.ok(ended.slice(ended.indexOf('Attached: ')).startsWith(`Attached: [${id}.log.md]`), ended);
    }
    assert.match(reports, /colour: red/);
    assert.ok(t.posts.some((line) => line.startsWith('KAN-1 watch: role started — the Architect (try 2 of 2), on ')));
  });
});

test('while the history of the first try is saved, STATUS says that the same role is next', async () => {
  const t = await claimed(architects(REFUSED, GOOD));
  const { upload } = t.ctx.board;
  const seen = [];
  t.ctx.board.upload = async (...args) => {
    seen.push(t.comment('STATUS'));
    return upload(...args);
  };
  await untilBetweenTries(t);
  assert.match(seen.at(-1), /\*\*Now:\*\* the Architect has ended, and temper is saving its history\. \*\*Next:\*\* the Architect \(try 2 of 2\)\./);
});

describe('there is no second try, and the first one is on the card', { concurrency: 3 }, () => {
  const assertOnlyFirst = (t, why = /colour/) => {
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    assert.equal(count(t.comment('REPORTS'), ', from the Architect'), 1);
    assert.ok(t.uploads().includes(`${sessionIds(t)[0]}.log.md`));
    const [reason, ...others] = notAccepted(t);
    assert.match(reason, why);
    assert.deepEqual(others, []);
  };

  test('when the first one left the branch', async () => {
    const t = await claimed(architects([{ sh: 'git checkout -q -b elsewhere' }, ...REFUSED], GOOD));
    await assertStopped(t, new RegExp(`After the Architect, the worktree is no longer on the branch ${BRANCH}`));
    assertOnlyFirst(t);
  });

  test('when the card has reached its cost limit', async () => {
    const t = await claimed({ ...architects(REFUSED, GOOD), limits: { cardCostLimitUsd: COST } });
    await assertStopped(t, /The card has reached its cost limit:\n```text\ncost \$0\.25 of \$0\.25/);
    assertOnlyFirst(t);
  });

  test('when the card has reached its cost limit after no report', async () => {
    const t = await claimed({ ...architects(NO_REPORT, GOOD), limits: { cardCostLimitUsd: COST } });
    await assertStopped(t, /The card has reached its cost limit/);
    assertOnlyFirst(t, /^report not accepted: it ended without writing a report$/);
  });

  test('when its note cannot be committed', async () => {
    const locked = [...REFUSED.slice(0, -1), { sh: 'touch "$(git rev-parse --git-dir)/index.lock"' }, DONE];
    const t = await claimed(architects(locked, GOOD));
    await assertStopped(t, /temper could not give the Architect a second try:\n```text\n.*index\.lock/);
    assertOnlyFirst(t);
  });

  test('when the user moves the card between the tries', async () => {
    const t = await claimed(architects(REFUSED, GOOD));
    await untilBetweenTries(t);
    await t.usersBoard.moveCard(t.task.id, 'Backlog');
    await t.finish();
    assert.equal(await t.column(), 'Backlog');
    assert.deepEqual(t.needsYou(), []);
    assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper has stopped, as the card was moved to Backlog\. \*\*Next:\*\* nothing/);
    assertOnlyFirst(t);
  });

  test('when the card is deleted between the tries', async () => {
    const t = await claimed(architects(REFUSED, GOOD));
    await untilBetweenTries(t);
    t.fake.state.tasks = [];
    assert.equal(await t.poll(), 'finished');
    assert.ok(t.posts.some((line) => /KAN-1 watch: note — deleted from the board; what its last role did is in /.test(line)), t.posts.join('\n'));
    assertOnlyFirst(t);
  });

  test('when the watcher is told to stop between the tries', async () => {
    const t = await claimed(architects(REFUSED, GOOD));
    await untilBetweenTries(t);
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou()[0], /The watcher was told to stop\./);
    assertOnlyFirst(t);
  });
});

describe('Kaneo cannot be reached', { concurrency: 2 }, () => {
  test('when the first try is saved: no second try until its history is on the card, once', async () => {
    const t = await claimed(architects(REFUSED, GOOD));
    const kaneoIsBack = refuseEdits(t, KANEO_DOWN, (text) => text.includes('The Architect: its report was refused'));
    await assert.rejects(t.pollUntil(() => false, 'the save to fail'), { name: 'KaneoError' });
    await assert.rejects(t.poll(), { name: 'KaneoError' });
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    kaneoIsBack();
    await untilBetweenTries(t);
    await t.untilRunning('tech-lead card');
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.equal(count(t.comment('STATUS'), 'The Architect: its report was refused'), 1);
    assert.equal(t.fake.state.timeEntries.length, 2);
    assert.deepEqual(rolesThatRan(t), [...TWO_ARCHITECTS, 'tech-lead card']);
  });

  test('when the second try is announced: it starts later, once, with one note', async () => {
    const t = await claimed(architects(REFUSED, GOOD));
    await untilBetweenTries(t);
    t.fake.state.uploadFails = true;
    await assert.rejects(t.poll(), { name: 'KaneoError' });
    await assert.rejects(t.poll(), { name: 'KaneoError' });
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.deepEqual(rolesThatRan(t), ['architect card']);
    t.fake.state.uploadFails = false;
    await t.untilRunning('tech-lead card');
    assert.equal(count(t.comment('REPORTS'), ', from the Architect:'), 1);
    assert.equal(count(t.comment('NOTES'), ', to the Architect (try 2 of 2):'), 1);
    assert.deepEqual(rolesThatRan(t), [...TWO_ARCHITECTS, 'tech-lead card']);
  });
});

test('a secret in both refusals is in neither the note on the ticket nor NEEDS YOU', async () => {
  const withSecret = (key) => designThen(withKey(`${key} ${SECRET}`));
  const t = await claimed(architects(withSecret('colour'), withSecret('shape')));
  await assertStopped(t, /try 1: .*colour \*\*\*.*\ntry 2: .*shape \*\*\*/);
  assert.match(t.comment('NOTES'), /why: .*colour \*\*\*/);
  assert.match(notAccepted(t).join('\n'), /colour \*\*\*.*\n.*shape \*\*\*/);
  assert.equal(JSON.stringify(t.fake.requests.map(({ body }) => body)).includes('hunter'), false);
});

describe('no file descriptor is left when a role is started', { concurrency: 3 }, () => {
  const OUT_OF_FILES = 'EMFILE: too many open files';
  const NOT_STARTED = `could not be started: ${OUT_OF_FILES}`;

  // `times`: how many starts fail.
  async function outOfFiles(times, architect = GOOD) {
    const t = await claimed(architects(architect));
    const { sessionKey } = t.o.keys;
    let failures = 0;
    t.o.keys.sessionKey = async (session) => {
      if (failures === times) return sessionKey(session);
      failures += 1;
      throw Object.assign(new Error(OUT_OF_FILES), { code: 'EMFILE' });
    };
    return t;
  }
  const untilNotStarted = (t) => t.pollUntil(() => t.build.current().phase === BETWEEN_TRIES, 'the first start to fail');

  test('once: the role gets its one more try, and the card goes on', async () => {
    const t = await outOfFiles(1);
    await untilNotStarted(t);
    assert.match(t.comment('STATUS'), /\*\*Next:\*\* the Architect \(try 2 of 2\)\./);
    await t.untilRunning('tech-lead card');
    assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card']);
    assert.equal(count(t.comment('STATUS'), `The Architect ${NOT_STARTED}`), 1);
    assert.deepEqual([await t.column(), t.needsYou()], ['In Progress', []]);
  });

  test('once: PROGRESS and the note say that no session ran, and PROGRESS reads back', async () => {
    const t = await claimed({ work: { 'architect card': [HANG] } });
    const { sessionKey } = t.o.keys;
    t.o.keys.sessionKey = async () => {
      t.o.keys.sessionKey = sessionKey;
      throw Object.assign(new Error(OUT_OF_FILES), { code: 'EMFILE' });
    };
    await t.untilRunning('architect card');
    const progress = t.comment('PROGRESS');
    assert.match(progress, /^because: its last session could not be started$/m);
    const { now } = readProgress(progress.slice(progress.indexOf('card: ')).split('\n'));
    assert.deepEqual(now.soFar.failedTries.map(({ how, why }) => [how, why]), [['not-started', OUT_OF_FILES]]);
    assert.ok(t.comment('NOTES').includes(['```text', 'Not started:', 'from: watcher', 'to: architect',
      'about: architect, the whole card, round 1', 'attempt: 2 of 2', `why: ${OUT_OF_FILES}`,
      'what to do: your job as it was. The last session never ran, so it left no work.', '```'].join('\n')), t.comment('NOTES'));
  });

  test('once, and then the second try crashes: NEEDS YOU says how each failed', async () => {
    const t = await outOfFiles(1, [{ stderr: 'no memory' }, { exit: 3 }]);
    await assertStopped(t, new RegExp(`had two tries, and neither gave a report that temper can accept:\n\`\`\`text\n`
      + `try 1: it ${NOT_STARTED}\ntry 2: it crashed: no memory\n\`\`\``));
  });

  test('twice in the same step: the card stops, and says why', async () => {
    const t = await outOfFiles(2);
    await assertStopped(t, new RegExp(`The Architect \\(try 2 of 2\\) could not be started:\n\`\`\`text\n${OUT_OF_FILES}`));
    assert.deepEqual(rolesThatRan(t), []);
    assert.equal(count(t.comment('STATUS'), NOT_STARTED), 2);
  });

  test('and temper is told to stop before the second try: the card is Blocked once', async () => {
    const t = await outOfFiles(1);
    await untilNotStarted(t);
    await t.build.stop(t.ctx, WHY);
    assert.deepEqual([await t.column(), t.needsYou().length, rolesThatRan(t)], ['Blocked', 1, []]);
    assert.match(t.needsYou()[0], /The watcher was told to stop\./);
  });
});
