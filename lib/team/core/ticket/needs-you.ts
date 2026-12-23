export type NeedsYou = { happened: string; options: readonly [string, ...string[]] };

const LONGEST_HAPPENED = 8_000;
const CUT_TO_FIT = '\n… cut to fit';
const FIRST_LETTER = 'A'.charCodeAt(0);

export function needsYouText({ happened, options }: NeedsYou): string {
  return [
    '✋ **NEEDS YOU**',
    `**What happened:** ${cutToFit(happened)}`,
    '**What you can do:**',
    ...options.map((option, index) => `- ${optionName(index)}: ${option}`),
  ].join('\n');
}

// The comment has to hold the options too. The last line is the fence that closes the details.
function cutToFit(happened: string): string {
  if (happened.length <= LONGEST_HAPPENED) return happened;
  const lastLine = happened.slice(happened.lastIndexOf('\n'));
  return `${happened.slice(0, LONGEST_HAPPENED)}${CUT_TO_FIT}${lastLine}`;
}

function optionName(index: number): string {
  const letter = String.fromCharCode(FIRST_LETTER + index);
  return index === 0 ? `${letter} (recommended)` : letter;
}
