import { planPath } from '../card-files.ts';
import { isOnSplitCard } from '../note.ts';
import { hasWordOfUser } from '../retry-note.ts';
import { SPLIT_PIECE } from '../split.ts';
import type {
  DoneHandoff,
  Fields,
  HandoffFacts,
  KeyCondition,
  KeyRule,
  Note,
  RoleContext,
  RoleSpec,
} from '../types.ts';
import { ANSWER, withAnswer } from './answer.ts';
import { COMMENTS, commentAnswersProblem } from './comment-answers.ts';
import { changeHandoff, COMMENT_FACTS, KEYS_ON_COMMENT, nothingHandoff } from './comment-understanding.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COUNT } from './field-checks.ts';

const SIZES = ['1', '2', '3', '5', '8', '13'];
export const POINTS: KeyRule = { key: 'points', shape: 'value', required: true, choices: SIZES };

const AT_ANY_SIZE: KeyCondition = { key: POINTS.key, values: SIZES };
const PLANNED: KeyCondition = { key: POINTS.key, values: ['1', '2', '3', '5'] };
const TOO_BIG: KeyCondition = { key: POINTS.key, values: ['8', '13'] };

export const SPLIT: KeyRule = { key: 'split', shape: 'list', required: TOO_BIG, itemFormat: SPLIT_PIECE };

const KEYS: readonly KeyRule[] = [POINTS, ...planKeys(AT_ANY_SIZE), SPLIT];
const KEYS_ON_SPLIT_CARD: readonly KeyRule[] = [POINTS, ...planKeys(PLANNED)];

export const SPLIT_INTO: KeyRule = {
  key: 'split-into',
  meaning: 'how many tasks the full task became, itself included; 1 only when the user lets it go on as it is',
  shape: 'value',
  required: true,
  valueFormat: COUNT,
};

export const WHY_NO_HELP: KeyRule = {
  key: 'why',
  meaning: 'what the first fix changed, with a file and line, and why it did not help',
  shape: 'value',
  required: true,
};
export const DIFFERENTLY: KeyRule = {
  key: 'differently',
  meaning: 'what this fix does differently',
  shape: 'value',
  required: true,
};

const KEYS_ON_FULL_MEMORY: readonly KeyRule[] = [ANSWER, ...planKeys(true), SPLIT_INTO];

function planKeys(required: KeyRule['required']): KeyRule[] {
  return [
    { key: 'plan', shape: 'value', required },
    { key: 'tasks', shape: 'value', required, valueFormat: COUNT },
  ];
}

function keys({ cardType, note, retryNotes }: RoleContext): readonly KeyRule[] {
  if (cardType === 'comment') return KEYS_ON_COMMENT;
  if (note?.reason === 'changes-requested') return [COMMENTS];
  if (note?.reason === 'fix-did-not-help') return [WHY_NO_HELP, DIFFERENTLY];
  if (note?.reason === 'memory-full') return KEYS_ON_FULL_MEMORY;
  return withAnswer(isOnSplitCard({ note, retryNotes }) ? KEYS_ON_SPLIT_CARD : KEYS, note);
}

export function splitOf(note: Note | null, fields: Fields): { task: number; into: number } | null {
  return note?.reason === 'memory-full' ? { task: note.task, into: Number(fields[SPLIT_INTO.key]) } : null;
}

function leftWholeProblem({ fields }: DoneHandoff, { retryNotes }: HandoffFacts): string | null {
  if (fields[SPLIT_INTO.key] !== '1' || hasWordOfUser(retryNotes)) return null;
  return `${SPLIT_INTO.key}: 1 leaves the task as it is, which only the user can decide: split it, or ask them`;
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
  `plan: ${planPath('export-csv')}`,
  'tasks: 1',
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

const fullMemory: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'memory-full',
  task: 2,
  tokens: 210_000,
  commits: '4f1c2ab..9e8d7c6',
};

const splitTaskHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: engineer, task 2, round 1',
  'summary: Split task 2 in two: the quoting, which is nearly done, and the line breaks.',
  'answer: Finish the quoting in lib/export/csv.ts, and leave line breaks inside a field to the new task 3.',
  `plan: ${planPath('export-csv')}`,
  'tasks: 4',
  'split-into: 2',
  'done',
  '',
].join('\n');

const nextPiece: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 2 },
  reason: 'plan-piece',
  name: 'Import from CSV',
  criteria: ['C2'],
  ticket: null,
};

const pieceHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: Planned the import as one new task, after the finished export.',
  'points: 3',
  `plan: ${planPath('export-csv')}`,
  'tasks: 2',
  'done',
  '',
].join('\n');

const fixDidNotHelp: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 1 },
  reason: 'fix-did-not-help',
};

const lookHandoff = [
  'from: tech-lead',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Found why a quote is still lost: the first fix came after the place that drops it.',
  'why: The first fix doubles quotes at lib/export/rows.ts:8, but quoteField has dropped them before, at lib/export/csv.ts:12.',
  'differently: Double each quote in quoteField in lib/export/csv.ts, before the field is wrapped.',
  'done',
  '',
].join('\n');

export const techLead: RoleSpec = {
  role: 'tech-lead',
  skills: [],
  findingPrefix: null,
  keys,
  validate: (handoff, facts) => commentAnswersProblem(handoff, facts.note) ?? leftWholeProblem(handoff, facts),
  examples: [
    { text: planHandoff, facts: planFacts, task: 'card', round: 1 },
    { text: splitHandoff, facts: planFacts, task: 'card', round: 1 },
    { text: answerHandoff, facts: { ...planFacts, note: planQuestion }, task: 'card', round: 1 },
    { text: decisionHandoff, facts: { ...planFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: changedPlanHandoff, facts: { ...planFacts, note: decisionNeeded }, task: 'card', round: 2 },
    { text: commentsHandoff, facts: { ...planFacts, note: commentsNote }, task: 'card', round: 2 },
    { text: splitTaskHandoff, facts: { ...planFacts, note: fullMemory }, task: 'card', round: 2 },
    { text: pieceHandoff, facts: { ...planFacts, note: nextPiece }, task: 'card', round: 2 },
    {
      text: lookHandoff,
      facts: { ...planFacts, cardType: 'bug', designFiles: null, note: fixDidNotHelp },
      task: 'card',
      round: 1,
    },
    { text: changeHandoff, facts: COMMENT_FACTS, task: 'card', round: 1 },
    { text: nothingHandoff, facts: COMMENT_FACTS, task: 'card', round: 1 },
  ],
};
