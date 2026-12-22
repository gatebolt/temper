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

export const architect: RoleSpec = {
  role: 'architect',
  skills: ['mattpocock-skills:codebase-design'],
  findingPrefix: null,
  keys: () => KEYS,
  validate: ({ fields }) => positiveCountProblem(fields, 'files'),
  examples: [{ text: [`design: ${designPath('export-csv')}`, 'files: 4', 'done', ''].join('\n'), facts: designFacts }],
};
