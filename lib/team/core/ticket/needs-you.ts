import type { WayOn } from '../decisions/ways-on.ts';

export type Choice = { want: string; steps: readonly [string, ...string[]]; then: string };
export type Choices = readonly [Choice, ...Choice[]]; // the first is the recommended one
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
  // What "Built so far" says. Without it, nothing is built.
  built?: string;
  choices: Choices;
};
// Both are ready to show.
export type OnTheCard = { card: string; builtSoFar: string };

export const NEEDS_YOU = '✋ **NEEDS YOU**';
// These two tell what brings a card on when its comment is read back, so the choices use them word for word.
export const ANSWER_STEP = 'Comment `Answer: …` on this card, with your answer in place of the dots';
export const GOES_ON_BY_ITSELF = 'temper goes on with this card by itself.';
export const NOT_CLEAR = "temper can't tell yet what your comment asks for";
const WHAT_HAPPENED = '**What happened:**';
const WHAT_YOU_CAN_DO = '**What you can do:**';
// Kaneo takes 10,000 characters, with the board's own first line.
const LONGEST_TEXT = 9_900;
const LONGEST_HAPPENED = 7_000;
const LONGEST_ALSO = 2_000;
const CUT_TO_FIT = '… cut to fit';
const FENCE_OPENS = /^(`{3,})[^`]*$/;
const FIRST_LETTER = 'A'.charCodeAt(0);

export function needsYouText({ happened, also = [], choices }: NeedsYou, { card, builtSoFar }: OnTheCard): string {
  const besides = also.length === 0 ? '' : `\n\n${cutToFit(also.join(' '), LONGEST_ALSO)}\n`;
  const withHappened = (text: string) =>
    [
      `${NEEDS_YOU}\n`,
      `**Card:** ${card}`,
      `${WHAT_HAPPENED} ${text}${besides}`,
      `**Built so far:** ${builtSoFar}\n`,
      `${WHAT_YOU_CAN_DO}\n`,
      choices.map(choiceText).join('\n\n'),
    ].join('\n');
  const room = LONGEST_TEXT - withHappened('').length;
  return withHappened(cutToFit(happened, Math.min(LONGEST_HAPPENED, room)));
}

// What a card made of a comment asks the user. Null for any other stop.
export function questionIn(needsYou: string): string | null {
  const lines = needsYou.split('\n');
  const opens = lines.indexOf(`${WHAT_HAPPENED} ${NOT_CLEAR}:`) + 1;
  const fence = opens === 0 ? undefined : FENCE_OPENS.exec(lines[opens])?.[1];
  if (fence === undefined) return null;
  return lines.slice(opens + 1, lines.indexOf(fence, opens + 1)).join('\n');
}

function choiceText({ want, steps, then }: Choice, index: number): string {
  const numbered = steps.map((step, at) => `${at + 1}. ${step}`);
  return [`**${choiceName(index)}: ${want}**`, ...numbered, '', `Then: ${then}`].join('\n');
}

// Whole lines below the last heading: what has happened can quote the same words, and comes first.
export function wayOnIn(needsYou: string): 'answer' | 'sub-ticket' | 'other' {
  const lines = needsYou.slice(needsYou.lastIndexOf(WHAT_YOU_CAN_DO)).split('\n');
  if (lines.some((line) => line.replace(/^\d+\. /, '') === ANSWER_STEP)) return 'answer';
  return lines.includes(`Then: ${GOES_ON_BY_ITSELF}`) ? 'sub-ticket' : 'other';
}

// A code block that is cut is closed, so that the choices do not end up in it.
function cutToFit(text: string, longest: number): string {
  if (text.length <= longest) return text;
  const cut = cutTo(longest, text);
  const fence = openFence(cut);
  return fence === null ? cut : `${cut}\n${fence}`;
}

function openFence(text: string): string | null {
  let open: string | null = null;
  for (const line of text.split('\n')) {
    if (open === null) open = FENCE_OPENS.exec(line)?.[1] ?? null;
    else if (line === open) open = null;
  }
  return open;
}

export function cutTo(longest: number, text: string): string {
  return text.length <= longest ? text : `${text.slice(0, longest)}\n${CUT_TO_FIT}`;
}

export function cutToEnd(longest: number, text: string): string {
  return text.length <= longest ? text : `${CUT_TO_FIT}\n${text.slice(-longest)}`;
}

export const choiceLetter = (index: number): string => String.fromCharCode(FIRST_LETTER + index);

function choiceName(index: number): string {
  const letter = choiceLetter(index);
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
