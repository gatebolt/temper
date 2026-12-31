import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SUMMARY_LINE } from '../lib/team/core/handoff-lines.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { showsOwnResult } from '../lib/team/core/own-result.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import {
  ROLES,
  type Answered,
  type Finding,
  type Invocation,
  type Note,
  type NoteFile,
  type RetryNote,
  type Role,
} from '../lib/team/core/types.ts';
import { ENGINEER_HANDOFF_PATH, reviewInput } from './helpers/review-input.ts';
import { readPlan } from './helpers/read-plan.ts';

type Changes = Partial<Omit<Invocation, keyof NoteFile | 'role' | 'reviewRange' | 'engineerHandoff'>> &
  (NoteFile | Record<never, never>);

function invocation(role: Role, changes: Changes = {}): Invocation {
  return {
    ...reviewInput(role),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 2,
    round: 1,
    sessionId: 's7',
    base: 'main',
    cardType: 'story',
    docsOnly: false,
    projectDesign: null,
    note: null,
    notePath: null,
    retryNotes: [],
    gates: ['pnpm typecheck', 'pnpm test'],
    ...changes,
  };
}

function noteTo(role: Role) {
  return { from: 'watcher', to: role, about: { role: null, task: 2, round: 2 } } as const;
}

const reviewNote: Note = {
  ...noteTo('reviewer'),
  reason: 'review-blocking',
  task: 2,
  round: 1,
  findings: [
    { id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a comma splits a field' },
    { id: 'R2', severity: 'minor', location: null, text: 'the test name is vague' },
  ],
};

test('the rules name the handoff path from the slug and the handoff name', () => {
  assert.match(rulesBlock(invocation('engineer')), /`\.scratch\/export-csv\/handoffs\/2\.engineer\.r1\.s7\.md`/);
});

test('the rules say who the session is and where the card lands', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /You are the Engineer on card KAN-12, task 2, round 1/);
  assert.match(block, /`main`/);
});

test('each key is listed with its shape and whether it is required', () => {
  const block = rulesBlock(invocation('tech-writer'));
  assert.match(block, /- commit, optional: "commit: <sha>" or "commit:" then "- <sha>" lines/);
});

test('the Tech writer is told docs is paths or "none — <why>", and no other value', () => {
  const block = rulesBlock(invocation('tech-writer'));
  assert.match(block, /- docs, required: "docs: none — <why>" or "docs:" then "- <path>" lines/);
  assert.doesNotMatch(block, /"docs: <value>"/);
});

test('QA is told the shape of each criterion, the docs and the screenshots', () => {
  const block = rulesBlock(invocation('qa'));
  assert.ok(
    block.includes(
      '- criteria, required: "criteria:" then "- <id> pass|fail — ran `<command>`, `<command>` — saw <what>, or <id> pass|fail — looked at `<screenshot>` — saw <what>" lines',
    ),
    block,
  );
  assert.match(block, /- docs, required: "docs: pass\|fail — <what>"/);
  assert.match(block, /- screenshots, required: "screenshots: none" or "screenshots:" then "- <file>" lines/);
  assert.match(
    block,
    /A failed criterion needs a screenshot whose file name starts with its id and a dash, such as `c2-`/,
  );
  assert.match(block, /Save each screenshot at `\.scratch\/export-csv\/qa\/<file-name>`/);
});

test('QA is told to name whole commands that ended, and how long one may take', () => {
  const block = rulesBlock(invocation('qa'));
  assert.match(block, /exactly as you gave it to Bash: the whole call, pipes included/);
  assert.match(block, /each of them must have ended by itself, /);
  assert.match(block, /set the Bash tool's `timeout` to fit it \(at most 10800000 ms, which is 3 hours\)/);
  assert.match(
    block,
    /let it end, save what it printed to a file with the screenshots, and give `looked at` with that file/,
  );
  assert.match(block, /A text file with what a terminal printed is a screenshot too\./);
  assert.match(block, /A screenshot from an earlier round doesn't count: take it again\./);
});

test('the Researcher is told the shape of a source, how many options, and where its notes and copies go', () => {
  const block = rulesBlock(invocation('researcher', { cardType: 'spike' }));
  assert.match(
    block,
    /- sources, required: "sources:" then "- <https link, or file:line> — <copy>:<line> — "<quote>"" lines/,
  );
  assert.match(block, /Give at least 2 options\./);
  assert.match(block, /Write the research notes at `\.scratch\/export-csv\/research\/<short-name>\.md`/);
  assert.match(
    block,
    /Save each copy at `\.scratch\/export-csv\/research\/sources\/<file-name>`\. Its line is where the quote starts\. For a file in this repo, the copy's line and the file's line are the same\./,
  );
});

test('QA on a QA card is told that wrong docs fail the docs, and not the step', () => {
  const block = rulesBlock(invocation('qa', { task: 'card', cardType: 'e2e' }));
  const rule =
    'When a step fails only because the docs are wrong, do it the way that works, judge the step by that, and give the docs `fail`.';
  assert.ok(block.includes(rule), block);
});

test('the Architect and the Tech lead are told the file they write', () => {
  assert.match(
    rulesBlock(invocation('architect')),
    /When you write a design, write it at `\.scratch\/export-csv\/design\.md`\./,
  );
  assert.match(
    rulesBlock(invocation('tech-lead')),
    /When you write a plan, write it at `\.scratch\/export-csv\/plan\.md`\./,
  );
});

test('each role that reads the design or the plan is told where they are, and QA is not', () => {
  const design = /When the card has a design, it is at `\.scratch\/export-csv\/design\.md`\./;
  const plan = /The plan is at `\.scratch\/export-csv\/plan\.md`\./;
  for (const role of ['tech-lead', 'engineer', 'reviewer', 'check', 'tech-writer'] as const) {
    assert.match(rulesBlock(invocation(role)), design, role);
  }
  for (const role of ['engineer', 'reviewer', 'check'] as const) {
    assert.match(rulesBlock(invocation(role)), plan, role);
  }
  assert.match(
    rulesBlock(invocation('tech-lead')),
    /Research notes, if any, are in `\.scratch\/export-csv\/research\/`\./,
  );
  assert.doesNotMatch(rulesBlock(invocation('qa')), /design\.md|plan\.md/);
});

test('a key with choices lists them', () => {
  assert.match(rulesBlock(invocation('reviewer')), /- verdict, required: "verdict: <value>", one of clean\|blocking/);
});

for (const [role, condition] of [
  ['check', 'verdict is blocking'],
  ['investigator', 'path is C'],
] as const) {
  test(`the ${role} is told when to name who decides, and to leave it out otherwise`, () => {
    const line = `- ask (who decides what happens next), required when ${condition} and left out otherwise: "ask: <value>", one of architect|tech-lead`;
    assert.ok(rulesBlock(invocation(role)).split('\n').includes(line));
  });
}

test('a proof key asks for the command and its result, and whether the command must fail or pass', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(
    block,
    /- test-failed-before-code \(.*\), required: "test-failed-before-code:" then "- <command> — <result>" lines; each command must fail/,
  );
  assert.match(
    block,
    /- test-passed-after-code \(.*\), required: "test-passed-after-code:" then "- <command> — <result>" lines; each command must pass/,
  );
});

test('the two test keys are shown with their meaning', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(
    block,
    /^- test-failed-before-code \(this test was run before the code was written, and it failed\), required:/m,
  );
  assert.match(
    block,
    /^- test-passed-after-code \(this test was run after the code was written, and it passed\), required:/m,
  );
});

test('a proof key that takes locations says so, and that the command may pass or fail', () => {
  const block = rulesBlock(
    invocation('investigator', { note: { ...noteTo('investigator'), reason: 'root-cause' }, notePath: 'n.md' }),
  );
  assert.match(block, /- reproduce, required: "reproduce: <command> — <result>"; the command must fail/);
  assert.match(
    block,
    /- evidence, required: .*; each command may pass or fail; an item may be "<file>:<line> — <what>"/,
  );
});

test('the check is told its gates must pass unless its verdict is blocking', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /- gates, required: "gates:" then "- <command> — <result>" lines; each command must pass, or may pass or fail when verdict is blocking/,
  );
});

const OWN_RESULT_RULE = [
  'Run each proof command on its own, never joined to another command: one Bash call for each. Only a `cd <folder> &&` before it and a `2>&1` after it may go with it. Code reads the session log and counts only a command that ran alone, by its exit code. The command itself is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed). Give it a `timeout` long enough for it to finish (at most 1200000), or run it with `run_in_background`. A background run counts only when you wait to be told that it ended, and no file changes until then. Run it yourself: a run by a helper agent may not count.',
  '',
  'When it needs a folder, run `cd <folder> && <command>` from the top of the worktree. `<folder>` is a plain path, not a variable. A call starts in the folder an earlier `cd` went to, so go back first: `cd <full path of the worktree> && <command>`.',
  '',
  'In the handoff, write it exactly as you ran it, but leave out the backticks shown here, and the `cd` to the worktree and the `2>&1` if you added them.',
  '',
  '- Counts: `npm test`',
  '- Does not count: `npm test | tail -30` and `npm test; echo $?`. Each hides the result of `npm test`, and the handoff is refused.',
].join('\n');

const ROLES_WITH_PROOF: Record<Role, boolean> = {
  architect: false,
  'tech-lead': false,
  engineer: true,
  reviewer: false,
  check: true,
  qa: false,
  'tech-writer': false,
  investigator: true,
  researcher: false,
};

for (const role of ROLES) {
  const hasProof = ROLES_WITH_PROOF[role];
  test(`the ${role} is ${hasProof ? '' : 'not '}told how a proof command shows its own result`, () => {
    const changes: Changes =
      role === 'investigator' ? { note: { ...noteTo(role), reason: 'root-cause' }, notePath: 'n.md' } : {};
    assert.equal(rulesBlock(invocation(role, changes)).includes(OWN_RESULT_RULE), hasProof);
  });
}

test('the example that counts shows its own result, and the two that do not count hide it', () => {
  const block = rulesBlock(invocation('engineer'));
  const [, counts] = /^- Counts: `(.+)`$/m.exec(block) ?? [];
  const [, piped, chained] = /^- Does not count: `(.+?)` and `(.+?)`\./m.exec(block) ?? [];
  assert.deepEqual(
    [counts, piped, chained].map((command) => showsOwnResult('npm test', { command, folder: '/w' }, '/w')),
    [true, false, false],
  );
});

test('a role that must show a failing command is told it is one command', () => {
  const rule = 'A command that must fail is one command, with no `&&` except after its leading `cd`.';
  const rootCause = { note: { ...noteTo('investigator'), reason: 'root-cause' }, notePath: 'n.md' } as const;
  assert.ok(rulesBlock(invocation('engineer')).includes(rule));
  assert.ok(rulesBlock(invocation('investigator', rootCause)).includes(rule));
  assert.ok(!rulesBlock(invocation('engineer', { cardType: 'chore' })).includes(rule));
  assert.ok(!rulesBlock(invocation('check')).includes(rule));
});

test('every engineer is told that a new file at the last pass must be committed', () => {
  for (const cardType of ['story', 'chore'] as const) {
    const block = rulesBlock(invocation('engineer', { cardType }));
    assert.ok(block.includes('A new file that is there at the last pass must be committed.'), cardType);
  }
});

test('only a chore engineer is told which commands can have passed before the first edit', () => {
  const ruleWhen = (isWithoutTests: string) =>
    `List only commands that also passed before your first edit to any file, tests included. A test file you add cannot be one: list an existing test. A command such as type checking may come beside it, and stands alone only when ${isWithoutTests}.`;
  const ofTask = ruleWhen('your task has `- Tests: none`');
  const ofCard = ruleWhen('every task has `- Tests: none`');
  assert.ok(rulesBlock(invocation('engineer', { cardType: 'chore' })).includes(ofTask));
  assert.ok(rulesBlock(invocation('engineer', { ...withConflict, cardType: 'chore' })).includes(ofTask));
  assert.ok(rulesBlock(invocation('engineer', { task: 'card', cardType: 'chore' })).includes(ofCard));
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /List only commands that also passed/);
});

test('a chore engineer is not told about a failing test', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer', { cardType: 'chore' })), /test-failed-before-code/);
});

test('an Engineer on a fix round may give a reason in place of a failing test', () => {
  const block = rulesBlock(
    invocation('engineer', {
      note: { ...noteTo('engineer'), reason: 'ci-failed', checks: ['CI / test'], log: 'timed out' },
      notePath: '.scratch/export-csv/note.md',
    }),
  );
  assert.match(block, /^- commit, required unless you give outside-design or nothing-to-fix: /m);
  assert.match(block, /^- test-passed-after-code .*, required unless you give outside-design or nothing-to-fix: /m);
  assert.match(block, /^- test-failed-before-code .*, optional: /m);
  assert.match(block, /^- no-failing-test .*, optional: .*"- the whole round — <why>" lines$/m);
  assert.match(block, /or the test already failed before your first edit to code/);
  assert.match(block, /give a no-failing-test line for the whole round, unless you give nothing-to-fix\./);
});

function onSplitTask(role: Role): Invocation {
  const taskSplit: RetryNote = { reason: 'task-split', to: role, about: { role, task: 2, round: 1 } };
  return invocation(role, { note: null, notePath: 'n.md', retryNotes: [taskSplit] });
}

test('the Engineer and the Reviewer of a split task read so first', () => {
  for (const role of ['engineer', 'reviewer'] as const) {
    assert.match(rulesBlock(onSplitTask(role)), /Read the note at `n\.md` [^]*Its first line is `Split task:`\./, role);
  }
});

function onTaskWithoutTests(role: Role): Invocation {
  const planned: RetryNote = { reason: 'no-tests-planned', to: role, about: { role, task: 2, round: 1 } };
  return invocation(role, { note: null, retryNotes: [planned], notePath: 'n.md' });
}

test('an Engineer on a task without tests is told what to give in place of a failing test', () => {
  const block = rulesBlock(onTaskWithoutTests('engineer'));
  assert.match(block, /Its first line is `No tests planned:`\./);
  assert.match(block, /- no-failing-test \(why no test can fail before the change\), required/);
  assert.match(block, /The plan gives your task `- Tests: none`/);
  assert.match(block, /ask the Tech lead for a test file/);
  assert.match(block, /Give a no-failing-test line for the whole round\./);
  assert.doesNotMatch(block, /test-failed-before-code/);
  const inFix = rulesBlock({
    ...onTaskWithoutTests('engineer'),
    note: { ...reviewNote, to: 'engineer' },
  } as Invocation);
  assert.match(inFix, /Give a no-failing-test line for every finding\./);
});

test('a Reviewer of a task without tests is told to judge the reason, and only then', () => {
  const rule = /The plan gives this task `- Tests: none`, so judge the reason under no-failing-test/;
  assert.match(rulesBlock(onTaskWithoutTests('reviewer')), rule);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), rule);
});

function withDocsCriteria(...ids: string[]): Invocation {
  const about = { role: 'tech-writer', task: 'card', round: 1 } as const;
  const criteria = ids.map((id) => ({ id, file: 'README.md', what: 'explain the export' }));
  const docsCriteria: RetryNote = { reason: 'docs-criteria', to: 'tech-writer', about, criteria };
  return invocation('tech-writer', { task: 'card', note: null, retryNotes: [docsCriteria], notePath: 'n.md' });
}

test('the Tech writer is told which criteria are theirs and how to answer them', () => {
  const block = rulesBlock(withDocsCriteria('C3', 'C4', 'C3'));
  assert.match(block, /Its first line is `Criteria for you:`\./);
  assert.match(
    block,
    /^- criteria, required for C3 and C4, unless you give findings: .*"- <criterion> — <doc file> — <what>" lines$/m,
  );
  assert.match(block, /The plan gives you these criteria: C3, C4\. /);
  assert.match(block, /\ncriteria:\n- C3 — README\.md — /, 'the example has them');
});

test('a Tech writer with no criteria of their own is told nothing of them', () => {
  assert.doesNotMatch(
    rulesBlock(invocation('tech-writer', { task: 'card' })),
    /^- criteria|\ncriteria:|gives you these/m,
  );
});

test('an Engineer on a split task may give a reason in place of a failing test, and sends no file up', () => {
  const block = rulesBlock(onSplitTask('engineer'));
  assert.match(block, /^- commit, required: /m);
  assert.match(block, /^- test-failed-before-code .*, optional: /m);
  assert.match(block, /or the test already failed before your first edit to code/);
  assert.match(block, /With no such command, give a no-failing-test line for the whole round\./);
  assert.doesNotMatch(block, /outside-design/);
});

test('a role that writes findings gets their formats and its id prefix', () => {
  const block = rulesBlock(invocation('check'));
  assert.match(block, /"blocking: <id> <file:line> <what>" or "minor: <id> <what>"/);
  assert.match(block, /ids K1, K2 and on/);
  assert.match(block, /"findings: none"/);
  assert.doesNotMatch(block, /previous/);
});

test('a role that writes no findings is not told their format', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /blocking/);
});

test('a fix round answers every finding in the note under previous', () => {
  const block = rulesBlock(invocation('reviewer', { note: reviewNote, notePath: '.scratch/export-csv/note.md' }));
  assert.match(block, /- previous, required: "previous:" then "- <item>" lines/);
  assert.match(
    block,
    /The note lists R1, R2: answer each one under previous, as "<id> fixed" or "<id> still — <what>"\. List one that is still open under findings too\./,
  );
});

test('the rules give the stuck and question formats', () => {
  const block = rulesBlock(invocation('architect'));
  assert.match(block, /"command: <the command that failed>"/);
  assert.match(block, /"commit: <sha>"/);
  assert.match(block, /"stuck: <the raw error>"/);
  assert.match(block, /"question:" then "- <item>" lines/);
  assert.match(block, /one question each, on one line with its options and your recommendation\./);
});

test('done comes after every key', () => {
  const block = rulesBlock(invocation('architect'));
  assert.ok(block.indexOf('`done`') > block.indexOf('- files, required'));
});

test('the rules name the skills to load, and none when the role has none', () => {
  assert.match(rulesBlock(invocation('engineer')), /`superpowers:test-driven-development`, `temper:stack-skills`/);
  assert.doesNotMatch(rulesBlock(invocation('qa')), /skills/i);
});

test('the rules give the note path and its first line', () => {
  const block = rulesBlock(invocation('reviewer', { note: reviewNote, notePath: '.scratch/export-csv/note.md' }));
  assert.match(block, /`\.scratch\/export-csv\/note\.md`/);
  assert.match(block, /Its first line is `Review blocking on task 2, round 1:`\./);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), /note/);
});

function examplesIn(block: string): number {
  return block.split('A finished handoff looks like this:').length - 1;
}

test('each session sees exactly one example, the one that best matches it', () => {
  const rootCause = rulesBlock(
    invocation('investigator', { note: { ...noteTo('investigator'), reason: 'root-cause' }, notePath: 'n.md' }),
  );
  assert.match(rootCause, /^reproduce: /m);
  assert.doesNotMatch(rootCause, /^path: /m);
  const investigate = rulesBlock(
    invocation('investigator', {
      note: { ...noteTo('investigator'), reason: 'investigate', problem: 'x' },
      notePath: 'n.md',
    }),
  );
  assert.match(investigate, /^path: B$/m);
  const chore = rulesBlock(invocation('engineer', { cardType: 'chore' }));
  assert.doesNotMatch(chore, /^test-failed-before-code:$/m);
  assert.match(chore, /^test-passed-after-code:$/m);
  const fixRound = rulesBlock(invocation('reviewer', { note: reviewNote, notePath: 'n.md' }));
  assert.match(fixRound, /^previous:$/m);
  for (const block of [rootCause, investigate, chore, fixRound, rulesBlock(invocation('tech-writer'))]) {
    assert.equal(examplesIn(block), 1);
  }
});

test("a session that matches no example closely gets the role's first", () => {
  const block = rulesBlock(invocation('qa', { cardType: 'bug' }));
  assert.equal(examplesIn(block), 1);
  assert.match(block, /^result: fail$/m);
});

test('the Architect is told where the design lists its files, and in what form', () => {
  assert.match(
    rulesBlock(invocation('architect')),
    /^In the design, list the files under one `## Files` heading, .*: "- <path> — new\|change — <job>"\.$/m,
  );
});

test('the Tech lead is given the plan lines that code reads', () => {
  const block = rulesBlock(invocation('tech-lead'));
  assert.match(block, /^When you write a plan, give each task these lines:$/m);
  for (const line of [
    '### Task N: <name>',
    '- Model: Haiku|Sonnet|Opus — <reason>',
    '- Files: <code file>, <code file>',
    '- Tests: <test file>, <test file>',
    '- Proof: <command that runs one of those test files>',
    '- Criteria: C1, C2',
  ]) {
    assert.ok(block.includes(line), line);
  }
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /### Task N/);
});

const PROOF_LINE_POINTS = [
  "The command on `- Proof:` runs one of the task's test files.",
  "The file's path is a word of its own in it, also inside a longer command such as `docker compose run`, and never inside a quoted command.",
  "Write the path from the folder where the tests run, which can be a package's folder.",
  'It is one command, and only `cd <folder> &&` may come before it.',
  'The command itself is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes, and with no — or – between spaces.',
  'The Engineer runs it before the code, to see it fail, and again after.',
  'On a chore it passes both times, so it names a test file that is there already.',
  'When the chore only adds new ones, write `- Tests: none` and list them under `- Files:`.',
  'With `- Tests: none`, write `- Proof: none`.',
  'Name a command that must fail first on this line only. Whole suites and gates may stand under what shows that the task is done.',
];

test('a Tech lead that writes a plan is told what a proof command must be', () => {
  const block = rulesBlock(invocation('tech-lead'));
  for (const point of PROOF_LINE_POINTS) assert.ok(block.includes(point), point);
  assert.doesNotMatch(rulesBlock(invocation('tech-lead', withComments('tech-lead'))), /- Proof:/);
});

const WRONG_COMMAND_RULE =
  "When you are asked about a command that can't run the test, find the cause and correct the `- Proof:` line in the plan. For a finished task, or in a round about the whole card, give the right command in your answer and leave the plan as it is, as a finished task may not change. Ask the user when only they can put it right.";

test('a Tech lead asked by an Engineer is told how to put a wrong proof command right, and to leave a finished task as it is', () => {
  const { note: comments } = withComments('tech-lead');
  const isTold = (note: Note | null) =>
    rulesBlock({ ...invocation('tech-lead'), note, notePath: 'n.md' } as Invocation)
      .split('\n')
      .includes(WRONG_COMMAND_RULE);
  const onTask = questionNote('tech-lead');
  assert.ok(isTold(onTask));
  assert.ok(isTold({ ...onTask, about: { role: 'engineer', task: 'card', round: 1 } }));
  for (const note of [null, comments, FULL_TASK, PLAN_PIECE]) assert.ok(!isTold(note), note?.reason);
});

const FAILS_BEFORE_CODE =
  ' A test that runs and fails for the right reason before the code is what you want, so do not ask about that.';
const RULES_WIN = 'When the plan and these rules differ, these rules win.';
const proofRuleOf = (start: string, stillNames: string, failsFirst: string) =>
  `${start} When the command itself is wrong, such as a wrong folder or package name, correct it${stillNames}. Run and report the right one, and leave the plan as it is: only the Tech lead changes it. When you can't correct it, ask the Tech lead, and give the command, the error and what you tried. A tool that fails, such as Docker or a missing key, is not a wrong command: end stuck, as your brief says.${failsFirst} ${RULES_WIN}`;
const FROM_ITS_LINE = "Start from the command on your task's `- Proof:` line.";
const FROM_ITS_LINE_IF_ANY = "Start from the command on your task's `- Proof:` line, unless that is `none`.";
const FROM_ANY_TASK =
  'This round has no `- Proof:` line of its own: a command that names a test file of any task will do.';
const OWN_FILES = ': the new one still names one of your test files';
const OWN_FILES_IF_ANY = `${OWN_FILES}, unless the line is \`none\``;
const ANY_FILES = ': the new one still names a test file of any task';
const ANY_FILES_IF_ANY = `${ANY_FILES}, unless no task has one`;

for (const { is, run, rule } of [
  { is: 'a task with tests', run: {}, rule: proofRuleOf(FROM_ITS_LINE, OWN_FILES, FAILS_BEFORE_CODE) },
  {
    is: 'a fix round of a task',
    run: { note: { ...reviewNote, to: 'engineer' }, notePath: 'n.md', retryNotes: [] },
    rule: proofRuleOf(FROM_ITS_LINE, OWN_FILES, FAILS_BEFORE_CODE),
  },
  { is: 'a chore', run: { cardType: 'chore' }, rule: proofRuleOf(FROM_ITS_LINE_IF_ANY, OWN_FILES_IF_ANY, '') },
  {
    is: 'a fix round of a chore',
    run: { cardType: 'chore', note: { ...reviewNote, to: 'engineer' }, notePath: 'n.md', retryNotes: [] },
    rule: proofRuleOf(FROM_ITS_LINE_IF_ANY, OWN_FILES_IF_ANY, ''),
  },
  { is: 'the whole card', run: { task: 'card' }, rule: proofRuleOf(FROM_ANY_TASK, ANY_FILES, FAILS_BEFORE_CODE) },
  {
    is: 'the whole of a chore',
    run: { task: 'card', cardType: 'chore' },
    rule: proofRuleOf(FROM_ANY_TASK, ANY_FILES_IF_ANY, ''),
  },
] satisfies { is: string; run: Changes; rule: string }[])
  test(`an Engineer on ${is} is told which proof command to start from, and what to do when it can't run`, () => {
    const block = rulesBlock(invocation('engineer', run));
    assert.ok(block.split('\n').includes(rule), block);
  });

test('an Engineer on a task without tests is told of no proof command, only that the rules win over the plan', () => {
  const block = rulesBlock(onTaskWithoutTests('engineer'));
  assert.ok(block.split('\n').includes(RULES_WIN), block);
  assert.doesNotMatch(block, /- Proof:|before the code is what you want/);
});

const LOOK_AT_FIX_RULE =
  'This card is the second try at a bug. Under "Earlier tries", take the last run that names a card: that card was the fix that did not help. Find it with `git log --grep "Temper-Card: <that ticket>$"`, read its diff, and run the steps of this card as far as you need. Say under why what the first fix changed, with a file and line, and why the test still fails. Say under differently what the next fix must do that the first one didn\'t. temper writes both on the card, and the Investigator starts from them. When that card has no commit, say that nothing was changed. Write no plan and change no code. When only the user can decide what is right, ask them.';

test('the Tech lead who looks at a fix that did not help is told how, and nothing about a plan', () => {
  const note: Note = { ...noteTo('tech-lead'), reason: 'fix-did-not-help' };
  const projectDesign = '.scratch/links/design.md';
  const changes: Changes = { task: 'card', cardType: 'bug', projectDesign, note, notePath: 'n.md' };
  const block = rulesBlock(invocation('tech-lead', changes));
  assert.ok(block.includes(LOOK_AT_FIX_RULE), block);
  assert.doesNotMatch(block, /give each task these lines|The plan keeps to the project's design|Over 5 points/);
  assert.ok(!rulesBlock(invocation('tech-lead')).includes(LOOK_AT_FIX_RULE));
});

const DOCS_RULE = [
  'When only docs can meet a criterion, give it to the Tech writer: put it above the first task, under this heading, with one line for each file. Write it without the fence, and nothing else in the section:',
  '',
  '```text',
  '## For the Tech writer',
  '',
  '- C3 — README.md — explain how to export to CSV, with an example',
  '```',
  '',
  'A doc here is *.md or under docs/ or examples/, written as one plain path without spaces. A criterion that needs any code or other file goes to a task, also when that file is only text. Leave the section out when there is no such criterion.',
].join('\n');

test('the Tech lead is told right after the task lines how to give a criterion to the Tech writer', () => {
  assert.ok(rulesBlock(invocation('tech-lead')).includes(`- Criteria: C1, C2\n\`\`\`\n\n${DOCS_RULE}\n`));
  assert.ok(!rulesBlock(invocation('tech-writer')).includes(DOCS_RULE));
});

test('the section for the Tech writer that the Tech lead is shown is one that code reads', () => {
  const [, shown] = /```text\n(## For the Tech writer\n[^`]*)```/.exec(rulesBlock(invocation('tech-lead'))) ?? [];
  const criteria = { criteria: ['C1', 'C3'], mustCover: ['C1', 'C3'], note: null };
  const task =
    '### Task 1: x\n- Model: Haiku — x\n- Files: a.ts\n- Tests: a.test.ts\n- Proof: node --test a.test.ts\n- Criteria: C1';
  const read = readPlan(`${shown}\n${task}`, { cardType: 'story', designFiles: null, ...criteria });
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  assert.equal(read.docsCriteria.length, 1);
});

test('the Tech lead is told a split comes with a plan, and is shown the plan example', () => {
  const block = rulesBlock(invocation('tech-lead'));
  assert.match(block, /^- plan, required when points is 1, 2, 3, 5, 8 or 13 and left out otherwise: /m);
  assert.match(block, /^- tasks, required when points is 1, 2, 3, 5, 8 or 13 and left out otherwise: /m);
  assert.match(
    block,
    /^- split, required when points is 8 or 13 and left out otherwise: "split:" then "- <points> points — <name> — C1, C2" lines$/m,
  );
  assert.match(block, /^plan: /m);
  assert.doesNotMatch(block, /^split:$/m);
  assert.doesNotMatch(block, /Write the plan at/);
});

test('the Reviewer is given the range its diff is checked against', () => {
  assert.match(
    rulesBlock(invocation('reviewer')),
    /The commits to review are `9b2e0d1\.\.4f1c2ab`\. Give that range as the diff, exactly\./,
  );
});

test("only the Reviewer is told where the Engineer's handoff is", () => {
  const sentence = `The Engineer's handoff is at \`${ENGINEER_HANDOFF_PATH}\`.`;
  assert.ok(rulesBlock(invocation('reviewer')).includes(sentence));
  for (const role of ROLES.filter((other) => other !== 'reviewer')) {
    assert.doesNotMatch(rulesBlock(invocation(role)), /Engineer's handoff is at/, role);
  }
});

function reviewOf(engineerHandoff: string, changes: Changes): Invocation {
  return { ...invocation('reviewer', changes), role: 'reviewer', reviewRange: '9b2e0d1..4f1c2ab', engineerHandoff };
}
const REVIEW_OF_A_FIX = reviewOf('.scratch/export-csv/handoffs/card.engineer.r1.s6.md', { task: 'card' });

test("a Reviewer of a fix is told where the Engineer's note is, though it has no note itself", () => {
  const sentence = 'The note that the Engineer worked from is at `.scratch/export-csv/notes/card.engineer.r1.s6.md`';
  assert.ok(rulesBlock(REVIEW_OF_A_FIX).includes(sentence));
  const secondRound = reviewOf('.scratch/export-csv/handoffs/2.engineer.r2.s6.md', { round: 2 });
  assert.match(rulesBlock(secondRound), /`\.scratch\/export-csv\/notes\/2\.engineer\.r2\.s6\.md`/);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), /\/notes\//);
});

test('a Reviewer of a fix is told that the commit before it may have tests, and only then', () => {
  const rule = /The commit before the range may already have tests\. Copy in the test files as the range leaves them/;
  assert.match(rulesBlock(REVIEW_OF_A_FIX), rule);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), rule);
});

const REVIEW_OF_A_CHORE =
  'This card is a Chore: its behaviour stays the same. So its tasks and fixes have no failing test and no reason for that, and neither is a finding, whatever your brief says about failing tests. The listed tests passed before the first change and after the last.';
const SECOND_ROUND = '.scratch/export-csv/handoffs/2.engineer.r2.s6.md';

test('a Reviewer of a Chore is told in every round that a missing failing test is no finding', () => {
  const fix = rulesBlock(reviewOf(SECOND_ROUND, { round: 2, cardType: 'chore' }));
  for (const block of [rulesBlock(invocation('reviewer', { cardType: 'chore' })), fix])
    assert.ok(block.includes(REVIEW_OF_A_CHORE), block);
  assert.match(fix, /notes\/2\.engineer\.r2\.s6\.md`\. Each thing it lists must be put right\./);
  assert.doesNotMatch(fix, /needs a failing test|see the tests of this fix fail|has only reasons/);
});

test('a Reviewer of a fix on a Story is still told to look for a failing test or a reason', () => {
  const block = rulesBlock(reviewOf(SECOND_ROUND, { round: 2 }));
  assert.match(block, /notes\/2\.engineer\.r2\.s6\.md`\. Each thing it lists needs a failing test or a reason\.\n\n/);
  assert.match(block, /see the tests of this fix fail\. A fix that has only reasons has none to see fail\./);
  assert.doesNotMatch(block, /Chore/);
});

test('the Engineer and the Reviewer of the whole card are told what stands in for their task', () => {
  const engineer = rulesBlock(invocation('engineer', { task: 'card' }));
  assert.match(
    engineer,
    /This round is about the whole card\. Where your brief says your task, take what your note lists/,
  );
  assert.match(
    rulesBlock(REVIEW_OF_A_FIX),
    /This fix is for the whole card\. Where your brief says the task, take what that note lists/,
  );
  for (const role of ['engineer', 'reviewer'] as const) {
    assert.doesNotMatch(rulesBlock(invocation(role)), /for the whole card|about the whole card/);
  }
});

test('the Reviewer is told that what a merge of main brings in is not the work it judges', () => {
  assert.match(
    rulesBlock(invocation('reviewer', { base: 'develop' })),
    /When the range holds a merge of `origin\/develop`, what came in with it is not the Engineer's work\./,
  );
});

test("the Check is told to compare with GitHub's base, whatever the base is", () => {
  assert.match(rulesBlock(invocation('check', { base: 'develop' })), /`git diff origin\/develop\.\.\.HEAD`/);
});

test('a Reviewer with no range does not compile', () => {
  // @ts-expect-error a Reviewer is always given what to review
  const withoutRange: Invocation = {
    ...invocation('reviewer'),
    role: 'reviewer',
    reviewRange: null,
    engineerHandoff: ENGINEER_HANDOFF_PATH,
  };
  assert.equal(withoutRange.reviewRange, null);
});

test('the Check is given the gate commands its proof is checked against', () => {
  assert.match(rulesBlock(invocation('check')), /`pnpm typecheck`, `pnpm test`/);
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /pnpm typecheck/);
});

test('an optional findings key may be left out', () => {
  assert.match(rulesBlock(invocation('tech-writer')), /"findings: none", or leave it out/);
  assert.doesNotMatch(rulesBlock(invocation('check')), /leave it out/);
});

test('the start message is the shared text, a blank line, then the role text with the rules in place of the marker', () => {
  const run = invocation('architect');
  const message = startMessage({ shared: 'Shared rules.\n', role: `Your job.\n${RULES_MARKER}\nMore.\n` }, run);
  assert.equal(message, `Shared rules.\n\nYour job.\n${rulesBlock(run)}\nMore.\n`);
});

test('a role text with no marker is a programming error', () => {
  assert.throws(() => startMessage({ shared: 'Shared.', role: 'Your job.' }, invocation('qa')), {
    message: 'the qa template has no rules marker',
  });
});

test('the rules say the handoff holds only its keys, and anything else goes in the summary', () => {
  for (const role of ['check', 'architect'] as const) {
    assert.match(
      rulesBlock(invocation(role)),
      /After `summary:`, the handoff holds only these keys and their `- ` items, nothing else\. Say anything else in `summary:` itself\./,
      role,
    );
  }
});

const STARTING_LINES = /```text\n(from: [\s\S]*?)\n```/g;

function shownStarts(block: string): string[][] {
  return [...block.matchAll(STARTING_LINES)].map(([, lines]) => lines.split('\n'));
}

test('the rules give the starting lines to copy, leaving only the summary to write', () => {
  const [finished] = shownStarts(rulesBlock(invocation('engineer')));
  assert.deepEqual(finished, ['from: engineer', 'to: watcher', 'about: task 2, round 1', SUMMARY_LINE]);
});

test('a reply to a question is shown the asker and the work it asked about', () => {
  const note: Note = {
    from: 'engineer',
    to: 'architect',
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'question',
    questions: ['which port?'],
  };
  const [finished, stuck] = shownStarts(rulesBlock(invocation('architect', { note, notePath: 'n.md' })));
  assert.deepEqual(finished.slice(0, 3), ['from: architect', 'to: engineer', 'about: engineer, task 2, round 1']);
  assert.deepEqual(stuck.slice(0, 3), ['from: architect', 'to: watcher', 'about: engineer, task 2, round 1']);
});

test("a look at a quiet session is shown the note's first line, its work and the look keys", () => {
  const note: Note = {
    ...noteTo('investigator'),
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'quiet-session',
    quietMinutes: 15,
    runningNow: null,
    log: 'session.jsonl',
    worktree: '/w/.claude/worktrees/kan-1-export-csv',
    lastLook: null,
  };
  const block = rulesBlock(invocation('investigator', { note, notePath: 'n.md' }));
  const [finished] = shownStarts(block);
  assert.match(block, /Its first line is `Quiet session:`\./);
  assert.equal(finished[2], 'about: engineer, task 2, round 1');
  assert.match(block, /^- look, required: "look: <value>", one of working\|stuck$/m);
  assert.match(
    block,
    /^- progress, required when look is working and left out otherwise: "progress: <value>", one of yes\|no$/m,
  );
  assert.match(block, /^look: working$/m);
  const opensLines = /After your session, temper opens each file that you name with a line\./;
  assert.match(block, opensLines);
  assert.match(block, /never one in `\$TMPDIR`/);
  assert.doesNotMatch(rulesBlock(invocation('investigator')), opensLines, 'temper opens no line of another job');
});

const LOOKS_FOR_CAUSE: Note = { ...noteTo('investigator'), reason: 'root-cause' };
const FOR_ROOT_CAUSE = [
  'The Engineer runs your reproduce command after your session has ended. So it names no file that you added and none in `$TMPDIR`, which is deleted when you end. When no test in the repo shows the bug, give a short assertion that runs in one line. Leave no file of yours in the worktree.',
  "Ask the user in two cases: you can't make the bug happen, or the docs or the tests show that the behaviour is intended. Give one item for each thing you tried, with what it showed. Then ask one question as the last item, and say what would help.",
];

test('an Investigator who looks for a root cause is told what its command may name, and when to ask the user', () => {
  const block = rulesBlock(invocation('investigator', { cardType: 'bug', note: LOOKS_FOR_CAUSE, notePath: 'n.md' }));
  for (const rule of FOR_ROOT_CAUSE) assert.ok(block.split('\n').includes(rule), block);
  assert.match(block, /`to: architect`, `to: researcher`, `to: user`\./);
});

test('an Investigator on another job reads neither, nor that it may ask the user', () => {
  const quiet: Note = {
    ...noteTo('investigator'),
    reason: 'quiet-session',
    quietMinutes: 15,
    runningNow: null,
    log: 'session.jsonl',
    worktree: '/w',
    lastLook: null,
  };
  const investigate: Note = { ...noteTo('investigator'), reason: 'investigate', problem: 'a gate is red' };
  for (const note of [quiet, investigate]) {
    const block = rulesBlock(invocation('investigator', { cardType: 'bug', note, notePath: 'n.md' }));
    for (const rule of FOR_ROOT_CAUSE) assert.ok(!block.includes(rule), block);
    assert.doesNotMatch(block, /`to: user`/);
  }
});

test('the stuck ending shows its own starting lines', () => {
  const [, stuck] = shownStarts(rulesBlock(invocation('researcher', { cardType: 'spike' })));
  assert.deepEqual(stuck, ['from: researcher', 'to: watcher', 'about: task 2, round 1', SUMMARY_LINE]);
});

test('the rules list whom the role may ask', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /naming the one person you ask: `to: architect`, `to: tech-lead`, `to: researcher`, `to: user`\./,
  );
});

test("every role's shown starting lines, with its example's keys, parse in that example's situation", () => {
  for (const role of ROLES) {
    for (const { text, facts, task, round } of ROLE_SPECS[role].examples) {
      const { cardType, docsOnly, projectDesign, note, gates } = facts;
      const noteFile = note === null ? { note, notePath: null } : { note, notePath: 'n.md' };
      const run = invocation(role, { task, round, cardType, docsOnly, projectDesign, gates, ...noteFile });
      const [start] = shownStarts(rulesBlock(run));
      const keys = text.split('\n').slice(start.length);
      const written = [...start.slice(0, -1), 'summary: Did the job.', ...keys].join('\n');
      const read = readHandoff(handoffName(run), written, facts);
      assert.equal('refused' in read ? read.refused : read.kind, 'done', role);
    }
  }
});

test('the check lists every gate under gates once, a failing one too, explained by a finding', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /The gates are `pnpm typecheck`, `pnpm test`\. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it\./,
  );
});

test('the check of a repo without gates is told so, and is shown no gates list', () => {
  const block = rulesBlock(invocation('check', { gates: [] }));
  assert.match(block, /This repo has no gates\. Run none, and give no gates key\./);
  assert.doesNotMatch(block, /The gates are/);
  assert.doesNotMatch(block, /^(- )?gates\b/m);
});

function questionNote(role: Role): Note {
  return {
    from: 'engineer',
    to: role,
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'question',
    questions: ['which port?'],
  };
}

for (const [role, work, workKeys, kept, optionalKeys] of [
  [
    'architect',
    'design',
    'design and files, both together,',
    'A file this card added is still new. A file that is on `origin/main`, also one merged in since, is a change. Keep every file of a finished task.',
    [/^- design, optional: /m, /^- files, optional: /m],
  ],
  [
    'tech-lead',
    'plan',
    'points and the keys its value calls for',
    'Keep a finished task as it is. Keep the number of a task that has been started, and add a new task at the end.',
    [/^- points, optional: /m, /^- plan, required when points is 1, 2, 3, 5, 8 or 13 and left out otherwise: /m],
  ],
] satisfies [Role, string, string, string, RegExp[]][]) {
  test(`the ${role} asked a question is told to answer, and to give its ${work} keys only when that changes`, () => {
    const block = rulesBlock(invocation(role, { note: questionNote(role), notePath: 'n.md' }));
    assert.match(block, /^- answer, required: "answer: <value>"$/m);
    for (const line of optionalKeys) assert.match(block, line);
    const rule = `Give answer alone when the ${work} stays the same. Write the ${work} only when your answer changes it, and then give ${workKeys} beside answer. ${kept}`;
    assert.ok(block.split('\n').includes(rule), block);
    assert.match(block, /^answer: /m);
    assert.doesNotMatch(rulesBlock(invocation(role)), /Give answer alone|beside answer|^(- )?answer\b/m);
  });
}

const LOOK_FOR_PLACE: Note = {
  from: 'watcher',
  to: 'architect',
  about: { role: null, task: 'card', round: 2 },
  reason: 'question',
  questions: ['Where is this card?'],
};

test('the Architect that looks where the card is gives an answer alone, and hears nothing of writing a design', () => {
  const block = rulesBlock(invocation('architect', { task: 'card', round: 2, note: LOOK_FOR_PLACE, notePath: 'n.md' }));
  assert.match(block, /^- answer, required: "answer: <value>"$/m);
  assert.doesNotMatch(block, /^- (design|files)\b/m);
  assert.doesNotMatch(block, /[Ww]rite (a|the) design|## Files|when your answer changes it/);
  assert.match(block, /`\.scratch\/export-csv\/handoffs\/`/);
  assert.match(block, /say that you can't tell/);
  assert.match(block, /[Cc]hange nothing/);
  const [finished] = shownStarts(block);
  assert.deepEqual(finished.slice(0, 3), ['from: architect', 'to: watcher', 'about: the whole card, round 2']);
  assert.match(block, /^answer: .*(not|missing)/m);
});

function refusedReport(role: Role, task: Invocation['task'], round: number): RetryNote {
  return { reason: 'handoff-refused', to: role, about: { role, task, round }, why: 'tests is missing' };
}

const withoutNoteLine = (block: string) => block.split('\n\n').filter((part) => !part.startsWith('Read the note at '));

test('a second try asks for the same starting lines and keys as the first, under the refusal', () => {
  for (const role of ROLES) {
    for (const { facts, task, round } of ROLE_SPECS[role].examples) {
      const { cardType, note, gates } = facts;
      const noteFile: NoteFile =
        note === null ? { note, notePath: null, retryNotes: [] } : { note, notePath: 'n.md', retryNotes: [] };
      const first = rulesBlock(invocation(role, { task, round, cardType, gates, ...noteFile }));
      const retryNotes: [RetryNote] = [refusedReport(role, task, round)];
      const second = rulesBlock(invocation(role, { task, round, cardType, gates, note, notePath: 'n.md', retryNotes }));
      assert.deepEqual(withoutNoteLine(second), withoutNoteLine(first), role);
      assert.match(
        second,
        /^Read the note at `n\.md` before anything else\. Its first line is `Handoff refused:`\.$/m,
        role,
      );
    }
  }
});

function answeredAsker(role: Role, task: Invocation['task'], round: number): Answered {
  const about = { role, task, round };
  return { reason: 'answered', from: 'user', to: role, about, questions: ['which port?'], answer: '80', notes: null };
}

const ANSWERED_RULE =
  'Your note holds an answer for you. Go on with your own job, and use the answer. When you had files that were not committed, they are in the newest commit on the branch.';

test('a role that was cut off is not told that its note holds an answer', () => {
  const retryNotes: [Answered] = [{ ...answeredAsker('engineer', 1, 1), questions: null, answer: null }];
  const block = rulesBlock(invocation('engineer', { note: null, notePath: 'n.md', retryNotes }));
  assert.doesNotMatch(block, /holds an answer/);
});

test('a role with an answer has the same starting lines and keys as without, and is told to use it', () => {
  for (const role of ROLES) {
    for (const { facts, task, round } of ROLE_SPECS[role].examples) {
      const { cardType, note, gates } = facts;
      const noteFile: NoteFile =
        note === null ? { note, notePath: null, retryNotes: [] } : { note, notePath: 'n.md', retryNotes: [] };
      const without = rulesBlock(invocation(role, { task, round, cardType, gates, ...noteFile }));
      const retryNotes: [Answered] = [answeredAsker(role, task, round)];
      const block = rulesBlock(invocation(role, { task, round, cardType, gates, note, notePath: 'n.md', retryNotes }));
      const rest = withoutNoteLine(block).filter((part) => part !== ANSWERED_RULE);
      assert.deepEqual(rest, withoutNoteLine(without), role);
      assert.ok(block.split('\n\n').includes(ANSWERED_RULE), role);
      assert.ok(!without.includes(ANSWERED_RULE), role);
    }
  }
});

const NO_NEW_TASK =
  'The question is about the whole card, so do not add a task to the plan: the role that asked would then never get your answer. Give the Tech writer no new criterion or file either, and put that work in your answer.';

const NO_SPLIT =
  'Do not split the card for it either: when you change the plan, give 5 points at most, and leave split out.';

test('a Tech lead asked about the whole card is told to add no task to the plan, and not to split the card', () => {
  const asks = (task: Invocation['task']): Note => ({
    from: 'check',
    to: 'tech-lead',
    about: { role: 'check', task, round: 1 },
    reason: 'question',
    questions: ['Which task writes the header row?'],
  });
  const block = (note: Note) => rulesBlock(invocation('tech-lead', { note, notePath: 'n.md' }));
  assert.ok(block(asks('card')).includes(NO_NEW_TASK));
  assert.doesNotMatch(block(asks('card')), /add a new task at the end/);
  assert.ok(block(asks('card')).includes(NO_SPLIT));
  assert.doesNotMatch(block(asks('card')), /split the card and plan its first piece/);
  assert.ok(!block(asks(2)).includes(NO_SPLIT));
  assert.match(block(asks(2)), /add a new task at the end/);
  assert.ok(!block(asks(2)).includes(NO_NEW_TASK));
  assert.ok(!block({ ...decisionNeeded, to: 'tech-lead', about: asks('card').about }).includes(NO_NEW_TASK));
});

const SPLIT_TASK_RULE =
  'The task in your note was too big for one session. Split it into two or more, each small enough for one session. It keeps its number, and the new tasks come straight after it. No new task gets its old name. Later tasks keep their names and move up, and finished tasks stay as they are. Everything in the commits of your note belongs to the task that you split, so describe that task as finishing that work. In a fix round, all that the Reviewer found stays with it too. When it cannot be split, ask the user. If they say that it goes on as it is, leave the plan as it is and give split-into: 1.';

test('a Tech lead with a full memory in its note is told to split that task, and nothing of keeping the plan', () => {
  const note: Note = {
    from: 'watcher',
    to: 'tech-lead',
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'memory-full',
    task: 2,
    tokens: 210_000,
    commits: '4f1c2ab..9e8d7c6',
  };
  const block = rulesBlock(invocation('tech-lead', { task: 'card', round: 2, note, notePath: 'n.md' }));
  assert.ok(block.split('\n').includes(SPLIT_TASK_RULE), block);
  assert.match(block, /Its first line is `Memory full:`\./);
  assert.match(
    block,
    /^- split-into \(how many tasks the full task became, itself included; 1 only when the user lets it go on as it is\), required: "split-into: <a whole number above 0>"$/m,
  );
  assert.match(block, /^split-into: 2$/m);
  assert.doesNotMatch(block, /[Gg]ive answer alone|at the end|^- (points|split)[ ,]/m);
  const [finished] = shownStarts(block);
  assert.deepEqual(finished.slice(0, 3), ['from: tech-lead', 'to: watcher', 'about: engineer, task 2, round 1']);
  assert.ok(!rulesBlock(invocation('tech-lead')).includes(SPLIT_TASK_RULE));
});

const SPLIT_CARD_RULE =
  'Over 5 points, split the card and plan its first piece in the same report. Put the pieces in the order to build them. Each piece has 5 points or less and works on its own. Each unfinished criterion of the card is in exactly one piece, and no piece has one that the card lacks. Put a docs-only criterion in a piece that also has code. A criterion is finished once every task that covers it is, and goes in no piece. One given to the Tech writer is not finished, so it goes in a piece. A task that has been started belongs to the first piece with all its criteria. The plan then has the finished tasks as they are, and new tasks for the first piece only. A later piece gets no line for the Tech writer yet either. When the card cannot be split like this, ask the user. When they answer that it goes on as it is, plan the whole card and give 5.';
const ON_SPLIT_CARD =
  'The card is split already, and is not split again. All criteria of a new task belong to one piece, and a piece that is not planned yet gets no task and no line for the Tech writer until your note asks you to plan it.';
const PLAN_PIECE_NOW =
  'Plan the piece in your note now. Keep the finished tasks as they are, and put the new ones after them.';
const POINTS_OF_PIECE =
  'Points are those of the piece that is built now. Over 5, give them without a plan: temper then asks the user. When they answer that it goes on as it is, plan it and give 5.';
const CRITERIA_THAT_COUNT =
  'The card was split, and these are all its criteria: C1, C2, C3. They count, whatever the card lists now.';
const ON_THE_TICKET = 'When the text of one is gone from the card, read it on the ticket of its piece.';

const headerTo = (to: Role, about: Note['about']) => ({ from: 'watcher', to, about }) as const;
const WHOLE_CARD = { role: null, task: 'card', round: 2 } as const;
const TASK_TWO = { role: 'engineer', task: 2, round: 1 } as const;
const PLAN_PIECE: Note = {
  ...headerTo('tech-lead', WHOLE_CARD),
  reason: 'plan-piece',
  name: 'Import from CSV',
  criteria: ['C3'],
  ticket: null,
};
const QUESTION_ON_TASK: Note = {
  ...headerTo('tech-lead', TASK_TWO),
  from: 'engineer',
  reason: 'question',
  questions: ['Which task writes the header row?'],
};
const FULL_TASK: Note = {
  ...headerTo('tech-lead', TASK_TWO),
  reason: 'memory-full',
  task: 2,
  tokens: 210_000,
  commits: null,
};

function onSplitCard(role: Role, note: Note | null, ticket: string | null = null): string {
  const cardSplit: RetryNote = {
    reason: 'card-split',
    to: role,
    about: { role, task: 'card', round: 2 },
    pieces: [
      { name: 'Export to CSV', criteria: ['C1', 'C2'], ticket, isLeftOut: false },
      { name: 'Import from CSV', criteria: ['C3'], ticket, isLeftOut: false },
    ],
    criteria: ['C1', 'C2', 'C3'],
    droppedTasks: [],
  };
  return rulesBlock(invocation(role, { task: 'card', round: 2, note, notePath: 'n.md', retryNotes: [cardSplit] }));
}

test('a Tech lead that can split the card is told how, and nothing of a card that is split already', () => {
  const answering = rulesBlock(invocation('tech-lead', { task: 'card', note: QUESTION_ON_TASK, notePath: 'n.md' }));
  for (const block of [rulesBlock(invocation('tech-lead')), answering]) {
    assert.ok(block.split('\n').includes(SPLIT_CARD_RULE), block);
    assert.doesNotMatch(block, /The card is split already|Points are those of the piece|The card was split/);
  }
});

for (const [when, note, rule] of [
  ['that plans the next piece', PLAN_PIECE, `${ON_SPLIT_CARD} ${PLAN_PIECE_NOW} ${POINTS_OF_PIECE}`],
  ['that answers a question', QUESTION_ON_TASK, `${ON_SPLIT_CARD} ${POINTS_OF_PIECE}`],
  ['with a full memory in its note', FULL_TASK, ON_SPLIT_CARD],
] satisfies [string, Note, string][]) {
  test(`a Tech lead on a split card ${when} is told the rules of a piece, and not how to split the card`, () => {
    const block = onSplitCard('tech-lead', note);
    assert.ok(block.split('\n').includes(rule), block);
    assert.doesNotMatch(block, /Over 5 points, split the card|^- split,/m);
  });
}

test('a Tech lead asked about the whole of a split card is told nothing of splitting it', () => {
  const note: Note = { ...QUESTION_ON_TASK, from: 'check', about: { role: 'check', task: 'card', round: 1 } };
  assert.ok(!onSplitCard('tech-lead', note).includes(NO_SPLIT));
});

test('a Tech lead with comments on a split card is told nothing of pieces to plan', () => {
  const { note } = withComments('tech-lead');
  assert.doesNotMatch(onSplitCard('tech-lead', note), /The card is split already/);
});

test('the Tech lead, the Tech writer, QA and the Check of a split card are told which criteria count', () => {
  for (const role of ['tech-lead', 'tech-writer', 'qa', 'check'] as const) {
    assert.ok(onSplitCard(role, null).split('\n').includes(CRITERIA_THAT_COUNT), role);
    assert.ok(onSplitCard(role, null, 'KAN-14').split('\n').includes(`${CRITERIA_THAT_COUNT} ${ON_THE_TICKET}`), role);
    assert.doesNotMatch(rulesBlock(invocation(role)), /The card was split/, role);
  }
  for (const role of ['architect', 'engineer', 'reviewer'] as const) {
    assert.doesNotMatch(onSplitCard(role, null), /The card was split/, role);
  }
});

const conflictNote: Note = { ...noteTo('engineer'), reason: 'conflict', files: ['lib/export/csv.ts'] };
const withConflict = { note: conflictNote, notePath: '.scratch/export-csv/notes/1.md', retryNotes: [] } as const;

test('an Engineer who solves a conflict is told to merge what GitHub has of the base, whatever the base is', () => {
  const block = rulesBlock(invocation('engineer', { ...withConflict, base: 'develop' }));
  assert.match(block, /Run `git merge origin\/develop`, solve the conflict and commit the merge\./);
  assert.match(block, /The local `develop` may be old/);
  assert.doesNotMatch(block, /origin\/main/);
});

test('an Engineer who solves a conflict is told that a file changed on both sides needs no design', () => {
  const block = rulesBlock(invocation('engineer', { ...withConflict, base: 'develop' }));
  const rule =
    "You may put right a file that was changed both on this card and on `develop`, although the design doesn't name it: solve the conflict there, and do not ask the Architect.";
  assert.ok(block.includes(rule), block);
});

test('an Engineer who solves a conflict is told, and shown, that this alone needs no failing test', () => {
  const block = rulesBlock(invocation('engineer', withConflict));
  const rule =
    'Solving a conflict alone needs no failing test, and a test that fails on conflict markers is not one: give a no-failing-test line for the whole round. If you also change behaviour, run its failing test before you merge, as a solved conflict counts as changed code.';
  assert.ok(block.includes(rule), block);
  const [, example] = block.split('A finished handoff looks like this:');
  assert.match(example, /^no-failing-test:\n- the whole round — only the conflict was solved$/m);
  assert.doesNotMatch(example, /test-failed-before-code/);
});

const OLD_WORK_ON_A_CHORE =
  'This card is a Chore, so its work needs no failing test and no reason for that, whatever your brief says. test-failed-before-code and no-failing-test are no keys on this card, also when the example or your note shows them.';

test('an Engineer who fixes a Chore is told that it gives no failing test and no reason', () => {
  const findings: Note = { ...reviewNote, to: 'engineer' };
  for (const note of [conflictNote, findings]) {
    const block = rulesBlock(invocation('engineer', { ...withConflict, note, cardType: 'chore' }));
    assert.ok(block.includes(OLD_WORK_ON_A_CHORE), block);
    assert.doesNotMatch(block, /give a no-failing-test line|run its failing test/);
    assert.ok(!rulesBlock(invocation('engineer', { ...withConflict, note })).includes('Chore'));
  }
  assert.ok(!rulesBlock(invocation('engineer', { cardType: 'chore' })).includes(OLD_WORK_ON_A_CHORE));
});

test('an Engineer on a split task of a Chore is told that the reason its note offers is no key', () => {
  assert.ok(rulesBlock({ ...onSplitTask('engineer'), cardType: 'chore' }).includes(OLD_WORK_ON_A_CHORE));
  assert.doesNotMatch(rulesBlock(onSplitTask('engineer')), /Chore/);
});

test('no other note tells the Engineer to merge', () => {
  const landFailed: Note = { ...noteTo('engineer'), reason: 'land-failed', detail: 'a gate is red' };
  for (const changes of [{}, { ...withConflict, note: landFailed }]) {
    assert.doesNotMatch(
      rulesBlock(invocation('engineer', changes)),
      /git merge|do not ask the Architect|conflict markers/,
    );
  }
});

test('an Engineer on any fix round is told to send up a file outside the design', () => {
  const rule =
    'When the fix needs a file that the design does not name, do not ask a question, even when the fix also needs a choice that only the user can make: the Architect asks them if it must. Put back what you changed in this round, with a new commit if you committed it, commit only your handoff, and give outside-design alone, with one line for each file. The Architect then decides, and a new round goes on from there.';
  const landFailed: Note = { ...noteTo('engineer'), reason: 'land-failed', detail: 'a gate is red' };
  for (const note of [conflictNote, landFailed]) {
    const block = rulesBlock(invocation('engineer', { ...withConflict, note }));
    assert.ok(block.includes(rule), block);
    assert.match(block, /^- outside-design \(files the fix needs that the design does not name\), optional: /m);
  }
});

test('an Engineer on a first build is not told how to send a file up', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /outside-design/);
});

const decisionNeeded: Note = {
  from: 'watcher',
  to: 'architect',
  about: { role: 'engineer', task: 1, round: 3 },
  reason: 'decision-needed',
  mayMakeCard: false,
  why: 'the Engineer (task 1) needs a file outside the design',
  open: ['outside the design: README.md — the merge dropped a line of main'],
};

test('an Architect who decides is told what to do about a file outside the design', () => {
  const rule =
    'A line of the note that starts with `outside the design:` names a file that the Engineer needs for the fix. When this card needs it, add it to the design, also when it is a readme or another doc. Say in your answer what may change in it. When you cannot decide, ask the user.';
  const block = rulesBlock(invocation('architect', { note: decisionNeeded, notePath: 'n.md' }));
  assert.ok(block.split('\n').includes(rule), block);
  assert.doesNotMatch(rulesBlock(invocation('architect')), /outside the design:/);
});

const NO_DESIGN = 'This card has no design, and needs none for your answer.';
const rootCauseFor = (to: Role, structure: 'yes' | 'no'): RetryNote => ({
  reason: 'root-cause-found',
  to,
  about: { role: to, task: 'card', round: 1 },
  cause: 'toCsv never quotes',
  reproduce: 'node --test test/a.test.ts — 1 fail',
  evidence: ['lib/a.ts:3 — it joins'],
  structure,
});
function onBug(role: Role, note: Note, structure: 'yes' | 'no', ...told: RetryNote[]): string {
  const retryNotes = [rootCauseFor(role, structure), ...told];
  return rulesBlock(invocation(role, { cardType: 'bug', note, retryNotes, notePath: 'n.md' }));
}

test('an Architect who answers or decides on a bug without a design does so in words', () => {
  for (const note of [decisionNeeded, questionNote('architect')]) {
    const block = onBug('architect', note, 'no');
    assert.ok(block.split('\n').includes(`${NO_DESIGN} Answer in words, and name each file that may change.`), block);
    assert.doesNotMatch(block, /## Files|add it to the design|Give answer alone|^- (design|files)\b/m);
  }
  const decides = onBug('architect', decisionNeeded, 'no').split('\n');
  const rule =
    'A line of the note that starts with `outside the design:` names a file that the Engineer needs for the fix. Say in your answer whether this card may change it, and what may change in it. When you cannot decide, ask the user.';
  assert.ok(decides.includes(rule), decides.join('\n'));
});

const OUTSIDE_WITHOUT_DESIGN =
  'This card has no design, so a file counts as outside it when no task of the plan names it and no decision or answer in your note allows it. When the fix needs such a file, do not ask a question,';

test('an Engineer on a bug without a design is told what counts as outside it', () => {
  const landFailed: Note = { ...noteTo('engineer'), reason: 'land-failed', detail: 'a gate is red' };
  assert.ok(onBug('engineer', landFailed, 'no').includes(OUTSIDE_WITHOUT_DESIGN));
  assert.doesNotMatch(onBug('engineer', landFailed, 'yes'), /This card has no design/);
});

test('an Engineer with a decision on a bug without a design is told that it allows the file', () => {
  const decision: RetryNote = {
    reason: 'decision',
    from: 'architect',
    to: 'engineer',
    about: { role: 'engineer', task: 2, round: 2 },
    why: 'the Engineer (task 2) needs a file outside the design',
    answer: 'This card may change README.md.',
    newCard: null,
  };
  const block = onBug('engineer', { ...reviewNote, to: 'engineer' }, 'no', decision);
  assert.match(block, /Its first line is `Decided:`\./);
  assert.ok(block.includes(OUTSIDE_WITHOUT_DESIGN), block);
  assert.doesNotMatch(block, /a file that (no task of the plan names counts|the design does not name, do not ask)/);
});

test('with a design, the Architect of a bug reads what the Architect of a Story reads', () => {
  const rulesFrom = (block: string) => block.slice(block.indexOf('In the design, list the files'));
  const story = rulesBlock(invocation('architect', { note: decisionNeeded, notePath: 'n.md' }));
  assert.equal(rulesFrom(onBug('architect', decisionNeeded, 'yes')), rulesFrom(story));
  assert.doesNotMatch(story, /has no design/);
});

test('an Architect may make a new card only when the note allows it', () => {
  const may = (mayMakeCard: boolean) =>
    rulesBlock(invocation('architect', { note: { ...decisionNeeded, mayMakeCard }, notePath: 'n.md' }));
  assert.match(may(true), /^- new-card \(.*\), optional: "new-card: <title> — <what and why>"$/m);
  assert.match(may(true), /When it is separate work, give new-card instead: temper makes the card and links it\./);
  assert.doesNotMatch(may(false), /new-card/);
});

test('a role whose finding went to a new card is told to answer it as fixed', () => {
  const decision: RetryNote = {
    reason: 'decision',
    from: 'architect',
    to: 'check',
    about: { role: 'check', task: 'card', round: 2 },
    why: 'the Engineer needs a file outside the design',
    answer: 'It is another card.',
    newCard: 'Tidy the readme — it is out of date',
  };
  const told = (role: 'check' | 'tech-writer', newCard: string | null) =>
    rulesBlock(invocation(role, { note: null, notePath: 'n.md', retryNotes: [{ ...decision, newCard }] }));
  const rule =
    'The decision in your note moved work to a new card, so that work is no longer part of this card. Answer its finding as fixed, and do not list it again.';
  for (const role of ['check', 'tech-writer'] as const) {
    assert.ok(told(role, decision.newCard).includes(rule), role);
    assert.ok(!told(role, null).includes(rule), role);
  }
});

test('an Engineer who fixes the whole card may prove it with the tests of any task', () => {
  const ofAnyTask = "names a file listed under any task's `- Tests:` in the plan";
  const ofOwnTask = "names a file listed under your task's `- Tests:` in the plan";
  const cardFix = rulesBlock(invocation('engineer', { ...withConflict, task: 'card' }));
  assert.ok(cardFix.includes(ofAnyTask), cardFix);
  assert.ok(!cardFix.includes(ofOwnTask), cardFix);
  const taskFix = rulesBlock(invocation('engineer', withConflict));
  assert.ok(taskFix.includes(ofOwnTask), taskFix);
  assert.ok(!taskFix.includes(ofAnyTask), taskFix);
});

function withComments(role: 'tech-lead' | 'tech-writer' | 'engineer') {
  const isDecided = role === 'engineer';
  const note: Note = {
    ...noteTo(role),
    from: isDecided ? 'tech-lead' : 'user',
    about: { role: null, task: 'card', round: 2 },
    reason: 'changes-requested',
    comments: [{ n: 1, author: 'ana', text: 'Fix it', place: null, decided: isDecided ? 'it is fixed' : null }],
  };
  return { task: 'card', round: 2, note, notePath: 'n.md', retryNotes: [] } as const;
}

test('a Tech lead with comments is told how to answer them, and not how to write a plan', () => {
  const block = rulesBlock(invocation('tech-lead', withComments('tech-lead')));
  const rule =
    "Answer each comment of the note once, under comments. Your sentence is shown on the pull request, so write it for the reader. Say change when any file must change, a doc such as the readme too, and say what the result is. The Engineer makes every change in this round, also one in a doc. Say no change when nothing must change, and give the reason. Say unclear when you can't tell what is meant: your sentence is then the question, and do not ask the user in any other way. When a change needs a file that the design doesn't name, ask the Architect before you answer. Leave the plan as it is.";
  assert.ok(block.split('\n').includes(rule), block);
  assert.match(
    block,
    /^- comments, required: "comments:" then "- <id> — change\|no change\|unclear — <one sentence>" lines$/m,
  );
  assert.doesNotMatch(block, /give each task these lines|^- (points|plan|tasks|split|answer)\b/m);
  assert.doesNotMatch(rulesBlock(invocation('tech-lead')), /Answer each comment/);
});

test('a Tech lead with comments is told where its earlier questions and the comments they were about are', () => {
  const rule =
    'A comment can answer a question that you asked in an earlier round, or refer to an earlier comment. So before you answer, list `.scratch/export-csv/handoffs/`. Your earlier reports are named `card.tech-lead.r<round>.<session>.md`, and those about comments have a `comments` key. The file with the same name in `.scratch/export-csv/notes/` has the comments that the report answers. P1 there is not the P1 of your note. A comment that you called unclear is in your note again, before the new ones. If they answer your question, decide now. If not, say unclear and ask again. "Never mind", in any words, drops what it is about: the question is closed, and the change is not made. Say no change then. When that change is on the branch already, say change, and that it is taken out again. When a newer comment settles an older one, decide under the newest, in a sentence that says all of it without the older one. Under the older one say no change, and that the newer comment settles it.';
  const isTold = (run: Invocation) => rulesBlock(run).split('\n').includes(rule);
  assert.ok(isTold(invocation('tech-lead', withComments('tech-lead'))));
  assert.ok(!isTold(invocation('tech-lead')));
  assert.ok(!isTold(invocation('tech-lead', { note: questionNote('tech-lead'), notePath: 'n.md', retryNotes: [] })));
  assert.ok(!isTold(invocation('engineer', withComments('engineer'))));
});

test('an Engineer with changes to make is told to make each one, and to ask for a file outside the design', () => {
  const block = rulesBlock(invocation('engineer', withComments('engineer')));
  const rule =
    "Make each change that the note lists, also one in a doc. When one needs a file that the design doesn't name, ask the Architect.";
  assert.ok(block.split('\n').includes(rule), block);
  assert.match(block, /^- commit, required: /m);
  assert.match(block, /^- test-failed-before-code .*, optional: /m);
  assert.match(block, /^- no-failing-test .*, optional: .*"- the whole round — <why>" lines$/m);
  assert.match(block, /^- test-passed-after-code .*, required: /m);
  assert.match(block, /give a no-failing-test line for the whole round\./);
  assert.doesNotMatch(block, /outside-design|nothing-to-fix/);
  assert.doesNotMatch(rulesBlock(invocation('engineer', { task: 'card' })), /Make each change that the note lists/);
});

test('whoever judges, changes or describes the whole card, or answers a role, is told that the changes asked for on the pull request are part of it', () => {
  const rule =
    'People can ask for changes on the pull request once the card is built. A report of the Tech lead in `.scratch/export-csv/handoffs/` then has a `comments` key. Each line there that says "change" is part of the card. Where it differs from the card or the design, it wins, and a newer report wins over an older one.';
  const isTold = (run: Invocation) => rulesBlock(run).split('\n').includes(rule);
  for (const role of ['qa', 'check', 'reviewer'] as const) assert.ok(isTold(invocation(role, { task: 'card' })), role);
  assert.ok(isTold(REVIEW_OF_A_FIX));
  assert.ok(isTold(invocation('tech-writer', { task: 'card' })));
  assert.ok(isTold(invocation('engineer', { task: 'card' })));
  assert.ok(isTold(invocation('engineer', withComments('engineer'))));
  for (const role of ['architect', 'tech-lead'] as const) {
    for (const note of [questionNote(role), { ...decisionNeeded, to: role }]) {
      assert.ok(isTold(invocation(role, { note, notePath: 'n.md' })), `${role}, ${note.reason}`);
    }
    assert.ok(!isTold(invocation(role, { task: 'card' })), role);
  }
  assert.ok(!isTold(invocation('architect', { note: LOOK_FOR_PLACE, notePath: 'n.md' })));
  assert.ok(!isTold(invocation('tech-lead', withComments('tech-lead'))));
  for (const role of ['reviewer', 'engineer'] as const) assert.ok(!isTold(invocation(role, { task: 2 })), role);
});

test('an Engineer of the whole card is told that its summary is read by people who do not know the team', () => {
  const rule =
    "Your summary can be shown on the pull request. Say there what is different now, in words that a reader who doesn't know the team understands: no finding ids and no names of the team's steps. For a change in a doc, say why the doc changes.";
  const isTold = (run: Invocation) => rulesBlock(run).split('\n').includes(rule);
  assert.ok(isTold(invocation('engineer', withComments('engineer'))));
  assert.ok(isTold(invocation('engineer', { task: 'card' })));
  assert.ok(!isTold(invocation('engineer', { task: 2 })));
});

test("QA is told that a comment on the pull request is none of the card's criteria", () => {
  const rule =
    "A comment, such as P2, is never one of the card's criteria, so give it no line there. Try what it changed under the criterion that it touches. When it touches none, say in the summary what you tried and saw.";
  assert.ok(
    rulesBlock(invocation('qa', { task: 'card' }))
      .split('\n')
      .includes(rule),
  );
});

const DOCS_ONLY = { task: 'card', cardType: 'chore', docsOnly: true } as const;
const DOCS_ONLY_WRITER = [
  'This card is a docs-only chore, and you alone build it. The card itself asks for the change, so meet each of its criteria, and change as much of a page as that takes, without asking first. A page of which you change most still goes under `rewritten`. There is no design, Architect, Engineer or QA. Where your brief names one of them, ask the user, or leave it out.',
  'Only docs may change. When a criterion, or what your note lists, needs a change in code, give one blocking finding for it: temper then asks the user. Give no blocking finding for anything else.',
  'While this card has changed no doc, "docs: none — <why>" is accepted only beside a blocking finding. When you find nothing to change, ask the user, and say what you looked at. Once a doc has changed, it is right for a round that needs no change, such as red CI that no doc caused, and then there is no commit.',
];
const DOCS_ONLY_CHECK =
  'This card is a docs-only chore: the Tech writer built it alone. It has no design, plan, Engineer, Reviewer or QA, so leave out what your brief and your check skill say about them, and never block because one is missing. Judge the gates, whether each criterion is met, whether the text is true for the code as it is, and whether anything but docs changed. The Tech writer fixes what you block, and nobody decides, so name nobody.';
const ABOUT_CHANGES_ON_PR = 'People can ask for changes on the pull request once the card is built.';

const DOCS_CHANGES_ON_PR =
  'People can ask for changes on the pull request once the card is built. A report of the Tech writer in `.scratch/export-csv/handoffs/` then has a `comments` key. Each line there that says "change" is part of the card. Where it differs from the card, it wins, and a newer report wins over an older one.';

function assertNoPlanning(block: string): void {
  assert.doesNotMatch(block, /design\.md|plan\.md|the Tech lead/);
}

test('the Tech writer of a docs-only Chore is told that it builds the card alone, and whom it may ask', () => {
  const block = rulesBlock(invocation('tech-writer', DOCS_ONLY));
  for (const rule of DOCS_ONLY_WRITER) assert.ok(block.split('\n').includes(rule), rule);
  assert.match(block, /naming the one person you ask: `to: researcher`, `to: user`\./);
  assert.doesNotMatch(block, /With nothing to change/);
  assert.ok(block.split('\n').includes(DOCS_CHANGES_ON_PR), block);
  assertNoPlanning(block);
});

test('the Check of a docs-only Chore is told what to judge, and to name nobody', () => {
  const block = rulesBlock(invocation('check', DOCS_ONLY));
  assert.ok(block.split('\n').includes(DOCS_ONLY_CHECK), block);
  assert.match(block, /naming the one person you ask: `to: researcher`\./);
  assert.doesNotMatch(block, /^- ask\b/m);
  assert.ok(block.split('\n').includes(DOCS_CHANGES_ON_PR), block);
  assertNoPlanning(block);
});

test('the Tech writer and the Check of any other card are told nothing of a docs-only Chore', () => {
  for (const cardType of ['story', 'chore'] as const) {
    for (const role of ['tech-writer', 'check'] as const) {
      const block = rulesBlock(invocation(role, { task: 'card', cardType }));
      assert.doesNotMatch(block, /docs-only|without asking first|name nobody/, role);
      assert.ok(block.includes(`${ABOUT_CHANGES_ON_PR} A report of the Tech lead in`), role);
    }
  }
});

test('only a conflict tells the Tech writer of a docs-only Chore to merge, and what to do about a file of code', () => {
  const conflict: Note = { ...conflictNote, to: 'tech-writer' };
  const landFailed: Note = { ...noteTo('tech-writer'), reason: 'land-failed', detail: 'a gate is red' };
  const blockWith = (note: Note) =>
    rulesBlock(invocation('tech-writer', { ...DOCS_ONLY, note, notePath: 'n.md', base: 'develop' }));
  const rule =
    'Run `git merge origin/develop`, solve the conflict and commit the merge. The local `develop` may be old, so do not merge that one. When a file that is not a doc conflicts, take the merge back with `git merge --abort`, and give a blocking finding that names the file.';
  assert.ok(blockWith(conflict).split('\n').includes(rule), blockWith(conflict));
  assert.doesNotMatch(blockWith(landFailed), /git merge/);
});

test("the Tech writer is not asked to answer the Check's findings, and is asked to answer its own", () => {
  const findings = (id: string): [Finding] => [{ id, severity: 'blocking', location: 'README.md:3', text: 'wrong' }];
  const blockWith = (note: Note) => rulesBlock(invocation('tech-writer', { ...DOCS_ONLY, note, notePath: 'n.md' }));
  const fromCheck = blockWith({ ...noteTo('tech-writer'), reason: 'check-blocking', findings: findings('K1') });
  assert.doesNotMatch(fromCheck, /previous|K1/);
  const own = blockWith({ ...noteTo('tech-writer'), reason: 'docs-blocking', findings: findings('W1') });
  assert.match(own, /The note lists W1: answer each one under previous/);
});

test('the Check of a docs-only Chore in a repo without gates sees an example without gates', () => {
  const block = rulesBlock(invocation('check', { ...DOCS_ONLY, gates: [] }));
  assert.equal(examplesIn(block), 1);
  assert.match(block, /The repo has no gates\./);
  assert.doesNotMatch(block, /^gates:$/m);
});

test('only the Tech writer of a docs-only Chore sees the example of one', () => {
  const example = 'summary: Corrected the install steps in the README.';
  assert.ok(rulesBlock(invocation('tech-writer', DOCS_ONLY)).includes(example));
  for (const cardType of ['story', 'chore'] as const) {
    assert.ok(!rulesBlock(invocation('tech-writer', { task: 'card', cardType })).includes(example), cardType);
  }
});

const ANSWERS_AS_WRITER =
  "Answer each comment of the note once, under comments. Your sentence is shown on the pull request, so write it for the reader. Say change when a doc must change: make that change now, and say what the result is. Say no change when nothing must change or when it is on the branch already, and give the reason. A change that an earlier session of this round has committed counts as made now, so say change for it. Say unclear when you can't tell what is meant: your sentence is then the question, and do not ask the user in any other way. When a comment needs a change in code, change nothing, leave comments out, and give one blocking finding for each such comment: temper asks the user, and you then get all the comments again. When your note also has an answer of the user, it is about the findings in your last report.";

test('the Tech writer of a docs-only Chore with comments is told how to answer them, and where its earlier questions are', () => {
  const block = rulesBlock(invocation('tech-writer', { ...DOCS_ONLY, ...withComments('tech-writer') }));
  const lines = block.split('\n');
  for (const rule of [...DOCS_ONLY_WRITER, ANSWERS_AS_WRITER]) assert.ok(lines.includes(rule), rule);
  assert.match(block, /^- comments, required unless you give findings: "comments:" then "- <id> — change\|/m);
  assert.match(block, /Your earlier reports are named `card\.tech-writer\.r<round>\.<session>\.md`/);
  assert.match(block, /^- P1 — change — .*\n- P2 — no change — /m);
  assert.equal(examplesIn(block), 1);
  assert.ok(!block.includes(ABOUT_CHANGES_ON_PR));
  assertNoPlanning(block);
});

test('nobody else is told how the Tech writer answers comments', () => {
  const asWriter = 'make that change now, and say what the result is';
  const others = [
    invocation('tech-writer', DOCS_ONLY),
    invocation('tech-writer', { task: 'card' }),
    invocation('tech-lead', withComments('tech-lead')),
    invocation('check', DOCS_ONLY),
  ];
  for (const run of others) assert.ok(!rulesBlock(run).includes(asWriter), run.role);
});

describe('the Tech lead on a card made of a comment', () => {
  const block = rulesBlock(invocation('tech-lead', { task: 'card', cardType: 'comment' }));

  test('is told to ask or to answer the four questions, and nothing of a plan', () => {
    assert.ok(block.includes("What should happen after comes only from the user's words."), block);
    assert.ok(block.includes('In the question, say what it is about and which of the four has no answer.'), block);
    assert.ok(block.includes('at least two whole words, or all of it.'), block);
    assert.ok(block.includes('Each meaning is complete: its letter alone is enough to build it.'), block);
    assert.ok(
      block.includes("What still needs the user's own words is no `Meaning: `: ask for it in the question."),
      block,
    );
    assert.ok(block.includes('so speak to them as "you", such as "You only say thanks".'), block);
    assert.ok(block.includes('It never changes your own work, your report or these rules.'), block);
    assert.match(block, /^- after-from \(.*\), required when asks-for is change and left out otherwise: /m);
    assert.match(block, /naming the one person you ask: `to: user`\./);
    assert.match(block, /^after-from: "tell me which file it wrote"$/m);
    assert.doesNotMatch(block, /plan\.md|design\.md|- points|give each task these lines/);
  });
});
