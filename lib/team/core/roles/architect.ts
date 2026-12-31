import { designPath, projectDesignPath } from '../card-files.ts';
import { DASH } from '../line-format.ts';
import { hasNoDesign, NEW_CARD } from '../retry-note.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, Note, RoleContext, RoleSpec } from '../types.ts';
import { ANSWER, isAboutPlace, isAnswered, withAnswer } from './answer.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COUNT } from './field-checks.ts';

export type NewCard = { title: string; work: string };

const KEYS: readonly KeyRule[] = [
  { key: 'design', shape: 'value', required: true },
  { key: 'files', shape: 'value', required: true, valueFormat: COUNT },
];
const PROJECT_DESIGN: KeyRule = { key: 'project-design', shape: 'value', required: true, choices: ['followed'] };

const TITLE_AND_WORK = new RegExp(`^(.+?) ${DASH} (.+)$`);
const NEW_CARD_KEY: KeyRule = {
  key: NEW_CARD,
  meaning: 'work that is not part of this card',
  shape: 'value',
  required: false,
  valueFormat: { shape: '<title> — <what and why>', pattern: TITLE_AND_WORK },
};

export function newCardIn({ role, fields }: Pick<DoneHandoff, 'role' | 'fields'>): NewCard | null {
  const match = role === 'architect' ? TITLE_AND_WORK.exec(String(fields[NEW_CARD] ?? '')) : null;
  return match === null ? null : { title: match[1], work: match[2] };
}

function keys(context: RoleContext): readonly KeyRule[] {
  const { note, projectDesign } = context;
  if (isAboutPlace(note)) return [ANSWER];
  const designKeys = projectDesign === null ? KEYS : [...KEYS, PROJECT_DESIGN];
  const answerKeys = isAnswered(note) && hasNoDesign(context) ? [ANSWER] : withAnswer(designKeys, note);
  return note?.reason === 'decision-needed' && note.mayMakeCard ? [...answerKeys, NEW_CARD_KEY] : answerKeys;
}

// Only an answer may leave these out, so only an answer can give just one.
function halfDesignProblem({ design, files }: Fields): string | null {
  if ((design === undefined) === (files === undefined)) return null;
  return `${design === undefined ? 'design' : 'files'} is missing: give design and files together, or neither`;
}

// Only an answer may leave out project-design, so only an answer can give a design without it.
function unsaidProblem({ design, 'project-design': followed }: Fields, { projectDesign }: HandoffFacts): string | null {
  if (projectDesign === null || design === undefined || followed !== undefined) return null;
  return 'project-design is missing: give "project-design: followed" with the design, or ask the user';
}

const designFacts: HandoffFacts = {
  ...STORY_FACTS,
  designFiles: null,
  changedFiles: [],
  committedFiles: [],
  changedByCardAndBase: [],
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

const designInProjectHandoff = [
  'from: architect',
  'to: watcher',
  'about: the whole card, round 1',
  "summary: Designed the CSV export: four files, with the rows read through the project's store.",
  `design: ${designPath('export-csv')}`,
  'files: 4',
  'project-design: followed',
  'done',
  '',
].join('\n');
const inProjectFacts: HandoffFacts = { ...designFacts, projectDesign: projectDesignPath('project/KAN-1-ship-it') };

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
  mayMakeCard: false,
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

const fileNeeded: Note = {
  ...decisionNeeded,
  mayMakeCard: true,
  why: 'the Engineer (task 2) needs a file outside the design',
  open: ['outside the design: README.md — it does not name the export', 'blocking: R1 README.md:3 no export here'],
};

const newCardHandoff = [
  'from: architect',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided that the readme is work for another card; the design stays as it is.',
  'answer: Leave README.md as it is, and fix nothing for R1.',
  'new-card: Tidy the readme — it is out of date in more places than the export',
  'done',
  '',
].join('\n');

const bugFacts: HandoffFacts = { ...designFacts, cardType: 'bug' };

const questionOnBug: Note = {
  from: 'tech-lead',
  to: 'architect',
  about: { role: 'tech-lead', task: 'card', round: 1 },
  reason: 'question',
  questions: ['May the fix change how lib/export/rows.ts passes a field on?'],
};

const answerOnBugHandoff = [
  'from: architect',
  'to: tech-lead',
  'about: tech-lead, the whole card, round 1',
  'summary: Answered which files the fix for the split columns may change.',
  'answer: No, keep lib/export/rows.ts as it is. Change lib/export/csv.ts and test/export-csv.test.ts only.',
  'done',
  '',
].join('\n');

const fileNeededOnBug: Note = {
  ...fileNeeded,
  open: ['outside the design: docs/export.md — it shows the wrong output', 'blocking: R1 docs/export.md:8 old output'],
};

const decisionOnBugHandoff = [
  'from: architect',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided that this card may change the page about the export.',
  'answer: This card may change docs/export.md: put quotes around the field with a comma in the example on line 8.',
  'done',
  '',
].join('\n');

const placeQuestion: Note = {
  from: 'watcher',
  to: 'architect',
  about: { role: null, task: 'card', round: 3 },
  reason: 'question',
  questions: [
    'temper could not tell where this card is. The Engineer (task 2, round 1): its report is not in the branch. What of that step is finished, and what is not?',
  ],
};

const placeHandoff = [
  'from: architect',
  'to: watcher',
  'about: the whole card, round 3',
  'summary: Looked at how far task 2 came: the code is there, and its test is not.',
  'answer: lib/export/csv.ts quotes a field and is committed. test/export-csv.test.ts has no test for it yet, and nothing shows that a test failed first.',
  'done',
  '',
].join('\n');

export const architect: RoleSpec = {
  role: 'architect',
  skills: ['mattpocock-skills:codebase-design'],
  findingPrefix: null,
  keys,
  validate: ({ fields }, facts) => halfDesignProblem(fields) ?? unsaidProblem(fields, facts),
  examples: [
    { text: designHandoff, facts: designFacts, task: 'card', round: 1 },
    { text: answerHandoff, facts: { ...designFacts, note: designQuestion }, task: 'card', round: 1 },
    { text: decisionHandoff, facts: { ...designFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: changedDesignHandoff, facts: { ...designFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: newCardHandoff, facts: { ...designFacts, note: fileNeeded }, task: 'card', round: 2 },
    { text: placeHandoff, facts: { ...designFacts, note: placeQuestion }, task: 'card', round: 3 },
    { text: answerOnBugHandoff, facts: { ...bugFacts, note: questionOnBug }, task: 'card', round: 1 },
    { text: decisionOnBugHandoff, facts: { ...bugFacts, note: fileNeededOnBug }, task: 'card', round: 2 },
    { text: designInProjectHandoff, facts: inProjectFacts, task: 'card', round: 1 },
  ],
};
