import type { Invocation } from '../types.ts';

const WHOLE_PROJECT_RULE =
  "This card is a whole project, and its Epics and tickets stand below it. Read them all: `temper-board cards` lists the board with each card's parent. You design the project once, before its first ticket is built. Each ticket then gets its own small design, which must follow yours.";
const BIG_PARTS_RULE =
  "Design the big parts: what each one does, how they connect, the data model and any public interface. Where your brief says every file, name only the main ones. Leave the details to the tickets, and don't list tasks.";
const APPROVED_DESIGN_RULE =
  "When the card has a `## Design` section, the user has approved it. Keep to it, and add what it leaves open. When it can't work, ask the user: say what it says, why that does not work, and what you would change.";

export function projectDesignRules({ gates }: Pick<Invocation, 'gates'>): string[] {
  return [WHOLE_PROJECT_RULE, BIG_PARTS_RULE, APPROVED_DESIGN_RULE, gatesRule(gates)];
}

function gatesRule(gates: readonly string[]): string {
  if (gates.length === 0) return '';
  const listed = gates.map((gate) => `\`${gate}\``).join(', ');
  return `Your design stays on the project's branch while the project is built, so the repo's gates see it. Once it is committed, run these gates: ${listed}. When one fails because of your file, put the file right. Leave alone what fails without it.`;
}

const FOLLOW_RULE =
  "Read the project's design first, and follow it: this ticket's design only fills in its details. For new or change, go by the repo as it is now. Never change the project's design. When this ticket can't follow it, ask the user and write no design. Say in the question what the project's design says, why it does not work here, and what you would change. Once the user has answered, \"followed\" means followed but for what their answer changes, and this ticket's design says what that is.";
const PLAN_BY_IT_RULE =
  "The plan keeps to the project's design too. Where the card's design differs from it without saying that the user agreed, ask the Architect.";
const BLOCK_A_BREAK_RULE =
  "A break from the project's design is blocking, unless the card's design says that the user agreed to it.";
const KEEPS_TO_PROJECT = {
  architect: FOLLOW_RULE,
  'tech-lead': PLAN_BY_IT_RULE,
  check: BLOCK_A_BREAK_RULE,
} as const;

// For a ticket of a project that has a design.
export function keepToProjectRule(
  role: keyof typeof KEEPS_TO_PROJECT,
  { projectDesign, docsOnly }: Pick<Invocation, 'projectDesign' | 'docsOnly'>,
): string {
  return projectDesign === null || docsOnly ? '' : KEEPS_TO_PROJECT[role];
}
