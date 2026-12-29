import { oneLine } from '../../watch/text.ts';
import { QUESTION } from './handoff-lines.ts';
import { listLines, valueOrListLines } from './line-format.ts';
import { headerLines } from './parties.ts';
import type {
  Answered,
  CardSplitNote,
  FailedTryNote,
  MemoryFullNote,
  PieceInNote,
  PieceOfCard,
  RetryNote,
  TaskSplitNote,
} from './types.ts';

export const NEW_CARD = 'new-card';

const GO_ON_FROM_ITS_WORK =
  'what to do: go on from its work in the worktree and on the branch. Run again each command that your report gives as proof.';
const GO_ON_AND_READ_LITTLE =
  'what to do: go on from its work in the worktree and on the branch, and read only what you need. Put back each file with uncommitted changes that your role may not change. Run again each command that your report gives as proof.';
const MAY_BE_THERE_FROM_BEFORE =
  "what to know: a session's memory was full before on this task, or on the task it was split from, so its test or its code can be on the branch already. In the Engineer's round, code from an earlier session counts as changed before the first edit. A reason under no-failing-test for the whole round then takes the place of a new failing test.";
const DO_THE_SAME_JOB = 'what to do: your job as it was. The last session never ran, so it left no work.';
const WHICH_CRITERIA_COUNT = 'what to know: these criteria count, whatever the card lists since then.';
const LEFT_OUT = '. The user took it out, so its criteria do not count';
const NOBODY_BUILDS_THESE =
  'nobody builds these, and the plan keeps them as they are. Criteria of theirs that still count need new tasks.';
const NO_ANSWER = 'none: the card was moved to Ready without one. Decide it yourself if you can, or ask again.';

export function movedWorkToNewCard(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some((note) => note.reason === 'decision' && note.newCard !== null);
}

export function isOnSplitTask(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some(({ reason }) => reason === 'task-split');
}

export function hasWordOfUser(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some((note) => note.reason === 'answered' && note.from === 'user' && !isCutOff(note));
}

// The user moved the card to Ready, and there was no question to answer.
export function isCutOff({ questions, answer }: Answered): boolean {
  return questions === null && answer === null;
}

export function retryNoteText(note: RetryNote): string {
  switch (note.reason) {
    case 'handoff-refused':
      return failedTryLines('Handoff refused:', note).join('\n');
    case 'session-crashed':
      return [...failedTryLines('Crashed:', note), GO_ON_FROM_ITS_WORK].join('\n');
    case 'session-stuck':
      return [...failedTryLines('Stuck:', note), GO_ON_FROM_ITS_WORK].join('\n');
    case 'session-not-started':
      return [...failedTryLines('Not started:', note), DO_THE_SAME_JOB].join('\n');
    case 'decision':
      return [
        'Decided:',
        ...headerLines(note),
        whyLine(note.why),
        `answer: ${oneLine(note.answer)}`,
        ...(note.newCard === null ? [] : [`${NEW_CARD}: ${oneLine(note.newCard)}`]),
      ].join('\n');
    case 'answered':
      return isCutOff(note) ? cutOffText(note) : answeredText(note);
    case 'memory-full':
      return memoryFullText(note);
    case 'task-split':
      return taskSplitText(note);
    case 'card-split':
      return cardSplitText(note);
  }
}

export function fullMemoryLines({ tokens, commits }: Pick<MemoryFullNote, 'tokens' | 'commits'>): string[] {
  return [`size: ${tokens === null ? 'unknown' : `${tokens} tokens`}`, `commits: ${commits ?? 'none'}`];
}

function memoryFullText(note: MemoryFullNote): string {
  return [
    'Memory full:',
    ...headerLines({ ...note, from: 'watcher' }),
    ...fullMemoryLines(note),
    whyLine('the memory of the last session in this round was full'),
    GO_ON_AND_READ_LITTLE,
  ].join('\n');
}

function taskSplitText(note: TaskSplitNote): string {
  return ['Split task:', ...headerLines({ ...note, from: 'watcher' }), MAY_BE_THERE_FROM_BEFORE].join('\n');
}

export function pieceInWords({ name, criteria, ticket }: PieceOfCard): string {
  return `${oneLine(name)}${ticket === null ? '' : ` (${ticket})`} — ${criteria.join(', ')}`;
}

function pieceOfSplitInWords(piece: PieceInNote): string {
  return `${pieceInWords(piece)}${piece.isLeftOut ? LEFT_OUT : ''}`;
}

function cardSplitText(note: CardSplitNote): string {
  const dropped = note.droppedTasks.join(', ');
  return [
    'Split card:',
    ...headerLines({ ...note, from: 'watcher' }),
    whyLine('the card was too big, so its pieces are built one after another on this branch'),
    ...listLines('pieces', note.pieces.map(pieceOfSplitInWords)),
    `criteria: ${note.criteria.join(', ')}`,
    WHICH_CRITERIA_COUNT,
    ...(dropped === '' ? [] : [`dropped tasks: ${dropped} — ${NOBODY_BUILDS_THESE}`]),
  ].join('\n');
}

function failedTryLines(title: string, note: FailedTryNote): string[] {
  return [title, ...headerLines({ ...note, from: 'watcher' }), 'attempt: 2 of 2', whyLine(note.why)];
}

function whyLine(why: string): string {
  return `why: ${oneLine(why)}`;
}

function cutOffText(note: Answered): string {
  return [
    'Cut off:',
    ...headerLines({ ...note, from: 'watcher' }),
    whyLine('the last session in this round stopped before its report was accepted'),
    GO_ON_FROM_ITS_WORK,
  ].join('\n');
}

function answeredText(note: Answered): string {
  const { questions, answer, notes } = note;
  return [
    'Answered:',
    ...headerLines(note),
    ...(questions === null ? [] : valueOrListLines(QUESTION, questions)),
    `answer: ${answer === null ? NO_ANSWER : oneLine(answer)}`,
    ...(notes === null ? [] : [`notes: ${oneLine(notes)}`]),
  ].join('\n');
}
