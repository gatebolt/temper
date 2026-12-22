import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { HandoffFacts, Note, NoteHeader, Party, Role } from '../lib/team/core/types.ts';
import { handoffText } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, designFiles: null, changedFiles: [] };

const SOURCE = '- https://docs.bullmq.io/guide/introduction — "BullMQ is a Node.js library"';

type ResearchChanges = { sources?: string[]; options?: string[] };

function researchLines({ sources = [SOURCE], options = ['- BullMQ', '- pg-boss'] }: ResearchChanges): string[] {
  return [
    'topic: Which queue fits?',
    'research: .scratch/pick-queue/research/queue.md',
    'sources:',
    ...sources,
    'options:',
    ...options,
    'recommendation: pg-boss',
  ];
}

function research(changes: ResearchChanges): string {
  return handoffText({ from: 'researcher' }, researchLines(changes));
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
  const read = readHandoff(
    'card.researcher.r1.s1.md',
    handoffText({ from: 'researcher', to: 'user' }, ['question: Which queue fits?']),
    facts,
  );
  assert.deepEqual('kind' in read && read.kind === 'question' && read.questions, ['Which queue fits?']);
});

test('Researcher: a question beside the finished research is refused', () => {
  const read = readHandoff(
    'card.researcher.r1.s1.md',
    handoffText({ from: 'researcher', to: 'user' }, ['question: may I use Redis?', ...researchLines({})]),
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
      handoffText({ from: 'architect' }, ['design: .scratch/csv/design.md', `files: ${files}`]),
      facts,
    );
    assert.deepEqual(read, {
      refused: `architect handoff: files: expected "files: <a whole number above 0>": ${files}`,
    });
  });
}

test('Tech lead: points 4 is refused, naming the points allowed', () => {
  const read = readHandoff(
    'card.tech-lead.r1.s1.md',
    handoffText({ from: 'tech-lead' }, ['points: 4', 'plan: .scratch/csv/plan.md', 'tasks: 2']),
    facts,
  );
  assert.deepEqual(read, { refused: 'tech-lead handoff: points: 4 is not one of 1, 2, 3, 5, 8, 13' });
});

test('Tech lead: tasks 0 is refused', () => {
  const read = readHandoff(
    'card.tech-lead.r1.s1.md',
    handoffText({ from: 'tech-lead' }, ['points: 3', 'plan: .scratch/csv/plan.md', 'tasks: 0']),
    facts,
  );
  assert.deepEqual(read, { refused: 'tech-lead handoff: tasks: expected "tasks: <a whole number above 0>": 0' });
});

function noteHeader(to: Role, from: Party, round: number): NoteHeader {
  return { from, to, about: { role: 'engineer', task: 2, round } };
}

function questionFor(role: Role): Note {
  return {
    ...noteHeader(role, 'engineer', 1),
    about: { role: null, task: 2, round: 1 },
    reason: 'question',
    questions: ['Should the token have its own file?'],
  };
}

function decisionFor(role: Role): Note {
  return { ...noteHeader(role, 'watcher', 3), reason: 'decision-needed', why: 'still open', findings: [] };
}

const ANSWER = 'answer: yes, give it its own file';

function reply(role: Role, note: Note, lines: readonly string[]): ReturnType<typeof readHandoff> {
  const header =
    note.reason === 'question'
      ? { from: role, to: 'engineer', about: 'task 2, round 1' }
      : { from: role, about: 'engineer, task 2, round 3' };
  return readHandoff(`card.${role}.r1.s1.md`, handoffText(header, lines), { ...facts, note });
}

const DESIGN_LINES = ['design: .scratch/reset-token/design.md', 'files: 4'];
const PLAN_LINES = ['points: 3', 'plan: .scratch/reset-token/plan.md', 'tasks: 2'];

test('Architect: the agreed answer that also changes the design is read', () => {
  const text = [
    'from: architect',
    'to: engineer',
    'about: task 2, round 1',
    'summary: Gave the token its own file in the design.',
    'design: .scratch/reset-token/design.md',
    'files: 4',
    'answer: yes, give it its own file',
    'done',
  ].join('\n');
  const read = readHandoff('card.architect.r1.s1.md', text, { ...facts, note: questionFor('architect') });
  assert.deepEqual('fields' in read && read.fields, {
    design: '.scratch/reset-token/design.md',
    files: '4',
    answer: 'yes, give it its own file',
  });
});

for (const [role, workLines] of [
  ['architect', DESIGN_LINES],
  ['tech-lead', PLAN_LINES],
] satisfies [Role, string[]][]) {
  for (const note of [questionFor(role), decisionFor(role)]) {
    test(`${role}: on a ${note.reason} note, an answer alone is read`, () => {
      const read = reply(role, note, [ANSWER]);
      assert.deepEqual('fields' in read && read.fields, { answer: 'yes, give it its own file' });
    });

    test(`${role}: on a ${note.reason} note, an answer beside all of its usual keys is read`, () => {
      assert.equal('fields' in reply(role, note, [...workLines, ANSWER]), true);
    });

    test(`${role}: on a ${note.reason} note, leaving the answer out is refused`, () => {
      assert.deepEqual(reply(role, note, workLines), {
        refused: `${role} handoff: answer is missing, expected "answer: <value>"`,
      });
    });
  }
}

for (const [role, lines, reason] of [
  ['architect', [DESIGN_LINES[0]], 'files is missing: give design and files, or neither'],
  ['architect', [DESIGN_LINES[1]], 'design is missing: give design and files, or neither'],
  [
    'tech-lead',
    PLAN_LINES.slice(0, 2),
    'tasks is missing, expected "tasks: <a whole number above 0>", when points is 1, 2, 3 or 5',
  ],
  ['tech-lead', PLAN_LINES.slice(1), 'plan is given only when points is 1, 2, 3 or 5'],
] satisfies [Role, string[], string][]) {
  test(`${role}: an answer beside only ${lines.join(' and ')} is refused`, () => {
    assert.deepEqual(reply(role, questionFor(role), [...lines, ANSWER]), { refused: `${role} handoff: ${reason}` });
  });
}

test('Architect: an answer with no question is refused', () => {
  const read = readHandoff(
    'card.architect.r1.s1.md',
    handoffText({ from: 'architect' }, [...DESIGN_LINES, ANSWER]),
    facts,
  );
  assert.deepEqual(read, { refused: 'architect handoff: unknown key answer; the keys are design, files' });
});

const SPLIT_LINES = ['split:', '- 3 points — Export to CSV — C1, C2', '- 5 points — Import from CSV — C3, C4'];

function plan(lines: readonly string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.tech-lead.r1.s1.md', handoffText({ from: 'tech-lead' }, lines), {
    ...facts,
    criteria: ['C1', 'C2', 'C3', 'C4'],
  });
}

test('Tech lead: the agreed split of an 8 point card is read', () => {
  const text = [
    'from: tech-lead',
    'to: watcher',
    'about: the whole card, round 1',
    'summary: The card is too big for one build, so it is split in two.',
    'points: 8',
    'split:',
    '- 3 points — Export to CSV — C1, C2',
    '- 5 points — Import from CSV — C3, C4',
    'done',
  ].join('\n');
  const read = readHandoff('card.tech-lead.r1.s1.md', text, { ...facts, criteria: ['C1', 'C2', 'C3', 'C4'] });
  assert.equal('kind' in read && read.kind, 'done');
});

const SPLIT_SHAPE = '"split:" then "- <points> points — <name> — C1, C2" lines';

for (const [what, lines, reason] of [
  ['13 points with no split', ['points: 13'], `split is missing, expected ${SPLIT_SHAPE}, when points is 8 or 13`],
  [
    '8 points with a plan',
    ['points: 8', PLAN_LINES[1], ...SPLIT_LINES],
    'plan is given only when points is 1, 2, 3 or 5',
  ],
  [
    '8 points with tasks',
    ['points: 8', PLAN_LINES[2], ...SPLIT_LINES],
    'tasks is given only when points is 1, 2, 3 or 5',
  ],
  [
    '5 points with no plan',
    ['points: 5', PLAN_LINES[2]],
    'plan is missing, expected "plan: <value>", when points is 1, 2, 3 or 5',
  ],
  ['3 points with a split', [...PLAN_LINES, ...SPLIT_LINES], 'split is given only when points is 8 or 13'],
  ['a split into one piece', ['points: 8', ...SPLIT_LINES.slice(0, 2)], 'split: give at least 2 pieces'],
  [
    'a piece written another way',
    ['points: 8', ...SPLIT_LINES, '- the rest'],
    `split: expected ${SPLIT_SHAPE}: the rest`,
  ],
] satisfies [string, string[], string][]) {
  test(`Tech lead: ${what} is refused`, () => {
    assert.deepEqual(plan(lines), { refused: `tech-lead handoff: ${reason}` });
  });
}
