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
