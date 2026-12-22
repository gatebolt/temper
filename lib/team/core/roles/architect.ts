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
  changedFiles: ['.scratch/export-csv/design.md'],
};

export const architect: RoleSpec = {
  role: 'architect',
  skills: ['mattpocock-skills:codebase-design'],
  findingPrefix: null,
  keys: () => KEYS,
  check: ({ fields }) => positiveCountProblem(fields, 'files'),
  examples: [
    { text: ['design: .scratch/export-csv/design.md', 'files: 4', 'done', ''].join('\n'), facts: designFacts },
  ],
};
