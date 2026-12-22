import { DESIGN_FILE_LINE } from './design.ts';
import { eitherOf } from './line-parts.ts';
import { fencedText } from './markdown.ts';
import { PLAN_TASK_LINES } from './plan.ts';
import { ROLE_SPECS } from './role-table.ts';
import { ANSWER, needsAnswer } from './roles/answer.ts';
import { CHANGED_TEST_FILE_WORDING, TEST_FAILED } from './roles/engineer.ts';
import { noteLevel, screenshotPrefix } from './roles/qa.ts';
import { FEWEST_OPTIONS } from './roles/researcher.ts';
import { NO_DOCS } from './roles/tech-writer.ts';
import { FEWEST_PIECES, PIECE_POINTS } from './split.ts';
import type { Invocation, Note, Role } from './types.ts';

const SHOWN_CRITERION = 'C2';

const RULES_BEYOND_KEYS: Partial<Record<Role, (invocation: Invocation) => string>> = {
  researcher: () => `Give at least ${FEWEST_OPTIONS} options.`,
  architect: ({ note }) =>
    [
      `In the design, give each file one line: "${DESIGN_FILE_LINE}".`,
      ...answerRule(note, 'When the design changes too, give design and files as well.'),
    ].join('\n\n'),
  'tech-lead': ({ note }) =>
    [
      `In the plan, give each task these lines:\n\n${fencedText(PLAN_TASK_LINES.join('\n'))}`,
      `A split has at least ${FEWEST_PIECES} pieces, each of ${eitherOf(PIECE_POINTS)} points, with each unfinished criterion in exactly one piece.`,
      ...answerRule(note, 'When the plan changes too, give points and the keys that go with it as well.'),
    ].join('\n\n'),
  engineer: (invocation) =>
    ROLE_SPECS.engineer.keys(invocation).includes(TEST_FAILED)
      ? `Each ${TEST_FAILED.key} command names a ${CHANGED_TEST_FILE_WORDING}.`
      : '',
  'tech-writer': () => `With nothing to change: "docs: ${NO_DOCS.shape}", and no commit.`,
  qa: ({ note }) => {
    const level = noteLevel(note);
    const shots = `A failed criterion needs a screenshot whose file name starts with its id and a dash, such as \`${screenshotPrefix(SHOWN_CRITERION)}\`.`;
    return level === null ? shots : `Give "level: ${level}", the level the note asks for. ${shots}`;
  },
  reviewer: ({ reviewRange }) =>
    reviewRange === null ? '' : `The commits to review are \`${reviewRange}\`. Give that range as the diff, exactly.`,
  check: ({ gates }) =>
    `The gates are ${gates.map((gate) => `\`${gate}\``).join(', ')}. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it.`,
};

function answerRule(note: Note | null, whenWorkChanges: string): string[] {
  return needsAnswer(note) ? [`When you only answer, give ${ANSWER.key} alone. ${whenWorkChanges}`] : [];
}

export function rulesBeyondKeys(invocation: Invocation): string {
  return RULES_BEYOND_KEYS[invocation.role]?.(invocation) ?? '';
}
