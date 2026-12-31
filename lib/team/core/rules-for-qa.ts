import { screenshotsDir, testsPath } from './card-files.ts';
import { screenshotStarts } from './roles/qa.ts';
import type { Invocation } from './types.ts';

const LONGEST_QA_COMMAND_HOURS = 3;
export const LONGEST_QA_COMMAND_MS = LONGEST_QA_COMMAND_HOURS * 60 * 60_000;

const SHOWN_CRITERION = 'C2';
const SHOWN_STEP = 'J1.2';

const NAME_COMMANDS_RULE =
  "After `ran`, name each command that you judged by, between backticks, exactly as you gave it to Bash: the whole call, pipes included. Naming the whole call is the safe way. One whole command of it, between two `;`, counts too when the call ended with exit code 0. temper looks each one up in the session's log.";
const SEEN_TO_THE_END_RULE = `For a pass, each of them must have ended by itself, with any exit code. So run it in the foreground, with no \`&\` at its end, and set the Bash tool's \`timeout\` to fit it (at most ${LONGEST_QA_COMMAND_MS} ms, which is ${LONGEST_QA_COMMAND_HOURS} hours). A server may run in the background: name the command that showed what it did.`;
const LOOKED_AT_RULE =
  "A command with a backtick or a line break doesn't fit in the line: let it end, save what it printed to a file with the screenshots, and give `looked at` with that file.";
const SAW_RULE = 'After `saw`, write what was there, word for word when it is short, and never what you expected.';

const FAILED_CRITERION_SHOT = `A failed criterion needs a screenshot whose file name starts with its id and a dash, such as ${startsInWords(SHOWN_CRITERION)}.`;
const FAILED_STEP_SHOT = `A failed step needs a screenshot whose file name starts ${startsInWords(SHOWN_STEP)}, when \`${SHOWN_STEP}\` failed.`;
const TESTS_IN_ORDER_RULE =
  'Before each test, bring the product to what its `Start:` line says. Do its steps in order, exactly as `Do` says, and compare what you see with `Expect`. When a step fails only because the docs are wrong, do it the way that works, judge the step by that, and give the docs `fail`. When a step fails, leave out the later steps of that test, and give each of them the line `<id> not-run — <id of the failed step>`. Then go on with the next test.';
const TWO_READINGS_RULE =
  'Leave the designs under `.scratch/` alone. When a step can be read in two ways, ask the user.';

export function qaRules({ slug, cardType }: Pick<Invocation, 'slug' | 'cardType'>): string {
  const isQaCard = cardType === 'e2e';
  const shots = `Save each screenshot at \`${screenshotsDir(slug)}<file-name>\`, whatever folder the repo's own QA skill names. ${isQaCard ? FAILED_STEP_SHOT : FAILED_CRITERION_SHOT} A text file with what a terminal printed is a screenshot too. A screenshot from an earlier round doesn't count: take it again.`;
  const ofQaCard = isQaCard ? e2eRules(slug) : [];
  return [...ofQaCard, NAME_COMMANDS_RULE, SEEN_TO_THE_END_RULE, LOOKED_AT_RULE, SAW_RULE, shots].join('\n\n');
}

function startsInWords(id: string): string {
  return screenshotStarts(id)
    .map((start) => `\`${start}\``)
    .join(' or ');
}

function e2eRules(slug: string): string[] {
  const goByFile = `This card is an end-to-end test. Its tests are in \`${testsPath(slug)}\`, as the cards had them when this run began: go by that file, and not by the text on the cards. In its tables, \`\\|\` stands for \`|\`. Where your brief or these rules say criterion, take a step: its id stands before it, such as \`${SHOWN_STEP}\`.`;
  return [goByFile, TESTS_IN_ORDER_RULE, TWO_READINGS_RULE];
}
