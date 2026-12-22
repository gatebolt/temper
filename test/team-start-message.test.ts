import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Note } from '../lib/team/core/note.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import type { Invocation, Role } from '../lib/team/core/types.ts';

function invocation(role: Role, changes: Partial<Invocation> = {}): Invocation {
  return {
    role,
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 2,
    round: 1,
    sessionId: 's7',
    base: 'main',
    cardType: 'story',
    note: null,
    notePath: null,
    reviewRange: null,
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

test('the rules say who the session is and where the card lands', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /You are the Engineer on card KAN-12, task 2, round 1/);
  assert.match(block, /`main`/);
});

test('each key is listed with its shape and whether it is required', () => {
  const block = rulesBlock(invocation('tech-writer'));
  assert.match(block, /- commit, optional: "commit: <value>" or "commit:" then "- <item>" lines/);
  assert.match(block, /- docs, required: "docs: <value>" or "docs:" then "- <item>" lines/);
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
  const block = rulesBlock(invocation('investigator', { note: { reason: 'root-cause' } }));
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
  assert.match(block, /"command: <the command that failed>"/);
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
  assert.match(block, /`Review blocking on task <n>, round <r>:`/);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), /note/);
});

function examplesIn(block: string): number {
  return block.split('A finished handoff looks like this:').length - 1;
}

test('each session sees exactly one example, the one that best matches it', () => {
  const rootCause = rulesBlock(invocation('investigator', { note: { reason: 'root-cause' } }));
  assert.match(rootCause, /^reproduce: /m);
  assert.doesNotMatch(rootCause, /^path: /m);
  const investigate = rulesBlock(invocation('investigator', { note: { reason: 'investigate', about: 'x' } }));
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
    '- Criteria: C1, C2',
  ]) {
    assert.ok(block.includes(line), line);
  }
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /### Task N/);
});

test('the Reviewer is given the range its diff is checked against', () => {
  assert.match(rulesBlock(invocation('reviewer', { reviewRange: '9b2e0d1..4f1c2ab' })), /`9b2e0d1\.\.4f1c2ab`/);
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
