import { designPath } from '../card-files.ts';
import type { Fields, HandoffFacts, KeyRule, Note, RoleSpec } from '../types.ts';
import { withAnswer } from './answer.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COUNT } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'design', shape: 'value', required: true },
  { key: 'files', shape: 'value', required: true, valueFormat: COUNT },
];

// Only an answer may leave these out, so only an answer can give just one.
function halfDesignProblem({ design, files }: Fields): string | null {
  if ((design === undefined) === (files === undefined)) return null;
  return `${design === undefined ? 'design' : 'files'} is missing: give design and files together, or neither`;
}

const designFacts: HandoffFacts = {
  ...STORY_FACTS,
  designFiles: null,
  changedFiles: [],
  committedFiles: [],
  changedByCardAndMain: [],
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

const designQuestion: Note = {
  from: 'engineer',
  to: 'architect',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['Which file quotes a field that holds a comma?'],
};

const answerHandoff = [
  'from: architect',
  'to: engineer',
  'about: engineer, task 2, round 1',
  'summary: Answered where the quoting goes; the design stays as it is.',
  'answer: quoteField in lib/export/csv.ts quotes it, and lib/export/rows.ts passes fields through unquoted.',
  'done',
  '',
].join('\n');

const decisionNeeded: Note = {
  from: 'watcher',
  to: 'architect',
  about: { role: 'engineer', task: 2, round: 3 },
  reason: 'decision-needed',
  why: 'the Reviewer has blocked 2 times in a row on task 2, with R1 still open',
  open: ['blocking: R1 lib/export/csv.ts:12 a field that holds a quote is cut short'],
};

const decisionHandoff = [
  'from: architect',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided where a quote is doubled; the design stays as it is.',
  'answer: Double each quote in quoteField in lib/export/csv.ts, before the field is wrapped.',
  'done',
  '',
].join('\n');

const changedDesignHandoff = [
  'from: architect',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided to move the quoting to a file of its own, and added that file to the design.',
  'answer: Move quoteField to the new lib/export/quote.ts, and double each quote there.',
  `design: ${designPath('export-csv')}`,
  'files: 5',
  'done',
  '',
].join('\n');

export const architect: RoleSpec = {
  role: 'architect',
  skills: ['mattpocock-skills:codebase-design'],
  findingPrefix: null,
  keys: ({ note }) => withAnswer(KEYS, note),
  validate: ({ fields }) => halfDesignProblem(fields),
  examples: [
    { text: designHandoff, facts: designFacts, task: 'card', round: 1 },
    { text: answerHandoff, facts: { ...designFacts, note: designQuestion }, task: 'card', round: 1 },
    { text: decisionHandoff, facts: { ...designFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: changedDesignHandoff, facts: { ...designFacts, note: decisionNeeded }, task: 'card', round: 2 },
  ],
};
