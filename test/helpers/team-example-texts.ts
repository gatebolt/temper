import type { Session } from '../../lib/team/core/decisions/types.ts';
import { findingLine, FINDINGS_KEY, NO_FINDINGS, PREVIOUS_KEY } from '../../lib/team/core/findings.ts';
import { C1, DOCS_FAILED, W1 } from './team-cards.ts';

export function withoutFailures(example: string): string {
  const passed = example
    .replace('verdict: blocking', 'verdict: clean')
    .replace('result: fail', 'result: pass')
    .replace(/^- (C\d+) fail .*$/gm, '- $1 pass — it works')
    .replace(/^screenshots:\n(?:- .*\n)+/m, 'screenshots: none\n');
  return passed.includes('\n- blocking: ') ? withEntry(passed, FINDINGS_KEY, NO_FINDINGS) : passed;
}

export function withFailedDocs(example: string): string {
  return withEntry(example, 'docs', DOCS_FAILED).replace('result: pass', 'result: fail');
}

// Every finding of the note is still there, so a card that is sent back like this never converges.
export function sentBack({ role, note }: Session, example: string): string {
  const noted = note !== null && 'findings' in note ? note.findings : [];
  if (noted.length === 0 && example.includes('\n- blocking: ')) return example;
  const isOwn = note?.from === role;
  const findings = isOwn && noted.length > 0 ? noted : [role === 'check' ? C1 : W1];
  const judged = withEntry(example, FINDINGS_KEY, findings.map(findingLine)).replace(
    'verdict: clean',
    role === 'check' ? 'verdict: blocking\nask: architect' : 'verdict: blocking',
  );
  const answers = noted.map(({ id, text }) => `${id} still — ${text}`);
  return answers.length === 0 ? judged : withEntry(judged, PREVIOUS_KEY, answers);
}

// The findings are new although they keep their ids, because the examples answer those ids.
export function sentBackForSomethingNew(session: Session, example: string): string {
  return sentBack(session, example).replace(/^(- [RWC]\d+) still — .*$/gm, '$1 fixed');
}

export function withEntry(text: string, key: string, value: string | readonly string[]): string {
  const entry =
    typeof value === 'string' ? `${key}: ${value}\n` : `${key}:\n${value.map((item) => `- ${item}\n`).join('')}`;
  const written = new RegExp(`^${key}:.*\\n(?:- .*\\n)*`, 'm');
  return written.test(text) ? text.replace(written, entry) : text.replace(/^done$/m, `${entry}done`);
}
