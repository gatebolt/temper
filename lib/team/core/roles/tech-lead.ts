import { planPath } from '../card-files.ts';
import { itemsOf } from '../handoff-lines.ts';
import { PIECE_POINTS, readSplit, SPLIT_PIECE } from '../split.ts';
import type { DoneHandoff, HandoffFacts, KeyCondition, KeyRule, RoleSpec } from '../types.ts';
import { withAnswer } from './answer.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COUNT } from './field-checks.ts';

const POINTS_TO_PLAN = PIECE_POINTS.map(String);
const POINTS_TO_SPLIT = ['8', '13'];

const POINTS: KeyRule = {
  key: 'points',
  shape: 'value',
  required: true,
  choices: [...POINTS_TO_PLAN, ...POINTS_TO_SPLIT],
};
const WHEN_PLANNED: KeyCondition = { key: POINTS.key, values: POINTS_TO_PLAN };
const WHEN_SPLIT: KeyCondition = { key: POINTS.key, values: POINTS_TO_SPLIT };
export const SPLIT: KeyRule = {
  key: 'split',
  shape: 'list',
  required: WHEN_SPLIT,
  itemFormat: SPLIT_PIECE,
};

const PLAN_KEYS: readonly KeyRule[] = [
  POINTS,
  { key: 'plan', shape: 'value', required: WHEN_PLANNED },
  { key: 'tasks', shape: 'value', required: WHEN_PLANNED, valueFormat: COUNT },
  SPLIT,
];

function validate({ fields }: DoneHandoff, { criteria }: HandoffFacts): string | null {
  const split = fields[SPLIT.key];
  if (split === undefined) return null;
  const pieces = readSplit(itemsOf(split), criteria);
  return 'refused' in pieces ? `${SPLIT.key}: ${pieces.refused}` : null;
}

const planFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: [] };

const planHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Planned the export as two tasks, worth 3 points.',
  'points: 3',
  `plan: ${planPath('export-csv')}`,
  'tasks: 2',
  'done',
  '',
].join('\n');

const answerAlone = [
  'from: tech-lead',
  'to: engineer',
  'about: task 2, round 1',
  'summary: Answered the Engineer: task 1 covers the empty file, and the plan stays as it is.',
  'answer: no, task 1 covers the empty file, so leave it out of task 2',
  'done',
  '',
].join('\n');

const questionFacts: HandoffFacts = {
  ...planFacts,
  note: {
    from: 'engineer',
    to: 'tech-lead',
    about: { role: null, task: 2, round: 1 },
    reason: 'question',
    questions: ['Does task 2 cover the empty file too?'],
  },
};

const decisionWithPlan = [
  'from: tech-lead',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Settled R1 by giving the quoting a task of its own, so the plan now has three tasks.',
  'points: 3',
  `plan: ${planPath('export-csv')}`,
  'tasks: 3',
  'answer: quote the fields in a task of their own, which is now task 3',
  'done',
  '',
].join('\n');

const decisionFacts: HandoffFacts = {
  ...planFacts,
  note: {
    from: 'watcher',
    to: 'tech-lead',
    about: { role: 'engineer', task: 2, round: 3 },
    reason: 'decision-needed',
    why: 'the same finding is still open after 2 rounds',
    findings: [
      { id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a field with a comma is not quoted' },
    ],
  },
};

export const techLead: RoleSpec = {
  role: 'tech-lead',
  skills: [],
  findingPrefix: null,
  keys: ({ note }) => withAnswer(PLAN_KEYS, note),
  validate,
  examples: [
    { task: 'card', round: 1, text: planHandoff, facts: planFacts },
    { task: 'card', round: 1, text: answerAlone, facts: questionFacts },
    { task: 'card', round: 1, text: decisionWithPlan, facts: decisionFacts },
  ],
};
