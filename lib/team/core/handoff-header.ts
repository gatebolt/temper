import type { HandoffLines } from './handoff-lines.ts';
import { aboutText, expectedAbout, headerLine, replyTo, STUCK_READER, type HeaderKey } from './header.ts';
import { MAY_ASK } from './may-ask.ts';
import type { Fields, HandoffFacts, HandoffName, Party, Refusal, Role } from './types.ts';

const STARTS_WITH_VOWEL = /^[aeiou]/;

export function readHeader(name: HandoffName, lines: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal {
  const { from, about } = lines.header;
  if (typeof from !== 'string') return expectedLine('from', name.role);
  if (from !== name.role) return { refused: `from: ${from}, but this is the ${name.role}'s handoff` };
  const to = readTo(name.role, lines, facts);
  if ('refused' in to) return to;
  const expected = aboutText(expectedAbout(name, facts.note));
  return about === expected ? to : expectedLine('about', expected);
}

function expectedLine(key: HeaderKey, value: string): Refusal {
  return { refused: `${key}: expected "${headerLine(key, value)}"` };
}

function readTo(role: Role, { header, questions, stuck }: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal {
  if (stuck === null && questions.length > 0) return readAsked(role, header.to);
  const to = stuck === null ? replyTo(role, facts) : STUCK_READER;
  return header.to === to ? { to } : expectedLine('to', to);
}

function readAsked(role: Role, written: Fields[string]): { to: Party } | Refusal {
  const to = MAY_ASK[role].find((party) => party === written);
  if (to !== undefined) return { to };
  const article = STARTS_WITH_VOWEL.test(role) ? 'an' : 'a';
  const allowed = `${article} ${role} asks one of ${MAY_ASK[role].join(', ')}`;
  return {
    refused: typeof written === 'string' ? `to: ${allowed}: ${written}` : `to: names one person, and ${allowed}`,
  };
}
