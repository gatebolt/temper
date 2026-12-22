import type { HandoffLines } from './handoff-lines.ts';
import { aboutLine, aboutText, expectedAbout, replyTo, STUCK_READER, toLine } from './header.ts';
import { MAY_ASK } from './may-ask.ts';
import type { HandoffFacts, HandoffName, Party, Refusal, Role } from './types.ts';

const STARTS_WITH_VOWEL = /^[aeiou]/;

export function readHeader(name: HandoffName, lines: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal {
  const { from, about } = lines.header;
  if (from !== name.role) return { refused: `from: ${from}, but this is the ${name.role}'s handoff` };
  const to = readTo(name.role, lines, facts);
  if ('refused' in to) return to;
  const expected = expectedAbout(name, facts.note);
  return about === aboutText(expected) ? to : { refused: `about: expected "${aboutLine(expected)}"` };
}

function readTo(role: Role, { header, questions, stuck }: HandoffLines, facts: HandoffFacts): { to: Party } | Refusal {
  if (stuck === null && questions.length > 0) return readAsked(role, header.to);
  const to = stuck === null ? replyTo(role, facts) : STUCK_READER;
  return header.to === to ? { to } : { refused: `to: expected "${toLine(to)}"` };
}

function readAsked(role: Role, written: string): { to: Party } | Refusal {
  const to = MAY_ASK[role].find((party) => party === written);
  if (to !== undefined) return { to };
  const article = STARTS_WITH_VOWEL.test(role) ? 'an' : 'a';
  return { refused: `to: ${article} ${role} asks one of ${MAY_ASK[role].join(', ')}: ${written}` };
}
