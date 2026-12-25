import { oneLine } from '../../watch/text.ts';
import { headerLines } from './parties.ts';
import type { RetryNote } from './types.ts';

export const NEW_CARD = 'new-card';

export function movedWorkToNewCard(retryNotes: readonly RetryNote[]): boolean {
  return retryNotes.some((note) => note.reason === 'decision' && note.newCard !== null);
}

export function retryNoteText(note: RetryNote): string {
  const why = `why: ${oneLine(note.why)}`;
  switch (note.reason) {
    case 'handoff-refused':
      return ['Handoff refused:', ...headerLines({ ...note, from: 'watcher' }), 'attempt: 2 of 2', why].join('\n');
    case 'decision':
      return [
        'Decided:',
        ...headerLines(note),
        why,
        `answer: ${oneLine(note.answer)}`,
        ...(note.newCard === null ? [] : [`${NEW_CARD}: ${oneLine(note.newCard)}`]),
      ].join('\n');
  }
}
