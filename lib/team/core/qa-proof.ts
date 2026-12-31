import type { Evidence, Run } from './evidence.ts';
import { itemsOf } from './handoff-lines.ts';
import { handoffName } from './handoff-name.ts';
import { endedWithCode } from './logged-commands.ts';
import { endsInBackground, isSameApartFromFolder, mentions } from './own-result.ts';
import { piecesOf } from './plain-call.ts';
import * as refusals from './proof-refusals.ts';
import { fitsInLine, qaLines, type SeenLine } from './qa-lines.ts';
import type { DoneHandoff, Refusal } from './types.ts';

type SeenEvidence = Pick<Evidence, 'runs' | 'screenshotsNotThere' | 'screenshotsFromBefore' | 'withoutSecrets'>;

export function whatQaDidNotSee(handoff: DoneHandoff, evidence: SeenEvidence): Refusal | null {
  if (handoff.role !== 'qa') return null;
  const lines = qaLines(itemsOf(handoff.fields.criteria));
  if ('refused' in lines) return lines;
  const tried = { ...evidence, runs: withoutReportWriting(handoff, evidence.runs) };
  const seen = lines.filter((line) => line.result !== 'not-run');
  const problems = [
    ...seen.flatMap((line) => line.ran.flatMap((command) => commandProblem(line, command, tried) ?? [])),
    ...evidence.screenshotsNotThere.map(refusals.screenshotNotThere),
    ...evidence.screenshotsFromBefore.map(refusals.screenshotFromBefore),
  ];
  return problems.length === 0 ? null : { refused: problems.join(' — and ') };
}

// A call that writes the report of this or an earlier try holds every command that the report names.
function withoutReportWriting(handoff: DoneHandoff, runs: readonly Run[]): Run[] {
  const name = handoffName(handoff);
  const startOfEveryTry = name.slice(0, name.lastIndexOf(handoff.sessionId));
  return runs.filter((run) => !run.command.includes(startOfEveryTry));
}

const wasSeenToEnd = (run: Run): boolean =>
  endedWithCode(run) && run.exit !== 'timed-out' && !endsInBackground(run.command);

function isShownByPiece(command: string, result: SeenLine['result'], run: Run): boolean {
  const pieces = piecesOf(command, run.command);
  if (result === 'fail') return pieces.length > 0;
  const ran = pieces.some(({ isReached, isInLastChain, mayBeCutOff }) =>
    run.exit === 'passed' ? isReached || isInLastChain : isReached && !mayBeCutOff,
  );
  return ran && wasSeenToEnd(run);
}

function commandProblem({ id, result }: SeenLine, command: string, evidence: SeenEvidence): string | null {
  const { runs, withoutSecrets } = evidence;
  const isShownBy = (run: Run) => result === 'fail' || wasSeenToEnd(run);
  const ownRuns = runs.filter((run) => isSameApartFromFolder(command, run.command));
  if (ownRuns.some(isShownBy) || runs.some((run) => isShownByPiece(command, result, run))) return null;
  if (ownRuns.length > 0) return refusals.notSeenToEnd(id, command);
  const longerCalls = runs.filter((run) => mentions(command, run.command));
  if (longerCalls.length === 0) return refusals.neverRanByQa(id, command);
  const longerCall = longerCalls.findLast(isShownBy)?.command;
  if (longerCall === undefined) return refusals.notSeenToEnd(id, command);
  const refusal = fitsInLine(longerCall) ? refusals.partOfAnotherCall : refusals.partOfCallThatFitsNoLine;
  return refusal(id, command, withoutSecrets(longerCall));
}
