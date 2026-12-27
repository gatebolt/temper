import { readAcceptedDone, readDoneHandoff } from './done-handoff.ts';
import { readHeader } from './handoff-header.ts';
import { QUESTION, readLines, type HandoffLines } from './handoff-lines.ts';
import { parseHandoffName } from './handoff-name.ts';
import { ROLE_SPECS } from './role-table.ts';
import { strayCommitProblem } from './roles/field-checks.ts';
import {
  PARTIES,
  type DoneHandoff,
  type Handoff,
  type HandoffFacts,
  type HandoffName,
  type HandoffStart,
  type QuestionHandoff,
  type Refusal,
  type StuckHandoff,
} from './types.ts';

export const STUCK_COMMAND_SHAPE = '"command: <the command that failed>"';
export const STUCK_COMMIT_SHAPE = '"commit: <sha>"';

type StuckLines = HandoffLines & { stuck: { error: string } };

export function readHandoff(fileName: string, text: string, facts: HandoffFacts): Handoff | Refusal {
  const name = parseHandoffName(fileName);
  if ('refused' in name) return name;
  const read = readNamedHandoff(name, text, facts);
  return 'refused' in read ? { refused: `${name.role} handoff: ${read.refused}` } : read;
}

// A report that temper accepted before, read again without the facts it was judged by.
export function readAcceptedReport(name: HandoffName, text: string): DoneHandoff | QuestionHandoff | Refusal {
  const lines = readLines(text);
  if ('refused' in lines) return lines;
  if (isStuck(lines)) return { refused: 'it got stuck, so it finished nothing' };
  const { summary, fields, questions, header } = lines;
  const start = { ...name, summary };
  if (questions.length === 0) return readAcceptedDone(ROLE_SPECS[name.role], start, fields);
  const to = PARTIES.find((party) => party === header.to);
  return to === undefined ? { refused: 'it asks nobody' } : { ...start, kind: 'question', to, questions };
}

function readNamedHandoff(name: HandoffName, text: string, facts: HandoffFacts): Handoff | Refusal {
  const spec = ROLE_SPECS[name.role];
  const lines = readLines(text);
  if ('refused' in lines) return lines;
  const header = readHeader(name, lines, facts);
  if ('refused' in header) return header;
  const strayCommit = strayCommitProblem(name.role, facts.committedFiles);
  if (strayCommit !== null) return { refused: strayCommit };
  const start = { ...name, summary: lines.summary };
  if (isStuck(lines)) return readStuck(start, lines);
  if (lines.questions.length === 0) return readDoneHandoff(spec, start, lines.fields, facts);
  if (Object.keys(lines.fields).length > 0)
    return { refused: `${QUESTION}: a handoff that asks a question has no other keys` };
  return { ...start, kind: 'question', to: header.to, questions: lines.questions };
}

function isStuck(lines: HandoffLines): lines is StuckLines {
  return lines.stuck !== null;
}

function readStuck(start: HandoffStart, { fields, questions, stuck }: StuckLines): StuckHandoff | Refusal {
  const { command, commit, ...others } = fields;
  const extra = [...Object.keys(others), ...(questions.length > 0 ? [QUESTION] : [])];
  if (extra.length > 0) return { refused: `a stuck handoff has only command: and commit:, not ${extra.join(', ')}` };
  if (typeof command !== 'string') return { refused: `a stuck handoff needs ${STUCK_COMMAND_SHAPE}` };
  if (Array.isArray(commit)) return { refused: `commit: expected ${STUCK_COMMIT_SHAPE}` };
  return { ...start, kind: 'stuck', command, error: stuck.error, commit: commit ?? null };
}
