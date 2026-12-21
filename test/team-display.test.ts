import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blockedNote,
  endedSummary,
  pointsLabel,
  reviewRecord,
  roleComment,
  roleLabel,
  taskCount,
} from '../lib/team/display.ts';
import type { Handoff } from '../lib/team/types.ts';

test('labels name the role and the points', () => {
  assert.equal(roleLabel('tech-lead'), 'role:tech-lead');
  assert.equal(pointsLabel(3), 'points:3');
});

test('the task count reads done over total', () => {
  assert.equal(taskCount(1, 4), 'tasks: 1/4');
});

test('the role comment names role, tier and model, reason, cost and running total', () => {
  const text = roleComment({
    role: 'engineer',
    tier: 'standard',
    model: 'some-model-7',
    reason: 'plan tier standard',
    costUsd: 0.5,
    totalUsd: 3.256,
    summary: 'task 1 done, 4 tests',
  });
  assert.match(text, /engineer/);
  assert.match(text, /standard/);
  assert.match(text, /some-model-7/);
  assert.match(text, /plan tier standard/);
  assert.match(text, /\$0\.50/);
  assert.match(text, /\$3\.26/);
  assert.match(text, /task 1 done, 4 tests/);
});

test("the role comment ends with the shell's notes, as given", () => {
  const notes = ['temper 1.2.3, Claude Code 2.0', 'Keys: none', 'Transcript: none found'];
  const text = roleComment({
    role: 'qa',
    tier: 'standard',
    model: 'm',
    reason: 'r',
    costUsd: 0,
    totalUsd: 0,
    summary: 's',
    notes,
  });
  assert.ok(text.endsWith(`\n\n${notes.join('\n')}`), text);
});

test('a session that left no handoff is summed up by how it ended', () => {
  assert.equal(endedSummary('died'), 'Ended with no handoff: the session died.');
  assert.equal(endedSummary('no handoff'), 'Ended with no handoff: the session finished without writing one.');
  assert.equal(endedSummary('quiet'), 'Ended with no handoff: stopped after staying quiet.');
  assert.equal(endedSummary('usage-limit'), 'Ended with no handoff: the usage limit was reached.');
  assert.equal(endedSummary('outage'), 'Ended with no handoff: the agent service was down.');
});

test('the blocked note holds every question with its options and recommendation', () => {
  const text = blockedNote([
    { text: 'Which API?', options: ['REST', 'GraphQL'], recommendation: 'REST' },
    { text: 'Keep the old flag?', options: ['answer on the card'], recommendation: '' },
  ]);
  for (const part of ['Which API?', 'REST', 'GraphQL', 'Keep the old flag?', 'answer on the card'])
    assert.ok(text.includes(part), part);
  assert.match(text, /Recommendation: REST/);
  assert.match(text, /Answer:/);
  assert.equal((text.match(/Recommendation:/g) ?? []).length, 1, 'an empty recommendation is left out');
});

const handoff = (over: Partial<Handoff>): Handoff => ({
  task: 'card',
  role: 'reviewer',
  round: 1,
  sessionId: 's',
  fields: {},
  questions: [],
  stuck: null,
  ...over,
});

test("the review record lists every review's and check's verdict and findings, minor ones included", () => {
  const record = reviewRecord([
    handoff({ role: 'check', fields: { verdict: 'clean', findings: ['minor: m1 the name could be shorter'] } }),
    handoff({ task: 1, round: 2, fields: { verdict: 'clean', findings: ['none'] } }),
    handoff({ task: 1, fields: { verdict: 'blocking', findings: ['blocking: f1 the parser drops a line'] } }),
    handoff({ role: 'engineer', task: 1, fields: { commit: 'abc', tests: 'pass' } }),
    handoff({ task: 2, fields: { verdict: 'clean', findings: 'none' }, stuck: 'git broke' }),
  ]);
  assert.equal(
    record,
    [
      '- Review of task 1, round 1: blocking',
      '  - blocking: f1 the parser drops a line',
      '- Review of task 1, round 2: clean',
      '  - none',
      '- Check, round 1: clean',
      '  - minor: m1 the name could be shorter',
    ].join('\n'),
  );
});

test('a card with no review or check says so in its record', () => {
  assert.equal(reviewRecord([]), 'No review or check ran on this card.');
});
