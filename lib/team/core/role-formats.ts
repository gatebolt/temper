import { DESIGN_FILE_LINE } from './design.ts';
import { PLAN_TASK_LINES } from './plan.ts';
import type { Invocation, Role } from './types.ts';

const FENCE = '```';

export const ROLE_NAMES: Record<Role, string> = {
  researcher: 'Researcher',
  architect: 'Architect',
  'tech-lead': 'Tech lead',
  engineer: 'Engineer',
  reviewer: 'Reviewer',
  'tech-writer': 'Tech writer',
  qa: 'QA',
  check: 'Check',
  investigator: 'Investigator',
};

// What code checks beyond the handoff's keys: the files a role writes, and the values its proof is held to.
const ROLE_FORMATS: Partial<Record<Role, (invocation: Invocation) => string>> = {
  architect: () => `In the design, give each file one line: "${DESIGN_FILE_LINE}".`,
  'tech-lead': () =>
    `In the plan, give each task these lines:\n\n${FENCE}text\n${PLAN_TASK_LINES.join('\n')}\n${FENCE}`,
  reviewer: ({ reviewRange }) =>
    reviewRange === null ? '' : `The commits to review are \`${reviewRange}\`. Give that range as the diff, exactly.`,
  check: ({ gates }) =>
    `The gates are ${gates.map((gate) => `\`${gate}\``).join(', ')}. Run each once and give each under gates.`,
};

export function roleFormats(invocation: Invocation): string {
  return ROLE_FORMATS[invocation.role]?.(invocation) ?? '';
}
