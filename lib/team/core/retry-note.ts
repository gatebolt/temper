import { oneLine } from '../../watch/text.ts';
import { headerLines } from './parties.ts';
import type { RetryNote } from './types.ts';

const FIRST_LINES: Record<RetryNote['reason'], string> = { 'handoff-refused': 'Handoff refused:' };

export function retryNoteText({ reason, to, about, why }: RetryNote): string {
  return [
    FIRST_LINES[reason],
    ...headerLines({ from: 'watcher', to, about }),
    'attempt: 2 of 2',
    `why: ${oneLine(why)}`,
  ].join('\n');
}
