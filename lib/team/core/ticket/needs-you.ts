import type { WayOn } from '../decisions/ways-on.ts';

export type NeedsYou = {
  happened: string;
  // What a role asks the user, in its own words. The pull request shows these, and never the rest of `happened`.
  questions?: readonly string[];
  wayOn: WayOn;
  // What only the user can put right before the card goes on, where others can have pushed as well.
  toPutRight?: string;
  also?: readonly string[];
  // What STATUS says once the user has this, and never before. It shows that they were asked.
  toldOnceAsked?: readonly string[];
  options: readonly [string, ...string[]];
};

export const NEEDS_YOU = '✋ **NEEDS YOU**';
const WHAT_YOU_CAN_DO = '**What you can do:**';
const LONGEST_HAPPENED = 7_000;
const LONGEST_ALSO = 2_000;
const CUT_TO_FIT = '… cut to fit';
const FIRST_LETTER = 'A'.charCodeAt(0);

export function needsYouText({ happened, also = [], options }: NeedsYou): string {
  return [
    NEEDS_YOU,
    `**What happened:** ${cutToFit(happened, LONGEST_HAPPENED)}`,
    ...(also.length === 0 ? [] : [`**Also:** ${cutToFit(also.join(' '), LONGEST_ALSO)}`]),
    WHAT_YOU_CAN_DO,
    ...options.map((option, index) => `- ${optionName(index)}: ${option}`),
  ].join('\n');
}

// What has happened can quote the same words, and comes first.
export function optionsIn(needsYou: string): string {
  return needsYou.slice(needsYou.lastIndexOf(WHAT_YOU_CAN_DO) + WHAT_YOU_CAN_DO.length);
}

// The comment has to hold the options too. The last line of a text with details is the fence that closes them.
function cutToFit(text: string, longest: number): string {
  if (text.length <= longest) return text;
  const lastLine = text.includes('\n') ? text.slice(text.lastIndexOf('\n')) : '';
  return `${cutTo(longest, text)}${lastLine}`;
}

export function cutTo(longest: number, text: string): string {
  return text.length <= longest ? text : `${text.slice(0, longest)}\n${CUT_TO_FIT}`;
}

export function cutToEnd(longest: number, text: string): string {
  return text.length <= longest ? text : `${CUT_TO_FIT}\n${text.slice(-longest)}`;
}

function optionName(index: number): string {
  const letter = String.fromCharCode(FIRST_LETTER + index);
  return index === 0 ? `${letter} (recommended)` : letter;
}

// For the log: `withDetails` puts the reason under the first line, in a code block.
export function inOneLine(happened: string): string {
  const [what, ...rest] = happened.split('\n');
  const detail = rest.find((line) => line.trim() !== '' && !line.startsWith('```'));
  return detail === undefined ? what : `${what} ${detail}`;
}

// The lines after the first can hold what a role, git, a gate or GitHub said, and only the card may show that.
export function inPublic(happened: string): string {
  const [what, ...rest] = happened.split('\n');
  if (rest.length === 0) return what;
  return what.endsWith(':') ? `${what} see the card` : `${what} See the card.`;
}
