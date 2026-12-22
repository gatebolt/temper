import type { HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { positiveCountProblem } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'points', shape: 'value', required: true, choices: ['1', '2', '3', '5', '8', '13'] },
  { key: 'plan', shape: 'value', required: true },
  { key: 'tasks', shape: 'value', required: true },
];

const storyFacts: HandoffFacts = {
  cardType: 'story',
  criteria: ['C1', 'C2'],
  note: null,
  designFiles: ['lib/export/csv.ts', 'lib/export/rows.ts', 'test/export-csv.test.ts'],
  changedFiles: ['.scratch/export-csv/plan.md'],
  reviewRange: null,
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};

export const techLead: RoleSpec = {
  role: 'tech-lead',
  skills: [],
  findingPrefix: null,
  keys: () => KEYS,
  check: ({ fields }) => positiveCountProblem(fields, 'tasks'),
  examples: [{ text: ['points: 3', 'plan: .scratch/export-csv/plan.md', 'tasks: 2', 'done', ''].join('\n'), facts: storyFacts }],
};
