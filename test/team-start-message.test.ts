import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import type { Note, Role } from '../lib/team/core/types.ts';
import {
  decisionFor,
  investigateNote,
  invocation,
  noteFile,
  questionTo,
  quietNote,
  retry,
  reviewNote,
  rootCauseNote,
} from './helpers/start-message-session.ts';

test('the rules name the handoff path from the slug and the handoff name', () => {
  assert.match(rulesBlock(invocation('engineer')), /`\.scratch\/export-csv\/handoffs\/2\.engineer\.r1\.s7\.md`/);
});

test('the rules say who the session is and where the card lands', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /You are the Engineer on card KAN-12, task 2, round 1/);
  assert.match(block, /`main`/);
});

test('the rules name the skills to load, and none when the role has none', () => {
  assert.match(rulesBlock(invocation('engineer')), /`superpowers:test-driven-development`, `temper:stack-skills`/);
  assert.doesNotMatch(rulesBlock(invocation('qa')), /skills/i);
});

test('the rules give the note path and its first line', () => {
  const block = rulesBlock(invocation('reviewer', noteFile(reviewNote)));
  assert.match(block, /`\.scratch\/export-csv\/note\.md`/);
  assert.match(block, /Its first line is `Review blocking on task 2, round 1:`\./);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), /note/);
});

test('a restarted session is told the first line of its restart, and still answers the findings of its note', () => {
  const block = rulesBlock(invocation('reviewer', noteFile(reviewNote, [retry])));
  assert.match(block, /Its first line is `Retry:`\./);
  assert.match(block, /The note lists R1, R2: answer each one under previous/);
});

test('a restarted session with no job note is still sent to its note', () => {
  const block = rulesBlock(invocation('engineer', noteFile(null, [retry])));
  assert.match(
    block,
    /Read the note at `\.scratch\/export-csv\/note\.md` before anything else\. Its first line is `Retry:`\./,
  );
});

test("the example is marked as another session's, so a role keeps its own starting lines", () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /The example below is another session's, so keep your own starting lines\./);
});

function examplesIn(block: string): number {
  return block.split('A finished handoff looks like this:').length - 1;
}

test('each session sees exactly one example, the one that best matches it', () => {
  const rootCause = rulesBlock(invocation('investigator', noteFile(rootCauseNote)));
  assert.match(rootCause, /^reproduce: /m);
  assert.doesNotMatch(rootCause, /^path: /m);
  const investigate = rulesBlock(invocation('investigator', noteFile(investigateNote)));
  assert.match(investigate, /^path: B$/m);
  const chore = rulesBlock(invocation('engineer', { cardType: 'chore' }));
  assert.doesNotMatch(chore, /^test-failed-before-code:$/m);
  assert.match(chore, /^test-passed-after-code:$/m);
  const fixRound = rulesBlock(invocation('reviewer', noteFile(reviewNote)));
  assert.match(fixRound, /^previous:$/m);
  for (const block of [rootCause, investigate, chore, fixRound, rulesBlock(invocation('tech-writer'))]) {
    assert.equal(examplesIn(block), 1);
  }
});

test("a session that matches no example closely gets the role's first", () => {
  const block = rulesBlock(invocation('qa', { cardType: 'bug' }));
  assert.equal(examplesIn(block), 1);
  assert.match(block, /^level: 1$/m);
});

const checkNote: Note = {
  from: 'check',
  to: 'tech-writer',
  about: { role: null, task: 'card', round: 2 },
  reason: 'check-blocking',
  findings: [{ id: 'C1', severity: 'blocking', location: 'README.md:3', text: 'the command does not exist' }],
};

for (const [what, role, note, shown] of [
  ['an Architect asked a question', 'architect', questionTo('architect'), /^to: engineer\n[^`]*^answer: /m],
  [
    'an Architect who decides',
    'architect',
    decisionFor('architect'),
    /^about: engineer, task 2, round 3\nsummary: .*\nanswer: /m,
  ],
  ['a Tech lead asked a question', 'tech-lead', questionTo('tech-lead'), /^to: engineer\n[^`]*^answer: /m],
  ['a Tech lead who decides', 'tech-lead', decisionFor('tech-lead'), /^to: watcher\n[^`]*^answer: /m],
  ['a Tech writer who fixes what the Check found', 'tech-writer', checkNote, /^docs:\n[^`]*^previous:\n- C1 fixed$/m],
  ['an Investigator who looks', 'investigator', quietNote, /^look: working\nprogress: no\ncause: /m],
] satisfies [string, Role, Note, RegExp][]) {
  test(`${what} is shown the example written for its note`, () => {
    const block = rulesBlock(invocation(role, noteFile(note)));
    assert.match(block.slice(block.indexOf('A finished handoff looks like this:')), shown);
  });
}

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
