import type { LoggedCommand } from './logged-commands.ts';
import {
  commandInFolder,
  isSameApartFromFolder,
  joinsCommands,
  mentions,
  runsAsCommand,
  showsOwnResult,
} from './own-result.ts';
import * as refusals from './proof-refusals.ts';
import { proofUnder, testFilesIn } from './proof.ts';
import { ROLE_SPECS } from './role-table.ts';
import { GATES } from './roles/check.ts';
import { TEST_FAILED, TEST_PASSED } from './roles/engineer.ts';
import type { CardType, CommandProof, DoneHandoff, Refusal, StuckHandoff } from './types.ts';

export type Changes = {
  changedBeforeRun: readonly string[];
  differsInCommit: readonly string[];
  leftUncommitted: readonly string[];
};
export type ChangesDuringRun = { changed: readonly string[] } | 'unknown';
// folder is where the command started: the log often says where it ended.
// duringRun is set only for a run the proof lists that ran in the background to a recorded end.
export type Run = Pick<LoggedCommand, 'command' | 'exit'> & { duringRun: ChangesDuringRun | null } & (
    { folder: string; changes: Changes } | { folder: string; problem: string } | { folder: null; problem: string }
  );
export type Evidence = {
  runs: readonly Run[];
  skills: readonly string[];
  testFiles: readonly string[];
  testFilesAtStart: readonly string[];
  cardType: CardType;
  mayHaveOldTests: boolean;
  worktree: string;
  whyRunsWereLost: string | null;
  whySkillsWereLost: string | null;
  withoutSecrets: (text: string) => string;
};
export type ProofProblem = Refusal | { brokenTool: string };

type Rule = (handoff: DoneHandoff, evidence: Evidence) => ProofProblem | null;
type RunOfProof = Run & { proof: CommandProof };
type RecordedRun = Extract<RunOfProof, { changes: Changes }>;
type RunWithChanges = Run & { duringRun: ChangesDuringRun };
type UnrecordedRun = Extract<RunOfProof, { problem: string }>;

// Order matters: a later rule takes for granted that the earlier ones, in both lists, found no problem.
const RULES_WITHOUT_RUNS: readonly Rule[] = [
  everySkillWasLoaded,
  everyCommandThatMustFailIsOneCommand,
  everyFailedTestNamesATestFile,
];
const RULES_ABOUT_RUNS: readonly Rule[] = [
  everyCommandShowedItsOwnResult,
  everyCommandEndedAsItMust,
  everyFailedTestWasWrittenFirst,
  oneTestFailedBeforeTheCodeChanged,
  nothingChangedAfterTheLastRun,
  nothingWasLeftUncommitted,
  everyChoreTestPassedBeforeTheFirstChange,
];

export function proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): ProofProblem | null {
  if (handoff.kind === 'stuck') return unlessRunsWereLost(stuckCommandProblem(handoff, evidence), evidence);
  const problemUnder = (rules: readonly Rule[]) => firstProblem(rules, (rule) => rule(handoff, evidence));
  return problemUnder(RULES_WITHOUT_RUNS) ?? unlessRunsWereLost(problemUnder(RULES_ABOUT_RUNS), evidence);
}

// The gates in a blocking report that did not pass on the commit. One that never gave a result was cut short, as by its
// timeout.
export function failedGates({ proof }: DoneHandoff, evidence: Evidence): string[] {
  return proofUnder(GATES.key, proof)
    .filter((gate) => gate.mustExit === 'any' && !passedOnTheCommit(gate, evidence))
    .map(({ command }) => command);
}

function passedOnTheCommit(gate: CommandProof, evidence: Evidence): boolean {
  const onTheCommit = provingRuns(gate, evidence).filter((run) => isRecorded(run) && nothingChangedAfter(run));
  return onTheCommit.findLast(gaveResult)?.exit === 'passed';
}

function unlessRunsWereLost(problem: ProofProblem | null, { whyRunsWereLost }: Evidence): ProofProblem | null {
  return problem !== null && 'refused' in problem && whyRunsWereLost !== null
    ? { brokenTool: whyRunsWereLost }
    : problem;
}

export function isRunOf(
  proof: readonly CommandProof[],
  call: { command: string; folder: string },
  worktree: string,
): boolean {
  return proof.some(({ command }) => showsOwnResult(command, call, worktree));
}

function stuckCommandProblem({ command }: StuckHandoff, { runs }: Evidence): Refusal | null {
  const ran = runs.some((run) => mentions(command, run.command));
  return ran ? null : { refused: refusals.stuckCommandNeverRan(command) };
}

function everySkillWasLoaded({ role }: DoneHandoff, { skills, whySkillsWereLost }: Evidence): ProofProblem | null {
  const missing = ROLE_SPECS[role].skills.find((skill) => !skills.includes(skill));
  if (missing === undefined) return null;
  return whySkillsWereLost === null ? { refused: refusals.skillNotLoaded(missing) } : { brokenTool: whySkillsWereLost };
}

function everyCommandThatMustFailIsOneCommand(handoff: DoneHandoff): ProofProblem | null {
  const joined = handoff.proof.find(({ mustExit, command }) => mustExit === 'fail' && joinsCommands(command));
  return joined === undefined ? null : { refused: refusals.anotherCommandMayHaveFailed(joined) };
}

function everyCommandShowedItsOwnResult(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(handoff.proof, (proof) => {
    const runs = possibleRuns(proof, evidence);
    if (runs.some((run) => run.folder !== null && (gaveResult(run) || endedAsItMust(proof, run)))) return null;
    const unknown = runs.find((run) => run.folder === null);
    if (unknown !== undefined) return nothingSaved(unknown);
    const last = runs.at(-1);
    if (last === undefined) return { refused: whyNotFound(proof, evidence) };
    return { refused: whyWithoutResult(proof, last) };
  });
}

function whyWithoutResult(proof: CommandProof, run: Run): string {
  if (run.exit === 'background') return refusals.endNotRecorded(proof);
  if (run.exit === 'no-result' || !filesMayHaveChangedDuring(run)) return refusals.gaveNoResult(proof);
  return refusals.noRunCounts(proof, whyChangesSpoil(proof, run));
}

function whyChangesSpoil(proof: CommandProof, { duringRun }: RunWithChanges): string {
  return duringRun === 'unknown'
    ? refusals.filesMayHaveChangedDuringRun(proof)
    : refusals.filesChangedDuringRun(proof, duringRun.changed);
}

function whyNotFound(proof: CommandProof, evidence: Evidence): string {
  const closest =
    closestRun(proof, uncountedRuns(proof, evidence)) ??
    evidence.runs.findLast((run) => mentions(proof.command, run.command));
  return closest === undefined
    ? refusals.neverRan(proof)
    : refusals.noRunCounts(proof, whyNotCounted(proof, closest, evidence));
}

function whyEndedWrong(proof: CommandProof, mustExit: 'fail' | 'pass', evidence: Evidence): string {
  const mayHaveEndedAsItMust = uncountedRuns(proof, evidence).filter(
    (run) => exitedAsItMust(proof, run) || !isSameApartFromFolder(proof.command, run.command),
  );
  const closest = closestRun(proof, mayHaveEndedAsItMust);
  return refusals.endedWrong(proof, mustExit, closest === undefined ? null : whyNotCounted(proof, closest, evidence));
}

function uncountedRuns(proof: CommandProof, { runs, worktree }: Evidence): Run[] {
  return runs.filter(
    (run) =>
      runsAsCommand(proof.command, run.command) &&
      (!mayShowResultOf(proof, run, worktree) || filesMayHaveChangedDuring(run)),
  );
}

function closestRun(proof: CommandProof, runs: readonly Run[]): Run | undefined {
  return runs.findLast((run) => exitedAsItMust(proof, run)) ?? runs.at(-1);
}

function whyNotCounted(proof: CommandProof, run: Run, { worktree, withoutSecrets }: Evidence): string {
  if (run.folder === null || !isSameApartFromFolder(proof.command, run.command)) {
    return refusals.resultHidden(proof, withoutSecrets(run.command));
  }
  if (mayShowResultOf(proof, run, worktree) && filesMayHaveChangedDuring(run)) return whyChangesSpoil(proof, run);
  const given = commandInFolder(proof.command, worktree);
  const found = commandInFolder(run.command, run.folder);
  return refusals.ranInAnotherFolder(proof, found.folder, given.folder);
}

function everyCommandEndedAsItMust(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(handoff.proof, (proof) => {
    const runs = provingRuns(proof, evidence);
    if (proof.mustExit === 'any' || runs.some((run) => run.folder !== null)) return null;
    const unknown = runs.find((run) => run.folder === null);
    if (unknown !== undefined) return nothingSaved(unknown);
    return { refused: whyEndedWrong(proof, proof.mustExit, evidence) };
  });
}

function everyFailedTestNamesATestFile(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  const { testFiles, worktree } = evidence;
  const other = proofUnder(TEST_FAILED.key, handoff.proof).find(
    ({ command }) => testFilesIn(command, testFiles, worktree).length === 0,
  );
  return other === undefined ? null : { refused: refusals.namesNoTestFile(other, testFiles) };
}

function everyFailedTestWasWrittenFirst(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(proofUnder(TEST_FAILED.key, handoff.proof), (proof) => {
    const [test] = testFilesIn(proof.command, evidence.testFiles, evidence.worktree);
    return needOneRun(
      provingRuns(proof, evidence),
      (run) => mayBeTheFirstFailure(run, evidence),
      () => refusals.testNotWrittenFirst(proof, test),
    );
  });
}

function oneTestFailedBeforeTheCodeChanged(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  const failures = proofUnder(TEST_FAILED.key, handoff.proof)
    .flatMap((proof) => provingRuns(proof, evidence))
    .filter((run) => !isRecorded(run) || mayBeTheFirstFailure(run, evidence));
  if (failures.length === 0) return null;
  return needOneRun(
    failures,
    (run) => codeChangedBefore(run, evidence).length === 0,
    (last) => refusals.codeChangedFirst(last.proof, codeChangedBefore(last, evidence)),
  );
}

function nothingChangedAfterTheLastRun(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  const mustMatchTheCommit = [...proofUnder(TEST_PASSED.key, handoff.proof), ...proofUnder(GATES.key, handoff.proof)];
  return firstProblem(mustMatchTheCommit, (proof) =>
    needOneRun(provingRuns(proof, evidence), nothingChangedAfter, ({ changes }) =>
      refusals.commitDiffersFromRun(proof, changes.differsInCommit[0]),
    ),
  );
}

function nothingWasLeftUncommitted(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(proofUnder(TEST_PASSED.key, handoff.proof), (proof) =>
    needOneRun(
      provingRuns(proof, evidence).filter((run) => !isRecorded(run) || nothingChangedAfter(run)),
      ({ changes }) => changes.leftUncommitted.length === 0,
      ({ changes }) => refusals.leftUncommitted(proof, changes.leftUncommitted[0]),
    ),
  );
}

function everyChoreTestPassedBeforeTheFirstChange(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  if (evidence.cardType !== 'chore') return null;
  return firstProblem(proofUnder(TEST_PASSED.key, handoff.proof), (proof) =>
    needOneRun(
      provingRuns(proof, evidence),
      ({ changes }) => changes.changedBeforeRun.length === 0,
      // Not the last run: a run may have passed before the file it names changed. Before the first run, none had.
      (_last, first) => refusals.didNotPassBeforeChange(proof, first.changes.changedBeforeRun[0]),
    ),
  );
}

function firstProblem<Item>(
  items: readonly Item[],
  problemOf: (item: Item) => ProofProblem | null,
): ProofProblem | null {
  for (const item of items) {
    const problem = problemOf(item);
    if (problem !== null) return problem;
  }
  return null;
}

function needOneRun(
  runs: readonly RunOfProof[],
  settlesIt: (run: RecordedRun) => boolean,
  refusalFor: (last: RecordedRun, first: RecordedRun) => string,
): ProofProblem | null {
  const recorded = runs.filter(isRecorded);
  if (recorded.some(settlesIt)) return null;
  const unrecorded = runs.find((run) => 'problem' in run);
  return unrecorded === undefined
    ? { refused: refusalFor(recorded[recorded.length - 1], recorded[0]) }
    : nothingSaved(unrecorded);
}

function nothingSaved({ proof, problem }: UnrecordedRun): ProofProblem {
  return { brokenTool: `nothing was saved about the files when ${proof.command} ran: ${problem}` };
}

function possibleRuns(proof: CommandProof, { runs, worktree }: Evidence): RunOfProof[] {
  return runs.filter((run) => mayShowResultOf(proof, run, worktree)).map((run) => ({ ...run, proof }));
}

function mayShowResultOf({ command }: CommandProof, run: Run, worktree: string): boolean {
  return run.folder === null ? isSameApartFromFolder(command, run.command) : showsOwnResult(command, run, worktree);
}

function provingRuns(proof: CommandProof, evidence: Evidence): RunOfProof[] {
  return possibleRuns(proof, evidence).filter((run) => endedAsItMust(proof, run));
}

function filesMayHaveChangedDuring(run: Run): run is RunWithChanges {
  const { duringRun } = run;
  return duringRun === 'unknown' || (duringRun !== null && duringRun.changed.length > 0);
}

function gaveResult(run: Run): boolean {
  return (run.exit === 'passed' || run.exit === 'failed') && !filesMayHaveChangedDuring(run);
}

function endedAsItMust(proof: CommandProof, run: Run): boolean {
  return exitedAsItMust(proof, run) && !filesMayHaveChangedDuring(run);
}

function exitedAsItMust({ mustExit }: CommandProof, { exit, duringRun }: Run): boolean {
  if (mustExit !== 'any') return exit === (mustExit === 'fail' ? 'failed' : 'passed');
  const wasStoppedInBackground = exit === 'no-result' && duringRun !== null;
  return exit !== 'background' && !wasStoppedInBackground;
}

function isRecorded(run: RunOfProof): run is RecordedRun {
  return 'changes' in run;
}

function nothingChangedAfter({ changes }: RecordedRun): boolean {
  return changes.differsInCommit.length === 0;
}

function codeChangedBefore({ changes }: RecordedRun, { testFiles }: Evidence): string[] {
  return changes.changedBeforeRun.filter((file) => !testFiles.includes(file));
}

// On a fix round a test that was already red counts, as long as it failed before the code changed.
function mayBeTheFirstFailure(run: RecordedRun, evidence: Evidence): boolean {
  return testHadChanged(run, evidence) || wasAlreadyRed(run, evidence);
}

// A run of a test file that was not there yet fails too, and shows nothing.
function wasAlreadyRed(run: RecordedRun, evidence: Evidence): boolean {
  const { mayHaveOldTests, testFiles, testFilesAtStart, worktree } = evidence;
  const named = testFilesIn(run.proof.command, testFiles, worktree);
  return (
    mayHaveOldTests &&
    named.every((file) => testFilesAtStart.includes(file)) &&
    codeChangedBefore(run, evidence).length === 0
  );
}

function testHadChanged({ proof, changes }: RecordedRun, { testFiles, worktree }: Evidence): boolean {
  return testFilesIn(proof.command, testFiles, worktree).some((file) => changes.changedBeforeRun.includes(file));
}
