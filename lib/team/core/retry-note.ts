import { oneLine } from '../../watch/text.ts';
import { headerLines } from './parties.ts';
import type { RetryNote } from './types.ts';

export function retryNoteText(note: RetryNote): string {
  const why = `why: ${oneLine(note.why)}`;
  switch (note.reason) {
    case 'handoff-refused':
      return ['Handoff refused:', ...headerLines({ ...note, from: 'watcher' }), 'attempt: 2 of 2', why].join('\n');
    case 'decision':
      return ['Decided:', ...headerLines(note), why, `answer: ${oneLine(note.answer)}`].join('\n');
  }
}
