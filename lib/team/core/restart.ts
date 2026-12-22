import { QUESTION } from './handoff-lines.ts';
import { headerLines } from './header.ts';
import { listLines, valueOrListLines } from './line-parts.ts';
import { ATTEMPTS, type Restart } from './types.ts';

export const RESTART_PREFIXES: Record<Restart['reason'], string> = {
  answer: 'Answer:',
  'fault-found': 'Fault found:',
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
  const { savedCommit } = restart;
  const savedWork = savedCommit === null ? [] : [`saved work: ${savedCommit}`];
  return [...reasonLines(restart), ...savedWork];
}

function reasonLines(restart: Exclude<Restart, { reason: 'answer' }>): string[] {
  if (restart.reason === 'fault-found') return faultLines(restart);
  return [`attempt: ${restart.attempt} of ${ATTEMPTS.length}`, `why: ${restart.why}`];
}

export function faultLines({ cause, evidence }: { cause: string; evidence: readonly string[] }): string[] {
  return [`cause: ${cause}`, ...listLines('evidence', evidence)];
}
