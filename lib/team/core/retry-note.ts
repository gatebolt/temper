import { oneLine } from '../../watch/text.ts';
import { QUESTION } from './handoff-lines.ts';
import { valueOrListLines } from './line-format.ts';
import { headerLines } from './parties.ts';
import type { Answered, FailedTryNote, RetryNote } from './types.ts';

export const NEW_CARD = 'new-card';

const GO_ON_FROM_ITS_WORK =
  'what to do: go on from its work in the worktree and on the branch. Run again each command that your report gives as proof.';
const DO_THE_SAME_JOB = 'what to do: your job as it was. The last session never ran, so it left no work.';
const NO_ANSWER = 'none: the card was moved to Ready without one. Decide it yourself if you can, or ask again.';

export function movedWorkToNewCard(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some((note) => note.reason === 'decision' && note.newCard !== null);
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
  }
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
