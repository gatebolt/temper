import { planPath } from '../card-files.ts';
import { SPLIT_PIECE } from '../split.ts';
import type { HandoffFacts, KeyCondition, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COUNT } from './field-checks.ts';

const POINTS: KeyRule = { key: 'points', shape: 'value', required: true, choices: ['1', '2', '3', '5', '8', '13'] };

const PLANNED: KeyCondition = { key: POINTS.key, values: ['1', '2', '3', '5'] };
const TOO_BIG: KeyCondition = { key: POINTS.key, values: ['8', '13'] };

const KEYS: readonly KeyRule[] = [
  POINTS,
  { key: 'plan', shape: 'value', required: PLANNED },
  { key: 'tasks', shape: 'value', required: PLANNED, valueFormat: COUNT },
  { key: 'split', shape: 'list', required: TOO_BIG, itemFormat: SPLIT_PIECE },
];

const planFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: [] };

const planHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Planned the export as two tasks, sized at 3 points.',
  'points: 3',
  `plan: ${planPath('export-csv')}`,
  'tasks: 2',
  'done',
  '',
].join('\n');

const splitHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Sized the card at 8 points and split it in two, with the export to build first.',
  'points: 8',
  'split:',
  '- 5 points — Export to CSV — C1',
  '- 3 points — Import from CSV — C2',
  'done',
  '',
].join('\n');

export const techLead: RoleSpec = {
  role: 'tech-lead',
  skills: [],
  findingPrefix: null,
  keys: () => KEYS,
  validate: () => null,
  examples: [
    { text: planHandoff, facts: planFacts, task: 'card', round: 1 },
    { text: splitHandoff, facts: planFacts, task: 'card', round: 1 },
  ],
};
