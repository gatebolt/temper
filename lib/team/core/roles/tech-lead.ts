import { planPath } from '../card-files.ts';
import { SPLIT_PIECE } from '../split.ts';
import type { HandoffFacts, KeyCondition, KeyRule, Note, RoleContext, RoleSpec } from '../types.ts';
import { withAnswer } from './answer.ts';
import { COMMENTS, commentAnswersProblem } from './comment-answers.ts';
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

function keys({ note }: RoleContext): readonly KeyRule[] {
  return note?.reason === 'changes-requested' ? [COMMENTS] : withAnswer(KEYS, note);
}

const planFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: [], committedFiles: [] };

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

const planQuestion: Note = {
  from: 'engineer',
  to: 'tech-lead',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['Does task 2 write the header row, or does task 1?'],
};

const answerHandoff = [
  'from: tech-lead',
  'to: engineer',
  'about: engineer, task 2, round 1',
  'summary: Answered which task writes the header row; the plan stays as it is.',
  'answer: Task 1 writes it in lib/export/csv.ts, so task 2 only adds rows under it.',
  'done',
  '',
].join('\n');

const decisionNeeded: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: 'engineer', task: 2, round: 3 },
  reason: 'decision-needed',
  mayMakeCard: false,
  why: 'the Reviewer has blocked 2 times in a row on task 2, with R1 still open',
  open: ['blocking: R1 lib/export/csv.ts:12 a field that holds a quote is cut short'],
};

const decisionHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided where a quote is doubled; the plan stays as it is.',
  'answer: Double each quote in quoteField in lib/export/csv.ts, before the field is wrapped.',
  'done',
  '',
].join('\n');

const changedPlanHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: engineer, task 2, round 3',
  'summary: Decided to build the quoting on its own, and added a third task for it to the plan.',
  'answer: Leave quotes inside a field to the new task 3, and make only the commas right here.',
  'points: 3',
  `plan: ${planPath('export-csv')}`,
  'tasks: 3',
  'done',
  '',
].join('\n');

const commentsNote: Note = {
  from: 'user',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 2 },
  reason: 'changes-requested',
  comments: [
    {
      n: 1,
      author: 'ana',
      text: 'The button should say "Download"',
      place: { file: 'lib/export/csv.ts', line: 12 },
      decided: null,
    },
    { n: 2, author: 'ana', text: 'Why not JSON?', place: null, decided: null },
    { n: 3, author: 'ana', text: 'Move the button up', place: null, decided: null },
  ],
};

const commentsHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: Answered the three comments; one of them is a change.',
  'comments:',
  '- P1 — change — the button\'s text becomes "Download"',
  '- P2 — no change — the design asks for a CSV file',
  '- P3 — unclear — which of the two buttons do you mean?',
  'done',
  '',
].join('\n');

export const techLead: RoleSpec = {
  role: 'tech-lead',
  skills: [],
  findingPrefix: null,
  keys,
  validate: (handoff, { note }) => commentAnswersProblem(handoff, note),
  examples: [
    { text: planHandoff, facts: planFacts, task: 'card', round: 1 },
    { text: splitHandoff, facts: planFacts, task: 'card', round: 1 },
    { text: answerHandoff, facts: { ...planFacts, note: planQuestion }, task: 'card', round: 1 },
    { text: decisionHandoff, facts: { ...planFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: changedPlanHandoff, facts: { ...planFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: commentsHandoff, facts: { ...planFacts, note: commentsNote }, task: 'card', round: 2 },
  ],
};
