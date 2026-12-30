import { oneLine } from '../../watch/text.ts';
import { docsCriterionLine } from './docs-criteria.ts';
import { QUESTION } from './handoff-lines.ts';
import { listLines, valueOrListLines } from './line-format.ts';
import { headerLines } from './parties.ts';
import type {
  Answered,
  CardSplitNote,
  DocsCriteriaNote,
  DocsCriterion,
  FailedTryNote,
  LeftDocsOnlyNote,
  MemoryFullNote,
  NoTestsPlannedNote,
  PieceInNote,
  PieceOfCard,
  RetryNote,
  RoleContext,
  RootCauseNote,
  TaskSplitNote,
} from './types.ts';

export const NEW_CARD = 'new-card';

const GO_ON_FROM_ITS_WORK =
  'what to do: go on from its work in the worktree and on the branch. Run again each command that your report gives as proof.';
const GO_ON_AND_READ_LITTLE =
  'what to do: go on from its work in the worktree and on the branch, and read only what you need. Put back each file with uncommitted changes that your role may not change. Run again each command that your report gives as proof.';
const MAY_BE_THERE_FROM_BEFORE =
  "what to know: a session's memory was full before on this task, or on the task it was split from, so its test or its code can be on the branch already. In the Engineer's round, code from an earlier session counts as changed before the first edit. A reason under no-failing-test for the whole round then takes the place of a new failing test.";
const NO_TEST_CAN_FAIL =
  'what to know: the plan gives this task `- Tests: none`, as no test can fail for it. Your rules say what takes the place of a failing test.';
const MEET_EACH_CRITERION =
  'what to do: make the docs meet each of these, as the card words it. This comes on top of your usual job.';
const DO_THE_SAME_JOB = 'what to do: your job as it was. The last session never ran, so it left no work.';
const FAILED_TRY: Record<FailedTryNote['reason'], { title: string; whatToDo: readonly string[] }> = {
  'handoff-refused': { title: 'Handoff refused:', whatToDo: [] },
  'session-crashed': { title: 'Crashed:', whatToDo: [GO_ON_FROM_ITS_WORK] },
  'session-stuck': { title: 'Stuck:', whatToDo: [GO_ON_FROM_ITS_WORK] },
  'session-not-started': { title: 'Not started:', whatToDo: [DO_THE_SAME_JOB] },
};
const WHICH_CRITERIA_COUNT = 'what to know: these criteria count, whatever the card lists since then.';
const LEFT_OUT = '. The user took it out, so its criteria do not count';
const NOBODY_BUILDS_THESE =
  'nobody builds these, and the plan keeps them as they are. Criteria of theirs that still count need new tasks.';
const WHOLE_TEAM_BUILDS_NOW =
  'what to know: the Tech writer built this card alone until the user took the label docs-only off. Its changes are on the branch, and the whole team builds the card now. When your job is a design or a plan: Design and plan what is still missing, and no work that is done.';
const WHAT_THE_LIST_HAS =
  'about the list: it has what was open then, and what was answered in a round that never ended. All of it is part of the card. An answer of the user that names no question can be about it.';
const NO_ANSWER = 'none: the card was moved to Ready without one. Decide it yourself if you can, or ask again.';

export function movedWorkToNewCard(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some((note) => note.reason === 'decision' && note.newCard !== null);
}

export function isOnSplitTask(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some(({ reason }) => reason === 'task-split');
}

export function isWithoutTests(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some(({ reason }) => reason === 'no-tests-planned');
}

export function docsCriteriaIn(retryNotes: readonly RetryNote[]): readonly DocsCriterion[] {
  return retryNotes.find((note) => note.reason === 'docs-criteria')?.criteria ?? [];
}

// For the Architect and the Engineer, who are always told the root cause once it is found.
export function hasNoDesign({ cardType, retryNotes }: Pick<RoleContext, 'cardType' | 'retryNotes'>): boolean {
  const isDesigned = retryNotes.some((note) => note.reason === 'root-cause-found' && note.structure === 'yes');
  return cardType === 'bug' && !isDesigned;
}

export function hasWordOfUser(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some((note) => note.reason === 'answered' && note.from === 'user' && !isCutOff(note));
}

// The user moved the card to Ready, and there was no question to answer.
export function isCutOff({ questions, answer }: Answered): boolean {
  return questions === null && answer === null;
}

export function retryNoteText(note: RetryNote): string {
  if (isFailedTry(note)) return failedTryText(note);
  switch (note.reason) {
    case 'decision':
      return [
        'Decided:',
        ...headerLines(note),
        whyLine(note.why),
        `answer: ${oneLine(note.answer)}`,
        ...(note.newCard === null ? [] : [`${NEW_CARD}: ${oneLine(note.newCard)}`]),
      ].join('\n');
    case 'answered':
      return answeredText(note);
    case 'memory-full':
      return memoryFullText(note);
    case 'task-split':
      return taskSplitText(note);
    case 'no-tests-planned':
      return noTestsPlannedText(note);
    case 'docs-criteria':
      return docsCriteriaText(note);
    case 'card-split':
      return cardSplitText(note);
    case 'root-cause-found':
      return rootCauseText(note);
    case 'left-docs-only':
      return leftDocsOnlyText(note);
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

function noTestsPlannedText(note: NoTestsPlannedNote): string {
  return ['No tests planned:', ...headerLines({ ...note, from: 'watcher' }), NO_TEST_CAN_FAIL].join('\n');
}

function docsCriteriaText(note: DocsCriteriaNote): string {
  return [
    'Criteria for you:',
    ...headerLines({ ...note, from: 'tech-lead' }),
    ...listLines('criteria', note.criteria.map(docsCriterionLine)),
    MEET_EACH_CRITERION,
  ].join('\n');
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

function rootCauseText(note: RootCauseNote): string {
  return [
    'Root cause found:',
    ...headerLines({ ...note, from: 'investigator' }),
    `cause: ${oneLine(note.cause)}`,
    `reproduce: ${oneLine(note.reproduce)}`,
    ...listLines('evidence', note.evidence.map(oneLine)),
    `structure: ${note.structure}`,
  ].join('\n');
}

function leftDocsOnlyText(note: LeftDocsOnlyNote): string {
  return [
    'No longer docs-only:',
    ...headerLines({ ...note, from: 'watcher' }),
    WHOLE_TEAM_BUILDS_NOW,
    ...(note.open.length === 0 ? [] : [WHAT_THE_LIST_HAS, ...listLines('left from then', note.open.map(oneLine))]),
  ].join('\n');
}

function isFailedTry(note: RetryNote): note is FailedTryNote {
  return Object.hasOwn(FAILED_TRY, note.reason);
}

function failedTryText(note: FailedTryNote): string {
  const { title, whatToDo } = FAILED_TRY[note.reason];
  const lines = [title, ...headerLines({ ...note, from: 'watcher' }), 'attempt: 2 of 2', whyLine(note.why)];
  return [...lines, ...whatToDo].join('\n');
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
  if (isCutOff(note)) return cutOffText(note);
  const { questions, answer, notes } = note;
  return [
    'Answered:',
    ...headerLines(note),
    ...(questions === null ? [] : valueOrListLines(QUESTION, questions)),
    `answer: ${answer === null ? NO_ANSWER : oneLine(answer)}`,
    ...(notes === null ? [] : [`notes: ${oneLine(notes)}`]),
  ].join('\n');
}
