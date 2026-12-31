import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { assertStopped, claimed, sessionIds, WHY } from './helpers/build-checks.mjs';
import {
  bash, cleanReview, closeBuildRigs, CODE, commit, COST, DONE, HANG, GATE, openBuildRigs, report, rolesThatRan, SECRET, SKILLS,
  TEST, TWO_TASKS, workOnTwoTasks, writeFile,
} from './helpers/build-rig.mjs';
import { git } from './helpers/card-repo.mjs';
import { assertReadyToLand, codeOf, decides, fix, noteFileOf, RUN_TEST, session, sessionsBy, testOf } from './helpers/fix-sessions.mjs';

const PLANNED = ['architect card', 'tech-lead card'];
const BUILT = [...PLANNED, 'engineer 1', 'reviewer 1'];
const SHOT = '.scratch/kan-1-export-csv/qa/c2-split-column.png';
const NO_NOTES_GATE = 'git diff --quiet origin/main -- .scratch';
const COMMA = 'a field with a comma is not quoted';

before(openBuildRigs);
after(closeBuildRigs);

const BLOCKING = session(report());
// The Reviewer's example of a second round says that R1 is fixed.
const FIXED = session(report(1));
const stillOpen = (id = 'R1', file = CODE) => session(report(1,
  ['verdict: clean', 'verdict: blocking'], ['- R1 fixed', `- ${id} still — ${COMMA}`],
  ['findings:', `findings:\n- blocking: ${id} ${file}:1 ${COMMA}`]));
const STILL_OPEN = stillOpen();
const OTHER_FINDING = session(report(1,
  ['verdict: clean', 'verdict: blocking'], ['findings:', `findings:\n- blocking: R3 ${CODE}:1 a quote is not doubled`]));
const SKIPS_R1 = session(report(1, ['- R1 fixed\n', '']));
const INVENTS_R9 = session(report(1, ['- R1 fixed', '- R1 fixed\n- R9 fixed']));

const PLAN = '.scratch/kan-1-export-csv/plan.md';
const DESIGN = '.scratch/kan-1-export-csv/design.md';
const taskText = (n, { code = CODE, tests = [TEST], criteria = 'C1, C2' } = {}) => `### Task ${n}: Write ${code}
- Model: Sonnet — an ordinary change
- Files: ${code}, ${tests.join(', ')}
- Tests: ${tests.join(', ')}
- Proof: node --test ${tests[0]}
- Criteria: ${criteria}`;
const plans = (...tasks) => [writeFile(PLAN, tasks.join('\n\n')), commit(PLAN)];
const PLANS = session(...plans(taskText(1)), report());
const CHANGED_WORK = 4;
const SENT_UP = 5;
const NOTHING_LEFT = 4;
const MOVES_WORK = 4;
const build = (version) => session(
  writeFile(TEST, testOf(version)), bash(RUN_TEST), writeFile(CODE, codeOf(version)), bash(RUN_TEST), commit(CODE, TEST),
  report(),
);
const firstBuild = build(1);
const engineers = (rounds) => [firstBuild, ...Array.from({ length: rounds - 1 }, (_, i) => fix(i + 2))];

const roundsBy = (t, role, task) =>
  sessionIds(t).map((id, i) => [rolesThatRan(t)[i], new RegExp(`\\.r(\\d+)\\.${id}\\.`).exec(t.ran()[i].argv[1])[1]])
    .filter(([worker]) => worker === `${role} ${task}`).map(([, round]) => Number(round));
describe('a review that blocks', { concurrency: 4 }, () => {
  test('gets a fix and a second review, and the card is ready to land', async () => {
    const t = await claimed({ work: { 'engineer 1': engineers(2), 'reviewer 1': [BLOCKING, FIXED] } });
    await assertReadyToLand(t);
    assert.deepEqual(rolesThatRan(t), [
      ...BUILT, 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card',
    ]);
    const { names, onTeam, worktree, progress, isToFix } = t.m.finishedCards.get(t.task.id);
    assert.deepEqual([names.ticket, onTeam.ticket, worktree.path, isToFix], ['KAN-1', 'KAN-1', realpathSync(t.worktree), false]);
    assert.equal(progress.events.filter(({ kind }) => kind === 'round').length, rolesThatRan(t).length, 'temper holds every round');
    const note = noteFileOf(t, sessionsBy(t, 'engineer', 1)[1]);
    assert.match(note, new RegExp(`^Review blocking on task 1, round 1:\n[^]*- blocking: R1 ${CODE}:12 ${COMMA}`));
    assert.ok(t.comment('NOTES').includes(`, to the Engineer (task 1):\n\`\`\`text\n${note}\n`), t.comment('NOTES'));
  });

  test('on the same finding twice goes to the Tech lead, whose answer stands on top of the next fix', async () => {
    const t = await claimed({ work: {
      'tech-lead card': [PLANS, decides('Quote every field.')], 'engineer 1': engineers(3),
      'reviewer 1': [BLOCKING, STILL_OPEN, FIXED], 'tech-writer card': [HANG],
    } });
    await t.untilRunning('tech-writer card');
    assert.deepEqual(rolesThatRan(t), [
      ...BUILT, 'engineer 1', 'reviewer 1', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card',
    ]);
    assert.match(noteFileOf(t, sessionsBy(t, 'tech-lead', 'card')[1]), /^Decision needed:\n[^]*with R1 still open\n/);
    assert.match(
      noteFileOf(t, sessionsBy(t, 'engineer', 1)[2]),
      /^Decided:\n[^]*\nanswer: Quote every field\.\n\nReview blocking on task 1, round 2:\n/,
    );
  });

  test('again after the decision goes to the user, with every round and the decision', async () => {
    const t = await claimed({ work: {
      'tech-lead card': [PLANS, decides('Quote every field.')], 'engineer 1': engineers(3),
      'reviewer 1': [BLOCKING, STILL_OPEN, STILL_OPEN],
    } });
    await assertStopped(t, /The Reviewer has blocked 3 times in a row on task 1, the last time after a decision:/);
    const [needsYou] = t.needsYou();
    const places = [
      'The Reviewer (task 1, round 1):\nblocking: R1', 'The Reviewer (task 1, round 2):\nblocking: R1',
      'decided:\nQuote every field.', 'The Reviewer (task 1, round 3):\nblocking: R1',
    ].map((text) => needsYou.indexOf(text));
    assert.ok(!places.includes(-1), needsYou);
    assert.deepEqual(places, places.toSorted((a, b) => a - b));
  });

  test('has secrets taken out of the note for the Tech lead and of its decision', async () => {
    const t = await claimed({ work: {
      'tech-lead card': [PLANS, decides(`Never print ${SECRET}.`)], 'engineer 1': [...engineers(2), [HANG]],
      'reviewer 1': [BLOCKING, session(report(1,
        ['verdict: clean', 'verdict: blocking'], ['- R1 fixed', `- R1 still — ${COMMA}`],
        ['findings:', `findings:\n- blocking: R1 ${CODE}:1 it prints ${SECRET}`]))],
    } });
    await t.pollUntil(() => sessionsBy(t, 'engineer', 1).length === 3, 'the third Engineer to start');
    assert.match(noteFileOf(t, sessionsBy(t, 'tech-lead', 'card')[1]), /\n- blocking: R1 \S+ it prints \*\*\*/);
    assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 1)[2]), /\nanswer: Never print \*\*\*\.\n/);
  });

  test('stops the card before the fix when the cost limit is reached', async () => {
    const t = await claimed({ work: { 'reviewer 1': BLOCKING }, limits: { cardCostLimitUsd: BUILT.length * COST } });
    await assertStopped(t, /The card has reached its cost limit:\n```text\ncost \$1\.00 of \$1\.00/);
    assert.deepEqual(rolesThatRan(t), BUILT);
  });
});

describe('a report of a second review', { concurrency: 3 }, () => {
  const UNANSWERED = 'previous does not answer R1';

  test('that skips a finding is refused, and the second try still has to answer it', async () => {
    const t = await claimed({ work: { 'engineer 1': engineers(2), 'reviewer 1': [BLOCKING, SKIPS_R1, SKIPS_R1] } });
    await assertStopped(t, new RegExp(`had two tries.*:\n[^]*try 1: .*${UNANSWERED}\ntry 2: .*${UNANSWERED}\n`));
    assert.deepEqual(roundsBy(t, 'reviewer', 1), [1, 2, 2]);
  });

  test('that answers an id nobody gave is refused, and the card goes on after a good second try', async () => {
    const t = await claimed({ work: {
      'engineer 1': engineers(2), 'reviewer 1': [BLOCKING, INVENTS_R9, FIXED], 'tech-writer card': [HANG],
    } });
    await t.untilRunning('tech-writer card');
    const secondNote = noteFileOf(t, sessionsBy(t, 'reviewer', 1)[2]);
    assert.match(secondNote, /^Handoff refused:\n[^]*why: .*previous answers R9, which the note does not list\n\nReview blocking/);
  });

  test('that needs a second try counts as one round and one failure', async () => {
    const t = await claimed({ work: {
      'engineer 1': engineers(3), 'reviewer 1': [BLOCKING, SKIPS_R1, OTHER_FINDING, [HANG]],
    } });
    await t.pollUntil(() => roundsBy(t, 'reviewer', 1).length === 4, 'the third review to start');
    assert.deepEqual(roundsBy(t, 'reviewer', 1), [1, 2, 2, 3]);
    assert.deepEqual(roundsBy(t, 'engineer', 1), [1, 2, 3]);
    assert.deepEqual(roundsBy(t, 'tech-lead', 'card'), [1]);
  });
});

const BLOCKING_CHECK = ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${NO_NOTES_GATE} — no notes`];

test('a Check that blocks: Engineer, Reviewer, QA and Check again, whose gate sees none of the notes', async () => {
  const t = await claimed({
    files: { '.claude/temper.md': `- Install: none\n- Gates: ${NO_NOTES_GATE}\n` },
    work: {
      'engineer card': fix(2),
      'reviewer card': [...SKILLS, ...cleanReview, DONE],
      'check card': [
        session(bash(NO_NOTES_GATE), report(0, BLOCKING_CHECK, ['verdict: clean', 'verdict: blocking\nask: architect'],
          ['- minor: K1', `- blocking: K1 ${CODE}:1`])),
        session(bash(NO_NOTES_GATE), report(1,
          ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 44 pass', `- ${NO_NOTES_GATE} — no notes`])),
      ],
    },
  });
  await assertReadyToLand(t);
  assert.deepEqual(rolesThatRan(t), [
    ...BUILT, 'tech-writer card', 'qa card', 'check card', 'engineer card', 'reviewer card', 'qa card', 'check card',
  ]);
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /^Check blocking:\n[^]*- blocking: K1 /);
});

test('a QA that fails: Engineer, Reviewer and QA again, with its screenshot in REPORTS and never committed', async () => {
  const t = await claimed({ work: {
    'engineer card': fix(2),
    'reviewer card': [...SKILLS, ...cleanReview, DONE],
    'qa card': [
      session(
        { sh: `mkdir -p "$(dirname ${SHOT})" && echo pixels > ${SHOT}` },
        report(0, ['.scratch/export-csv/qa/c2-split-column.png', SHOT]),
      ),
      session(report(0, ['result: fail', 'result: pass'], ['C2 fail', 'C2 pass'],
        ['screenshots:\n- .scratch/export-csv/qa/c2-split-column.png', 'screenshots: none'])),
    ],
  } });
  await assertReadyToLand(t);
  assert.deepEqual(rolesThatRan(t), [
    ...BUILT, 'tech-writer card', 'qa card', 'engineer card', 'reviewer card', 'qa card', 'check card',
  ]);
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), /^QA level 1 failed:\n[^]*C2 fail/);
  assert.match(t.comment('REPORTS'), /\[c2-split-column\.png\]\(http/);
  assert.equal(git(t.worktree, 'log', '--all', '--format=%h', '--', '*.png'), '');
});

const README = 'README.md';

test('a conflict with main, in the docs too, goes to the Engineer, who merges the newest main, and the card lands', async () => {
  const solve = session(
    { sh: `! git merge -q origin/main && git checkout -q --ours ${CODE}` }, writeFile(README, '# exports CSV, from main'),
    bash(`git add ${README} ${CODE} && git commit -qm 'fix: merge main'`), bash(RUN_TEST), report(3),
  );
  const writesDocs = session(writeFile(README, '# exports CSV'), commit(README), report(2, ['previous:\n- W1 fixed\n', '']));
  const t = await claimed({ work: {
    'tech-writer card': writesDocs, 'engineer card': solve, 'reviewer card': [...SKILLS, ...cleanReview, DONE],
  } });
  await t.untilRunning('engineer 1');
  const newestMain = t.pushFiles({ [README]: '# from main\n', [CODE]: 'something else\n' });
  await assertReadyToLand(t);
  assert.deepEqual(rolesThatRan(t), [
    ...BUILT, 'tech-writer card', 'engineer card', 'reviewer card', 'qa card', 'check card',
  ]);
  assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[0]), new RegExp(`^Conflict:\n[^]*\n- ${README}\n- ${CODE}$`));
  const solver = t.ran()[rolesThatRan(t).indexOf('engineer card')];
  assert.match(solver.argv[1], /Run `git merge origin\/main`, solve the conflict/);
  assert.ok(t.comment('STATUS').includes(`temper could not merge main into the branch, as it conflicts: ${README}, ${CODE}`), t.comment('STATUS'));
  assert.equal(git(t.worktree, 'merge-base', 'HEAD', newestMain), newestMain);
});

const REVIEWS_CLEAN = session(...cleanReview);
const blockingCheck = (ask, example, id, passed, findings) => session(bash(GATE), report(example,
  [`- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — ${passed} pass`, `- ${GATE} — it runs`],
  ['verdict: clean', `verdict: blocking\nask: ${ask}`], [findings, `findings:\n- blocking: ${id} ${CODE}:1 ${COMMA}`]));
const blocksTwice = (ask) => [
  blockingCheck(ask, 0, 'K1', 42, 'findings:\n- minor: K1 the export button has no hover text'),
  blockingCheck(ask, 1, 'K2', 44, 'findings: none'),
];
const TO_THE_DECISION = [
  ...BUILT, 'tech-writer card', 'qa card', 'check card', 'engineer card', 'reviewer card', 'qa card', 'check card',
];

describe('a decision', { concurrency: 3 }, () => {
  test('that changes the plan gives the next Engineer the new task', async () => {
    const [first, second] = TWO_TASKS;
    const taskOne = taskText(1, { code: first.code, criteria: 'C1' });
    const changed = taskText(2, { code: second.code, tests: [TEST], criteria: 'C2' });
    const t = await claimed({ work: {
      ...workOnTwoTasks(),
      'tech-lead card': [
        session(...plans(taskOne, taskText(2, { code: second.code, tests: [second.test], criteria: 'C2' })), report()),
        session(...plans(taskOne, changed), report(CHANGED_WORK)),
      ],
      'engineer 2': [workOnTwoTasks()['engineer 2'], session(
        writeFile(second.test, '// checked\n'), commit(second.test),
        bash(`node --test ${second.test}`), report(2,
          [`test-failed-before-code:\n- ${RUN_TEST} — 1 fail, a field with a comma split into two columns\n`, ''], ['- R2 —', '- R1 —'], [TEST, second.test]),
      ), fix(2)],
      'reviewer 2': [session(report(0, [CODE, second.code])), stillOpen('R1', second.test), [HANG]],
    } });
    await t.pollUntil(() => sessionsBy(t, 'reviewer', 2).length === 3, 'the third review to start');
    assert.deepEqual(rolesThatRan(t), [
      ...BUILT, 'engineer 2', 'reviewer 2', 'engineer 2', 'reviewer 2', 'tech-lead card', 'engineer 2', 'reviewer 2',
    ]);
  });

  test('that adds a task has it built and reviewed, and then the fixer gets its round', async () => {
    const t = await claimed({ work: {
      'tech-lead card': [PLANS, session(...plans(taskText(1), taskText(2)), report(CHANGED_WORK))],
      'check card': blocksTwice('tech-lead'),
      'engineer card': [fix(2), fix(4)],
      'reviewer card': [REVIEWS_CLEAN, [HANG]],
      'engineer 2': build(3),
      'reviewer 2': REVIEWS_CLEAN,
    } });
    await t.pollUntil(() => sessionsBy(t, 'reviewer', 'card').length === 2, 'the review of the decided fix to start');
    assert.deepEqual(rolesThatRan(t), [
      ...TO_THE_DECISION, 'tech-lead card', 'engineer 2', 'reviewer 2', 'engineer card', 'reviewer card',
    ]);
    assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 'card')[1]), /^Decided:\n[^]*\n\nCheck blocking:\n/);
  });

  test('about a file outside the design goes from the Reviewer to the Architect, and the card is never Blocked', async () => {
    const LOST_LINE = 'the merge dropped a line of main';
    const files = [`- ${CODE} — new — turns rows into CSV`, `- ${TEST} — new — tests it`];
    const withReadme = ['## Files', '', ...files, `- ${README} — change — gets the lost line back`].join('\n');
    const fixesReadme = session(
      writeFile(README, '# a repo, with its lost line'), commit(README), bash(RUN_TEST),
      report(3, ['the whole round — only the conflict was solved', `R1 — ${LOST_LINE}`]),
    );
    const t = await claimed({ work: {
      'architect card': [
        session(writeFile(DESIGN, ['## Files', '', ...files].join('\n')), commit(DESIGN), report()),
        session(writeFile(DESIGN, withReadme), commit(DESIGN), report(3)),
      ],
      'engineer 1': [firstBuild, session(report(SENT_UP)), fixesReadme],
      'reviewer 1': [BLOCKING, FIXED],
    } });
    await assertReadyToLand(t);
    assert.deepEqual(rolesThatRan(t), [
      ...BUILT, 'engineer 1', 'architect card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card',
    ]);
    const [, forArchitect] = sessionsBy(t, 'architect', 'card');
    assert.match(
      noteFileOf(t, forArchitect),
      new RegExp(`^Decision needed:\n[^]*\n- outside the design: ${README} — ${LOST_LINE}\n- blocking: R1 `),
    );
    assert.match(noteFileOf(t, sessionsBy(t, 'engineer', 1)[2]), /^Decided:\nfrom: architect\n[^]*\n\nReview blocking on task 1, round 1:\n/);
  });

  const MADE_CARD = 'temper made KAN-2 in Grilling for work that is not part of this card';
  async function architectDecidesOnNewCard() {
    const t = await claimed({ work: {
      'architect card': [
        session(writeFile(DESIGN, `## Files\n\n- ${CODE} — new — turns rows into CSV\n- ${TEST} — new — tests it`), commit(DESIGN), report()),
        session(report(MOVES_WORK, ['Tidy the readme', `Tidy the readme ${SECRET}`])),
      ],
      'engineer 1': [firstBuild, session(report(SENT_UP)), session(report(NOTHING_LEFT))],
      'reviewer 1': [BLOCKING, FIXED],
    } });
    await t.pollUntil(() => sessionsBy(t, 'architect', 'card').length === 2, 'the Architect to decide');
    return t;
  }
  const relationsOf = (t) =>
    t.fake.state.relations.map(({ sourceTaskId, targetTaskId, relationType }) => [sourceTaskId, targetTaskId, relationType]);
  const finishDespiteOutages = (t) =>
    t.pollUntil((said) => said === 'finished', 'the build to finish', { retryOutages: true });

  test('that finds separate work has temper make a linked card in Grilling, and this card lands', async () => {
    const t = await architectDecidesOnNewCard();
    await assertReadyToLand(t);
    assert.deepEqual(rolesThatRan(t), [
      ...BUILT, 'engineer 1', 'architect card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card',
    ]);
    const [, made] = await t.usersBoard.listCards();
    assert.deepEqual([made.title, made.column, made.type], ['Tidy the readme ***', 'Grilling', 'improvement']);
    assert.match(made.description, /^From the Architect on KAN-1 \(Export csv\):\n\n> it is out of date/);
    assert.deepEqual(relationsOf(t), [[t.task.id, made.id, 'related']]);
    assert.ok(t.comment('STATUS').includes(MADE_CARD), t.comment('STATUS'));
  });

  test('that finds separate work has one card made and linked once, however often Kaneo fails', async () => {
    const t = await architectDecidesOnNewCard();
    const { board } = t.ctx;
    const { createCard, link } = board;
    board.createCard = (card) => {
      t.fake.state.failOnce.push('POST label', 'POST task-relation');
      return createCard(card);
    };
    board.link = async (...args) => {
      await link(...args);
      t.fake.state.failOnce.push('PUT comment');
    };
    await finishDespiteOutages(t);
    assert.deepEqual([t.needsYou(), t.fake.state.failOnce], [[], []]);
    assert.equal((await t.usersBoard.listCards()).length, 2);
    assert.equal(relationsOf(t).length, 1);
    assert.equal(t.comment('STATUS').split(MADE_CARD).length, 2);
  });

  test('that finds separate work has its card made, also when the user moves this card meanwhile', async () => {
    const t = await architectDecidesOnNewCard();
    const { board } = t.ctx;
    const { createCard } = board;
    board.createCard = async (card) => {
      board.createCard = createCard;
      await t.usersBoard.moveCard(t.task.id, 'Backlog');
      t.fake.state.failOnce.push('POST task');
      return createCard(card);
    };
    await finishDespiteOutages(t);
    const [card, made] = await t.usersBoard.listCards();
    assert.deepEqual([card.column, made?.column], ['Backlog', 'Grilling']);
    assert.deepEqual(relationsOf(t), [[card.id, made.id, 'related']]);
    assert.equal(sessionsBy(t, 'engineer', 1).length, 2);
  });

  test('that finds separate work tells the user when temper stops before the card could be made', async () => {
    const t = await architectDecidesOnNewCard();
    let wasTried = false;
    t.ctx.board.createCard = async () => {
      wasTried = true;
      throw new KaneoError({ status: 503, message: 'Kaneo is down' });
    };
    await t.pollUntil(() => wasTried, 'temper to try to make the card', { retryOutages: true });
    await t.build.stop(t.ctx, WHY);
    assert.equal(await t.column(), 'Blocked');
    assert.match(t.needsYou().join(''), /could not make and link the new card: Kaneo is down; its title is "Tidy the readme \*\*\*"/);
  });

  test('that adds a file to the design lets the Engineer change that file', async () => {
    const ROWS = 'lib/export/rows.ts';
    const design = ['## Files', '', ...[CODE, TEST, ROWS].map((file) => `- ${file} — new — its job`)].join('\n');
    const t = await claimed({ work: {
      'architect card': [
        session(writeFile(DESIGN, design.replace(`\n- ${ROWS} — new — its job`, '')), commit(DESIGN), report()),
        session(writeFile(DESIGN, design), commit(DESIGN), report(3)),
      ],
      'check card': blocksTwice('architect'),
      'engineer card': [fix(2), session(
        writeFile(TEST, testOf(3)), bash(RUN_TEST), writeFile(CODE, codeOf(3)), writeFile(ROWS, 'export const rows = [];'),
        bash(RUN_TEST), commit(CODE, TEST, ROWS), report(2, ['no-failing-test:\n- R2 — a rename changes no behaviour\n', '']),
      )],
      'reviewer card': [REVIEWS_CLEAN, [HANG]],
    } });
    await t.pollUntil(() => sessionsBy(t, 'reviewer', 'card').length === 2, 'the review of the decided fix to start');
    assert.deepEqual(rolesThatRan(t), [...TO_THE_DECISION, 'architect card', 'engineer card', 'reviewer card']);
  });
});
