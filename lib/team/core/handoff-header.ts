import type { HandoffLines } from './handoff-lines.ts';
import { mayAsk } from './may-ask.ts';
import { aboutText, expectedAbout, expectedLine, replyTo, STUCK_READER } from './parties.ts';
import type { HandoffFacts, HandoffName, Party, Refusal, Role } from './types.ts';

export function readHeader(name: HandoffName, lines: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal {
  const { header } = lines;
  if (header.from !== name.role) return expectedLine('from', name.role);
  const to = readTo(name.role, lines, facts);
  if ('refused' in to) return to;
  const about = aboutText(expectedAbout(name, facts.note));
  return header.about === about ? to : expectedLine('about', about);
}

function readTo(role: Role, { header, questions, stuck }: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal {
  if (stuck === null && questions.length > 0) return readAsked(mayAsk(role, facts.note), role, header.to);
  const to = stuck === null ? replyTo(role, facts) : STUCK_READER;
  return header.to === to ? { to } : expectedLine('to', to);
}

function readAsked(colleagues: readonly Party[], role: Role, written: string): { to: Party } | Refusal {
  const to = colleagues.find((party) => party === written);
  if (to !== undefined) return { to };
  return { refused: `to: ${role} may ask one of ${colleagues.join(', ')}, not "${written}"` };
}
