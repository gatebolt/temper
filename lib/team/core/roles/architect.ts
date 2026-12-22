import { designPath } from '../card-files.ts';
import type { HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { positiveCountProblem } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'design', shape: 'value', required: true },
  { key: 'files', shape: 'value', required: true },
];

const designFacts: HandoffFacts = {
  ...STORY_FACTS,
  designFiles: null,
  changedFiles: [],
};

const designHandoff = [
  'from: architect',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Designed the CSV export: four files, with the quoting in one place.',
  `design: ${designPath('export-csv')}`,
  'files: 4',
  'done',
  '',
].join('\n');

export const architect: RoleSpec = {
  role: 'architect',
  skills: ['mattpocock-skills:codebase-design'],
  findingPrefix: null,
  keys: () => KEYS,
  validate: ({ fields }) => positiveCountProblem(fields, 'files'),
  examples: [{ text: designHandoff, facts: designFacts, task: 'card', round: 1 }],
};
