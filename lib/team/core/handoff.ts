import { readDoneHandoff } from './done-handoff.ts';
import { readLines, type HandoffLines } from './handoff-lines.ts';
import { parseHandoffName } from './handoff-name.ts';
import { ROLE_SPECS } from './role-table.ts';
import type { Handoff, HandoffFacts, HandoffName, Refusal, StuckHandoff } from './types.ts';

type StuckLines = HandoffLines & { stuck: { error: string } };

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
  if (isStuck(lines)) return readStuck(name, lines);
  if (lines.questions.length === 0) return readDoneHandoff(spec, name, lines.fields, facts);
  if (Object.keys(lines.fields).length > 0) return { refused: 'question: a handoff that asks a question has no other keys' };
  return { ...name, kind: 'question', questions: lines.questions };
}

function isStuck(lines: HandoffLines): lines is StuckLines {
  return lines.stuck !== null;
}

function readStuck(name: HandoffName, { fields, questions, stuck }: StuckLines): StuckHandoff | Refusal {
  const { command, commit, ...others } = fields;
  const extra = [...Object.keys(others), ...(questions.length > 0 ? ['question'] : [])];
  if (extra.length > 0) return { refused: `a stuck handoff has only command: and commit:, not ${extra.join(', ')}` };
  if (typeof command !== 'string') return { refused: 'a stuck handoff needs "command: <the command that failed>"' };
  if (Array.isArray(commit)) return { refused: 'commit: expected "commit: <sha>"' };
  return { ...name, kind: 'stuck', command, error: stuck.error, commit: commit ?? null };
}
