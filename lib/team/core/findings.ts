import { DASH, LOCATION } from './line-format.ts';
import type { Finding, PreviousAnswer, Refusal, RoleSpec } from './types.ts';

type FindingPrefix = NonNullable<RoleSpec['findingPrefix']>;

export const NO_FINDINGS = 'none';
export const FINDINGS_KEY = 'findings';
export const PREVIOUS_KEY = 'previous';
const FINDING = /^(blocking|minor): +(\S+) +(.+)$/;
const LOCATED = new RegExp(`^(${LOCATION}) +(.+)$`);
const ANSWER = new RegExp(`^(\\S+) +(?:fixed|still +${DASH} +(.+))$`);
const BLOCKING_SHAPE = '"blocking: <id> <file:line> <what>"';
export const FINDING_SHAPES = `${BLOCKING_SHAPE} or "minor: <id> <what>"`;
export const ANSWER_SHAPES = `"<id> fixed" or "<id> still — <what>"`;

export function readFindings(items: readonly string[], prefix: FindingPrefix): Finding[] | Refusal {
  if (items.length === 1 && items[0] === NO_FINDINGS) return [];
  const findings = new Map<string, Finding>();
  for (const item of items) {
    const finding = readFinding(item, prefix);
    if ('refused' in finding) return finding;
    if (findings.has(finding.id)) return { refused: `finding ${finding.id} is given twice` };
    findings.set(finding.id, finding);
  }
  return [...findings.values()];
}

export function findingLine({ severity, id, location, text }: Finding): string {
  const where = location === null ? '' : `${location} `;
  return `${severity}: ${id} ${where}${text}`;
}

// `noteIds` is null when the note is not known.
export function readPrevious(items: readonly string[], noteIds: readonly string[] | null): PreviousAnswer[] | Refusal {
  const answers = new Map<string, PreviousAnswer>();
  for (const item of items) {
    const answer = readAnswer(item);
    if ('refused' in answer) return answer;
    if (noteIds !== null && !noteIds.includes(answer.id))
      return { refused: `previous answers ${answer.id}, which the note does not list` };
    if (answers.has(answer.id)) return { refused: `previous answers ${answer.id} twice` };
    answers.set(answer.id, answer);
  }
  const unanswered = (noteIds ?? []).filter((id) => !answers.has(id));
  if (unanswered.length > 0) return { refused: `previous does not answer ${unanswered.join(', ')}` };
  return [...answers.values()];
}

export function unlistedProblem(answers: readonly PreviousAnswer[], findings: readonly Finding[]): string | null {
  const listed = findings.map(({ id }) => id);
  const unlisted = answers.find(({ id, status }) => status === 'still' && !listed.includes(id));
  if (unlisted === undefined) return null;
  return `${PREVIOUS_KEY} says ${unlisted.id} is still open, so list it under ${FINDINGS_KEY} too`;
}

function readFinding(item: string, prefix: FindingPrefix): Finding | Refusal {
  const match = FINDING.exec(item);
  if (!match) return { refused: `a finding is ${FINDING_SHAPES}: ${item}` };
  const [, severity, id, rest] = match;
  if (!new RegExp(`^${prefix}[1-9]\\d*$`).test(id)) return { refused: `finding ids here are ${prefix}<n>: ${id}` };
  if (severity === 'minor') return { id, severity, location: null, text: rest };
  const located = LOCATED.exec(rest);
  if (!located) return { refused: `a blocking finding is ${BLOCKING_SHAPE}: ${item}` };
  const [, location, text] = located;
  return { id, severity: 'blocking', location, text };
}

function readAnswer(item: string): PreviousAnswer | Refusal {
  const match = ANSWER.exec(item);
  if (!match) return { refused: `a previous answer is ${ANSWER_SHAPES}: ${item}` };
  const [, id, still] = match;
  return still === undefined ? { id, status: 'fixed', text: '' } : { id, status: 'still', text: still };
}
