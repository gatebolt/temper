export const TASK_HEADING = /^### Task (\d+): +(\S.*)$/;
const NUMBER = '(?:\\d+|(?:one|two|three|four|five|six|seven|eight|nine|ten)\\b)';
const MARKED_UP_HEADING = `(?:#+|\\*\\*|__) *task *${NUMBER}`;
const BARE_HEADING = `task +${NUMBER} *(?:[:—–]| - |$)`;
const MEANT_AS_TASK_HEADING = new RegExp(`^ *(?:${MARKED_UP_HEADING}|${BARE_HEADING})`, 'i');

// Also one that is badly written.
export function isMeantAsTaskHeading(line: string): boolean {
  return MEANT_AS_TASK_HEADING.test(line);
}
