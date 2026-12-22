import { DESIGN_FILE_LINE } from './design.ts';
import { fencedText } from './markdown.ts';
import { NO_TESTS_LINE, PLAN_TASK_LINES } from './plan.ts';
import { ROLE_SPECS } from './role-table.ts';
import { RED, RED_TEST_FILE_PHRASE } from './roles/engineer.ts';
import { noteLevel, screenshotPrefix } from './roles/qa.ts';
import { FEWEST_OPTIONS } from './roles/researcher.ts';
import { NO_DOCS } from './roles/tech-writer.ts';
import type { Invocation, Role } from './types.ts';

const SHOWN_CRITERION = 'C2';

const RULES_BEYOND_KEYS: Partial<Record<Role, (invocation: Invocation) => string>> = {
  researcher: () => `Give at least ${FEWEST_OPTIONS} options.`,
  architect: () => `In the design, give each file one line: "${DESIGN_FILE_LINE}".`,
  'tech-lead': () =>
    [
      `In the plan, give each task these lines:\n\n${fencedText(PLAN_TASK_LINES.join('\n'))}`,
      'Each test file a task adds or changes, helpers and fixtures included, goes under both `- Files:` and `- Tests:`.' +
        ` Only a chore's task may have \`${NO_TESTS_LINE}\`, since every other task starts with a failing test.`,
    ].join('\n\n'),
  engineer: (invocation) =>
    ROLE_SPECS.engineer.keys(invocation).includes(RED)
      ? `Each ${RED.key} command names a ${RED_TEST_FILE_PHRASE}. List every failing run of such a file, the first included.`
      : '',
  'tech-writer': () => `With nothing to change: "docs: ${NO_DOCS.shape}", and no commit.`,
  qa: ({ note }) => {
    const level = noteLevel(note);
    const shots = `A failed criterion needs a screenshot whose file name starts with its id and a dash, such as \`${screenshotPrefix(SHOWN_CRITERION)}\`.`;
    return level === null ? shots : `Give "level: ${level}", the level the note asks for. ${shots}`;
  },
  reviewer: ({ engineerHandoff, reviewRange }) =>
    [
      ...(engineerHandoff === null ? [] : [`The Engineer's handoff is at \`${engineerHandoff}\`.`]),
      ...(reviewRange === null
        ? []
        : [`The commits to review are \`${reviewRange}\`. Give that range as the diff, exactly.`]),
    ].join(' '),
  check: ({ gates }) =>
    `The gates are ${gates.map((gate) => `\`${gate}\``).join(', ')}. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it.`,
};

export function rulesBeyondKeys(invocation: Invocation): string {
  return RULES_BEYOND_KEYS[invocation.role]?.(invocation) ?? '';
}
