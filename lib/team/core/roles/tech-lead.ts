import { planPath } from '../card-files.ts';
import type { HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { positiveCountProblem } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'points', shape: 'value', required: true, choices: ['1', '2', '3', '5', '8', '13'] },
  { key: 'plan', shape: 'value', required: true },
  { key: 'tasks', shape: 'value', required: true },
];

const planFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: [] };

export const techLead: RoleSpec = {
  role: 'tech-lead',
  skills: [],
  findingPrefix: null,
  keys: () => KEYS,
  validate: ({ fields }) => positiveCountProblem(fields, 'tasks'),
  examples: [
    { text: ['points: 3', `plan: ${planPath('export-csv')}`, 'tasks: 2', 'done', ''].join('\n'), facts: planFacts },
  ],
};
