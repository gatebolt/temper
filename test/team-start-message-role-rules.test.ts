import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { ROLES, type Note } from '../lib/team/core/types.ts';
import { decisionFor, invocation, noteFile, questionTo } from './helpers/start-message-session.ts';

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
  const qaNote: Note = {
    from: 'watcher',
    to: 'qa',
    about: { role: null, task: 'card', round: 1 },
    reason: 'qa-level',
    level: 3,
  };
  const block = rulesBlock(invocation('qa', noteFile(qaNote)));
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

test('the check is told its gates must pass unless its verdict is blocking', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /- gates, required: "gates:" then "- <command> — <result>" lines; each command must pass, or may pass or fail when verdict is blocking/,
  );
});

test('a chore engineer is not told about a test that fails first', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer', { cardType: 'chore' })), /test-failed-before-code/);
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
  assert.match(rulesBlock(invocation('reviewer')), /`9b2e0d1\.\.4f1c2ab`/);
});

test('the Check is given the gate commands its proof is checked against', () => {
  assert.match(rulesBlock(invocation('check')), /`pnpm typecheck`, `pnpm test`/);
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /pnpm typecheck/);
});

test('the check lists every gate under gates once, a failing one too, explained by a finding', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /The gates are `pnpm typecheck`, `pnpm test`\. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it\./,
  );
});

test('the Tech lead is told what a split holds', () => {
  assert.match(
    rulesBlock(invocation('tech-lead')),
    /A split has at least 2 pieces, each of 1, 2, 3 or 5 points, with each unfinished criterion in exactly one piece\./,
  );
});

test('an Architect and a Tech lead are told what to leave out when they only answer, and only when asked', () => {
  const architect =
    /When you only answer, give answer alone\. When the design changes too, give design and files as well\./;
  const techLead =
    /When you only answer, give answer alone\. When the plan changes too, give points and the keys that go with it as well\./;
  assert.match(rulesBlock(invocation('architect', noteFile(questionTo('architect')))), architect);
  assert.match(rulesBlock(invocation('tech-lead', noteFile(decisionFor('tech-lead')))), techLead);
  assert.doesNotMatch(rulesBlock(invocation('architect')), /only answer/);
  assert.doesNotMatch(rulesBlock(invocation('tech-lead')), /only answer/);
});

test('the Architect and the Tech lead are told their counts are whole numbers', () => {
  assert.match(rulesBlock(invocation('architect')), /- files, required: "files: <a whole number above 0>"/);
  assert.match(rulesBlock(invocation('tech-lead')), /- tasks, required when .*: "tasks: <a whole number above 0>"/);
});

test('each role with a verdict, and no other, is told which findings go with it', () => {
  const rule = /A blocking verdict needs at least one blocking finding, and a clean verdict has none\./;
  for (const role of ROLES) {
    const block = rulesBlock(invocation(role));
    if (role === 'reviewer' || role === 'check') assert.match(block, rule, role);
    else assert.doesNotMatch(block, rule, role);
  }
});
