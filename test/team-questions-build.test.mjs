import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { designPath, planPath } from '../lib/team/core/card-files.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { assertStopped, claimed, count, refuseEdits, sessionIds } from './helpers/build-checks.mjs';
import {
  closeBuildRigs, CODE, commit, COST, FAILS, GOOD_WORK, HANG, openBuildRigs, report, rolesThatRan, SECRET, TEST,
  workOnTwoTasks,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import {
  ANSWER, answers, asks, asksFirst, assertReadyToLand, edit, noteFileOf, QUESTION, session, sessionsBy,
} from './helpers/fix-sessions.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const SLUG = 'kan-1-export-csv';
const KANEO_DOWN = new KaneoError({ status: 503, code: undefined, message: 'comments are refused' });
const architects = (...answering) => [session(...GOOD_WORK['architect card']), ...answering];
const stepsIn = (t) => t.comment('STATUS').split('\n').filter((line) => line.startsWith('- '));
const stepWith = (t, text) => {
  const steps = stepsIn(t).filter((line) => line.includes(text));
  assert.equal(steps.length, 1, `${text} in\n${stepsIn(t).join('\n')}`);
  return steps[0];
};
const assertLogIsKept = (t, askerId) => {
  assert.ok(t.uploads().includes(`${askerId}.log.md`));
  assert.ok(existsSync(roleSessionFiles(t.o, askerId).snapshots));
};
const localFilesOf = (t, sessionId) => readdirSync(t.o.paths.cards).filter((name) => name.startsWith(sessionId));

test('the Architect answers the Engineer, who goes on, and the card is ready to land without the user', async () => {
  const [ask, goOn] = asksFirst('architect');
  const t = await claimed({ work: {
    'architect card': architects(session(answers('architect'))),
    'engineer 1': [
      [{ sh: 'mkdir -p lib && echo x > lib/left.txt' }, ...ask],
      [{ sh: 'git rm -q lib/left.txt && git commit -qm "chore: drop it"' }, ...goOn],
    ],
  } });
  await t.pollUntil(() => sessionsBy(t, 'architect', 'card').length === 2, 'the Architect to answer');
  const [askerId] = sessionsBy(t, 'engineer', 1);
  assertLogIsKept(t, askerId);
  const saved = git(t.worktree, 'log', '--fixed-strings', '--grep=save the unfinished work of the Engineer (task 1)', '--format=%H');
  assert.match(saved, /^[0-9a-f]{40}$/);
  assert.equal(git(t.worktree, 'show', `${saved}:lib/left.txt`), 'x');

  await assertReadyToLand(t);
  assert.deepEqual(rolesThatRan(t), [
    'architect card', 'tech-lead card', 'engineer 1', 'architect card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card',
    'check card',
  ]);
  const cost = `$${COST.toFixed(2)}`;
  assert.ok(stepWith(t, ' asked ').endsWith(` The Engineer (task 1) asked the Architect: ${QUESTION} ${cost}`));
  assert.ok(stepWith(t, ' answered ').endsWith(` The Architect answered the Engineer (task 1): ${ANSWER} ${cost}`));
  assert.match(t.comment('STATUS'), new RegExp(`Cost so far:\\*\\* \\$${(9 * COST).toFixed(2)}`));
  const [, goingOnId] = sessionsBy(t, 'engineer', 1);
  assert.ok(noteFileOf(t, goingOnId).includes(ANSWER));
  for (const id of sessionIds(t)) assert.deepEqual(localFilesOf(t, id), []);
});

const DESIGN = designPath(SLUG);
const PLAN = planPath(SLUG);
const EXTRA = 'lib/export/quote.ts';
const addsToDesign = (to) => {
  const { report: n, edits } = answers('architect', ANSWER, `design: ${DESIGN}`, 'files: 3');
  const answer = report(n, ...edits, edit('architect', /^to: .*/m, `to: ${to}`, n));
  return session({ sh: `echo '- ${EXTRA} — new — quotes a field' >> ${DESIGN}` }, commit(DESIGN), answer);
};
const buildsWithExtra = () => {
  const [writeTest, runTest, writeCode, , , itsReport] = GOOD_WORK['engineer 1'];
  return session(writeTest, runTest, writeCode, { sh: `echo 'export {};' > ${EXTRA}` }, runTest, commit(CODE, TEST, EXTRA), itsReport);
};

test('a file that the Architect adds to the design in its answer may be changed by the Engineer', async () => {
  const [ask] = asksFirst('architect');
  const t = await claimed({ work: {
    'architect card': architects(addsToDesign('engineer')), 'engineer 1': [ask, buildsWithExtra()], 'reviewer 1': [HANG],
  } });
  await t.untilRunning('reviewer 1');
  assert.equal(sessionsBy(t, 'engineer', 1).length, 2);
});

test('a file that the Architect adds for the Tech lead, who was asked first, reaches the plan and the Engineer', async () => {
  const [ask] = asksFirst('tech-lead');
  const addsToPlan = session(
    { sh: `sed 's|^- Files: .*|&, ${EXTRA}|' ${PLAN} > plan.new && mv plan.new ${PLAN}` }, commit(PLAN),
    answers('tech-lead', ANSWER, 'points: 3', `plan: ${PLAN}`, 'tasks: 1'),
  );
  const t = await claimed({ work: {
    'architect card': architects(addsToDesign('tech-lead')),
    'tech-lead card': [session(...GOOD_WORK['tech-lead card']), session(asks('tech-lead', 'architect')), addsToPlan],
    'engineer 1': [ask, buildsWithExtra()], 'reviewer 1': [HANG],
  } });
  await t.untilRunning('reviewer 1');
  assert.deepEqual(rolesThatRan(t).slice(2, -1), ['engineer 1', 'tech-lead card', 'architect card', 'tech-lead card', 'engineer 1']);
  assert.match(git(t.worktree, 'show', `HEAD:${PLAN}`), new RegExp(`^- Files: .*, ${EXTRA}$`, 'm'));
  assert.equal(git(t.worktree, 'show', `HEAD:${EXTRA}`), 'export {};');
});

test('a plan that the Tech lead changes in its answer is the plan that the team goes on with', async () => {
  const work = workOnTwoTasks();
  const changesPlan = [
    { sh: `awk '/^### Task 2/ { second = 1 } second { sub("Sonnet", "Opus") } { print }' ${PLAN} > plan.new && mv plan.new ${PLAN}` },
    commit(PLAN), answers('tech-lead', ANSWER, 'points: 3', `plan: ${PLAN}`, 'tasks: 2'),
  ];
  const t = await claimed({ work: {
    ...work, 'tech-lead card': [work['tech-lead card'], session(...changesPlan)], 'engineer 1': asksFirst('tech-lead'),
    'engineer 2': [HANG],
  } });
  await t.untilRunning('engineer 2');
  assert.match(t.comment('STATUS'), /The Engineer \(task 1\) asked the Tech lead: /);
  assert.match(t.comment('STATUS'), /The Engineer \(task 2\) starts, on Opus: /);
});

const RESEARCH = `.scratch/${SLUG}/research/`;
const researches = (notes, ...committed) => {
  const copy = `${RESEARCH}sources/README.md`;
  return session(
    { sh: `mkdir -p $(dirname ${copy}) && cp README.md ${copy} && echo '# Columns' > '${notes}'` }, commit(copy, ...committed),
    report(0, ...[
      [/^to: .*/m, 'to: architect'], [/^research: .*/m, `research: ${notes}`], [/^recommendation: .*/m, 'recommendation: Take all.'],
      [/^sources:\n(?:- .*\n)+/m, `sources:\n- README.md:1 — ${copy}:1 — "# a repo"\n`],
    ].map(([pattern, text]) => edit('researcher', pattern, text))),
  );
};

test('an expert may ask another one before it answers', async () => {
  const notes = `${RESEARCH}columns.md`;
  const t = await claimed({ work: {
    'architect card': architects(session(asks('architect', 'researcher', 'What is usual?')), session(answers('architect'))),
    'researcher card': researches(notes, notes), 'engineer 1': asksFirst('architect'), 'reviewer 1': [HANG],
  } });
  await t.untilRunning('reviewer 1');
  assert.deepEqual(rolesThatRan(t).slice(2, -1), ['engineer 1', 'architect card', 'researcher card', 'architect card', 'engineer 1']);
  stepWith(t, 'The Architect asked the Researcher: What is usual?');
  stepWith(t, 'The Researcher answered the Architect: Take all.');
  stepWith(t, `The Architect answered the Engineer (task 1): ${ANSWER}`);
});

describe('an expert that gives no answer stops the card, and both roles are named', { concurrency: 2 }, () => {
  const BOTH = 'The Architect \\(the whole card, round 2\\), who was answering the Engineer \\(task 1\\),';
  for (const [what, tries, reason] of [
    ['when it crashes', [[{ stderr: 'it broke' }, FAILS]], 'stopped before it was done'],
    ['when its answer is refused twice', [1, 2].map(() => session(answers('architect', ANSWER, 'colour: red'))),
      'had two tries, and neither gave a report that temper can accept:\n```text\ntry 1: .*colour.*\ntry 2: .*colour'],
  ]) {
    test(what, async () => {
      const t = await claimed({ work: { 'architect card': architects(...tries), 'engineer 1': asksFirst('architect') } });
      await assertStopped(t, new RegExp(`${BOTH} ${reason}`));
      stepWith(t, 'The Engineer (task 1) asked the Architect: ');
    });
  }
});

test('a secret with markup in the name of a file that was not saved is not on the card', async () => {
  const withMarkup = 'pass*word[1]';
  const t = await claimed({ work: {
    'architect card': [session(asks('architect', 'researcher')), [HANG]],
    'researcher card': researches(`${RESEARCH}${withMarkup}.md`),
  } });
  t.m.secrets.push(withMarkup);
  await t.pollUntil(() => sessionsBy(t, 'architect', 'card').length === 2, 'the Researcher to answer');
  const step = stepWith(t, 'is not attached: it is not committed.');
  assert.match(step, /source-\\\*\\\*\\\*\.md is not attached/);
  assert.match(step, /It is kept at .*\/research\/\\\*\\\*\\\*\.md/);
});

test('secrets in a question and its answer are on neither the card nor in the notes', async () => {
  const withMarkup = 'pass*word[1]';
  const t = await claimed({ work: {
    'architect card': architects(session(answers('architect', `use ${SECRET} and ${withMarkup}`))),
    'engineer 1': asksFirst('architect', `Is ${SECRET} right, or ${withMarkup}?`), 'reviewer 1': [HANG],
  } });
  t.m.secrets.push(withMarkup);
  await t.untilRunning('reviewer 1');
  assert.match(stepWith(t, ' asked '), /asked the Architect: Is \\\*\\\*\\\* right, or \\\*\\\*\\\*\?/);
  assert.match(stepWith(t, ' answered '), /answered the Engineer \(task 1\): use \\\*\\\*\\\* and \\\*\\\*\\\*/);
  const told = [sessionsBy(t, 'architect', 'card')[1], sessionsBy(t, 'engineer', 1)[1]].map((id) => noteFileOf(t, id));
  assert.match(told[0], /Is \*\*\* right, or \*\*\*\?/);
  assert.match(told[1], /use \*\*\* and \*\*\*/);
  for (const text of [JSON.stringify(t.fake.requests.map(({ body }) => body)), ...told]) assert.doesNotMatch(text, /hunter|pass\W+word/);
});

for (const said of ['The Engineer (task 1) asked the Architect: ', 'The Architect answered the Engineer (task 1): ']) {
  test(`Kaneo failing on "${said}" stops nothing, and both steps stand in STATUS once`, async () => {
    const t = await claimed({ work: {
      'architect card': architects(session(answers('architect'))), 'engineer 1': asksFirst('architect'), 'reviewer 1': [HANG],
    } });
    const kaneoIsBack = refuseEdits(t, KANEO_DOWN, (text) => text.includes(said));
    await assert.rejects(t.pollUntil(() => false, 'the write to fail'), { name: 'KaneoError' });
    await assert.rejects(t.poll(), { name: 'KaneoError' });
    kaneoIsBack();
    await t.untilRunning('reviewer 1');
    assert.deepEqual(rolesThatRan(t).slice(2), ['engineer 1', 'architect card', 'engineer 1', 'reviewer 1']);
    stepWith(t, ' asked ');
    stepWith(t, ' answered ');
  });
}

test('the cost limit, reached between a question and its answer, stops the card', async () => {
  const t = await claimed({ limits: { cardCostLimitUsd: 3 * COST }, work: { 'engineer 1': asksFirst('architect') } });
  await assertStopped(t, /The card has reached its cost limit:\n```text\ncost \$0\.75 of \$0\.75\n```/);
  assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card', 'engineer 1']);
  stepWith(t, 'The Engineer (task 1) asked the Architect: ');
});

test('a question for the user stops the card with the question and how to answer', async () => {
  const t = await claimed({ work: { 'engineer 1': asksFirst('user') } });
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.deepEqual(t.needsYou().map((text) => text.slice(text.indexOf('**What happened:**')).trimEnd()), [[
    '**What happened:** The Engineer (task 1) asks you:',
    '```text', QUESTION, '```',
    '**Built so far:** the design and the plan.',
    '',
    '**What you can do:**',
    '',
    '**A (recommended): Answer**',
    '1. Comment `Answer: …` on this card, with your answer in place of the dots',
    '',
    'Then: the Engineer goes on with your answer.',
    '',
    '**B: Go on without an answer**',
    '1. Move the card to Ready',
    '',
    'Then: the Engineer decides itself, or asks again.',
    '',
    '**C: Leave it for later**',
    '1. Move this card to Backlog',
    '',
    'Then: temper does nothing with this card until you move it to Ready.',
  ].join('\n')]);
  stepWith(t, `The Engineer (task 1) asked you: ${QUESTION}`);
  assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card', 'engineer 1']);
  assert.equal(count(t.comment('REPORTS'), 'How the session ended:'), 3);
  const [askerId] = sessionsBy(t, 'engineer', 1);
  assertLogIsKept(t, askerId);
});

test('a question knows the commit that saved the unfinished files of the role that asked', async () => {
  const [ask] = asksFirst('user');
  const t = await claimed({ work: { 'engineer 1': [[{ sh: 'mkdir -p lib && echo x > lib/left.txt' }, ...ask]] } });
  await t.finish();
  const saved = git(t.worktree, 'log', '-1', '--format=%H', '--', 'lib/left.txt');
  assert.notEqual(saved, '');
  const { events } = t.m.stoppedCards.get(t.task.id).progress;
  assert.deepEqual(events.flatMap(({ kind, endCommit }) => (kind === 'asked' ? [endCommit] : [])), [saved]);
});

for (const to of ['architect', 'user']) {
  test(`unfinished files that git can't save stop the card with git's reason, asked of the ${to}`, async () => {
    const [ask] = asksFirst(to);
    const replaceFolder = { sh: 'mv docs "$TMPDIR/moved-$$" && ln -s "$TMPDIR/moved-$$" docs' };
    const t = await claimed({ files: { 'docs/a.md': 'a\n' }, work: { 'engineer 1': [replaceFolder, ...ask] } });
    await assertStopped(t, /temper could not use the worktree:\n```text\nerror: 'docs\/a\.md' is beyond a symbolic link\n```/);
    assert.deepEqual(rolesThatRan(t), ['architect card', 'tech-lead card', 'engineer 1']);
    stepWith(t, 'The Engineer (task 1) asked ');
    const { events } = t.m.stoppedCards.get(t.task.id).progress;
    assert.deepEqual(events.filter(({ kind }) => kind === 'asked'), []);
    assert.deepEqual(events.at(-1).soFar.sessions, sessionsBy(t, 'engineer', 1), 'the round is still open');
  });
}
