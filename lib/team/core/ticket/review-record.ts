import type { AcceptedRound } from '../decisions/next-step.ts';
import { findingLine } from '../findings.ts';
import { roleAtWork } from '../parties.ts';

// GitHub notifies whoever is named, and closes or links the issue that is named by number or by address.
const NOTIFIES_OR_LINKS = /@(?=\w)|#(?=\d)|\bGH-(?=\d)|\/(?:issues|pull)\/(?=\d)/gi;
const INVISIBLE_SPACE = '\u200B';

export function reviewRecord(rounds: readonly AcceptedRound[]): string {
  const handoffs = rounds.map(({ handoff }) => handoff);
  const tasksDone = handoffs
    .filter(({ role }) => role === 'engineer')
    .map((handoff) => `- ${roleAtWork(handoff)}: ${handoff.summary}`);
  const minorFindings = handoffs.flatMap((handoff) =>
    handoff.findings
      .filter(({ severity }) => severity === 'minor')
      .map((finding) => `- ${roleAtWork(handoff)}: ${findingLine(finding)}`),
  );
  return [
    'What each task did:',
    ...tasksDone,
    '',
    ...(minorFindings.length === 0 ? ['No minor findings.'] : ['Minor findings:', ...minorFindings]),
  ].join('\n');
}

// Takes text with its secrets out already: one with a character put into it would not be recognised.
export function inertOnGithub(text: string): string {
  return text.replace(NOTIFIES_OR_LINKS, `$&${INVISIBLE_SPACE}`);
}
