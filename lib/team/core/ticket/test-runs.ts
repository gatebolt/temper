import { oneLine } from '../../../watch/text.ts';
import type { TestRun } from '../test-runs.ts';
import { timeOf } from './date-and-time.ts';

export type SessionTestRuns = {
  at: number;
  from: string;
  sessionId: string;
  runs: TestRun[];
  problem: string | null; // what of it can't be read, in full sentences
};

const LONGEST_COMMAND = 300;
const NO_TIME = '--:--';
const RESULT_IN_WORDS: Record<TestRun['result'], string> = {
  passed: 'passed',
  failed: 'failed',
  'timed-out': 'timed out',
  'no-result': 'no result',
};
const RESULT_WIDTH = Math.max(...Object.values(RESULT_IN_WORDS).map((words) => words.length));
const GAP = '  ';
const HIDDEN = `${GAP}(a pipe, ; or line break can hide its result)`;
// They can break a line, or show its words in another order.
const CONTROL_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export function withTestRuns(before: readonly SessionTestRuns[], one: SessionTestRuns): SessionTestRuns[] {
  if (one.runs.length === 0 && one.problem === null) return [...before];
  const isKnown = before.some(({ sessionId }) => sessionId === one.sessionId);
  return isKnown ? before.map((known) => (known.sessionId === one.sessionId ? one : known)) : [...before, one];
}

// The commands must be redacted already: a secret that is cut, or put on one line, is no longer recognised.
export function testRunLines({ runs, problem }: SessionTestRuns, startedAt: number): string[] {
  const lines = runs.map(({ at, command, result, isHidden }) => {
    const time = at === null ? NO_TIME : timeOf(at, startedAt);
    const columns = [time, RESULT_IN_WORDS[result].padEnd(RESULT_WIDTH), commandInWords(command)];
    return `${columns.join(GAP)}${isHidden ? HIDDEN : ''}`;
  });
  return problem === null ? lines : [...lines, problem];
}

function commandInWords(command: string): string {
  const characters = [...oneLine(command).replace(CONTROL_CHARACTER, ' ')];
  const start = characters.slice(0, LONGEST_COMMAND).join('');
  return characters.length > LONGEST_COMMAND ? `${start}…` : start;
}
