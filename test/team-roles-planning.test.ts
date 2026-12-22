import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import type { HandoffFacts } from '../lib/team/core/types.ts';

const facts: HandoffFacts = {
  cardType: 'story',
  criteria: ['C1', 'C2'],
  note: null,
  designFiles: null,
  changedFiles: [],
  reviewRange: null,
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};

function handoff(...lines: string[]): string {
  return [...lines, 'done'].join('\n');
}

const SOURCE = '- https://docs.bullmq.io/guide/introduction — "BullMQ is a Node.js library"';

type ResearchChanges = { research?: string; sources?: string[]; options?: string[] };

function research(changes: ResearchChanges): string {
  const { research = 'docs/research/queue.md', sources = [SOURCE], options = ['- BullMQ', '- pg-boss'] } = changes;
  return handoff('question: Which queue fits?', `research: ${research}`, 'sources:', ...sources, 'options:', ...options, 'recommendation: pg-boss');
}

test('the planning roles load their skills', () => {
  assert.deepEqual(ROLE_SPECS.researcher?.skills, ['mattpocock-skills:research']);
  assert.deepEqual(ROLE_SPECS.architect?.skills, ['mattpocock-skills:codebase-design']);
  assert.deepEqual(ROLE_SPECS['tech-lead']?.skills, []);
});

test('Researcher: the research question is the question key, not a question to the expert', () => {
  const read = readHandoff('card.researcher.r1.s1.md', research({}), facts);
  assert.equal('kind' in read && read.kind, 'done');
  assert.equal('fields' in read && read.fields.question, 'Which queue fits?');
});

test('Researcher: two research questions are refused', () => {
  const text = research({}).replace('question: Which queue fits?', 'question:\n- Which queue fits?\n- Which port?');
  assert.deepEqual(readHandoff('card.researcher.r1.s1.md', text, facts), { refused: 'researcher handoff: question: expected "question: <value>"' });
});

for (const [what, changes, reason] of [
  ['one option', { options: ['- BullMQ'] }, 'options: give at least two options, one "- <option>" each'],
  [
    'a source without a link',
    { sources: ['- the BullMQ docs — "BullMQ is a Node.js library"'] },
    'sources: an item is <https link> — "<quote>": the BullMQ docs — "BullMQ is a Node.js library"',
  ],
  [
    'a source without a quote',
    { sources: ['- https://docs.bullmq.io/guide/introduction'] },
    'sources: an item is <https link> — "<quote>": https://docs.bullmq.io/guide/introduction',
  ],
  ['an absolute research path', { research: '/tmp/queue.md' }, 'research: a path inside the repo, with no spaces: /tmp/queue.md'],
  ['research that is not a path', { research: 'see the queue notes' }, 'research: a path inside the repo, with no spaces: see the queue notes'],
] satisfies [string, ResearchChanges, string][]) {
  test(`Researcher: ${what} is refused`, () => {
    const read = readHandoff('card.researcher.r1.s1.md', research(changes), facts);
    assert.deepEqual(read, { refused: `researcher handoff: ${reason}` });
  });
}

for (const files of ['0', 'four', '2.5']) {
  test(`Architect: files ${files} is refused`, () => {
    const read = readHandoff('card.architect.r1.s1.md', handoff('design: .scratch/csv/design.md', `files: ${files}`), facts);
    assert.deepEqual(read, { refused: `architect handoff: files: a whole number above 0: ${files}` });
  });
}

test('Tech lead: points 4 is refused, naming the points allowed', () => {
  const read = readHandoff('card.tech-lead.r1.s1.md', handoff('points: 4', 'plan: .scratch/csv/plan.md', 'tasks: 2'), facts);
  assert.deepEqual(read, { refused: 'tech-lead handoff: points: 4 is not one of 1|2|3|5|8|13' });
});

test('Tech lead: tasks 0 is refused', () => {
  const read = readHandoff('card.tech-lead.r1.s1.md', handoff('points: 3', 'plan: .scratch/csv/plan.md', 'tasks: 0'), facts);
  assert.deepEqual(read, { refused: 'tech-lead handoff: tasks: a whole number above 0: 0' });
});
