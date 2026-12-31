import { screenshotsDir } from './card-files.ts';
import { screenshotPrefix } from './roles/qa.ts';

export const LONGEST_QA_COMMAND_MS = 3 * 60 * 60_000;

const SHOWN_CRITERION = 'C2';

const NAME_COMMANDS_RULE =
  "After `ran`, name each command that you judged by, between backticks, exactly as you gave it to Bash: the whole call, pipes included. temper looks each one up in the session's log.";
const SEEN_TO_THE_END_RULE = `For a pass, each of them must have ended by itself, with any exit code. So run it in the foreground, with no \`&\` at its end and with a \`timeout\` that fits it (at most ${LONGEST_QA_COMMAND_MS}). A server may run in the background: name the command that showed what it did.`;
const LOOKED_AT_RULE =
  "A command with a backtick or a line break doesn't fit in the line: let it end, save what it printed to a file with the screenshots, and give `looked at` with that file.";
const SAW_RULE = 'After `saw`, write what was there, word for word when it is short, and never what you expected.';

export function qaRules(slug: string): string {
  const shots = `Save each screenshot at \`${screenshotsDir(slug)}<file-name>\`, whatever folder the repo's own QA skill names. A failed criterion needs a screenshot whose file name starts with its id and a dash, such as \`${screenshotPrefix(SHOWN_CRITERION)}\`. A text file with what a terminal printed is a screenshot too. A screenshot from an earlier round doesn't count: take it again.`;
  return [NAME_COMMANDS_RULE, SEEN_TO_THE_END_RULE, LOOKED_AT_RULE, SAW_RULE, shots].join('\n\n');
}
