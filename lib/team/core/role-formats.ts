import { DESIGN_FILE_LINE } from './design.ts';
import { PLAN_TASK_LINES } from './plan.ts';
import { ROLE_SPECS } from './role-table.ts';
import { RED, RED_TEST_FILE } from './roles/engineer.ts';
import { NO_DOCS_VALUE } from './roles/tech-writer.ts';
import type { Invocation, Role } from './types.ts';

const FENCE = '```';

// What code checks beyond the handoff's keys: the files a role writes, and the values its proof is held to.
const ROLE_FORMATS: Partial<Record<Role, (invocation: Invocation) => string>> = {
  architect: () => `In the design, give each file one line: "${DESIGN_FILE_LINE}".`,
  'tech-lead': () =>
    `In the plan, give each task these lines:\n\n${FENCE}text\n${PLAN_TASK_LINES.join('\n')}\n${FENCE}`,
  engineer: (invocation) =>
    ROLE_SPECS.engineer.keys(invocation).includes(RED) ? `Each ${RED.key} command names a ${RED_TEST_FILE}.` : '',
  'tech-writer': () => `With nothing to change: "docs: ${NO_DOCS_VALUE}", and no commit.`,
  reviewer: ({ reviewRange }) =>
    reviewRange === null ? '' : `The commits to review are \`${reviewRange}\`. Give that range as the diff, exactly.`,
  check: ({ gates }) =>
    `The gates are ${gates.map((gate) => `\`${gate}\``).join(', ')}. Run each once and give each under gates.`,
};

export function roleFormats(invocation: Invocation): string {
  return ROLE_FORMATS[invocation.role]?.(invocation) ?? '';
}
