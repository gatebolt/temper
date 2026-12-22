import { QUESTION } from './handoff-lines.ts';
import { headerLines } from './header.ts';
import { valueOrListLines } from './line-parts.ts';
import type { Restart } from './types.ts';

const MOST_ATTEMPTS = 2;

export const RESTART_PREFIXES: Record<Restart['reason'], string> = {
  answer: 'Answer:',
  retry: 'Retry:',
  'handoff-refused': 'Handoff refused:',
};

export function restartText(restart: Restart): string {
  return [RESTART_PREFIXES[restart.reason], ...headerLines(restart), ...bodyLines(restart)].join('\n');
}

function bodyLines(restart: Restart): string[] {
  if (restart.reason === 'answer') {
    return [...valueOrListLines(QUESTION, restart.questions), `answer: ${restart.answer}`];
  }
  const { attempt, why, savedCommit } = restart;
  const savedWork = savedCommit === null ? [] : [`saved work: ${savedCommit}`];
  return [`attempt: ${attempt} of ${MOST_ATTEMPTS}`, `why: ${why}`, ...savedWork];
}
