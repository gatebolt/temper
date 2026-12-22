import { matchRun, RAN_IN_BACKGROUND } from './conclusive-run.ts';
import type { LoggedExit } from './logged-commands.ts';
import { notInTheLog, resultUnclear, wrongResult } from './proof-refusals.ts';
import type { CommandProof, Refusal } from './types.ts';

// `before`: files the round had changed when the command ran. `after`: files that changed from then to the commit.
// `uncommitted`: files that were there when it ran, but in neither the start commit nor the last one.
export type Changes = { before: readonly string[]; after: readonly string[]; uncommitted: readonly string[] };
export type Run = { command: string; exit: LoggedExit; changes: Changes | null };
export type Recorded<R extends Run> = R & { changes: Changes };
export type ProofProblem = Refusal | { brokenTool: string };

const FITTING_EXITS: Record<CommandProof['mustExit'], readonly LoggedExit[]> = {
  fail: ['failed'],
  pass: ['passed'],
  any: ['passed', 'failed'],
};

export function fits({ command, mustExit }: CommandProof, run: Run): boolean {
  return FITTING_EXITS[mustExit].includes(run.exit) && matchRun(command, run.command) === 'conclusive';
}

export function hasClearResult(claim: CommandProof, run: Run): boolean {
  return fits({ ...claim, mustExit: 'any' }, run);
}

export function fittingRuns(claim: CommandProof, runs: readonly Run[]): Run[] {
  return runs.filter((run) => fits(claim, run));
}

// A run with no snapshot might have been the one that settles it, so the role is not to blame.
export function needOneRun<R extends Run>(
  runs: readonly R[],
  settles: (run: Recorded<R>) => boolean,
  refusal: (recorded: readonly Recorded<R>[]) => string,
): ProofProblem | null {
  const recorded = runs.filter(isRecorded);
  if (recorded.some(settles)) return null;
  const unrecorded = runs.find((run) => !isRecorded(run));
  if (unrecorded !== undefined) return { brokenTool: `no snapshot was recorded for ${unrecorded.command}` };
  return { refused: refusal(recorded) };
}

function isRecorded<R extends Run>(run: R): run is Recorded<R> {
  return run.changes !== null;
}

export function whyNoRunCounts(claim: CommandProof, runs: readonly Run[]): string {
  const reasons = runs
    .filter((run) => matchRun(claim.command, run.command) !== 'other-command')
    .map((run) => whyUnclear(claim, run));
  if (reasons.length === 0) return notInTheLog(claim);
  const unclear = claim.mustExit === 'fail' ? firstUnclear(reasons) : reasons[reasons.length - 1];
  return unclear === null ? wrongResult(claim) : resultUnclear(claim, unclear);
}

// The same command passes at the end, so its latest run doesn't say what went wrong with the first failure.
function firstUnclear(reasons: readonly (string | null)[]): string | null {
  return reasons.find((reason) => reason !== null) ?? null;
}

function whyUnclear({ command }: CommandProof, run: Run): string | null {
  const match = matchRun(command, run.command);
  if (typeof match === 'object') return match.inconclusive;
  if (run.exit === 'background') return RAN_IN_BACKGROUND;
  return run.exit === 'no-result' ? 'it was blocked or stopped before it gave a result' : null;
}
