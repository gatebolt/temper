import { DASH } from './line-format.ts';
import type { Refusal, TextFormat } from './types.ts';

export type SeenLine = {
  id: string;
  result: 'pass' | 'fail';
  ran: string[];
  screenshot: string | null;
  saw: string;
};
export type NotRunLine = { id: string; result: 'not-run'; failedStep: string };
export type QaLine = SeenLine | NotRunLine;

const IN_BACKTICKS = '`[^`]+`';
const RAN = `ran +(?<ran>${IN_BACKTICKS}(?:, *${IN_BACKTICKS})*)`;
const LOOKED_AT = 'looked at +`(?<screenshot>[^`]+)`';
const SEEN = `(?<result>pass|fail) +${DASH} +(?:${RAN}|${LOOKED_AT}) +${DASH} +saw +(?<saw>\\S.*)`;
const NOT_RUN = `not-run +${DASH} +(?<failedStep>\\S+)`;
const FAILED_LINE = /^(?<id>\S+) +fail\b/;

export const QA_LINE: TextFormat = {
  shape:
    '<id> pass|fail — ran `<command>`, `<command>` — saw <what>, or <id> pass|fail — looked at `<screenshot>` — saw <what>',
  pattern: new RegExp(`^(?<id>\\S+) +(?:${SEEN}|${NOT_RUN})$`),
};
// On a QA card, where each line is about one step of a test.
export const STEP_LINE: TextFormat = {
  ...QA_LINE,
  shape: `${QA_LINE.shape}, or <id> not-run — <id of the failed step>`,
};

export function qaLines(items: readonly string[]): QaLine[] | Refusal {
  const lines: QaLine[] = [];
  for (const item of items) {
    const line = readLine(item);
    if (line === null) return { refused: `criteria: a line is "${QA_LINE.shape}": ${item}` };
    lines.push(line);
  }
  return lines;
}

function readLine(item: string): QaLine | null {
  const read = QA_LINE.pattern.exec(item)?.groups;
  if (read === undefined) return null;
  const { id, result, ran = '', screenshot = null, saw, failedStep } = read;
  if (result !== 'pass' && result !== 'fail') return { id, result: 'not-run', failedStep };
  return { id, result, ran: ran.split('`').filter((_, index) => index % 2 === 1), screenshot, saw };
}

// None for an item that is no line of QA, as in a refused report.
export function commandsRunFor(item: string): string[] {
  const line = readLine(item);
  return line === null || line.result === 'not-run' ? [] : line.ran;
}

export function fitsInLine(command: string): boolean {
  return !/[`\n]/.test(command);
}

// Null for a line that did not fail.
export function failedIdIn(item: string): string | null {
  return FAILED_LINE.exec(item)?.groups?.id ?? null;
}

export function notRunProblem(lines: readonly QaLine[], ids: readonly string[]): string | null {
  const failed = lines.filter(({ result }) => result === 'fail').map(({ id }) => id);
  const mayBeNotRun = (line: NotRunLine) => failed.includes(line.failedStep) && isLaterStepOfItsTest(line, ids);
  const wrong = lines.find((line) => line.result === 'not-run' && !mayBeNotRun(line));
  return wrong === undefined
    ? null
    : `criteria: ${wrong.id} is not-run, but only a step after a failed step of the same test may be: run it, or ask`;
}

function isLaterStepOfItsTest({ id, failedStep }: NotRunLine, ids: readonly string[]): boolean {
  const test = placeOfStep(id)?.test;
  return test !== undefined && test === placeOfStep(failedStep)?.test && ids.indexOf(failedStep) < ids.indexOf(id);
}

// Null for a criterion, which is no step of a test.
export function placeOfStep(id: string): { test: string; step: string } | null {
  const lastDot = id.lastIndexOf('.');
  return lastDot === -1 ? null : { test: id.slice(0, lastDot), step: id.slice(lastDot + 1) };
}
