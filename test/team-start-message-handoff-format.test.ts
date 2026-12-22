import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { ROLES, type Note } from '../lib/team/core/types.ts';
import {
  investigateNote,
  invocation,
  noteFile,
  quietNote,
  reviewNote,
  rootCauseNote,
} from './helpers/start-message-session.ts';

const SUMMARY_PLACEHOLDER_LINE =
  'summary: <one plain sentence: what you did and how it came out, then each ruling on the same line>';

test('a role is told to copy every starting line but the summary, which it writes itself', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /Copy each line exactly, except `summary:`, which you write yourself\./,
  );
});

for (const role of ROLES) {
  test(`${role}: the rules print the lines its handoff starts with, done or stuck, and leave the summary to the role`, () => {
    const lines = `\nfrom: ${role}\nto: watcher\nabout: task 2, round 1\n${SUMMARY_PLACEHOLDER_LINE}\n`;
    assert.equal(rulesBlock(invocation(role)).split(lines).length - 1, 2);
  });
}

test('a session that cannot finish is told the lines to start with', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /When you cannot finish, start the handoff with these lines, copied and summarised the same way:\n/,
  );
});

test('a session that answers is told to write to the asker, about what the question is about, and to the watcher when stuck', () => {
  const question: Note = {
    from: 'engineer',
    to: 'architect',
    about: { role: null, task: 4, round: 3 },
    reason: 'question',
    questions: ['which port?'],
  };
  const block = rulesBlock(invocation('architect', noteFile(question)));
  assert.match(block, /^from: architect\nto: engineer\nabout: task 4, round 3$/m);
  assert.match(block, /^from: architect\nto: watcher\nabout: task 4, round 3$/m);
});

test("a spike's Researcher is told to write to the user", () => {
  const block = rulesBlock(invocation('researcher', { cardType: 'spike' }));
  assert.match(block, /^from: researcher\nto: user\nabout: task 2, round 1$/m);
});

test('a role is told the to line of each person it may ask, and of no one else', () => {
  assert.match(
    rulesBlock(invocation('reviewer')),
    /the one person you ask: `to: architect`, `to: tech-lead`, `to: researcher`\./,
  );
  assert.match(rulesBlock(invocation('researcher')), /the one person you ask: `to: user`\./);
});

test('each key is listed with its shape and whether it is required', () => {
  const block = rulesBlock(invocation('tech-writer'));
  assert.match(block, /- commit, optional: "commit: <sha>" or "commit:" then "- <sha>" lines/);
});

test('a key with choices lists them', () => {
  assert.match(rulesBlock(invocation('reviewer')), /- verdict, required: "verdict: <value>", one of clean, blocking/);
});

test('a proof key asks for the command and its result, and whether the command must fail or pass', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(
    block,
    /- test-failed-before-code \(this test was run before the code was written, and it failed\), required: "test-failed-before-code:" then "- <command> — <result>" lines; each command must fail/,
  );
  assert.match(
    block,
    /- test-passed-after-code \(this test was run after the code was written, and it passed\), required: "test-passed-after-code:" then "- <command> — <result>" lines; each command must pass/,
  );
});

test('a proof key that takes locations says so, and that the command may pass or fail', () => {
  const block = rulesBlock(invocation('investigator', noteFile(rootCauseNote)));
  assert.match(block, /- reproduce, required: "reproduce: <command> — <result>"; the command must fail/);
  assert.match(
    block,
    /- evidence, required: .*; each command may pass or fail; an item may be "<file>:<line> — <what>"/,
  );
});

test('a role with proof is told to run and write each command bare, since its exit code is the proof', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /Run and write each proof command bare, with no backticks and no pipe\. Its exit code in the session log is the proof\./,
  );
  assert.doesNotMatch(rulesBlock(invocation('architect')), /bare/);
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
  const block = rulesBlock(invocation('reviewer', noteFile(reviewNote)));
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

test('an optional findings key may be left out', () => {
  assert.match(rulesBlock(invocation('tech-writer')), /"findings: none", or leave it out/);
  assert.doesNotMatch(rulesBlock(invocation('check')), /leave it out/);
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

test('a key needed only with some values of another key says so', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /- ask, required when verdict is blocking and left out otherwise: "ask: <value>", one of architect, tech-lead\n/,
  );
  assert.match(
    rulesBlock(invocation('investigator', noteFile(investigateNote))),
    /- ask, required when path is C and left out otherwise: /,
  );
  assert.match(
    rulesBlock(invocation('investigator', noteFile(quietNote))),
    /- progress, required when look is working and left out otherwise: "progress: <value>", one of yes, no\n/,
  );
  const techLead = rulesBlock(invocation('tech-lead'));
  assert.match(techLead, /- plan, required when points is 1, 2, 3 or 5 and left out otherwise: /);
  assert.match(techLead, /- tasks, required when points is 1, 2, 3 or 5 and left out otherwise: /);
  assert.match(techLead, /- split, required when points is 8 or 13 and left out otherwise: /);
});
