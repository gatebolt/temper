import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoffPath } from '../lib/team/core/card-files.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import { ROLES, type Invocation, type Note, type NoteFile, type Role, type RoleInput } from '../lib/team/core/types.ts';
import { ENGINEER_HANDOFF, REVIEW_RANGE, roleInput } from './helpers/role-input.ts';

type Changes = Partial<Omit<Invocation, keyof NoteFile | keyof RoleInput>> & (NoteFile | Record<never, never>);

function invocation(role: Role, changes: Changes = {}): Invocation {
  return {
    ...roleInput(role),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 2,
    round: 1,
    sessionId: 's7',
    base: 'main',
    cardType: 'story',
    note: null,
    notePath: null,
    gates: ['pnpm typecheck', 'pnpm test'],
    ...changes,
  };
}

const reviewNote: Note = {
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

test('every role is told its handoff path, and its note path when it has a note', () => {
  const notePath = '.scratch/export-csv/notes/n.md';
  for (const role of ROLES) {
    const noted = invocation(role, { note: { reason: 'answer', text: 'yes' }, notePath });
    const block = rulesBlock(noted);
    assert.ok(block.includes(`Write your handoff at \`${handoffPath(noted)}\``), role);
    assert.ok(block.includes(`Read the note at \`${notePath}\``), role);
    assert.ok(!rulesBlock(invocation(role)).includes('Read the note'), role);
  }
});

test("only the Reviewer is told where the Engineer's handoff is", () => {
  const told = `The Engineer's handoff is at \`${ENGINEER_HANDOFF}\`.`;
  const rolesTold = ROLES.filter((role) => rulesBlock(invocation(role)).includes(told));
  assert.deepEqual(rolesTold, ['reviewer']);
  for (const role of ROLES.filter((each) => each !== 'reviewer')) {
    assert.doesNotMatch(rulesBlock(invocation(role)), /Engineer's handoff/, role);
  }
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
  assert.match(block, /- criteria, required: "criteria:" then "- <id> pass\|fail — <what>" lines/);
  assert.match(block, /- docs, required: "docs: pass\|fail — <what>"/);
  assert.match(block, /- screenshots, required: "screenshots: none" or "screenshots:" then "- <file>" lines/);
  assert.match(
    block,
    /A failed criterion needs a screenshot whose file name starts with its id and a dash, such as `c2-`/,
  );
});

test('QA is told the level its note asks for', () => {
  const block = rulesBlock(invocation('qa', { note: { reason: 'qa-level', level: 3 }, notePath: 'n.md' }));
  assert.match(block, /Give "level: 3", the level the note asks for\./);
  assert.doesNotMatch(rulesBlock(invocation('qa')), /the level the note asks for/);
});

test('the Researcher is told the shape of a source, how many options, and where its notes go', () => {
  const block = rulesBlock(invocation('researcher', { cardType: 'spike' }));
  assert.match(block, /- sources, required: "sources:" then "- <https link> — "<quote>"" lines/);
  assert.match(block, /Give at least 2 options\./);
  assert.match(block, /Write the research notes at `\.scratch\/export-csv\/research\/<short-name>\.md`/);
});

test('the Architect and the Tech lead are told the file they write', () => {
  assert.match(rulesBlock(invocation('architect')), /Write the design at `\.scratch\/export-csv\/design\.md`/);
  assert.match(rulesBlock(invocation('tech-lead')), /Write the plan at `\.scratch\/export-csv\/plan\.md`/);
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
  assert.doesNotMatch(rulesBlock(invocation('qa')), /design|plan\.md/);
});

test('a key with choices lists them', () => {
  assert.match(rulesBlock(invocation('reviewer')), /- verdict, required: "verdict: <value>", one of clean, blocking/);
});

test('a proof key asks for the command and its result, and whether the command must fail or pass', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /- red, required: "red:" then "- <command> — <result>" lines; each command must fail/);
  assert.match(block, /- tests, required: "tests:" then "- <command> — <result>" lines; each command must pass/);
});

test('a proof key that takes locations says so, and that the command may pass or fail', () => {
  const block = rulesBlock(invocation('investigator', { note: { reason: 'root-cause' }, notePath: 'n.md' }));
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

test('a role with proof is told how to run each command it lists', () => {
  const rule =
    'Run each in the foreground, on its own and exactly as listed, with nothing before or after it except `cd <folder> &&`.';
  const withProof = ROLES.filter((role) => rulesBlock(invocation(role)).includes(rule));
  assert.deepEqual(withProof, ['engineer', 'check', 'investigator']);
});

test('a role with proof is told to run and write each command bare, since its exit code is the proof', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /Run and write each proof command bare, with no backticks and no pipe\. Its exit code in the session log is the proof\./,
  );
  assert.doesNotMatch(rulesBlock(invocation('architect')), /bare/);
});

test('a chore engineer is not told about red', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer', { cardType: 'chore' })), /\bred\b/);
});

test('a role that writes findings gets their formats and its id prefix', () => {
  const block = rulesBlock(invocation('check'));
  assert.match(block, /"blocking: <id> <file:line> <what>" or "minor: <id> <what>"/);
  assert.match(block, /ids C1, C2 and on/);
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
    /The note lists R1, R2: answer each one under previous, as "<id> fixed" or "<id> still — <what>"/,
  );
});

test('the rules give the stuck and question formats', () => {
  const block = rulesBlock(invocation('architect'));
  assert.match(block, /"command: <the command that failed, exactly as you ran it>"/);
  assert.match(block, /"commit: <sha>"/);
  assert.match(block, /"stuck: <the raw error>"/);
  assert.match(block, /"question:" then "- <item>" lines/);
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
  const rootCause = rulesBlock(invocation('investigator', { note: { reason: 'root-cause' }, notePath: 'n.md' }));
  assert.match(rootCause, /^reproduce: /m);
  assert.doesNotMatch(rootCause, /^path: /m);
  const investigate = rulesBlock(
    invocation('investigator', { note: { reason: 'investigate', about: 'x' }, notePath: 'n.md' }),
  );
  assert.match(investigate, /^path: B$/m);
  const chore = rulesBlock(invocation('engineer', { cardType: 'chore' }));
  assert.doesNotMatch(chore, /^red:$/m);
  assert.match(chore, /^tests:$/m);
  const fixRound = rulesBlock(invocation('reviewer', { note: reviewNote, notePath: 'n.md' }));
  assert.match(fixRound, /^previous:$/m);
  for (const block of [rootCause, investigate, chore, fixRound, rulesBlock(invocation('tech-writer'))]) {
    assert.equal(examplesIn(block), 1);
  }
});

test("a session that matches no example closely gets the role's first", () => {
  const block = rulesBlock(invocation('qa', { cardType: 'bug' }));
  assert.equal(examplesIn(block), 1);
  assert.match(block, /^level: 2$/m);
});

test('the Architect is given the design file line that code reads', () => {
  assert.match(rulesBlock(invocation('architect')), /"<path> — new\|change — <job>"/);
});

test('the Tech lead is given the plan lines that code reads', () => {
  const block = rulesBlock(invocation('tech-lead'));
  for (const line of [
    '### Task N: <name>',
    '- Model: Haiku|Sonnet|Opus — <reason>',
    '- Files: <path>, <path>',
    '- Tests: <path>, <path>',
    '- Criteria: C1, C2',
  ]) {
    assert.ok(block.includes(line), line);
  }
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /### Task N/);
});

test('the Tech lead is told which files go under tests, and when none may', () => {
  const block = rulesBlock(invocation('tech-lead'));
  assert.match(block, /goes under both `- Files:` and `- Tests:`/);
  assert.match(block, /Only a chore's task may have `- Tests: none`/);
});

test('the Reviewer is given the range its diff is checked against', () => {
  const told = `The commits to review are \`${REVIEW_RANGE}\`. Give that range as the diff, exactly.`;
  assert.ok(rulesBlock(invocation('reviewer')).includes(told));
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

test('the rules say the handoff holds only its keys, and anything else goes in the summary line', () => {
  for (const role of ['check', 'architect'] as const) {
    assert.match(
      rulesBlock(invocation(role)),
      /The handoff holds only these keys and their `- ` items, nothing else\. Say anything else in your summary line\./,
      role,
    );
  }
});

test('the check lists every gate under gates once, a failing one too, explained by a finding', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /The gates are `pnpm typecheck`, `pnpm test`\. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it\./,
  );
});
