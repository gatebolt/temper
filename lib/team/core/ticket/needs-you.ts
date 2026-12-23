export type NeedsYou = { happened: string; options: readonly [string, ...string[]] };

const FIRST_LETTER = 'A'.charCodeAt(0);

export function needsYouText({ happened, options }: NeedsYou): string {
  return [
    '✋ **NEEDS YOU**',
    `**What happened:** ${happened}`,
    '**What you can do:**',
    ...options.map((option, index) => `- ${optionName(index)}: ${option}`),
  ].join('\n');
}

function optionName(index: number): string {
  const letter = String.fromCharCode(FIRST_LETTER + index);
  return index === 0 ? `${letter} (recommended)` : letter;
}
