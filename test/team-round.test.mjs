import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { designPath, handoffPathFor, planPath, screenshotsDir } from '../lib/team/core/card-files.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { withSplitMade } from '../lib/team/core/decisions/pieces.ts';
import { noteFileText, noteText } from '../lib/team/core/note.ts';
import { aboutText, expectedAbout } from '../lib/team/core/parties.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { resultOfRound } from '../lib/team/round-result.ts';
import { orderRound, secondTry, soFarOf, whyTriedAgain, workerOf } from '../lib/team/round.ts';
import { isUnaccepted, whyTryAgain } from '../lib/team/session-result.ts';
import { saveUnfinishedWork } from '../lib/team/unfinished-work.ts';
import { cardRepo, commitFiles, git } from './helpers/card-repo.mjs';
import { fakeBin } from './helpers/fake-bin.mjs';
import { planWith } from './helpers/follow-card.ts';
import { startLines } from './helpers/handoff-text.ts';
import { closeRoleRigs, ended, openRoleRigs, RESULT, rig } from './helpers/role-rig.mjs';

const CODE = 'lib/export/csv.ts';
const TEST = 'test/export-csv.test.ts';
const GATES = ['pnpm typecheck', 'pnpm lint', 'pnpm test'];
const NOT_COMMITTED = 'it is not committed: commit it with git add -f';
const NOBODY = 'name it in a task, or under "## For the Tech writer" when only docs are needed';
const DOCS_FOR_C2 = '## For the Tech writer\n\n- C2 — README.md — explain the export\n';

const DESIGN = `## Files\n\n- ${CODE} — new — turns rows into CSV\n- ${TEST} — new — tests it`;
const proofOf = (test) => test === 'none' ? null : `node --test ${test}`;
const planText = ({ files = `${CODE}, ${TEST}`, tests = TEST, criteria = 'C1, C2' } = {}) => [
  '### Task 1: Export the rows',
  '- Model: Sonnet — an ordinary change',
  `- Files: ${files}`,
  `- Tests: ${tests}`,
  `- Proof: ${proofOf(tests) ?? 'none'}`,
  `- Criteria: ${criteria}`,
].join('\n');
const TASK = {
  n: 1, name: 'Export the rows', model: 'Sonnet', reason: 'an ordinary change',
  files: [CODE, TEST], tests: [TEST], proof: proofOf(TEST), criteria: ['C1', 'C2'],
};

const bash = (command) => ({ bash: command });
const COMMIT = "git -c core.hooksPath=/dev/null commit -qm 'work'";
const writeFile = (file, text) => ({ sh: `mkdir -p "$(dirname '${file}')" && cat > '${file}' <<'EOF'\n${text}\nEOF` });
const commitOnly = (...files) => bash(`git add -f ${files.join(' ')} && ${COMMIT}`);
const MERGE_MAIN = bash('git -c core.hooksPath=/dev/null merge -q --no-edit origin/main');
const loadSkills = (role) => ROLE_SPECS[role].skills.map((skill) => ({ skill }));
const handOver = ({ invocation }, text) => {
  const file = handoffPathFor(invocation);
  return [writeFile(file, text), commitOnly(file)];
};
// The examples are about a task and a range of their own.
const exampleFor = ({ invocation: { slug, role, task, reviewRange } }, index = 0) => ROLE_SPECS[role].examples[index].text
  .replace(/^about: task 1,/m, `about: task ${task},`)
  .replace(/^diff: .*$/m, `diff: ${reviewRange}`)
  .replace('.scratch/export-csv/qa/', screenshotsDir(slug));

const testFirst = (code, testFile) => [
  writeFile(testFile, [
    "import assert from 'node:assert/strict';",
    "import { test } from 'node:test';",
    `import { toCsv } from '../${code}';`,
    "test('a row is joined with commas', () => assert.equal(toCsv(['a', 'b']), 'a,b'));",
  ].join('\n')),
  bash(`node --test ${testFile}`),
  writeFile(code, "export const toCsv = (row: string[]) => row.join(',');"),
  bash(`node --test ${testFile}`),
  commitOnly(code, testFile),
];

const WORK = {
  architect: ({ slug }) => [writeFile(designPath(slug), DESIGN), commitOnly(designPath(slug))],
  'tech-lead': ({ slug }) => [writeFile(planPath(slug), planText()), commitOnly(planPath(slug))],
  engineer: () => testFirst(CODE, TEST),
  reviewer: () => [],
  'tech-writer': () => [
    writeFile('README.md', '# exports CSV'), writeFile('docs/export.md', 'How to export'),
    commitOnly('README.md', 'docs/export.md'),
  ],
  qa: ({ slug }) => [
    bash('bin/export-csv rows.json'), bash('bin/export-csv commas.json'),
    writeFile(`${screenshotsDir(slug)}c2-split-column.png`, 'pixels'),
  ],
  check: () => GATES.map(bash),
};
const sessionWith = (reportFor) => (order) => {
  const { role } = order.invocation;
  return [...loadSkills(role), ...WORK[role](order.invocation), ...handOver(order, reportFor(order))];
};
const exampleSession = sessionWith(exampleFor);

// Some examples report a failure, which would start a fix round.
const passing = (report) => report
  .replace('verdict: blocking', 'verdict: clean')
  .replace(/^- blocking: R1 .*\n/m, '')
  .replace(/^findings:\n- blocking: W1 .*\n/m, '')
  .replace('result: fail', 'result: pass')
  .replace('- C2 fail', '- C2 pass');
const passingSession = sessionWith((order) => passing(exampleFor(order)));

function cardAtWork(repo = {}) {
  const { ctx, pushFiles } = cardRepo(repo);
  const names = cardNames({ ticket: 'KAN-12', title: 'Export csv' });
  const worktree = makeWorktree(ctx, names);
  const t = rig({ repo: { clone: ctx.clone, worktree: worktree.path } });
  const bin = join(t.base, 'bin');
  fakeBin(bin, 'pnpm', '#!/bin/sh\necho passed\n');
  t.options.env.PATH = `${bin}:${t.options.env.PATH}`;
  const card = {
    ticket: names.ticket, slug: names.slug, base: ctx.main, criteria: ['C1', 'C2'], gates: GATES, designFiles: null, projectDesign: null, said: [],
  };
  const pushToMain = (files) => {
    pushFiles(files);
    ctx.host.fetch();
    ctx.host.fetchInto(ctx.clone);
  };
  return { ...t, worktree, card, pushToMain };
}

function play(t, step, options = {}) {
  return playRound(t, orderRound(options.card ?? t.card, step, t.worktree), options);
}

async function playRound(t, round, { card = t.card, plan = null, events = [], actionsFor = exampleSession } = {}) {
  const session = await t.start([...actionsFor(round.order), RESULT], round.order);
  const end = await ended(session);
  return { round, session, ...resultOfRound(t.options, card, round, end, { plan: plan && planWith(plan), events }, t.worktree) };
}

const asRefused = (why) => ({ how: 'refused', why });

const NOTHING_DONE = { plan: null, events: [] };
const PLANNED = { ...NOTHING_DONE, plan: planWith([TASK]) };
const roundBy = (role, task = 'card') => ({
  kind: 'round', handoff: { role, task, round: 1, sessionId: `${role}-1`, fields: {}, findings: [] },
  startCommit: `before-${role}`, endCommit: `after-${role}`,
});
const DESIGNED = [roundBy('architect')];
const READY_TO_BUILD = [...DESIGNED, roundBy('tech-lead')];
const BUILT = [...READY_TO_BUILD, roundBy('engineer', 1)];
const DOCUMENTED = [...BUILT, roundBy('reviewer', 1), roundBy('tech-writer')];
const ARCHITECT = nextStep(NOTHING_DONE);
const TECH_LEAD = nextStep({ ...NOTHING_DONE, events: DESIGNED });
const ENGINEER = nextStep({ ...PLANNED, events: READY_TO_BUILD });
const REVIEWER = nextStep({ ...PLANNED, events: BUILT });
const QA = nextStep({ ...PLANNED, events: [...DOCUMENTED, { kind: 'base-merged' }] });
const BLOCKING = roundBy('reviewer', 1);
BLOCKING.handoff.findings = [{ id: 'R1', severity: 'blocking', location: `${CODE}:1`, text: 'a comma is not quoted' }];
const ENGINEER_FIXES = nextStep({ ...PLANNED, events: [...BUILT, BLOCKING] });

before(openRoleRigs);
after(closeRoleRigs);

function assertReviews(t, { order: { invocation } }, engineerRound) {
  const { startCommit, endCommit, handoff } = engineerRound;
  assert.equal(handoff.role, 'engineer');
  assert.equal(invocation.reviewRange, `${startCommit}..${endCommit}`);
  const example = ROLE_SPECS.engineer.examples[0].text;
  assert.equal(t.worktree.read(invocation.engineerHandoff)?.trim(), example.trim());
}

test('a whole card: every order starts, every report is accepted, and the next role follows', async () => {
  const t = cardAtWork();
  const order = [];
  let { card } = t;
  let progress = NOTHING_DONE;
  for (let step = nextStep(progress); step.kind !== 'land'; step = nextStep(progress)) {
    assert.ok(order.length < 12, `the card never lands: ${order.join(', ')}`);
    order.push(step.kind === 'run' ? `${step.role} ${step.task}` : step.kind);
    if (step.kind === 'merge-base') {
      assert.deepEqual(t.worktree.mergeBase(), { conflicts: [] });
      progress = { ...progress, events: [...progress.events, { kind: 'base-merged' }] };
    } else if (step.kind === 'clear-scratch') {
      t.worktree.clearScratch();
      progress = { ...progress, events: [...progress.events, { kind: 'scratch-cleared' }] };
    } else {
      const { round, session, result, designFiles, plan } = await play(t, step, {
        card, plan: progress.plan?.tasks, actionsFor: passingSession,
      });
      assert.equal(result.kind, 'accepted', `${step.role}: ${JSON.stringify(result)}`);
      assert.equal(result.handoff.role, step.role);
      if (step.role === 'reviewer') assertReviews(t, round, progress.events.at(-1));
      const { argv } = await t.callOf(session);
      assert.equal(argv.at(-1), step.model.toLowerCase());
      if (designFiles) card = { ...card, designFiles };
      const accepted = {
        kind: 'round', handoff: result.handoff, startCommit: round.startCommit, endCommit: t.worktree.head(),
      };
      progress = { ...progress, plan: plan ?? progress.plan, events: [...progress.events, accepted] };
    }
  }
  assert.deepEqual(order, [
    'architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'merge-base', 'qa card',
    'clear-scratch', 'check card',
  ]);
  assert.deepEqual(card.designFiles, [CODE, TEST]);
  assert.deepEqual(progress.plan, planWith([TASK]));
});

test("the Reviewer gets the Engineer's commits and report", () => {
  const t = cardAtWork();
  const { order } = orderRound(t.card, REVIEWER, t.worktree);
  assert.equal(order.invocation.reviewRange, 'before-engineer..after-engineer');
  assert.equal(order.invocation.engineerHandoff, '.scratch/kan-12-export-csv/handoffs/1.engineer.r1.engineer-1.md');
});

describe("the Reviewer of a conflict that the Engineer solved", { concurrency: 2 }, () => {
  const conflict = { kind: 'landing-failed', failure: { reason: 'conflict', files: [CODE] } };

  async function reviewWithFindingIn(file, solvedAs = 'both\n') {
    const t = cardAtWork();
    commitFiles(t.worktree.path, { [CODE]: 'the work of the card\n' });
    const startCommit = t.worktree.head();
    t.pushToMain({ [CODE]: 'the work of main\n', 'lib/from-main.ts': 'only on main\n' });
    assert.throws(() => git(t.worktree.path, 'merge', '-q', 'origin/main'));
    const endCommit = commitFiles(t.worktree.path, { [CODE]: solvedAs }, 'solve the conflict');
    const solved = { ...roundBy('engineer'), startCommit, endCommit };
    const events = [...DOCUMENTED, conflict, solved];
    const actionsFor = sessionWith((order) => exampleFor(order)
      .replace('about: task card,', 'about: the whole card,').replace(`${CODE}:12`, `${file}:1`));
    return (await play(t, nextStep({ ...PLANNED, events }), { events, actionsFor })).result;
  }

  test('may block on the file in conflict', async () => {
    const result = await reviewWithFindingIn(CODE);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test("may block on the file in conflict when the Engineer lost main's side of it", async () => {
    const result = await reviewWithFindingIn(CODE, 'the work of the card\n');
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('is refused for a finding in a file that only main changed', async () => {
    assert.deepEqual(await reviewWithFindingIn('lib/from-main.ts'), {
      kind: 'refused',
      refused: 'reviewer handoff: findings: R1 is in lib/from-main.ts, which the reviewed work does not change',
    });
  });
});

test('an order says what the card and the step say', () => {
  const t = cardAtWork();
  const { step, order } = orderRound(t.card, ENGINEER, t.worktree);
  const { sessionId, ...invocation } = order.invocation;
  assert.match(sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(step, ENGINEER);
  assert.equal(order.model, 'Sonnet');
  assert.equal(order.worktree, t.worktree.path);
  assert.deepEqual(invocation, {
    ticket: 'KAN-12', slug: 'kan-12-export-csv', base: 'main', cardType: 'story', docsOnly: false, projectDesign: null, gates: GATES,
    role: 'engineer', task: 1, round: 1, note: null, notePath: null, retryNotes: [], reviewRange: null, engineerHandoff: null,
  });
});

const A_CHORE = { kind: 'built-as', type: 'chore', docsOnly: false };
const AN_IMPROVEMENT = { ...A_CHORE, type: 'improvement' };

test('an order says that the card is a Chore, also in a second try', () => {
  const t = cardAtWork();
  const round = orderRound(t.card, nextStep({ ...PLANNED, events: [A_CHORE, ...READY_TO_BUILD] }), t.worktree);
  assert.equal(round.order.invocation.cardType, 'chore');
  assert.equal(secondTry(round, asRefused('no proof'), t.worktree).order.invocation.cardType, 'chore');
});

const DOCS_ONLY = { ...A_CHORE, docsOnly: true };

test('an order says that the card is a docs-only Chore, also in a second try', () => {
  const t = cardAtWork();
  const round = orderRound(t.card, nextStep({ ...NOTHING_DONE, events: [DOCS_ONLY] }), t.worktree);
  assert.equal(round.order.invocation.docsOnly, true);
  assert.equal(secondTry(round, asRefused('docs is missing'), t.worktree).order.invocation.docsOnly, true);
});

test('a docs-only Chore on which no doc has changed cannot end with docs: none, and can once one has', async () => {
  const saysNone = (order) => exampleFor(order, 1).replace('round 1', `round ${order.invocation.round}`);
  const actionsFor = (order) => [...loadSkills('tech-writer'), ...handOver(order, saysNone(order))];
  const resultAfter = async (...events) => (await play(cardAtWork(), nextStep({ ...NOTHING_DONE, events }), { events, actionsFor })).result;
  assert.deepEqual(await resultAfter(DOCS_ONLY), {
    kind: 'refused',
    refused: 'tech-writer handoff: docs: this card asks for a change in the docs, and none is made yet. Make it, or ask the user',
  });
  const wrote = roundBy('tech-writer');
  wrote.handoff.fields.docs = ['README.md'];
  const redCi = { kind: 'landing-failed', failure: { reason: 'ci-failed', commit: 'c1', checks: ['CI / test'], log: 'no space left' } };
  const later = await resultAfter(DOCS_ONLY, wrote, redCi);
  assert.equal(later.kind, 'accepted', JSON.stringify(later));
});

test('a docs-only Chore may change a doc for no comment, once the user has spoken about a code finding', async () => {
  const wrote = roundBy('tech-writer');
  wrote.handoff.fields.docs = ['README.md'];
  const comments = [1, 2].map((n) => ({ id: `comment-${n}`, author: 'ana', text: 'Which version?', place: null }));
  const needsCode = roundBy('tech-writer');
  needsCode.handoff.round = 2;
  needsCode.handoff.findings = [{ id: 'W1', severity: 'blocking', location: 'lib/cli.ts:1', text: 'no such flag' }];
  const answered = { kind: 'user-answered', answer: 'Describe it as it is.', comments: ['m1'] };
  const events = [DOCS_ONLY, wrote, { kind: 'commented', comments }, needsCode, answered];
  const commentsExample = 4;
  const actionsFor = sessionWith((order) => exampleFor(order, commentsExample)
    .replace('round 2', 'round 3').replace('P1 — change', 'P1 — no change'));
  const { result } = await play(cardAtWork(), nextStep({ ...NOTHING_DONE, events }), { events, actionsFor });
  assert.equal(result.kind, 'accepted', JSON.stringify(result));
});

test('a Chore whose test did not pass before the first change is refused', async () => {
  const events = [A_CHORE, ...READY_TO_BUILD];
  const actionsFor = (order) => [...loadSkills('engineer'), ...testFirst(CODE, TEST), ...handOver(order, exampleFor(order, 1))];
  const { result } = await play(cardAtWork(), nextStep({ ...PLANNED, events }), { plan: [TASK], events, actionsFor });
  assert.equal(result.kind, 'refused', JSON.stringify(result));
  assert.match(result.refused, /node --test test\/export-csv\.test\.ts did not pass before lib\/export\/csv\.ts changed: undo your changes/);
});

test("the order of a fix round has the step's round in its paths and its note", () => {
  const t = cardAtWork();
  const finding = { id: 'R1', severity: 'blocking', location: `${CODE}:1`, text: 'a comma is not quoted' };
  const review = roundBy('reviewer', 1);
  const blocked = { ...review, handoff: { ...review.handoff, findings: [finding] } };
  const step = nextStep({ ...PLANNED, events: [...BUILT, blocked] });
  const { round, note, notePath } = orderRound(t.card, step, t.worktree).order.invocation;
  assert.equal(round, 2);
  assert.match(notePath, /\/1\.engineer\.r2\./);
  assert.equal(t.worktree.read(notePath), noteText(note));
});

const A_BUG = { ...A_CHORE, type: 'bug' };
const ROOT_CAUSE = {
  cause: 'toCsv never quotes', reproduce: `node --test ${TEST} — 1 fail`, evidence: [`${CODE}:1 — it joins`], structure: 'no',
};
const INVESTIGATED = roundBy('investigator');
Object.assign(INVESTIGATED.handoff.fields, ROOT_CAUSE);
const PLANS_FIX = nextStep({ ...NOTHING_DONE, events: [A_BUG, INVESTIGATED] });

test('the root cause of a bug is told to those who plan, build or review, and to no other role', () => {
  const t = cardAtWork();
  const reviewed = REVIEWER.reviewed;
  const toldIn = (role) => orderRound(t.card, { ...PLANS_FIX, role, reviewed }, t.worktree)
    .order.invocation.retryNotes.filter(({ reason }) => reason === 'root-cause-found');
  const told = Object.keys(ROLE_SPECS).filter((role) => toldIn(role).length === 1);
  assert.deepEqual(told.toSorted(), ['architect', 'engineer', 'reviewer', 'tech-lead']);
  assert.deepEqual(toldIn('tech-lead'), [{
    reason: 'root-cause-found', to: 'tech-lead', about: { role: 'tech-lead', task: 'card', round: 1 }, ...ROOT_CAUSE,
  }]);
});

test('the root cause comes before the split of the card, a decision and a refusal', () => {
  const t = cardAtWork();
  const cardSplit = { pieces: [], criteria: ['C1'], droppedTasks: [] };
  const first = orderRound(t.card, { ...PLANS_FIX, cardSplit, decision: DECISION }, t.worktree);
  const again = secondTry(first, asRefused('tasks is missing'), t.worktree);
  assert.deepEqual(again.order.invocation.retryNotes.map(({ reason }) => reason),
    ['root-cause-found', 'card-split', 'decision', 'handoff-refused']);
});

const LEFT_OPEN = ['The Tech writer asked: Which Node version?'];

test('what stood open when docs-only came off is told to the Architect and the Tech lead, and to no other role', () => {
  const t = cardAtWork();
  const toldIn = (role, leftOpen) =>
    orderRound(t.card, { ...PLANS_FIX, role, leftOpen, reviewed: REVIEWER.reviewed }, t.worktree)
      .order.invocation.retryNotes.filter(({ reason }) => reason === 'left-docs-only');
  const told = Object.keys(ROLE_SPECS).filter((role) => toldIn(role, LEFT_OPEN).length === 1);
  assert.deepEqual(told.toSorted(), ['architect', 'tech-lead']);
  const about = { role: 'architect', task: 'card', round: 1 };
  for (const open of [LEFT_OPEN, []]) {
    assert.deepEqual(toldIn('architect', open), [{ reason: 'left-docs-only', to: 'architect', about, open }]);
  }
  assert.deepEqual(toldIn('architect', null), []);
});

test('what stood open when docs-only came off comes after the root cause and before the split of the card', () => {
  const cardSplit = { pieces: [], criteria: ['C1'], droppedTasks: [] };
  const step = { ...PLANS_FIX, leftOpen: LEFT_OPEN, cardSplit };
  const t = cardAtWork();
  const { retryNotes } = orderRound(t.card, step, t.worktree).order.invocation;
  assert.deepEqual(retryNotes.map(({ reason }) => reason), ['root-cause-found', 'left-docs-only', 'card-split']);
});

test('the plan of a bug without a design may name any file', async () => {
  const events = [A_BUG, INVESTIGATED];
  const { result, plan } = await play(cardAtWork(), PLANS_FIX, { events });
  assert.equal(result.kind, 'accepted', JSON.stringify(result));
  assert.deepEqual(plan, planWith([TASK]));
});

const DECISION = {
  reason: 'decision', newCard: null, from: 'tech-lead', to: 'engineer', about: { role: 'engineer', task: 1, round: 3 },
  why: 'the Reviewer has blocked 2 times in a row', answer: 'Quote every field.',
};

test("a decision stands above the note, in the round's note file", () => {
  const t = cardAtWork();
  const { note, retryNotes, notePath } = orderRound(t.card, { ...ENGINEER_FIXES, decision: DECISION }, t.worktree).order.invocation;
  assert.deepEqual(retryNotes, [DECISION]);
  const text = t.worktree.read(notePath);
  assert.equal(text, noteFileText(ENGINEER_FIXES.note, [DECISION]));
  assert.match(text, /^Decided:\n[^]*\nanswer: Quote every field\.\n\nReview blocking on task 1, round 1:\n/);
  assert.deepEqual(note, ENGINEER_FIXES.note);
});

test('a decision has a note file even when the step has no note', () => {
  const t = cardAtWork();
  const { note, notePath } = orderRound(t.card, { ...ENGINEER, decision: DECISION }, t.worktree).order.invocation;
  assert.equal(note, null);
  assert.equal(t.worktree.read(notePath), noteFileText(null, [DECISION]));
});

test('a second try keeps the decision, under the reason for the refusal', () => {
  const t = cardAtWork();
  const first = orderRound(t.card, { ...ENGINEER, decision: DECISION }, t.worktree);
  const { notePath } = secondTry(first, asRefused('summary is missing'), t.worktree).order.invocation;
  assert.match(t.worktree.read(notePath), /^Handoff refused:\n[^]*\n\nDecided:\n[^]*\nanswer: Quote every field\.$/);
});

test('a note is committed before the round starts, and stays in history and on disk after it', async () => {
  const t = cardAtWork();
  const { round } = await play(t, ENGINEER_FIXES);
  const { note, notePath } = round.order.invocation;
  assert.equal(git(t.worktree.path, 'show', `${round.startCommit}:${notePath}`), noteText(note));
  assert.equal(t.worktree.read(notePath), noteText(note));
  assert.equal(readFileSync(join(t.worktree.path, notePath), 'utf8'), noteText(note));
});

test("the Check's notes are in history and on disk, and not in the branch that its gates see", () => {
  const t = cardAtWork();
  const inBranch = () => git(t.worktree.path, 'ls-tree', '-r', '--name-only', 'HEAD', '.scratch');
  const finding = { id: 'K1', severity: 'blocking', location: `${CODE}:1`, text: 'a comma is not quoted' };
  const note = { from: 'check', to: 'check', about: { role: null, task: 'card', round: 2 }, reason: 'check-blocking', findings: [finding] };
  const first = orderRound(t.card, { ...QA, role: 'check', round: 2, note }, t.worktree);
  assert.equal(inBranch(), '');
  assert.equal(first.startCommit, t.worktree.head());
  const second = secondTry(first, asRefused('summary is missing'), t.worktree);
  assert.equal(inBranch(), '');
  for (const { notePath, retryNotes } of [first.order.invocation, second.order.invocation]) {
    const text = noteFileText(note, retryNotes);
    assert.equal(readFileSync(join(t.worktree.path, notePath), 'utf8'), text);
    const added = git(t.worktree.path, 'log', '--diff-filter=A', '--format=%H', '--', notePath);
    assert.equal(git(t.worktree.path, 'show', `${added}:${notePath}`), text);
  }
});

test('a round without a note starts at the commit that was there', () => {
  const t = cardAtWork();
  const head = t.worktree.head();
  assert.equal(orderRound(t.card, ARCHITECT, t.worktree).startCommit, head);
  assert.equal(t.worktree.head(), head);
});

describe("the Architect's design", { concurrency: 4 }, () => {
  const designed = (design, extra = []) => (order) => {
    const file = designPath(order.invocation.slug);
    return [...loadSkills('architect'), ...extra, writeFile(file, design), commitOnly(file),
      ...handOver(order, exampleFor(order))];
  };

  for (const [what, design, problem] of [
    ['with no file line', '## Files\n\nWe should think about it.', /^the design lists no file; /],
    ['that changes a file the repo does not have', `## Files\n\n- ${CODE} — change — turns rows into CSV`,
      new RegExp(`^${CODE} is marked change, but the repo had no such file before this card$`)],
  ]) {
    test(`${what} is refused, naming the design`, async () => {
      const t = cardAtWork();
      const { result, designFiles } = await play(t, ARCHITECT, { actionsFor: designed(design) });
      const start = `${designPath(t.card.slug)}: `;
      assert.equal(result.kind, 'refused');
      assert.ok(result.refused.startsWith(start), result.refused);
      assert.match(result.refused.slice(start.length), problem);
      assert.equal(designFiles, undefined);
    });
  }

  test('that is not committed is refused', async () => {
    const t = cardAtWork();
    const file = designPath(t.card.slug);
    const actionsFor = (order) => [
      ...loadSkills('architect'), writeFile(file, DESIGN), ...handOver(order, exampleFor(order)),
    ];
    assert.deepEqual((await play(t, ARCHITECT, { actionsFor })).result, {
      kind: 'refused', refused: `${file}: ${NOT_COMMITTED}`,
    });
  });

  test('that comes with committed code is refused, naming the file', async () => {
    const t = cardAtWork();
    const sketch = [writeFile(CODE, 'a sketch'), commitOnly(CODE)];
    assert.deepEqual((await play(t, ARCHITECT, { actionsFor: designed(DESIGN, sketch) })).result, {
      kind: 'refused',
      refused: `architect handoff: the Architect commits nothing outside .scratch/: undo your changes to ${CODE} with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already`,
    });
  });

  test('is refused with a secret in it redacted', async () => {
    const t = cardAtWork();
    t.secrets.push('hunter2');
    const actionsFor = designed('## Files\n\n- lib/hunter2.ts — change — turns rows into CSV');
    assert.deepEqual((await play(t, ARCHITECT, { actionsFor })).result, {
      kind: 'refused',
      refused: `${designPath(t.card.slug)}: lib/***.ts is marked change, but the repo had no such file before this card`,
    });
  });
});

describe("the Tech lead's plan", { concurrency: 4 }, () => {
  const playPlan = (t, plan, builtAs = []) => {
    const file = planPath(t.card.slug);
    const actionsFor = (order) => [writeFile(file, plan), commitOnly(file), ...handOver(order, exampleFor(order))];
    const events = [...builtAs, ...DESIGNED];
    return play(t, nextStep({ plan: null, events }), { card: { ...t.card, designFiles: [CODE, TEST] }, events, actionsFor });
  };

  for (const [what, plan, problem] of [
    ['with a file outside the design', planText({ files: `${CODE}, ${TEST}, lib/other.ts` }),
      'task 1: lib/other.ts is not in the design'],
    ['that leaves out a criterion', planText({ criteria: 'C1' }), `nobody covers C2: ${NOBODY}`],
    ['that gives the Tech writer what a task has', `${DOCS_FOR_C2}\n${planText()}`,
      'C2 is given to task 1 and to the Tech writer: keep one'],
    ['with a task that has no tests', planText({ tests: 'none' }),
      'no task names a test file: only on a chore may every task have "- Tests: none"'],
  ]) {
    test(`${what} is refused, naming the plan`, async () => {
      const t = cardAtWork();
      const { result, plan: tasks } = await playPlan(t, plan);
      assert.deepEqual(result, { kind: 'refused', refused: `${planPath(t.card.slug)}: ${problem}` });
      assert.equal(tasks, undefined);
    });
  }

  test('hears of a bad line for the Tech writer and of what else is wrong at once', async () => {
    const docs = DOCS_FOR_C2.replace('README.md', 'src/a.ts');
    const { result } = await playPlan(cardAtWork(), `${docs}\n${planText({ criteria: 'C1', files: `${CODE}, ${TEST}, lib/other.ts` })}`);
    assert.deepEqual(result, {
      kind: 'refused',
      refused: `${planPath('kan-12-export-csv')}: 2 problems: (1) C2: src/a.ts is not a doc, which is *.md or under docs/ or examples/: the section is for docs only; (2) task 1: lib/other.ts is not in the design`,
    });
  });

  test('may give a criterion to the Tech writer', async () => {
    const { result, plan } = await playPlan(cardAtWork(), `${DOCS_FOR_C2}\n${planText({ criteria: 'C1' })}`);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(plan, planWith([{ ...TASK, criteria: ['C1'] }], [{ id: 'C2', file: 'README.md', what: 'explain the export' }]));
  });

  test('may have a task without tests on a Chore', async () => {
    const { result, plan } = await playPlan(cardAtWork(), planText({ tests: 'none' }), [A_CHORE]);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(plan, planWith([{ ...TASK, tests: [], proof: null }]));
  });

  test('may not leave every task without tests on an Improvement', async () => {
    const { result } = await playPlan(cardAtWork(), planText({ tests: 'none' }), [AN_IMPROVEMENT]);
    assert.equal(result.kind, 'refused', JSON.stringify(result));
    assert.match(result.refused, /only on a chore may every task have "- Tests: none"/);
  });
});

test("the Engineer's failed test must be one that the plan names", async () => {
  const t = cardAtWork();
  const plan = [{ ...TASK, tests: ['test/rows.test.ts'], proof: proofOf('test/rows.test.ts') }];
  const { result } = await play(t, ENGINEER, { plan });
  assert.equal(result.kind, 'refused');
  assert.match(result.refused, /test\/rows\.test\.ts/);
});

describe('the Engineer of the second task', { concurrency: 4 }, () => {
  const SECOND_CODE = 'lib/export/rows.ts';
  const SECOND_TEST = 'test/rows.test.ts';
  const plan = [TASK, { ...TASK, n: 2, files: [SECOND_CODE, SECOND_TEST], tests: [SECOND_TEST], proof: proofOf(SECOND_TEST) }];
  const step = nextStep({ ...PLANNED, plan: planWith(plan), events: [...BUILT, roundBy('reviewer', 1)] });
  const engineerWith = (code, testFile) => (order) => [
    ...loadSkills('engineer'), ...testFirst(code, testFile),
    ...handOver(order, exampleFor(order).replaceAll(TEST, testFile)),
  ];

  test("is accepted with that task's test", async () => {
    const t = cardAtWork();
    const { round, result } = await play(t, step, { plan, actionsFor: engineerWith(SECOND_CODE, SECOND_TEST) });
    assert.equal(round.order.invocation.task, 2);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test("is refused with the first task's test", async () => {
    const t = cardAtWork();
    const { result } = await play(t, step, { plan, actionsFor: engineerWith(CODE, TEST) });
    assert.equal(result.kind, 'refused', JSON.stringify(result));
    assert.ok(result.refused.includes(SECOND_TEST), result.refused);
  });
});

describe('the Engineer of a fix for the whole card', { concurrency: 2 }, () => {
  const SECOND_TEST = 'test/rows.test.ts';
  const twoTasks = [TASK, { ...TASK, n: 2, tests: [SECOND_TEST], proof: proofOf(SECOND_TEST) }];
  const step = { ...ENGINEER, task: 'card' };
  const engineerWith = (testFile) => (order) => [
    ...loadSkills('engineer'), ...testFirst(CODE, testFile),
    ...handOver(order, exampleFor(order).replace('about: task card,', 'about: the whole card,').replaceAll(TEST, testFile)),
  ];

  for (const testFile of [TEST, SECOND_TEST]) {
    test(`may prove it with ${testFile}, a test of one of the tasks`, async () => {
      const { result } = await play(cardAtWork(), step, { plan: twoTasks, actionsFor: engineerWith(testFile) });
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
    });
  }

  test('is refused with a test that no task has', async () => {
    const { result } = await play(cardAtWork(), step, { plan: twoTasks, actionsFor: engineerWith('test/other.test.ts') });
    assert.equal(result.kind, 'refused', JSON.stringify(result));
    assert.match(result.refused, /test\/export-csv\.test\.ts.*test\/rows\.test\.ts/);
  });

  test("without a plan is temper's mistake, not the Engineer's", async () => {
    assert.deepEqual((await play(cardAtWork(), step, { actionsFor: engineerWith(TEST) })).result, {
      kind: 'broken-tool', reason: 'the Engineer worked on the whole card, which has no plan',
    });
  });
});

test('an answer alone from the Architect is accepted, and the design is not read again', async () => {
  const t = cardAtWork();
  const about = { role: 'engineer', task: 1, round: 3 };
  const note = { from: 'watcher', to: 'architect', about, reason: 'decision-needed', mayMakeCard: false, why: 'it failed twice', open: ['K1'] };
  const text = [...startLines('architect', { about: 'engineer, task 1, round 3' }), 'answer: Quote it.', 'done'].join('\n');
  const actionsFor = (order) => [...loadSkills('architect'), ...handOver(order, text)];
  const { result, designFiles } = await play(t, { ...ARCHITECT, round: 2, note }, { actionsFor });
  assert.equal(result.kind, 'accepted', JSON.stringify(result));
  assert.equal(designFiles, undefined);
});

const WITH_CHANGED_DESIGN = 3;
const WITH_CHANGED_PLAN = 4;
const neededFrom = (role) => ({
  from: 'watcher', to: role, about: { role: 'engineer', task: 2, round: 3 }, reason: 'decision-needed', mayMakeCard: false,
  why: 'the Reviewer has blocked 2 times in a row on task 2', open: ['blocking: R1 lib/rows.ts:1 it is wrong'],
});
const ROWS = 'lib/rows.ts';
const ROWS_TEST = 'test/rows.test.ts';
const SECOND_TASK = {
  ...TASK, n: 2, name: 'Write the rows', files: [ROWS, ROWS_TEST], tests: [ROWS_TEST], proof: proofOf(ROWS_TEST), criteria: ['C2'],
};
const planOf = (...tasks) => tasks.map(({ n, name, model, reason, files, tests, proof, criteria }) => [
  `### Task ${n}: ${name}`, `- Model: ${model} — ${reason}`, `- Files: ${files.join(', ')}`,
  `- Tests: ${tests.join(', ')}`, `- Proof: ${proof}`, `- Criteria: ${criteria.join(', ')}`,
].join('\n')).join('\n\n');
const review = (task, ...findings) => {
  const round = roundBy('reviewer', task);
  return { ...round, handoff: { ...round.handoff, findings } };
};
const R1 = { id: 'R1', severity: 'blocking', location: `${ROWS}:1`, text: 'it is wrong' };
// Task 1 is finished, and the fixes of task 2 do not help.
const SECOND_TASK_FAILS = {
  plan: [TASK, SECOND_TASK],
  events: [...BUILT, review(1), roundBy('engineer', 2), review(2, R1)],
};

describe('a decision with a changed plan', { concurrency: 4 }, () => {
  const step = { ...TECH_LEAD, round: 2, note: neededFrom('tech-lead') };
  const decideOn = (tasks, before = SECOND_TASK_FAILS) => {
    const t = cardAtWork();
    const file = planPath(t.card.slug);
    const actionsFor = (order) => [
      writeFile(file, planOf(...tasks)), commitOnly(file), ...handOver(order, exampleFor(order, WITH_CHANGED_PLAN)),
    ];
    return play(t, step, { card: { ...t.card, designFiles: [CODE, TEST, ROWS, ROWS_TEST] }, ...before, actionsFor });
  };

  const changedSecond = { ...SECOND_TASK, name: 'Write the rows again', model: 'Opus', tests: [ROWS_TEST, TEST], files: [ROWS, ROWS_TEST, TEST] };
  const third = { ...SECOND_TASK, n: 3, name: 'Write the header' };
  const allFinished = { ...SECOND_TASK_FAILS, events: [...SECOND_TASK_FAILS.events, review(2)] };
  for (const [what, tasks, before] of [
    ['that changes a task that is not finished', [TASK, changedSecond]],
    ['that adds a task', [TASK, SECOND_TASK, third]],
    ['that adds a task when every other one is finished', [TASK, SECOND_TASK, third], allFinished],
  ]) {
    test(`${what} gives the new plan`, async () => {
      const { result, plan } = await decideOn(tasks, before);
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
      assert.deepEqual(plan, planWith(tasks));
    });
  }

  const FIRST_KEPT = 'task 1 is finished, so the plan must keep it as it is';
  for (const [what, tasks, problem, before] of [
    ['that changes a finished task', [{ ...TASK, model: 'Opus' }, SECOND_TASK], FIRST_KEPT],
    ['that drops a finished task', [{ ...SECOND_TASK, n: 1, criteria: ['C1', 'C2'] }],
      `2 problems: (1) ${FIRST_KEPT}; (2) task 2 has been started, so the plan must still have a task 2`],
    ['that renumbers a finished task', [{ ...SECOND_TASK, n: 1 }, { ...TASK, n: 2 }],
      `2 problems: (1) ${FIRST_KEPT}; (2) task 2 has been started, so it must keep its number: the plan now has it as task 1`],
    ['that changes a finished task and leaves out a criterion',
      [{ ...TASK, criteria: ['C1'] }, { ...SECOND_TASK, criteria: ['C1'] }], `2 problems: (1) nobody covers C2: ${NOBODY}; (2) ${FIRST_KEPT}`],
    ['that changes two finished tasks', [{ ...TASK, model: 'Opus' }, changedSecond],
      `2 problems: (1) ${FIRST_KEPT}; (2) task 2 is finished, so the plan must keep it as it is`, allFinished],
    ['that changes a task finished after a fix', [TASK, changedSecond],
      'task 2 is finished, so the plan must keep it as it is', allFinished],
    ['that drops the task being fixed', [TASK], 'task 2 has been started, so the plan must still have a task 2'],
  ]) {
    test(`${what} is refused`, async () => {
      const { result, plan } = await decideOn(tasks, before);
      const file = planPath('kan-12-export-csv');
      assert.deepEqual(result, { kind: 'refused', refused: `${file}: ${problem}` });
      assert.equal(plan, undefined);
    });
  }

  test('is not read when the Tech lead gives an answer alone', async () => {
    const t = cardAtWork();
    const actionsFor = (order) => handOver(order, exampleFor(order, WITH_CHANGED_PLAN - 1));
    const { result, plan } = await play(t, step, { ...SECOND_TASK_FAILS, actionsFor });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.equal(plan, undefined);
  });
});

describe('a report that splits a full task', { concurrency: 3 }, () => {
  const SPLIT_TASK = 6;
  const worker = { role: 'engineer', task: 2, round: 1 };
  const third = { ...SECOND_TASK, n: 3, name: 'Write the footer' };
  const plan = [TASK, SECOND_TASK, third];
  const soFar = { startCommit: 'c1', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'ordinary' };
  const events = [...BUILT, review(1), { kind: 'memory-full', worker, soFar, tip: 'c2', tokens: 210_000, next: 'split' }];
  const splitInto = (...tasks) => reportSplit(tasks);
  const reportSplit = (tasks, { eventsFrom = () => events, edit = (report) => report } = {}) => {
    const t = cardAtWork();
    const before = eventsFrom(t.worktree.head());
    const file = planPath(t.card.slug);
    const actionsFor = (order) => [
      writeFile(file, planOf(...tasks)), commitOnly(file), ...handOver(order, edit(exampleFor(order, SPLIT_TASK))),
    ];
    const card = { ...t.card, designFiles: [CODE, TEST, ROWS, ROWS_TEST] };
    return play(t, nextStep({ plan: planWith(plan), events: before }), { card, plan, events: before, actionsFor });
  };
  const second = { ...SECOND_TASK, name: 'Finish the rows' };
  const header = { ...SECOND_TASK, n: 3, name: 'Write the header' };

  const askedUser = (startCommit) => ({
    kind: 'asked',
    handoff: { role: 'tech-lead', task: 'card', round: 2, sessionId: 's2', kind: 'question', to: 'user', questions: ['May it go on?'] },
    soFar: { ...soFar, startCommit, sessions: ['s2'] },
    endCommit: startCommit,
  });
  const answeredByUser = (startCommit) =>
    [...events, askedUser(startCommit), { kind: 'user-answered', answer: 'Go on as it is.', comments: ['a1'] }];
  const leftAsItIs = (tasks) => reportSplit(tasks, {
    eventsFrom: answeredByUser,
    edit: (report) => report.replace('tasks: 4', `tasks: ${tasks.length}`).replace('split-into: 2', 'split-into: 1'),
  });

  test('gives the same plan when the user lets the task go on as it is', async () => {
    const { result, plan: read } = await leftAsItIs(plan);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(read, planWith(plan));
  });

  test('is refused when it leaves the task as it is and adds one', async () => {
    const { result } = await leftAsItIs([TASK, second, header, { ...third, n: 4 }]);
    const refused = 'split-into is 1, so the plan must have 3 tasks, but it has 4';
    assert.deepEqual(result, { kind: 'refused', refused: `${planPath('kan-12-export-csv')}: ${refused}` });
  });

  test('gives the new plan, with the later task one higher', async () => {
    const tasks = [TASK, second, header, { ...third, n: 4 }];
    const { result, plan: read } = await splitInto(...tasks);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(read, planWith(tasks));
  });

  for (const [what, tasks, problem] of [
    ['adds no task', [TASK, second, third], 'split-into is 2, so the plan must have 4 tasks, but it has 3'],
    ['adds the new task at the end', [TASK, second, third, { ...header, n: 4 }],
      'task 3 comes after the split task, so the plan must have it as task 4, under the same name: Write the footer'],
    ['changes a finished task', [{ ...TASK, model: 'Opus' }, second, header, { ...third, n: 4 }],
      'task 1 is finished, so the plan must keep it as it is'],
    ['gives the number of the split task to another', [TASK, header, SECOND_TASK, { ...third, n: 4 }].map((task, index) => ({ ...task, n: index + 1 })),
      'task 2 has been started, so it must keep its number: the plan now has it as task 3'],
  ]) {
    test(`is refused when its plan ${what}`, async () => {
      const { result, plan: read } = await splitInto(...tasks);
      assert.deepEqual(result, { kind: 'refused', refused: `${planPath('kan-12-export-csv')}: ${problem}` });
      assert.equal(read, undefined);
    });
  }
});

describe('a round on a task that the plan gives no tests', { concurrency: 2 }, () => {
  const WITHOUT_TESTS = [{ ...TASK, files: [CODE], tests: [], proof: null }];
  const stepOn = (plan, events) => nextStep({ plan: planWith(plan), events });
  const reasonsOf = ({ order }) => order.invocation.retryNotes.map(({ reason }) => reason);
  const REASON = 'no-failing-test:\n- the whole round — it only changes the setup';

  test('is proven by the reason and a command that passes, with no failing test', async () => {
    const t = cardAtWork();
    const step = stepOn(WITHOUT_TESTS, READY_TO_BUILD);
    const report = (order) => exampleFor(order)
      .replace(/^test-failed-before-code:\n- .*$/m, REASON)
      .replace(/(?<=^test-passed-after-code:\n)- .*$/m, '- pnpm typecheck — no errors');
    const { result, round } = await play(t, step, {
      plan: WITHOUT_TESTS,
      actionsFor: (order) => [
        ...loadSkills('engineer'), writeFile(CODE, 'export const setup = true;'), bash('pnpm typecheck'), commitOnly(CODE), ...handOver(order, report(order)),
      ],
    });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(reasonsOf(round), ['no-tests-planned']);
  });

  test('says so to nobody on a Chore, or on a task with tests', () => {
    const t = cardAtWork();
    const chore = stepOn(WITHOUT_TESTS, [A_CHORE, ...READY_TO_BUILD]);
    for (const step of [chore, stepOn([TASK], READY_TO_BUILD)]) {
      assert.deepEqual(reasonsOf(orderRound(t.card, step, t.worktree)), []);
    }
  });
});

describe('a round of the Tech writer with criteria of their own', { concurrency: 3 }, () => {
  const criteria = [{ id: 'C2', file: 'README.md', what: 'explain the export' }];
  const plan = planWith([{ ...TASK, criteria: ['C1'] }], criteria);
  const events = [...BUILT, review(1)];
  const step = nextStep({ plan, events });
  const NOTE = { reason: 'docs-criteria', to: 'tech-writer', about: { role: 'tech-writer', task: 'card', round: 1 }, criteria };
  const notesOf = ({ order }) => order.invocation.retryNotes;

  test('lists them in its note, also on a second try after a refused report', () => {
    const t = cardAtWork();
    const round = orderRound(t.card, { ...step, decision: DECISION }, t.worktree);
    assert.deepEqual(notesOf(round), [NOTE, DECISION]);
    const again = secondTry(round, asRefused('criteria: C2 has no line'), t.worktree);
    assert.deepEqual(notesOf(again).map(({ reason }) => reason), ['docs-criteria', 'decision', 'handoff-refused']);
  });

  test('lists them again when the round goes on after a stop', () => {
    const t = cardAtWork();
    const stopped = { kind: 'stopped', soFar: soFarOf(orderRound(t.card, step, t.worktree)) };
    const goesOn = nextStep({ plan, events: [...events, stopped, { kind: 'retried' }] });
    assert.equal(goesOn.soFar?.sessions.length, 1);
    const [first] = notesOf(orderRound(t.card, goesOn, t.worktree));
    assert.deepEqual(first, NOTE);
  });

  test('says nothing of them to another role, or when there are none', () => {
    const t = cardAtWork();
    const others = [nextStep({ plan, events: BUILT }), nextStep({ ...PLANNED, events })];
    assert.deepEqual(others.map(({ role }) => role), ['reviewer', 'tech-writer']);
    for (const other of others) assert.deepEqual(notesOf(orderRound(t.card, other, t.worktree)), []);
  });
});

describe('a round on a split task', { concurrency: 2 }, () => {
  const step = { ...ENGINEER, isFromSplit: true };
  const TASK_SPLIT = { reason: 'task-split', to: 'engineer', about: { role: 'engineer', task: 1, round: 1 } };

  test('says so in its note, also on a second try, after a decision and before all that happened in it', () => {
    const t = cardAtWork();
    const answer = {
      reason: 'answered', from: 'tech-lead', to: 'engineer', about: TASK_SPLIT.about, questions: null, answer: 'Finish it.', notes: null,
    };
    const reasonsOf = ({ order }) => order.invocation.retryNotes.map(({ reason }) => reason);
    const round = orderRound(t.card, { ...step, decision: DECISION, answers: [answer] }, t.worktree);
    assert.deepEqual(reasonsOf(round), ['decision', 'task-split', 'answered']);
    assert.deepEqual(round.order.invocation.retryNotes[1], TASK_SPLIT);
    const again = secondTry(round, asRefused('files is missing'), t.worktree);
    assert.deepEqual(reasonsOf(again), ['decision', 'task-split', 'answered', 'handoff-refused']);
  });

  test('says nothing of it to the Engineer in a fix round, and says it to the Reviewer after that', () => {
    const t = cardAtWork();
    const blocked = { ...review(1, R1), startCommit: 'c2', endCommit: 'c3' };
    const nextOnSplitTask = (events) => ({ ...nextStep({ ...PLANNED, events }), isFromSplit: true });
    const reasonsFor = (nextOnTask) =>
      orderRound(t.card, nextOnTask, t.worktree).order.invocation.retryNotes.map(({ reason }) => reason);
    const fix = nextOnSplitTask([...BUILT, blocked]);
    const reviewAgain = nextOnSplitTask([...BUILT, blocked, roundBy('engineer', 1)]);
    assert.deepEqual([fix, reviewAgain].map(({ role, round }) => [role, round]), [['engineer', 2], ['reviewer', 2]]);
    assert.deepEqual(reasonsFor(fix), []);
    assert.deepEqual(reasonsFor(reviewAgain), ['task-split']);
  });

  test('may prove its work with a test that was there and failed before its code', async () => {
    const t = cardAtWork();
    const [writeTest, runTest, ...codeAndCommit] = testFirst(CODE, TEST);
    commitFiles(t.worktree.path, { [TEST]: writeTest.sh.split('\n').slice(1, -1).join('\n') });
    const actionsFor = (order) => [
      ...loadSkills('engineer'), runTest, ...codeAndCommit, ...handOver(order, exampleFor(order)),
    ];
    const { result } = await play(t, step, { plan: [TASK], actionsFor });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });
});

const FIRST_OF_TWO = { ...TASK, criteria: ['C1'] };
const DESIGN_FOR_BOTH = [CODE, TEST, ROWS, ROWS_TEST];
const splitLines = (pieces) => ['split:', ...pieces.map((piece) => `- ${piece}`)].join('\n');
const PIECES = ['5 points — Export — C1', '3 points — Rows — C2'];
const inPlanFile = (problem) => `${planPath('kan-12-export-csv')}: ${problem}`;

describe('a report that splits the card', { concurrency: 4 }, () => {
  const SPLIT_CARD = 1;
  const aboutLinesOf = ({ invocation: { task, round, note } }) =>
    `to: ${note?.from ?? 'watcher'}\nabout: ${aboutText(expectedAbout({ task, round }, note))}`;
  const splitCard = (tasks, pieces, { step = TECH_LEAD, criteria = ['C1', 'C2'], ...before } = {}) => {
    const t = cardAtWork();
    const file = planPath(t.card.slug);
    const answer = step.note === null ? '' : 'answer: See the new plan.\n';
    const reportOf = (order) => exampleFor(order, SPLIT_CARD)
      .replace(/^to: .*\nabout: .*$/m, aboutLinesOf(order)).replace(/^points: /m, `${answer}$&`)
      .replace(/^split:\n(- .*\n)+/m, `${splitLines(pieces)}\n`);
    const actionsFor = (order) => [writeFile(file, planOf(...tasks)), commitOnly(file), ...handOver(order, reportOf(order))];
    return play(t, step, { card: { ...t.card, criteria, designFiles: DESIGN_FOR_BOTH }, ...before, actionsFor });
  };

  test('gives the plan of the first piece', async () => {
    const { result, plan } = await splitCard([FIRST_OF_TWO], PIECES);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(plan, planWith([FIRST_OF_TWO]));
  });

  for (const [what, tasks, pieces, refused] of [
    ['its pieces have a criterion twice', [FIRST_OF_TWO], ['3 points — Export — C1, C2', '1 point — Rows — C1'],
      'split: C1 is there twice, and each criterion is in one piece'],
    ['its plan has a task of the second piece', [FIRST_OF_TWO, SECOND_TASK], PIECES,
      inPlanFile('task 2: its criteria C2 must all be of one piece that is planned by now')],
    ['its plan has a file outside the design', [{ ...FIRST_OF_TWO, files: [CODE, TEST, 'lib/other.ts'] }], PIECES,
      inPlanFile('task 1: lib/other.ts is not in the design')],
    ['its pieces have a criterion twice and its plan has two files outside the design',
      [{ ...FIRST_OF_TWO, files: [CODE, TEST, 'lib/a.ts', 'lib/b.ts'] }], ['3 points — Export — C1, C2', '1 point — Rows — C1'],
      `3 problems: (1) split: C1 is there twice, and each criterion is in one piece; (2) ${
        inPlanFile('task 1: lib/a.ts is not in the design')}; (3) ${inPlanFile('task 1: lib/b.ts is not in the design')}`],
    ['its pieces break a rule and its plan has a task of the second piece, which the pieces are not checked for',
      [FIRST_OF_TWO, SECOND_TASK], ['3 points — Export — C1', '3 points — Rows — C2', '1 point — Head — C2'],
      'split: C2 is there twice, and each criterion is in one piece'],
  ]) {
    test(`is refused when ${what}`, async () => {
      const { result, plan } = await splitCard(tasks, pieces);
      assert.deepEqual(result, { kind: 'refused', refused });
      assert.equal(plan, undefined);
    });
  }

  test('may keep a finished task with a criterion of the second piece', async () => {
    const finished = { ...TASK, name: 'Export most rows' };
    const second = { ...SECOND_TASK, criteria: ['C3'] };
    const third = { ...SECOND_TASK, n: 3, name: 'Write the last rows' };
    const { result, plan } = await splitCard([finished, second], ['5 points — Export — C3', '3 points — Rows — C2'], {
      step: { ...TECH_LEAD, round: 2, note: neededFrom('tech-lead') }, criteria: ['C1', 'C2', 'C3'],
      plan: [finished, second, third], events: SECOND_TASK_FAILS.events,
    });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(plan, planWith([finished, second]));
  });

  test('is refused when it answers a question about the whole card, as a split then adds a task', async () => {
    const note = {
      from: 'check', to: 'tech-lead', about: { role: 'check', task: 'card', round: 1 }, reason: 'question', questions: ['And C3?'],
    };
    const { result } = await splitCard([TASK, { ...SECOND_TASK, criteria: ['C3'] }], ['3 points — Rows — C3', '3 points — Head — C4'], {
      step: { ...TECH_LEAD, round: 2, note }, criteria: ['C1', 'C2', 'C3', 'C4'], plan: [TASK], events: DOCUMENTED,
    });
    assert.deepEqual(result, {
      kind: 'refused',
      refused: inPlanFile("task 2 is new, but the question is about the whole card: keep the plan's tasks, and put the work in your answer"),
    });
  });
});

test('a card that cannot be split is planned whole at 5 points once the user lets it go on', async () => {
  const t = cardAtWork();
  const answer = {
    reason: 'answered', from: 'user', to: 'tech-lead', about: { role: 'tech-lead', task: 'card', round: 1 },
    questions: ['It is 8 points and cannot be split. May it go on?'], answer: 'Build it as it is.', notes: null,
  };
  const actionsFor = (order) => [
    ...WORK['tech-lead'](order.invocation), ...handOver(order, exampleFor(order).replace('points: 3', 'points: 5')),
  ];
  const { round, result, plan } = await play(t, { ...TECH_LEAD, answers: [answer] }, { events: DESIGNED, actionsFor });
  assert.match(rulesBlock(round.order.invocation), /When they answer that it goes on as it is, plan the whole card and give 5\./);
  assert.equal(result.kind, 'accepted', JSON.stringify(result));
  assert.equal(result.handoff.fields.points, '5');
  const planned = { ...roundBy('tech-lead'), handoff: result.handoff };
  const next = nextStep({ plan, events: [...DESIGNED, planned] });
  assert.deepEqual([next.kind, next.role, next.task], ['run', 'engineer', 1]);
});

describe('a card that is split', { concurrency: 4 }, () => {
  const PLANS_PIECE = 7;
  const planReport = (round, fields) => {
    const report = roundBy('tech-lead');
    return { ...report, handoff: { ...report.handoff, round, fields: { plan: 'plan.md', ...fields } } };
  };
  const FIRST_BUILT = [
    ...DESIGNED, planReport(1, { points: '8', split: PIECES, tasks: '1' }), roundBy('engineer', 1), review(1),
  ];
  const ONE_PIECE = { plan: [FIRST_OF_TWO], events: FIRST_BUILT };
  const NEXT_PIECE = nextStep({ ...ONE_PIECE, plan: planWith(ONE_PIECE.plan) });
  const BOTH_BUILT = {
    plan: [FIRST_OF_TWO, SECOND_TASK],
    events: [
      ...FIRST_BUILT, planReport(2, { points: '3', tasks: '2' }), roundBy('engineer', 2), review(2), roundBy('tech-writer'),
      { kind: 'base-merged' },
    ],
  };
  const reportOf = (order) => exampleFor(order, PLANS_PIECE);
  const planPiece = (t, tasks, { criteria = ['C1', 'C2'], extra = [], docs = '' } = {}) => {
    const file = planPath(t.card.slug);
    const actionsFor = (order) => [...extra, writeFile(file, `${docs}${planOf(...tasks)}`), commitOnly(file), ...handOver(order, reportOf(order))];
    return play(t, NEXT_PIECE, { card: { ...t.card, criteria, designFiles: DESIGN_FOR_BOTH }, ...ONE_PIECE, actionsFor });
  };

  test('gives the plan of the next piece, also for a criterion that the card no longer has', async () => {
    assert.equal(NEXT_PIECE.note.reason, 'plan-piece');
    const { result, plan } = await planPiece(cardAtWork(), BOTH_BUILT.plan, { criteria: ['C1'] });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(plan, planWith(BOTH_BUILT.plan));
  });

  test('has the plan of the next piece refused when it does not cover that piece', async () => {
    const { result } = await planPiece(cardAtWork(), [FIRST_OF_TWO, { ...SECOND_TASK, criteria: ['C1'] }]);
    assert.deepEqual(result, { kind: 'refused', refused: inPlanFile(`nobody covers C2 of the piece Rows: ${NOBODY}`) });
  });

  test('has a bad line for the Tech writer refused once, and not also as a piece that nobody covers', async () => {
    const { result } = await planPiece(cardAtWork(), [FIRST_OF_TWO], { docs: DOCS_FOR_C2.replace('README.md', 'src/a.ts') });
    assert.deepEqual(result, {
      kind: 'refused',
      refused: inPlanFile('C2: src/a.ts is not a doc, which is *.md or under docs/ or examples/: the section is for docs only'),
    });
  });

  test('has the plan of the next piece refused when the design changed with it', async () => {
    const t = cardAtWork();
    const file = designPath(t.card.slug);
    commitFiles(t.worktree.path, { [file]: `${DESIGN}\n`, [planPath(t.card.slug)]: `${planOf(FIRST_OF_TWO)}\n` });
    const extra = [writeFile(file, `${DESIGN}\nMore.`), commitOnly(file)];
    const { result } = await planPiece(t, BOTH_BUILT.plan, { extra });
    assert.deepEqual(result, {
      kind: 'refused',
      refused: `${file}: it changed, but only the Architect changes it: put back the text the branch last had before this round, and commit that`,
    });
  });

  describe('without a piece that the user took out half built', () => {
    const HALF_BUILT_TASK = { ...SECOND_TASK, name: 'Quote the commas' };
    const LAST_TASK = { ...SECOND_TASK, n: 3, name: 'Write the last rows', criteria: ['C3'] };
    const split = planReport(1, { points: '8', split: ['3 points — Export — C1, C2', '3 points — Rows — C3'], tasks: '2' });
    const taken = {
      plan: [FIRST_OF_TWO, HALF_BUILT_TASK],
      events: [
        ...withSplitMade([...DESIGNED, split], ['KAN-2', 'KAN-3']), roundBy('engineer', 1), review(1), roundBy('engineer', 2),
        { kind: 'piece-moved', ticket: 'KAN-2', to: 'left-out', wasBeingPlanned: false },
        { kind: 'piece-dropped', ticket: 'KAN-2', tasks: [2], undone: null },
      ],
    };
    const planAfter = (tasks) => {
      const t = cardAtWork();
      const file = planPath(t.card.slug);
      const actionsFor = (order) => [writeFile(file, planOf(...tasks)), commitOnly(file), ...handOver(order, reportOf(order))];
      const card = { ...t.card, criteria: ['C1', 'C2', 'C3'], designFiles: DESIGN_FOR_BOTH };
      return play(t, nextStep({ ...taken, plan: planWith(taken.plan) }), { card, ...taken, actionsFor });
    };

    test('takes a plan that keeps its tasks, with their criteria', async () => {
      const { result, plan } = await planAfter([...taken.plan, LAST_TASK]);
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
      assert.deepEqual(plan, planWith([...taken.plan, LAST_TASK]));
    });

    test('refuses a plan that changes a task nobody builds', async () => {
      const { result } = await planAfter([FIRST_OF_TWO, { ...HALF_BUILT_TASK, name: 'Another' }, LAST_TASK]);
      assert.deepEqual(result, {
        kind: 'refused', refused: inPlanFile('task 2 was taken out and is not built, but the plan must keep it as it is'),
      });
    });
  });

  test('reads no plan when the piece is too big', async () => {
    const actionsFor = (order) => handOver(order, reportOf(order).replace(/^points: 3\nplan: .*\ntasks: 2$/m, 'points: 8'));
    const { result, plan } = await play(cardAtWork(), NEXT_PIECE, { ...ONE_PIECE, actionsFor });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.equal(plan, undefined);
  });

  test('has its QA held to the criteria of the split, and not to those on the card', async () => {
    const t = cardAtWork();
    const step = nextStep({ ...BOTH_BUILT, plan: planWith(BOTH_BUILT.plan) });
    assert.equal(step.role, 'qa');
    const card = { ...t.card, criteria: ['C1', 'C2', 'C3'] };
    const { result } = await play(t, step, { card, ...BOTH_BUILT, actionsFor: passingSession });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('tells so at the end of the notes, below a decision, an answer and a refusal', () => {
    const t = cardAtWork();
    const answer = {
      reason: 'answered', from: 'user', to: 'tech-lead', about: NEXT_PIECE.note.about, questions: null, answer: 'Go on.', notes: null,
    };
    const first = orderRound(t.card, { ...NEXT_PIECE, decision: DECISION, answers: [answer] }, t.worktree);
    const again = secondTry(first, asRefused('tasks is missing'), t.worktree);
    for (const [{ order }, reasons] of [
      [first, ['card-split', 'decision', 'answered']],
      [again, ['card-split', 'decision', 'answered', 'handoff-refused']],
    ]) {
      assert.deepEqual(order.invocation.retryNotes.map(({ reason }) => reason), reasons);
    }
    assert.deepEqual(first.order.invocation.retryNotes[0], {
      reason: 'card-split', to: 'tech-lead', about: { role: 'tech-lead', task: 'card', round: 2 },
      pieces: [
        { name: 'Export', criteria: ['C1'], ticket: null, isLeftOut: false },
        { name: 'Rows', criteria: ['C2'], ticket: null, isLeftOut: false },
      ],
      criteria: ['C1', 'C2'], droppedTasks: [],
    });
  });

  test('tells the Tech lead, the Tech writer, QA and the Check, and no other role', () => {
    const t = cardAtWork();
    const isTold = (role) => orderRound(t.card, { ...NEXT_PIECE, role, note: null }, t.worktree)
      .order.invocation.retryNotes.some(({ reason }) => reason === 'card-split');
    const told = ['architect', 'tech-lead', 'engineer', 'tech-writer', 'qa', 'check', 'investigator'].filter(isTold);
    assert.deepEqual(told, ['tech-lead', 'tech-writer', 'qa', 'check']);
  });
});

describe('a decision with a changed design', { concurrency: 4 }, () => {
  const step = { ...ARCHITECT, round: 2, note: neededFrom('architect') };
  const FROM_MAIN = 'lib/from-main.ts';
  const decideOn = async (...lines) => {
    const t = cardAtWork();
    const file = designPath(t.card.slug);
    commitFiles(t.worktree.path, { [CODE]: 'the code of task 1\n', [TEST]: 'its test\n' });
    t.pushToMain({ [FROM_MAIN]: 'from main\n' });
    assert.deepEqual(t.worktree.mergeBase(), { conflicts: [] });
    const design = ['## Files', '', ...lines.map((line) => `- ${line} — its job`)].join('\n');
    const actionsFor = (order) => [
      ...loadSkills('architect'), writeFile(file, design), commitOnly(file),
      ...handOver(order, exampleFor(order, WITH_CHANGED_DESIGN)),
    ];
    return play(t, step, { card: { ...t.card, designFiles: [CODE, TEST] }, ...SECOND_TASK_FAILS, actionsFor });
  };
  const KEPT = [`${CODE} — new`, `${TEST} — new`];

  test('that still marks the files task 1 made as new is accepted, with the file it adds', async () => {
    const { result, designFiles } = await decideOn(...KEPT, `${ROWS} — new`);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(designFiles, [CODE, TEST, ROWS]);
  });

  test('that changes a file main brought in since the card began is accepted', async () => {
    const { result, designFiles } = await decideOn(...KEPT, `${FROM_MAIN} — change`);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.deepEqual(designFiles, [CODE, TEST, FROM_MAIN]);
  });

  for (const [what, lines, problem] of [
    ['that marks a file from main as new', [...KEPT, `${FROM_MAIN} — new`],
      `${FROM_MAIN} is marked new, but the repo already has it`],
    ['that marks a file the card added as a change', [`${CODE} — change`, `${TEST} — new`],
      `${CODE} is marked change, but the repo had no such file before this card`],
    ['that drops a file of a finished task', [`${CODE} — new`, `${ROWS} — new`],
      `task 1 is finished, so the design must keep ${TEST}`],
  ]) {
    test(`${what} is refused`, async () => {
      const { result, designFiles } = await decideOn(...lines);
      const file = designPath('kan-12-export-csv');
      assert.deepEqual(result, { kind: 'refused', refused: `${file}: ${problem}` });
      assert.equal(designFiles, undefined);
    });
  }
});

describe('a decision that hides a changed plan or design', { concurrency: 4 }, () => {
  const SLUG = 'kan-12-export-csv';
  const [DESIGN_FILE, PLAN_FILE] = [designPath(SLUG), planPath(SLUG)];
  const PLANNING = { [DESIGN_FILE]: `${DESIGN}\n`, [PLAN_FILE]: `${planText()}\n` };
  const PUT_BACK = 'put back the text the branch last had before this round, and commit that';
  const DECIDERS = {
    architect: { step: ARCHITECT, answerAlone: 2, changedWork: WITH_CHANGED_DESIGN },
    'tech-lead': { step: TECH_LEAD, answerAlone: 3, changedWork: WITH_CHANGED_PLAN },
  };
  const cardWithPlanning = ({ isCleared = false } = {}) => {
    const t = cardAtWork();
    commitFiles(t.worktree.path, PLANNING);
    if (isCleared) t.worktree.clearScratch();
    return t;
  };
  const roundOf = (t, role) =>
    orderRound(t.card, { ...DECIDERS[role].step, round: 2, note: neededFrom(role) }, t.worktree);
  const reports = (role, example, work) => (order) =>
    [...loadSkills(role), ...work, ...handOver(order, exampleFor(order, DECIDERS[role][example]))];
  const answers = (role, ...work) => reports(role, 'answerAlone', work);
  const givesTheKey = (role, ...work) => reports(role, 'changedWork', work);
  const editOnDisk = (file) => writeFile(file, `${PLANNING[file]}\nMore.`);
  const edit = (file) => [editOnDisk(file), commitOnly(file)];
  const putBack = (file) => [writeFile(file, PLANNING[file].trimEnd()), commitOnly(file)];
  const tryAgain = (t, { round, result }, actionsFor) =>
    playRound(t, secondTry(round, asRefused(whyTryAgain(result)), t.worktree), { actionsFor });
  const refusal = (file, problem) => ({ kind: 'refused', refused: `${file}: ${problem}` });

  for (const isCleared of [false, true]) {
    const when = isCleared ? 'after .scratch/ was cleared' : 'before .scratch/ was cleared';

    for (const [role, file, problem] of [
      ['architect', DESIGN_FILE, `the report has no design key: commit it with git add -f and give the key, or ${PUT_BACK}`],
      ['architect', PLAN_FILE, `only the Tech lead changes it: ${PUT_BACK}`],
      ['tech-lead', PLAN_FILE, `the report has no plan key: commit it with git add -f and give the key, or ${PUT_BACK}`],
      ['tech-lead', DESIGN_FILE, `only the Architect changes it: ${PUT_BACK}`],
    ]) {
      for (const [how, work] of [['commits', edit(file)], ['leaves on disk', [editOnDisk(file)]]]) {
        test(`is refused when the ${role} ${how} a change to ${file} ${when}, until it is put back`, async () => {
          const t = cardWithPlanning({ isCleared });
          const first = await playRound(t, roundOf(t, role), { actionsFor: answers(role, ...work) });
          assert.deepEqual(first.result, refusal(file, `it changed, but ${problem}`));
          const { result } = await tryAgain(t, first, answers(role, ...putBack(file)));
          assert.equal(result.kind, 'accepted', JSON.stringify(result));
        });
      }
    }

    for (const [role, file, work] of [['architect', DESIGN_FILE, 'designFiles'], ['tech-lead', PLAN_FILE, 'plan']]) {
      test(`with its key is refused when the ${role} did not commit ${file} ${when}, until it does`, async () => {
        const t = cardWithPlanning({ isCleared });
        const first = await playRound(t, roundOf(t, role), { actionsFor: givesTheKey(role, editOnDisk(file)) });
        assert.deepEqual(first.result, refusal(file, 'its text on disk is not committed: commit it with git add -f'));
        assert.equal(first[work], undefined);
        const second = await tryAgain(t, first, givesTheKey(role, commitOnly(file)));
        assert.equal(second.result.kind, 'accepted', JSON.stringify(second.result));
        const read = work === 'plan' ? second.plan.tasks : second.designFiles;
        assert.equal(read.length, work === 'plan' ? 1 : 2);
      });
    }

    for (const [what, command] of [['gone', `rm ${PLAN_FILE}`], ['a link', `ln -sf /etc/hosts ${PLAN_FILE}`]]) {
      const missing = 'it is gone from disk, or is not a plain file there';

      test(`is refused when the plan is ${what} ${when}`, async () => {
        const t = cardWithPlanning({ isCleared });
        const { result } = await playRound(t, roundOf(t, 'architect'), { actionsFor: answers('architect', bash(command)) });
        assert.deepEqual(result, refusal(PLAN_FILE, `${missing}: ${PUT_BACK}`));
      });

      test(`with its key is refused when the plan is ${what} ${when}`, async () => {
        const t = cardWithPlanning({ isCleared });
        const { result } = await playRound(t, roundOf(t, 'tech-lead'), { actionsFor: givesTheKey('tech-lead', bash(command)) });
        assert.deepEqual(result, refusal(PLAN_FILE, `${missing}: write it there and commit it with git add -f`));
      });
    }
  }

  test('is not suspected when the file is committed again as it was before the Check', async () => {
    const t = cardWithPlanning();
    t.worktree.clearScratch();
    const work = [commitOnly(PLAN_FILE)];
    const { result } = await playRound(t, roundOf(t, 'tech-lead'), { actionsFor: answers('tech-lead', ...work) });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('is refused for the design even when the changed plan has its key', async () => {
    const t = cardWithPlanning();
    const actionsFor = (order) => [
      ...edit(PLAN_FILE), ...edit(DESIGN_FILE), ...handOver(order, exampleFor(order, WITH_CHANGED_PLAN)),
    ];
    const { result, plan } = await playRound(t, roundOf(t, 'tech-lead'), { actionsFor });
    assert.match(result.refused ?? '', /design\.md: it changed, but only the Architect changes it/);
    assert.equal(plan, undefined);
  });
});

describe('a round about comments that changes the plan or the design', { concurrency: 4 }, () => {
  const SLUG = 'kan-12-export-csv';
  const PLANNING = { [designPath(SLUG)]: `${DESIGN}\n`, [planPath(SLUG)]: `${planText()}\n` };
  const PUT_BACK = 'put back the text the branch last had before this round, and commit that';
  const comments = [
    { n: 1, author: 'ana', text: 'The button should say "Download"', place: null, decided: null },
    { n: 2, author: 'ana', text: 'Why not JSON?', place: null, decided: null },
    { n: 3, author: 'ana', text: 'Move the button', place: null, decided: null },
  ];
  const about = { role: null, task: 'card', round: 2 };
  const TECH_LEAD_ON_COMMENTS = {
    step: { ...TECH_LEAD, round: 2, note: { from: 'user', to: 'tech-lead', about, reason: 'changes-requested', comments } },
    work: [],
    example: ROLE_SPECS['tech-lead'].examples.findIndex(({ facts }) => facts.note?.reason === 'changes-requested'),
  };

  const [first] = comments;
  const ENGINEER_ON_COMMENTS = {
    step: {
      ...ENGINEER, task: 'card', round: 2,
      note: { from: 'tech-lead', to: 'engineer', about, reason: 'changes-requested', comments: [{ ...first, decided: 'it says "Download"' }] },
    },
    work: testFirst(CODE, TEST),
    example: ROLE_SPECS.engineer.examples.findIndex(({ facts }) => facts.note?.reason === 'changes-requested'),
  };

  const cardWithPlanning = () => {
    const t = cardAtWork();
    commitFiles(t.worktree.path, PLANNING);
    t.worktree.clearScratch();
    return t;
  };
  const reports = ({ step, work, example }, ...planningWork) => (order) => [
    ...loadSkills(step.role), ...work, ...planningWork,
    ...handOver(order, exampleFor(order, example).replace(/^about: .*$/m, 'about: the whole card, round 2')),
  ];

  for (const file of Object.keys(PLANNING)) {
    for (const by of [TECH_LEAD_ON_COMMENTS, ENGINEER_ON_COMMENTS]) {
      test(`is refused when the ${by.step.role} changes ${file}, until it is put back`, async () => {
        const t = cardWithPlanning();
        const known = { plan: [TASK], events: READY_TO_BUILD };
        const edit = [writeFile(file, `${PLANNING[file]}\nMore.`), commitOnly(file)];
        const first = await play(t, by.step, { ...known, actionsFor: reports(by, ...edit) });
        assert.deepEqual(first.result, {
          kind: 'refused', refused: `${file}: it changed, but this round leaves it as it is: ${PUT_BACK}`,
        });
        const putBack = [writeFile(file, PLANNING[file].trimEnd()), commitOnly(file)];
        const again = secondTry(first.round, asRefused(whyTryAgain(first.result)), t.worktree);
        const { result } = await playRound(t, again, { ...known, actionsFor: reports(by, ...putBack) });
        assert.equal(result.kind, 'accepted', JSON.stringify(result));
      });
    }
  }
});

for (const [what, plan] of [['no plan', null], ['a plan without the task', [{ ...TASK, n: 2 }]]]) {
  test(`an Engineer's round with ${what} is temper's mistake, not the Engineer's`, async () => {
    const t = cardAtWork();
    assert.deepEqual((await play(t, ENGINEER, { plan })).result, {
      kind: 'broken-tool', reason: 'the Engineer built task 1, which is not in the plan',
    });
  });
}

test('a session that crashed has died, even when it left the git config unsafe', async () => {
  const t = cardAtWork();
  const actionsFor = () => [{ sh: 'git config filter.x.clean /bin/x' }, { stderr: 'it broke' }, { exit: 3 }];
  assert.deepEqual((await play(t, ARCHITECT, { actionsFor })).result, { kind: 'died', isCrash: true });
});

test('a session at its usage limit is unavailable, not dead', async () => {
  const t = cardAtWork();
  const rejected = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1_798_513_200 } };
  const actionsFor = () => [
    { raw: JSON.stringify(rejected) }, { apiError: 'rate_limit', resultEvent: { is_error: true } }, { exit: 1 },
  ];
  assert.deepEqual((await play(t, ARCHITECT, { actionsFor })).result, {
    kind: 'unavailable', why: { kind: 'limit', resetsAt: 1_798_513_200_000 },
  });
});

describe('a report with no design or plan to read', { concurrency: 4 }, () => {
  for (const [who, step] of [['Architect', ARCHITECT], ['Tech lead', TECH_LEAD]]) {
    for (const [kind, linesFor] of [
      ['question', (role) => [...startLines(role, { to: 'user' }), 'question: Which columns?', 'done']],
      ['stuck', (role) => [...startLines(role), 'command: false', 'stuck: it exits 1', 'done']],
    ]) {
      test(`a ${kind} report from the ${who} is accepted as it is`, async () => {
        const t = cardAtWork();
        const text = linesFor(step.role).join('\n');
        const { result } = await play(t, step, { actionsFor: (order) => [bash('false'), ...handOver(order, text)] });
        assert.equal(result.kind, 'accepted', JSON.stringify(result));
        assert.equal(result.handoff.kind, kind);
      });
    }
  }

  test('a role that writes nothing has no handoff', async () => {
    const t = cardAtWork();
    assert.deepEqual((await play(t, ARCHITECT, { actionsFor: () => [] })).result, { kind: 'no-handoff' });
  });
});

test('a role that made the git config unsafe gives a broken tool, with secrets redacted', async () => {
  const t = cardAtWork();
  t.secrets.push('hunter2');
  const actionsFor = () => [{ sh: 'git config filter.hunter2.clean /bin/hunter2' }];
  const { result } = await play(t, ARCHITECT, { actionsFor });
  assert.equal(result.kind, 'broken-tool', JSON.stringify(result));
  assert.match(result.reason, /filter\.\*\*\*\.clean/);
  assert.doesNotMatch(result.reason, /hunter2/);
});

describe('an Engineer who merges main on a fix round', { concurrency: 5 }, () => {
  const README = 'README.md';
  const readmeWith = (changes) => ['title', 'one', 'two', 'three', 'end'].map((line) => changes[line] ?? line).join('\n');
  const CI_FAILED = { reason: 'ci-failed', checks: ['CI / test'], log: 'one test failed' };
  const MAIN_CHANGES_CODE = { [CODE]: 'export const theirs = 1;\n', 'lib/from-main.ts': 'export {};\n' };
  const BOTH_IN_CODE = { [CODE]: 'export const mine = 1;\nexport const theirs = 1;' };

  async function mergeMain({ fromMain, why, solved }) {
    const t = cardAtWork({ files: { [README]: readmeWith({}) } });
    commitFiles(t.worktree.path, {
      [CODE]: 'export const mine = 1;\n', [TEST]: "import '../lib/export/csv.ts';\n", [README]: readmeWith({ title: 'the docs' }),
    });
    t.pushToMain(fromMain);
    const note = { from: 'watcher', to: 'engineer', about: { role: null, task: 1, round: 2 }, ...why };
    const { result } = await play(t, { ...ENGINEER, round: 2, note }, {
      card: { ...t.card, designFiles: [CODE, TEST] },
      plan: [TASK],
      actionsFor: (order) => [
        ...loadSkills('engineer'),
        { sh: 'git merge -q --no-edit origin/main || true' },
        ...Object.entries(solved).map(([file, text]) => writeFile(file, text)),
        commitOnly(...Object.keys(solved)),
        bash(`node --test ${TEST}`),
        ...handOver(order, exampleFor(order, 3)),
      ],
    });
    return result;
  }

  for (const [what, round] of [
    ['the files of main', { fromMain: MAIN_CHANGES_CODE, why: { reason: 'conflict', files: [CODE] }, solved: BOTH_IN_CODE }],
    ['a conflict in the docs', {
      fromMain: { [README]: readmeWith({ title: 'from main' }) }, why: { reason: 'conflict', files: [README] },
      solved: { [README]: readmeWith({ title: 'the docs, from main' }) },
    }],
    ['docs that merged cleanly beside a conflict in the code', {
      fromMain: { ...MAIN_CHANGES_CODE, [README]: readmeWith({ end: 'from main' }) },
      why: { reason: 'conflict', files: [CODE] }, solved: BOTH_IN_CODE,
    }],
    ['docs that merged cleanly on a fix of red CI', {
      fromMain: { [README]: readmeWith({ end: 'from main' }) }, why: CI_FAILED, solved: { [CODE]: 'export const mine = 2;' },
    }],
  ]) {
    test(`is not refused for ${what}`, async () => {
      const result = await mergeMain(round);
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
    });
  }

  async function changeBehaviourToo(orderOfWork) {
    const t = cardAtWork();
    const testOf = (version) => `import { version } from '../${CODE}';\nif (version !== ${version}) throw new Error('not yet');`;
    commitFiles(t.worktree.path, { [CODE]: 'export const version = 1;\n', [TEST]: testOf(1) });
    const theirs = 'export const theirs = 1;';
    t.pushToMain({ [CODE]: `${theirs}\n` });
    const failsFirst = [writeFile(TEST, testOf(2)), bash(`node --test ${TEST}`), commitOnly(TEST)];
    const solves = [{ sh: '! git merge -q origin/main' }, writeFile(CODE, `export const version = 1;\n${theirs}`), commitOnly(CODE)];
    const note = { from: 'watcher', to: 'engineer', about: { role: null, task: 1, round: 2 }, reason: 'conflict', files: [CODE] };
    const { result } = await play(t, { ...ENGINEER, round: 2, note }, {
      plan: [TASK],
      actionsFor: (order) => [
        ...loadSkills('engineer'), ...orderOfWork({ failsFirst, solves }),
        writeFile(CODE, `export const version = 2;\n${theirs}`), commitOnly(CODE), bash(`node --test ${TEST}`),
        ...handOver(order, exampleFor(order, 2).replace('- R2 —', '- the whole round —')),
      ],
    });
    return result;
  }

  test('may change behaviour too, with a test that failed before the merge', async () => {
    const result = await changeBehaviourToo(({ failsFirst, solves }) => [...failsFirst, ...solves]);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('is refused for a test that failed only after the solved conflict', async () => {
    const { kind, refused } = await changeBehaviourToo(({ failsFirst, solves }) => [...solves, ...failsFirst]);
    assert.equal(kind, 'refused');
    assert.ok(refused.includes(CODE), refused);
  });

  test('is refused for a file outside the design that main did not change', async () => {
    const result = await mergeMain({
      fromMain: MAIN_CHANGES_CODE, why: { reason: 'conflict', files: [CODE] },
      solved: { ...BOTH_IN_CODE, [README]: readmeWith({ title: 'the docs of the Engineer' }) },
    });
    assert.deepEqual(result, { kind: 'refused', refused: `engineer handoff: ${README} is outside the design: put it back, and give outside-design alone` });
  });
});

describe('an Engineer whose card has main in it already', { concurrency: 3 }, () => {
  const README = 'README.md';
  const conflictWith = (files) => ({ reason: 'conflict', files });
  const REVIEW_BLOCKS = {
    reason: 'review-blocking', task: 1, round: 2,
    findings: [{ id: 'R1', severity: 'blocking', location: `${README}:1`, text: 'the docs of this card are gone' }],
  };

  function cardWithDocs() {
    const t = cardAtWork();
    commitFiles(t.worktree.path, { [CODE]: 'export const mine = 1;\n', [TEST]: "import '../lib/export/csv.ts';\n", [README]: 'the card\n' });
    return t;
  }

  async function fixRound(t, { round, why, actions, changesTo, subject = 'the whole round' }) {
    const note = { from: 'watcher', to: 'engineer', about: { role: null, task: 1, round }, ...why };
    const { result } = await play(t, { ...ENGINEER, round, note }, {
      card: { ...t.card, designFiles: [CODE, TEST] },
      plan: [TASK],
      actionsFor: (order) => [
        ...loadSkills('engineer'), ...actions, writeFile(README, changesTo), commitOnly(README), bash(`node --test ${TEST}`),
        ...handOver(order, exampleFor(order, 3).replace('- the whole round', `- ${subject}`).replace('round 2', `round ${round}`)),
      ],
    });
    return result;
  }
  const solveConflict = (t, round, changesTo) => fixRound(t, {
    round, why: conflictWith([README]), actions: [{ sh: '! git merge -q origin/main' }], changesTo,
  });
  const correctDocs = (t, round) =>
    fixRound(t, { round, why: REVIEW_BLOCKS, actions: [], changesTo: 'the card and main', subject: 'R1' });

  const SENT_BACK = {
    kind: 'refused',
    refused: `engineer handoff: ${README} is outside the design: put it back, and give outside-design alone`,
  };

  test('sends up docs that it merged wrong, when the Reviewer blocks on that', async () => {
    const t = cardWithDocs();
    t.pushToMain({ [README]: 'main\n' });
    const solved = await solveConflict(t, 2, 'main');
    assert.equal(solved.kind, 'accepted', JSON.stringify(solved));
    assert.deepEqual(await correctDocs(t, 3), SENT_BACK);
  });

  test('still sends them up after temper merged main once more', async () => {
    const t = cardWithDocs();
    t.pushToMain({ [README]: 'main\n' });
    const solved = await solveConflict(t, 2, 'half of both');
    assert.equal(solved.kind, 'accepted', JSON.stringify(solved));
    t.pushToMain({ 'lib/from-main.ts': 'export {};\n' });
    assert.deepEqual(t.worktree.mergeBase(), { conflicts: [] });
    assert.deepEqual(await correctDocs(t, 3), SENT_BACK);
  });

  test('may not change docs that only the card changed', async () => {
    const t = cardWithDocs();
    t.pushToMain({ 'lib/from-main.ts': 'export {};\n' });
    assert.deepEqual(t.worktree.mergeBase(), { conflicts: [] });
    assert.deepEqual(await correctDocs(t, 2), SENT_BACK);
  });
});

describe('a second try', { concurrency: 4 }, () => {
  const strayCommit = [writeFile(CODE, 'a sketch'), commitOnly(CODE)];
  const strayRefusal = (role, name) =>
    `${role} handoff: the ${name} commits nothing outside .scratch/: undo your changes to ${CODE} with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already`;
  const thenHandOver = (work) => (order) => [...work, ...exampleSession(order)];

  async function playTwice(t, step, { firstActionsFor, ...options }) {
    const first = await playRound(t, orderRound(t.card, step, t.worktree), { ...options, actionsFor: firstActionsFor });
    assert.ok(isUnaccepted(first.result), JSON.stringify(first.result));
    const why = whyTryAgain(first.result);
    return { first, why, second: await playRound(t, secondTry(first.round, asRefused(why), t.worktree), options) };
  }

  test('starts where the first one started, although the first one committed since', () => {
    const t = cardAtWork();
    const first = orderRound(t.card, ARCHITECT, t.worktree);
    git(t.worktree.path, 'commit', '-q', '--allow-empty', '-m', 'the first try commits');
    const second = secondTry(first, asRefused('files is missing'), t.worktree);
    assert.notEqual(t.worktree.head(), first.startCommit);
    assert.equal(second.startCommit, first.startCommit);
    assert.equal(second.baseAtStart, first.baseAtStart);
    assert.equal(second.step, ARCHITECT);
    assert.deepEqual(second.failedTries, [
      { sessionId: first.order.invocation.sessionId, how: 'refused', why: 'files is missing', answersBefore: 0 },
    ]);
    assert.deepEqual(first.failedTries, []);
  });

  test('has a session and a committed note of its own, with the reason above the job', () => {
    const t = cardAtWork();
    const first = orderRound(t.card, ENGINEER_FIXES, t.worktree);
    const { order } = secondTry(first, asRefused('docs is missing'), t.worktree);
    const { sessionId, notePath, retryNotes, ...invocation } = order.invocation;
    const { sessionId: firstId, notePath: firstPath, retryNotes: none, ...firstInvocation } = first.order.invocation;
    assert.notEqual(sessionId, firstId);
    assert.notEqual(notePath, firstPath);
    assert.deepEqual(invocation, firstInvocation);
    assert.deepEqual(none, []);
    assert.deepEqual(retryNotes, [{
      reason: 'handoff-refused', to: 'engineer', about: { role: 'engineer', task: 1, round: 2 }, why: 'docs is missing',
    }]);
    assert.equal(t.worktree.read(notePath), noteFileText(ENGINEER_FIXES.note, retryNotes));
    assert.equal(t.worktree.read(firstPath), noteText(ENGINEER_FIXES.note));
    assert.deepEqual({ ...order, invocation: null }, { ...first.order, invocation: null });
  });

  test('has a note even when the job has none', () => {
    const t = cardAtWork();
    const { invocation } = secondTry(orderRound(t.card, ARCHITECT, t.worktree), asRefused('files is missing'), t.worktree).order;
    assert.match(t.worktree.read(invocation.notePath), /^Handoff refused:\n[^]*\nwhy: files is missing$/);
  });

  for (const [how, reason, title] of [
    ['crashed', 'session-crashed', 'Crashed:'], ['stuck', 'session-stuck', 'Stuck:'],
    ['not-started', 'session-not-started', 'Not started:'],
  ]) {
    test(`after one that ${how} has a note that says so`, () => {
      const t = cardAtWork();
      const first = orderRound(t.card, ARCHITECT, t.worktree);
      const { retryNotes, notePath } = secondTry(first, { how, why: 'it broke' }, t.worktree).order.invocation;
      assert.deepEqual(retryNotes.map((note) => note.reason), [reason]);
      assert.ok(t.worktree.read(notePath).startsWith(`${title}\n`));
    });
  }

  test('says how the try before it failed, and a round that goes on after a stop does not', () => {
    const t = cardAtWork();
    const first = orderRound(t.card, ARCHITECT, t.worktree);
    assert.equal(whyTriedAgain(first), undefined);
    for (const [how, words] of [
      ['refused', 'its last report was refused'], ['crashed', 'its last session crashed'],
      ['stuck', 'its last session was stuck'], ['not-started', 'its last session could not be started'],
    ]) {
      const second = secondTry(first, { how, why: 'no' }, t.worktree);
      assert.equal(whyTriedAgain(second), words);
      const goingOn = orderRound(t.card, { ...ARCHITECT, soFar: soFarOf(second) }, t.worktree);
      assert.equal(goingOn.failedTries.length, 1);
      assert.equal(whyTriedAgain(goingOn), undefined);
    }
  });

  test('commits the reason with a secret in it redacted', async () => {
    const t = cardAtWork();
    t.secrets.push('hunter2');
    const design = '## Files\n\n- lib/hunter2.ts — change — turns rows into CSV';
    const { second } = await playTwice(t, ARCHITECT, {
      firstActionsFor: (order) => [
        ...loadSkills('architect'), writeFile(designPath(t.card.slug), design), commitOnly(designPath(t.card.slug)),
        ...handOver(order, exampleFor(order)),
      ],
    });
    assert.equal(second.result.kind, 'accepted', JSON.stringify(second.result));
    const note = t.worktree.read(second.round.order.invocation.notePath);
    assert.match(note, /lib\/\*\*\*\.ts is marked change/);
    assert.doesNotMatch(note, /hunter2/);
  });

  test('starts with the files the first one left, committed or not', async () => {
    const t = cardAtWork();
    const { first, why, second } = await playTwice(t, ARCHITECT, {
      firstActionsFor: () => [writeFile('half-done.txt', 'left behind')],
    });
    assert.equal(first.result.kind, 'no-handoff');
    assert.equal(why, 'it ended without writing a report');
    assert.equal(existsSync(join(t.worktree.path, 'half-done.txt')), true);
    assert.equal(second.result.kind, 'accepted', JSON.stringify(second.result));
  });

  test('may prove its work with commands that only the first one ran', async () => {
    const t = cardAtWork();
    const { second } = await playTwice(t, ENGINEER, {
      plan: [TASK],
      firstActionsFor: (order) => [
        ...loadSkills('engineer'), ...testFirst(CODE, TEST), ...handOver(order, 'half a report'),
      ],
      actionsFor: (order) => [...loadSkills('engineer'), ...handOver(order, exampleFor(order))],
    });
    assert.equal(second.result.kind, 'accepted', JSON.stringify(second.result));
  });

  test('does not count what main brought in during the first one as its own', async () => {
    const t = cardAtWork();
    t.pushToMain({ 'lib/from-main.ts': 'export {};\n' });
    const { second } = await playTwice(t, ENGINEER, {
      card: { ...t.card, designFiles: [CODE, TEST] },
      plan: [TASK],
      firstActionsFor: (order) => [
        ...loadSkills('engineer'), MERGE_MAIN, ...testFirst(CODE, TEST), ...handOver(order, 'half a report'),
      ],
      actionsFor: (order) => handOver(order, exampleFor(order)),
    });
    assert.equal(second.result.kind, 'accepted', JSON.stringify(second.result));
  });

  test('that leaves the code a Tech lead committed is refused again, naming the file', async () => {
    const { first, second } = await playTwice(cardAtWork(), TECH_LEAD, {
      firstActionsFor: thenHandOver(strayCommit),
      actionsFor: (order) => handOver(order, exampleFor(order)),
    });
    const refused = { kind: 'refused', refused: strayRefusal('tech-lead', 'Tech lead') };
    assert.deepEqual([first.result, second.result], [refused, refused]);
  });

  test('that undoes the code a Tech lead committed is accepted', async () => {
    const undo = bash(`git rm -q ${CODE} && ${COMMIT}`);
    const { second } = await playTwice(cardAtWork(), TECH_LEAD, {
      firstActionsFor: thenHandOver(strayCommit),
      actionsFor: (order) => [undo, ...handOver(order, exampleFor(order))],
    });
    assert.equal(second.result.kind, 'accepted', JSON.stringify(second.result));
  });

  for (const [kind, linesFor] of [
    ['asks a question', (role) => [...startLines(role, { to: 'user' }), 'question: Which columns?', 'done']],
    ['is stuck', (role) => [...startLines(role), 'command: false', 'stuck: it exits 1', 'done']],
  ]) {
    test(`is what an Architect that ${kind} after committing code needs`, async () => {
      const t = cardAtWork();
      const actionsFor = (order) => [
        bash('false'), ...strayCommit, ...handOver(order, linesFor('architect').join('\n')),
      ];
      const { result } = await play(t, ARCHITECT, { actionsFor });
      assert.deepEqual(result, { kind: 'refused', refused: strayRefusal('architect', 'Architect') });
      assert.equal(whyTryAgain(result), result.refused);
    });
  }

  test('is not needed by an Engineer that is stuck with committed code', async () => {
    const text = [...startLines('engineer', { about: 'task 1, round 1' }), 'command: false', 'stuck: it exits 1', 'done'];
    const actionsFor = (order) => [bash('false'), ...strayCommit, ...handOver(order, text.join('\n'))];
    const { result } = await play(cardAtWork(), ENGINEER, { plan: [TASK], actionsFor });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.equal(result.handoff.kind, 'stuck');
    assert.equal(isUnaccepted(result), false);
  });
});

describe('a round that asks, and goes on', { concurrency: 4 }, () => {
  const SLUG = 'kan-12-export-csv';
  const [DESIGN_FILE, PLAN_FILE] = [designPath(SLUG), planPath(SLUG)];
  const QUESTION = 'Which file quotes a field?';
  const WIDER_DESIGN = `${DESIGN}\n- ${ROWS} — new — quotes the fields`;

  const asksOf = (to, ...work) => (order) => {
    const { role, note } = order.invocation;
    const about = aboutText(expectedAbout(order.invocation, note));
    return [...work, ...handOver(order, [...startLines(role, { to, about }), `question: ${QUESTION}`, 'done'].join('\n'))];
  };
  const reportOf = ({ invocation: { note } }, ...fields) =>
    [...startLines(note.to, { to: note.from, about: aboutText(note.about) }), ...fields, 'done'].join('\n');
  const answersWith = (fields, ...work) => (order) => [
    ...loadSkills(order.invocation.role), ...work, ...handOver(order, reportOf(order, ...fields)),
  ];
  const answersAlone = (...work) => answersWith(['answer: In lib/rows.ts.'], ...work);
  const edit = (file, text) => [writeFile(file, text), commitOnly(file)];
  const RESEARCH_FILE = `.scratch/${SLUG}/research/sources/readme.md`;
  const researched = (...work) => [
    { sh: `mkdir -p .scratch/${SLUG}/research/sources && cp README.md ${RESEARCH_FILE}` }, commitOnly(RESEARCH_FILE), ...work,
  ];
  const RESEARCH_KEYS = [
    'topic: Quotes', `research: .scratch/${SLUG}/research/quotes.md`,
    'sources:', `- README.md:1 — ${RESEARCH_FILE}:1 — "# a repo"`, 'options:', '- one', '- two', 'recommendation: one',
  ];

  const cardWithPlanning = () => {
    const t = cardAtWork();
    commitFiles(t.worktree.path, { [DESIGN_FILE]: `${DESIGN}\n`, [PLAN_FILE]: `${planText()}\n` });
    return t;
  };
  const asked = ({ round, result }) => {
    assert.equal(result.handoff?.kind, 'question', JSON.stringify(result));
    return { kind: 'asked', handoff: result.handoff, soFar: soFarOf(round) };
  };
  const answered = (t, { round, result }) => {
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    return { kind: 'answered', handoff: result.handoff, startCommit: round.startCommit, endCommit: t.worktree.head() };
  };
  const reallyBuilt = (t) => {
    const startCommit = t.worktree.head();
    const endCommit = commitFiles(t.worktree.path, { [CODE]: 'export {};\n' });
    return [...READY_TO_BUILD, { ...roundBy('engineer', 1), startCommit, endCommit }];
  };
  // The next step comes from the card's events, as in a build.
  const playNext = (t, { plan = [TASK], events }, actionsFor, card = t.card) =>
    play(t, nextStep({ plan: plan && planWith(plan), events }), { card, plan, events, actionsFor });

  async function askAndAnswer(t, events, { asker, expert, ...options }) {
    const first = await playNext(t, { events, ...options }, asker);
    const question = asked(first);
    const saved = saveUnfinishedWork(first.round, t.card.slug, t.worktree);
    const reply = await playNext(t, { events: [...events, question], ...options }, expert);
    return { first, saved, reply, events: [...events, question, answered(t, reply)] };
  }

  const [WRITE_TEST, RUN_TEST, WRITE_CODE, ...PASS_AND_COMMIT] = testFirst(CODE, TEST);

  test('is checked from its first commit, with the test that failed before the question', async () => {
    const t = cardWithPlanning();
    const { first, saved, events } = await askAndAnswer(t, READY_TO_BUILD, {
      asker: asksOf('architect', ...loadSkills('engineer'), WRITE_TEST, RUN_TEST),
      expert: answersWith([`design: ${DESIGN_FILE}`, 'files: 3', 'answer: In lib/rows.ts.'], ...edit(DESIGN_FILE, WIDER_DESIGN)),
    });
    assert.equal(git(t.worktree.path, 'show', '--format=', '--name-only', saved), TEST);
    const { round, result } = await playNext(t, { events }, (order) => [
      WRITE_CODE, ...PASS_AND_COMMIT, ...handOver(order, exampleFor(order)),
    ], { ...t.card, designFiles: [CODE, TEST, ROWS] });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
    assert.equal(round.startCommit, first.round.startCommit);
    assert.equal(round.baseAtStart, first.round.baseAtStart);
    assert.deepEqual(round.earlierSessions, [first.round.order.invocation.sessionId]);
    assert.equal(workerOf(round), 'the Engineer (task 1)');
    assert.match(t.worktree.read(round.order.invocation.notePath), /^Answered:\nfrom: architect\n[^]*\nanswer: In lib\/rows\.ts\.$/);
  });

  test('has as its own files those that temper saved, and not those of main', async () => {
    const t = cardWithPlanning();
    t.pushToMain({ 'lib/from-main.ts': 'export {};\n' });
    const { events } = await askAndAnswer(t, READY_TO_BUILD, {
      asker: asksOf('architect', ...loadSkills('engineer'), MERGE_MAIN, WRITE_TEST, RUN_TEST, writeFile('lib/sketch.ts', 'a sketch')),
      expert: answersAlone(),
    });
    const { result } = await playNext(t, { events }, (order) => [
      WRITE_CODE, ...PASS_AND_COMMIT, ...handOver(order, exampleFor(order)),
    ], { ...t.card, designFiles: [CODE, TEST] });
    assert.deepEqual(result, {
      kind: 'refused', refused: 'engineer handoff: lib/sketch.ts is outside the design: ask the Architect',
    });
  });

  test("is not refused for a clear-out or an expert's files, when its role may commit nothing", async () => {
    const t = cardWithPlanning();
    const { events } = await askAndAnswer(t, reallyBuilt(t), {
      asker: asksOf('architect', ...loadSkills('reviewer')),
      expert: answersWith([`design: ${DESIGN_FILE}`, 'files: 3', 'answer: In lib/rows.ts.'], ...edit(DESIGN_FILE, WIDER_DESIGN)),
    });
    t.worktree.clearScratch();
    const { result } = await playNext(t, { events }, (order) => handOver(order, passing(exampleFor(order))));
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('has one try left when its report was refused before the question', async () => {
    const t = cardWithPlanning();
    const refused = await play(t, ENGINEER, {
      plan: [TASK], actionsFor: (order) => [...loadSkills('engineer'), ...handOver(order, 'half a report')],
    });
    const again = secondTry(refused.round, asRefused(whyTryAgain(refused.result)), t.worktree);
    const second = await playRound(t, again, { plan: [TASK], actionsFor: asksOf('architect') });
    const reply = await playNext(t, { events: [...READY_TO_BUILD, asked(second)] }, answersAlone());
    const step = nextStep({ plan: planWith([TASK]), events: [...READY_TO_BUILD, asked(second), answered(t, reply)] });
    const round = orderRound(t.card, step, t.worktree);
    assert.deepEqual(round.failedTries, again.failedTries);
    assert.equal(round.failedTries.length, 1);
    assert.deepEqual(round.earlierSessions, [refused, second].map((played) => played.round.order.invocation.sessionId));
    assert.equal(workerOf(round), 'the Engineer (task 1, try 2 of 2)');
    assert.deepEqual(round.order.invocation.retryNotes.map(({ reason }) => reason), ['handoff-refused', 'answered']);
  });

  test('has what happened in its note in the order it happened', () => {
    const t = cardWithPlanning();
    const said = (answer) => ({
      reason: 'answered', from: 'architect', to: 'engineer', about: { role: 'engineer', task: 1, round: 3 },
      questions: [QUESTION], answer, notes: null,
    });
    const soFar = {
      startCommit: t.worktree.head(), sessions: ['s1', 's2', 's3'], model: 'Sonnet', reason: 'ordinary',
      failedTries: [{ sessionId: 's2', how: 'refused', why: 'between', answersBefore: 1 }],
    };
    const step = { ...ENGINEER, round: 3, decision: DECISION, answers: [said('first'), said('second')], soFar };
    const wordsOf = ({ order }) => order.invocation.retryNotes.map(({ answer, why }) => answer ?? why);
    const round = orderRound(t.card, step, t.worktree);
    assert.deepEqual(wordsOf(round), ['Quote every field.', 'first', 'between', 'second']);
    const refusedAgain = secondTry(round, asRefused('after'), t.worktree);
    assert.deepEqual(wordsOf(refusedAgain), ['Quote every field.', 'first', 'between', 'second', 'after']);
    assert.deepEqual(refusedAgain.earlierSessions, ['s1', 's2', 's3', round.order.invocation.sessionId]);
  });

  describe('with files that are not committed', { concurrency: 3 }, () => {
    const leaves = async (who, files) => {
      const t = cardAtWork();
      const events = { engineer: () => READY_TO_BUILD, reviewer: reallyBuilt, 'tech-writer': () => [...BUILT, roundBy('reviewer', 1)] };
      const step = nextStep({ ...PLANNED, events: events[who](t) });
      assert.equal(step.role, who);
      const { round, result } = await play(t, step, {
        plan: [TASK], actionsFor: asksOf('architect', ...files.map((file) => writeFile(file, 'unfinished'))),
      });
      assert.equal(result.handoff?.kind, 'question', JSON.stringify(result));
      return { t, before: t.worktree.head(), saved: saveUnfinishedWork(round, t.card.slug, t.worktree) };
    };

    for (const [who, role, files, worker] of [
      ['an Engineer', 'engineer', [CODE, 'left.txt'], 'the Engineer (task 1)'],
      ['a Tech writer', 'tech-writer', ['README.md', 'docs/export.md'], 'the Tech writer'],
    ]) {
      test(`${who} gets them saved in one commit`, async () => {
        const { t, before, saved } = await leaves(role, files);
        assert.equal(saved, t.worktree.head());
        assert.equal(git(t.worktree.path, 'rev-parse', 'HEAD~1'), before);
        assert.deepEqual(git(t.worktree.path, 'show', '--format=', '--name-only', 'HEAD').split('\n').sort(), [...files].sort());
        assert.equal(git(t.worktree.path, 'log', '-1', '--format=%s'), `chore(KAN-12): save the unfinished work of ${worker}`);
        assert.deepEqual(t.worktree.changedFiles(), []);
      });
    }

    for (const [who, role, files] of [
      ['a Reviewer', 'reviewer', ['left.txt']],
      ['a Tech writer that changed code', 'tech-writer', ['README.md', CODE]],
    ]) {
      test(`${who} keeps them as they are, which stops the card`, async () => {
        const { t, before, saved } = await leaves(role, files);
        assert.equal(saved, null);
        assert.equal(t.worktree.head(), before);
        assert.deepEqual(t.worktree.changedFiles().sort(), [...files].sort());
      });
    }
  });

  describe("an expert's answer", { concurrency: 4 }, () => {
    const PUT_BACK = 'put back the text the branch last had before this round, and commit that';
    const askedOf = (to) => [...READY_TO_BUILD, {
      kind: 'asked', handoff: { kind: 'question', role: 'engineer', task: 1, round: 1, sessionId: 's1', summary: 'Asked.', to, questions: [QUESTION] },
      soFar: { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'ordinary' },
    }];
    const PLAN_KEYS = [`plan: ${PLAN_FILE}`, 'points: 3', 'tasks: 1', 'answer: Quote it.'];
    const DESIGN_KEYS = [`design: ${DESIGN_FILE}`, 'files: 3', 'answer: Quote it.'];
    const NEW_PLAN = planText({ files: `${CODE}, ${TEST}, ${ROWS}` });
    for (const [what, role, fields, work, file, problem] of [
      ['a new design that is not committed', 'architect', DESIGN_KEYS, [writeFile(DESIGN_FILE, WIDER_DESIGN)], DESIGN_FILE,
        'its text on disk is not committed: commit it with git add -f'],
      ['a new plan that is not committed', 'tech-lead', PLAN_KEYS, [writeFile(PLAN_FILE, NEW_PLAN)], PLAN_FILE,
        'its text on disk is not committed: commit it with git add -f'],
      ['a new design and no key', 'architect', ['answer: Quote it.'], edit(DESIGN_FILE, WIDER_DESIGN), DESIGN_FILE,
        `it changed, but the report has no design key: commit it with git add -f and give the key, or ${PUT_BACK}`],
      ['a new plan and no key', 'tech-lead', ['answer: Quote it.'], edit(PLAN_FILE, NEW_PLAN), PLAN_FILE,
        `it changed, but the report has no plan key: commit it with git add -f and give the key, or ${PUT_BACK}`],
      ['a plan changed by the Researcher', 'researcher', RESEARCH_KEYS, researched(...edit(PLAN_FILE, NEW_PLAN)), PLAN_FILE,
        `it changed, but only the Tech lead changes it: ${PUT_BACK}`],
    ]) {
      test(`with ${what} is refused`, async () => {
        const { result } = await playNext(cardWithPlanning(), { events: askedOf(role) }, answersWith(fields, ...work));
        assert.deepEqual(result, { kind: 'refused', refused: `${file}: ${problem}` });
      });
    }

    describe('to temper, which lost its place', { concurrency: 4 }, () => {
      const LOOK = [...READY_TO_BUILD, { kind: 'place-unclear', what: 'The Engineer (task 1, round 1): its report is not in the branch' }];

      test('is accepted when it is an answer alone', async () => {
        const { result } = await playNext(cardWithPlanning(), { events: LOOK }, answersWith(['answer: Nothing is built yet.']));
        assert.equal(result.kind, 'accepted', JSON.stringify(result));
      });

      test('is refused with a design, as an Architect who gives a design for the look is refused', async () => {
        const { result } = await playNext(cardWithPlanning(), { events: LOOK }, answersWith(DESIGN_KEYS, ...edit(DESIGN_FILE, WIDER_DESIGN)));
        assert.deepEqual(result, { kind: 'refused', refused: 'architect handoff: unknown keys design, files; the keys are answer' });
      });

      test('that changed the design is told only to put it back', async () => {
        const { result } = await playNext(cardWithPlanning(), { events: LOOK }, answersWith(['answer: Nothing yet.'], ...edit(DESIGN_FILE, WIDER_DESIGN)));
        assert.deepEqual(result, { kind: 'refused', refused: `${DESIGN_FILE}: it changed, but this round leaves it as it is: ${PUT_BACK}` });
      });
    });

    test('of a Researcher that leaves the plan alone is accepted', async () => {
      const { result } = await playNext(cardWithPlanning(), { events: askedOf('researcher') }, answersWith(RESEARCH_KEYS, ...researched()));
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
    });

    const FIRST_DONE = [...BUILT, review(1)];
    const THIRD_TASK = { ...SECOND_TASK, n: 3, name: 'Write the header' };
    const TASKS = [TASK, SECOND_TASK, THIRD_TASK];
    const askedAbout = (task) => ({
      kind: 'asked', handoff: { kind: 'question', role: task === 'card' ? 'check' : 'engineer', task, round: 1, sessionId: 's1', summary: 'Asked.', to: 'tech-lead', questions: [QUESTION] },
      soFar: { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'ordinary' },
    });
    const planAnswer = async (events, tasks, docs = '') => {
      const t = cardWithPlanning();
      const card = { ...t.card, designFiles: [CODE, TEST, ROWS, ROWS_TEST] };
      const { result, plan } = await playNext(t, { plan: TASKS, events }, answersWith(PLAN_KEYS, ...edit(PLAN_FILE, `${docs}${planOf(...tasks)}`)), card);
      return { result, plan };
    };

    for (const [what, tasks, problem] of [
      ['changes a finished task', [{ ...TASK, model: 'Opus' }, SECOND_TASK, THIRD_TASK],
        'task 1 is finished, so the plan must keep it as it is'],
      ['drops the task whose Engineer asked', [TASK], 'task 2 has been started, so the plan must still have a task 2'],
      ['renumbers the task whose Engineer asked', [TASK, { ...THIRD_TASK, n: 2 }, { ...SECOND_TASK, n: 3 }],
        'task 2 has been started, so it must keep its number: the plan now has it as task 3'],
    ]) {
      test(`with a plan that ${what} is refused`, async () => {
        const { result, plan } = await planAnswer([...FIRST_DONE, askedAbout(2)], tasks);
        assert.deepEqual(result, { kind: 'refused', refused: `${PLAN_FILE}: ${problem}` });
        assert.equal(plan, undefined);
      });
    }

    const FOURTH_TASK = { ...SECOND_TASK, n: 4, name: 'Write the footer' };

    test('about one task may add a task at the end', async () => {
      const { result, plan } = await planAnswer([...FIRST_DONE, askedAbout(2)], [...TASKS, FOURTH_TASK]);
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
      assert.equal(plan.tasks.length, 4);
    });

    const ONLY_C1 = [TASK, SECOND_TASK, THIRD_TASK].map((task) => ({ ...task, criteria: ['C1'] }));

    test('about the whole card may not give the Tech writer a new criterion', async () => {
      const { result, plan } = await planAnswer([...BUILT, askedAbout('card')], ONLY_C1, DOCS_FOR_C2);
      assert.deepEqual(result, {
        kind: 'refused',
        refused: `${PLAN_FILE}: C2 is new for the Tech writer, but the question is about the whole card: take it out of "## For the Tech writer". If a task had it, name it there again; if not, put that work in your answer`,
      });
      assert.equal(plan, undefined);
    });

    test('about the whole card is not told to cover a criterion in the plan', async () => {
      const { result } = await planAnswer([...BUILT, askedAbout('card')], ONLY_C1);
      assert.deepEqual(result, {
        kind: 'refused',
        refused: `${PLAN_FILE}: nobody covers C2, but the question is about the whole card: keep what the plan had for it, or else put the plan back as it was, and put that work in your answer`,
      });
    });

    test('about the whole card may not add a task', async () => {
      const { result, plan } = await planAnswer([...FIRST_DONE, askedAbout('card')], [...TASKS, FOURTH_TASK]);
      assert.deepEqual(result, {
        kind: 'refused',
        refused: `${PLAN_FILE}: task 4 is new, but the question is about the whole card: keep the plan's tasks, and put the work in your answer`,
      });
      assert.equal(plan, undefined);
    });
  });

  describe('of a Tech lead that decides, and asks the Architect', { concurrency: 4 }, () => {
    const STILL_R1 = { ...review(2, R1), handoff: { ...review(2, R1).handoff, previous: [{ id: 'R1', status: 'still', text: 'no' }] } };
    const FAILED_TWICE = [
      ...BUILT, review(1), roundBy('engineer', 2), review(2, R1), roundBy('engineer', 2), STILL_R1,
    ];
    const TWO = [TASK, SECOND_TASK];
    const changesDesign = answersWith(
      [`design: ${DESIGN_FILE}`, 'files: 3', 'answer: In lib/rows.ts.'], ...edit(DESIGN_FILE, WIDER_DESIGN),
    );
    const decideAfter = async (expert, { before = [], after = [] } = {}) => {
      const t = cardWithPlanning();
      const { events, reply } = await askAndAnswer(t, FAILED_TWICE, { plan: TWO, asker: asksOf('architect', ...before), expert });
      const last = await playNext(t, { plan: TWO, events }, answersAlone(...after));
      return { ...last, t, events, reply };
    };

    test("is not refused for the Architect's change to the design", async () => {
      const { round, result } = await decideAfter(changesDesign);
      assert.equal(round.step.role, 'tech-lead');
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
    });

    test("is refused when it changes the Architect's new design itself, until that is put back", async () => {
      const { t, events, reply, round, result } = await decideAfter(changesDesign, { after: edit(DESIGN_FILE, DESIGN) });
      const architectsCommit = events.at(-1).endCommit;
      assert.equal(reply.result.handoff.role, 'architect');
      assert.deepEqual(result, {
        kind: 'refused',
        refused: `${DESIGN_FILE}: it changed, but only the Architect changes it: put back the text the branch last had at commit ${architectsCommit}, and commit that`,
      });
      const again = await playRound(t, secondTry(round, asRefused(whyTryAgain(result)), t.worktree), {
        plan: TWO, events, actionsFor: answersAlone(...edit(DESIGN_FILE, WIDER_DESIGN)),
      });
      assert.equal(again.result.kind, 'accepted', JSON.stringify(again.result));
    });

    for (const [how, before] of [
      ['committed', edit(PLAN_FILE, `${planText()}\n\nMore.`)], ['left on disk', [writeFile(PLAN_FILE, `${planText()}\n\nMore.`)]],
    ]) {
      test(`is refused for a plan that it ${how} before its question and does not report, and the Architect is not`, async () => {
        const { result } = await decideAfter(answersAlone(), { before });
        assert.equal(result.kind, 'refused', JSON.stringify(result));
        assert.match(result.refused, /plan\.md: it changed, but the report has no plan key/);
      });
    }
  });

  describe('with a draft that is not committed', { concurrency: 2 }, () => {
    const report = (order) => handOver(order, exampleFor(order));

    test('of the plan is saved before the Architect starts, and is there when the Tech lead goes on', async () => {
      const t = cardAtWork();
      commitFiles(t.worktree.path, { [DESIGN_FILE]: `${DESIGN}\n` });
      const { saved, events } = await askAndAnswer(t, DESIGNED, {
        plan: null, asker: asksOf('architect', writeFile(PLAN_FILE, planText())), expert: answersAlone(),
      });
      assert.equal(git(t.worktree.path, 'show', '--format=', '--name-only', saved), PLAN_FILE);
      const { result, plan } = await playNext(t, { plan: null, events }, report, { ...t.card, designFiles: [CODE, TEST] });
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
      assert.deepEqual(plan, planWith([TASK]));
    });

    test('of the design is saved before the Researcher starts, and is there when the Architect goes on', async () => {
      const t = cardAtWork();
      const { saved, events } = await askAndAnswer(t, [], {
        plan: null, asker: asksOf('researcher', ...loadSkills('architect'), writeFile(DESIGN_FILE, DESIGN)),
        expert: answersWith(RESEARCH_KEYS, ...researched()),
      });
      assert.equal(git(t.worktree.path, 'show', '--format=', '--name-only', saved), DESIGN_FILE);
      const { result, designFiles } = await playNext(t, { plan: null, events }, report);
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
      assert.deepEqual(designFiles, [CODE, TEST]);
    });

    test('makes no commit when the file is as the branch last had it, also after a clear-out', () => {
      const t = cardWithPlanning();
      t.worktree.clearScratch();
      const round = orderRound(t.card, TECH_LEAD, t.worktree);
      const before = t.worktree.head();
      assert.equal(saveUnfinishedWork(round, t.card.slug, t.worktree), null);
      assert.equal(t.worktree.head(), before);
    });
  });
});
