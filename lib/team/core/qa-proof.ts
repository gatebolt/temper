import type { Evidence } from './check-proof.ts';
import { itemsOf } from './handoff-lines.ts';
import { gaveResult } from './logged-commands.ts';
import { isSameApartFromFolder, mentions } from './own-result.ts';
import * as refusals from './proof-refusals.ts';
import { qaLines, type SeenLine } from './qa-lines.ts';
import type { DoneHandoff, Refusal } from './types.ts';

type SeenEvidence = Pick<Evidence, 'runs' | 'screenshotsNotThere' | 'withoutSecrets'>;

export function whatQaDidNotSee({ role, fields }: DoneHandoff, evidence: SeenEvidence): Refusal | null {
  if (role !== 'qa') return null;
  const lines = qaLines(itemsOf(fields.criteria));
  if ('refused' in lines) return lines;
  const seen = lines.filter((line) => line.result !== 'not-run');
  const problems = [
    ...seen.flatMap((line) => line.ran.flatMap((command) => commandProblem(line, command, evidence) ?? [])),
    ...evidence.screenshotsNotThere.map(refusals.screenshotNotThere),
  ];
  return problems.length === 0 ? null : { refused: problems.join(' — and ') };
}

function commandProblem(
  { id, result }: SeenLine,
  command: string,
  { runs, withoutSecrets }: SeenEvidence,
): string | null {
  const ownRuns = runs.filter((run) => isSameApartFromFolder(command, run.command));
  if (ownRuns.length === 0) {
    const longerCall = runs.findLast((run) => mentions(command, run.command));
    return longerCall === undefined
      ? refusals.neverRanByQa(id, command)
      : refusals.partOfAnotherCall(id, command, withoutSecrets(longerCall.command));
  }
  return result === 'fail' || ownRuns.some(gaveResult) ? null : refusals.notSeenToEnd(id, command);
}
