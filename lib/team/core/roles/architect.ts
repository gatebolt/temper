import { designPath } from '../card-files.ts';
import type { Fields, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { withAnswer } from './answer.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COUNT } from './field-checks.ts';

const DESIGN: KeyRule = { key: 'design', shape: 'value', required: true };
const FILES: KeyRule = { key: 'files', shape: 'value', required: true, valueFormat: COUNT };
const DESIGN_KEYS: readonly KeyRule[] = [DESIGN, FILES];

function halfDesignProblem(fields: Fields): string | null {
  const missing = DESIGN_KEYS.filter(({ key }) => fields[key] === undefined);
  return missing.length === 1 ? `${missing[0].key} is missing: give ${DESIGN.key} and ${FILES.key}, or neither` : null;
}

const designFacts: HandoffFacts = {
  ...STORY_FACTS,
  designFiles: null,
  changedFiles: [],
};

const designHandoff = [
  'from: architect',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Designed the export in four files, with the CSV format in a file of its own.',
  `design: ${designPath('export-csv')}`,
  'files: 4',
  'done',
  '',
].join('\n');

const answerWithDesign = [
  'from: architect',
  'to: engineer',
  'about: task 2, round 1',
  'summary: Answered the Engineer: the token gets its own file, and the design now shows it.',
  `design: ${designPath('reset-token')}`,
  'files: 4',
  'answer: yes, give it its own file',
  'done',
  '',
].join('\n');

const questionFacts: HandoffFacts = {
  ...designFacts,
  note: {
    from: 'engineer',
    to: 'architect',
    about: { role: null, task: 2, round: 1 },
    reason: 'question',
    questions: ['Should the token have its own file?'],
  },
};

const decision = [
  'from: architect',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided that src/token.ts owns the expiry rule, which settles R1.',
  'answer: keep the expiry in src/token.ts, and have src/reset.ts call it',
  'done',
  '',
].join('\n');

const decisionFacts: HandoffFacts = {
  ...designFacts,
  note: {
    from: 'watcher',
    to: 'architect',
    about: { role: 'engineer', task: 2, round: 3 },
    reason: 'decision-needed',
    why: 'the same finding is still open after 2 rounds',
    findings: [
      { id: 'R1', severity: 'blocking', location: 'src/reset.ts:4', text: 'two files both own the expiry rule' },
    ],
  },
};

export const architect: RoleSpec = {
  role: 'architect',
  skills: ['mattpocock-skills:codebase-design'],
  findingPrefix: null,
  keys: ({ note }) => withAnswer(DESIGN_KEYS, note),
  validate: ({ fields }) => halfDesignProblem(fields),
  examples: [
    { task: 'card', round: 1, text: designHandoff, facts: designFacts },
    { task: 'card', round: 1, text: answerWithDesign, facts: questionFacts },
    { task: 'card', round: 1, text: decision, facts: decisionFacts },
  ],
};
