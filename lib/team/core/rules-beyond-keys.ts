import { screenshotsDir, sourceCopiesDir } from './card-files.ts';
import { DESIGN_FILE_LINE, DESIGN_FILES_HEADING } from './design.ts';
import { fencedText } from './markdown.ts';
import { findingIdsOf, isFixRound } from './note.ts';
import { PLAN_TASK_LINES } from './plan.ts';
import { ROLE_SPECS } from './role-table.ts';
import { ANSWER, isAnswered } from './roles/answer.ts';
import { NOTHING_TO_FIX, TEST_FAILED, TEST_PASSED, WHY_NO_TEST } from './roles/engineer.ts';
import { noteLevel, screenshotPrefix } from './roles/qa.ts';
import { FEWEST_OPTIONS } from './roles/researcher.ts';
import { NO_DOCS } from './roles/tech-writer.ts';
import type { Invocation, Role } from './types.ts';

const SHOWN_CRITERION = 'C2';

function answeringRule({ note }: Invocation, work: string, workKeys: string, kept: string): string {
  if (!isAnswered(note)) return '';
  return `Give ${ANSWER.key} alone when the ${work} stays the same. Write the ${work} only when your answer changes it, and then give ${workKeys} beside ${ANSWER.key}. ${kept}`;
}

function paragraphs(...rules: string[]): string {
  return rules.filter((rule) => rule !== '').join('\n\n');
}

function reviewerRules({ reviewRange, engineerHandoff }: Extract<Invocation, { role: 'reviewer' }>): string {
  return `The commits to review are \`${reviewRange}\`. Give that range as the diff, exactly. The Engineer's handoff is at \`${engineerHandoff}\`.`;
}

function conflictRule({ note, base }: Invocation): string {
  if (note?.reason !== 'conflict') return '';
  return `Run \`git merge origin/${base}\`, solve the conflict and commit the merge. The local \`${base}\` may be old, so do not merge that one.`;
}

function testOrderRules(invocation: Invocation): string {
  const { note, task } = invocation;
  if (!ROLE_SPECS.engineer.keys(invocation).some(({ key }) => key === TEST_FAILED.key)) {
    return 'List only commands that also passed before your first edit to any file, tests included. A test file you add cannot be one: list an existing test, or a command such as type checking.';
  }
  const whose = task === 'card' ? "any task's" : "your task's";
  const named = `Each ${TEST_FAILED.key} command names a file listed under ${whose} \`- Tests:\` in the plan`;
  const listedAgain = `List each command, written the same, under ${TEST_PASSED.key} too.`;
  if (!isFixRound(note)) return `${named}, and that file has changed before the command runs. ${listedAgain}`;
  const explained = findingIdsOf(note).length > 0 ? 'every finding' : 'the whole round';
  const unless = note?.reason === 'ci-failed' ? `, unless you give ${NOTHING_TO_FIX.key}` : '';
  return `${named}, and that file has changed before the command runs, or the test already failed before your first edit to code. ${listedAgain} With no such command, give a ${WHY_NO_TEST.key} line for ${explained}${unless}.`;
}

const RULES_BEYOND_KEYS: Partial<Record<Exclude<Role, 'reviewer'>, (invocation: Invocation) => string>> = {
  researcher: ({ slug }) =>
    paragraphs(
      `Save each copy at \`${sourceCopiesDir(slug)}<file-name>\`. Its line is where the quote starts. For a file in this repo, the copy's line and the file's line are the same.`,
      `Give at least ${FEWEST_OPTIONS} options.`,
    ),
  architect: (invocation) =>
    paragraphs(
      `In the design, list the files under one \`${DESIGN_FILES_HEADING}\` heading, one list item for each file and no other items: "- ${DESIGN_FILE_LINE}".`,
      answeringRule(
        invocation,
        'design',
        'design and files, both together,',
        `A file this card added is still new. A file that is on \`${invocation.base}\`, also one merged in since, is a change. Keep every file of a finished task.`,
      ),
    ),
  'tech-lead': (invocation) =>
    paragraphs(
      `When you write a plan, give each task these lines:\n\n${fencedText(PLAN_TASK_LINES.join('\n'))}`,
      answeringRule(
        invocation,
        'plan',
        'points and the keys its value calls for',
        'Keep a finished task as it is. Keep the number of a task that has been started, and add a new task at the end.',
      ),
    ),
  engineer: (invocation) =>
    paragraphs(
      conflictRule(invocation),
      testOrderRules(invocation),
      'A new file that is there at the last pass must be committed.',
    ),
  'tech-writer': () => `With nothing to change: "docs: ${NO_DOCS.shape}", and no commit.`,
  qa: ({ note, slug }) => {
    const level = noteLevel(note);
    const shots = `Save each screenshot at \`${screenshotsDir(slug)}<file-name>\`, whatever folder the repo's own QA skill names. A failed criterion needs a screenshot whose file name starts with its id and a dash, such as \`${screenshotPrefix(SHOWN_CRITERION)}\`.`;
    return level === null ? shots : `Give "level: ${level}", the level the note asks for. ${shots}`;
  },
  check: ({ gates }) =>
    gates.length === 0
      ? 'This repo has no gates. Run none, and give no gates key.'
      : `The gates are ${gates.map((gate) => `\`${gate}\``).join(', ')}. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it.`,
};

export function rulesBeyondKeys(invocation: Invocation): string {
  if (invocation.role === 'reviewer') return reviewerRules(invocation);
  return RULES_BEYOND_KEYS[invocation.role]?.(invocation) ?? '';
}
