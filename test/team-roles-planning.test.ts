import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { HandoffFacts } from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, designFiles: null, changedFiles: [] };

function handoff(...lines: string[]): string {
  return [...lines, 'done'].join('\n');
}

const SOURCE = '- https://docs.bullmq.io/guide/introduction — "BullMQ is a Node.js library"';

type ResearchChanges = { sources?: string[]; options?: string[] };

function research(changes: ResearchChanges): string {
  const { sources = [SOURCE], options = ['- BullMQ', '- pg-boss'] } = changes;
  return handoff(
    ...startLines('researcher'),
    'topic: Which queue fits?',
    'research: .scratch/pick-queue/research/queue.md',
    'sources:',
    ...sources,
    'options:',
    ...options,
    'recommendation: pg-boss',
  );
}

test('the planning roles load their skills', () => {
  assert.deepEqual(ROLE_SPECS.researcher.skills, ['mattpocock-skills:research']);
  assert.deepEqual(ROLE_SPECS.architect.skills, ['mattpocock-skills:codebase-design']);
  assert.deepEqual(ROLE_SPECS['tech-lead'].skills, []);
});

test('Researcher: the subject of the research is the topic key', () => {
  const read = readHandoff('card.researcher.r1.s1.md', research({}), facts);
  assert.equal('fields' in read && read.fields.topic, 'Which queue fits?');
});

test('Researcher: a question alone is a question handoff', () => {
  const text = handoff(...startLines('researcher', { to: 'user' }), 'question: Which queue fits?');
  const read = readHandoff('card.researcher.r1.s1.md', text, facts);
  assert.deepEqual('kind' in read && read.kind === 'question' && read.questions, ['Which queue fits?']);
});

test('Researcher: a question beside the finished research is refused', () => {
  const read = readHandoff(
    'card.researcher.r1.s1.md',
    research({}).replace('to: watcher', 'to: user').replace('topic:', 'question: may I use Redis?\ntopic:'),
    facts,
  );
  assert.deepEqual(read, { refused: 'researcher handoff: question: a handoff that asks a question has no other keys' });
});

const MISFIT_SOURCE = 'sources: expected "sources:" then "- <https link> — "<quote>"" lines: ';

for (const [what, changes, reason] of [
  ['one option', { options: ['- BullMQ'] }, 'options: give at least 2 options, one "- <option>" each'],
  [
    'a source without a link',
    { sources: ['- the BullMQ docs — "BullMQ is a Node.js library"'] },
    `${MISFIT_SOURCE}the BullMQ docs — "BullMQ is a Node.js library"`,
  ],
  [
    'a source with words before its link',
    { sources: ['- the docs https://docs.bullmq.io — "BullMQ is a Node.js library"'] },
    `${MISFIT_SOURCE}the docs https://docs.bullmq.io — "BullMQ is a Node.js library"`,
  ],
  [
    'a source without a quote',
    { sources: ['- https://docs.bullmq.io/guide/introduction'] },
    `${MISFIT_SOURCE}https://docs.bullmq.io/guide/introduction`,
  ],
] satisfies [string, ResearchChanges, string][]) {
  test(`Researcher: ${what} is refused`, () => {
    const read = readHandoff('card.researcher.r1.s1.md', research(changes), facts);
    assert.deepEqual(read, { refused: `researcher handoff: ${reason}` });
  });
}

for (const files of ['0', 'four', '2.5']) {
  test(`Architect: files ${files} is refused`, () => {
    const read = readHandoff(
      'card.architect.r1.s1.md',
      handoff(...startLines('architect'), 'design: .scratch/csv/design.md', `files: ${files}`),
      facts,
    );
    assert.deepEqual(read, { refused: `architect handoff: files: a whole number above 0: ${files}` });
  });
}

test('Tech lead: points 4 is refused, naming the points allowed', () => {
  const read = readHandoff(
    'card.tech-lead.r1.s1.md',
    handoff(...startLines('tech-lead'), 'points: 4', 'plan: .scratch/csv/plan.md', 'tasks: 2'),
    facts,
  );
  assert.deepEqual(read, { refused: 'tech-lead handoff: points: 4 is not one of 1|2|3|5|8|13' });
});

test('Tech lead: tasks 0 is refused', () => {
  const read = readHandoff(
    'card.tech-lead.r1.s1.md',
    handoff(...startLines('tech-lead'), 'points: 3', 'plan: .scratch/csv/plan.md', 'tasks: 0'),
    facts,
  );
  assert.deepEqual(read, { refused: 'tech-lead handoff: tasks: a whole number above 0: 0' });
});
