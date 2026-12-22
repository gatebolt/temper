import { readDoneHandoff } from './done-handoff.ts';
import { readLines, type HandoffLines } from './handoff-lines.ts';
import { parseHandoffName } from './handoff-name.ts';
import { ROLE_SPECS } from './role-table.ts';
import type { Fields, Handoff, HandoffFacts, HandoffName, Refusal, RoleSpec, StuckHandoff } from './types.ts';

export function readHandoff(fileName: string, text: string, facts: HandoffFacts): Handoff | Refusal {
  const name = parseHandoffName(fileName);
  if ('refused' in name) return name;
  const read = readNamedHandoff(name, text, facts);
  return 'refused' in read ? { refused: `${name.role} handoff: ${read.refused}` } : read;
}

function readNamedHandoff(name: HandoffName, text: string, facts: HandoffFacts): Handoff | Refusal {
  const spec = ROLE_SPECS[name.role];
  if (spec === undefined) return { refused: 'this role has no handoff rules yet' };
  const lines = readLines(text);
  if ('refused' in lines) return lines;
  if (lines.stuck) return readStuck(name, lines, lines.stuck.error);
  if (lines.questions.length > 0 && Object.keys(lines.fields).length === 0) {
    return { ...name, kind: 'question', questions: lines.questions };
  }
  const done = doneFields(spec, lines, facts);
  return 'refused' in done ? done : readDoneHandoff(spec, name, done.fields, facts);
}

function readStuck(name: HandoffName, { fields, questions }: HandoffLines, error: string): StuckHandoff | Refusal {
  const { command, commit, ...others } = fields;
  const extra = [...Object.keys(others), ...(questions.length > 0 ? ['question'] : [])];
  if (extra.length > 0) return { refused: `a stuck handoff has only command: and commit:, not ${extra.join(', ')}` };
  if (typeof command !== 'string') return { refused: 'a stuck handoff needs "command: <the command that failed>"' };
  if (Array.isArray(commit)) return { refused: 'commit: expected "commit: <sha>"' };
  return { ...name, kind: 'stuck', command, error, commit: commit ?? null };
}

// The Researcher's own question key is read as a question line, so it is given back to that role here.
function doneFields(spec: RoleSpec, { fields, questions }: HandoffLines, facts: HandoffFacts): { fields: Fields } | Refusal {
  if (questions.length === 0) return { fields };
  if (!spec.keys(facts).some(({ key }) => key === 'question')) return { refused: 'a handoff that asks a question has no other keys' };
  const [question, ...more] = questions;
  return { fields: { ...fields, question: more.length === 0 ? question : questions } };
}
