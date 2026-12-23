import type { AcceptedRound } from '../decisions/next-step.ts';
import { findingLine } from '../findings.ts';
import { roleAtWork } from '../parties.ts';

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
