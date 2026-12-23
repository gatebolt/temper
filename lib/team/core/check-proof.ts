import type { LoggedCommand } from './logged-commands.ts';
import { commandInFolder, isSameApartFromFolder, joinsCommands, mentions, showsOwnResult } from './own-result.ts';
import * as refusals from './proof-refusals.ts';
import { proofUnder, testFilesIn } from './proof.ts';
import { ROLE_SPECS } from './role-table.ts';
import { GATES } from './roles/check.ts';
import { TEST_FAILED, TEST_PASSED } from './roles/engineer.ts';
import type { CardType, CommandProof, DoneHandoff, Refusal, StuckHandoff } from './types.ts';

// `before`: changed between the round's start and the run.
// `after`: not the same in the commit as at the run, leaving out the files in `leftBehind`.
// `leftBehind`: there at the run, in neither the round's start nor the commit.
export type Changes = {
  before: readonly string[];
  after: readonly string[];
  leftBehind: readonly string[];
};
// The folder and the changes come from what the hook saved before the run, `problem` says why there are no changes.
// With no folder, the run neither proves nor refutes anything.
export type Run = Pick<LoggedCommand, 'command' | 'exit'> &
  ({ folder: string; changes: Changes } | { folder: string; problem: string } | { folder: null; problem: string });
export type Evidence = {
  runs: readonly Run[];
  skills: readonly string[];
  testFiles: readonly string[];
  cardType: CardType;
  worktree: string;
  // Why some of the round's runs could not be read, or null when all were.
  lostRuns: string | null;
};
export type ProofProblem = Refusal | { brokenTool: string };

type Rule = (handoff: DoneHandoff, evidence: Evidence) => ProofProblem | null;
type RunOfProof = Run & { proof: CommandProof };
type RecordedRun = Extract<RunOfProof, { changes: Changes }>;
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

function unlessRunsWereLost(problem: ProofProblem | null, { lostRuns }: Evidence): ProofProblem | null {
  return problem !== null && 'refused' in problem && lostRuns !== null ? { brokenTool: lostRuns } : problem;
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

function everySkillWasLoaded({ role }: DoneHandoff, { skills }: Evidence): ProofProblem | null {
  const missing = ROLE_SPECS[role].skills.find((skill) => !skills.includes(skill));
  return missing === undefined ? null : { refused: refusals.skillNotLoaded(missing) };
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
    return { refused: last.exit === 'background' ? refusals.ranInBackground(proof) : refusals.gaveNoResult(proof) };
  });
}

function whyNotFound(proof: CommandProof, { runs, worktree }: Evidence): string {
  const closest = runs.findLast((run) => mentions(proof.command, run.command));
  if (closest === undefined) return refusals.neverRan(proof);
  if (closest.folder === null || !isSameApartFromFolder(proof.command, closest.command)) {
    return refusals.resultHidden(proof, closest.command);
  }
  const given = commandInFolder(proof.command, worktree);
  const found = commandInFolder(closest.command, closest.folder);
  return refusals.ranInAnotherFolder(proof, found.folder, given.folder);
}

function everyCommandEndedAsItMust(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(handoff.proof, (proof) => {
    const runs = provingRuns(proof, evidence);
    if (proof.mustExit === 'any' || runs.some((run) => run.folder !== null)) return null;
    const unknown = runs.find((run) => run.folder === null);
    return unknown === undefined ? { refused: refusals.endedWrong(proof, proof.mustExit) } : nothingSaved(unknown);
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
      (run) => testHadChanged(run, evidence),
      () => refusals.testNotWrittenFirst(proof, test),
    );
  });
}

function oneTestFailedBeforeTheCodeChanged(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  const failures = proofUnder(TEST_FAILED.key, handoff.proof)
    .flatMap((proof) => provingRuns(proof, evidence))
    .filter((run) => !isRecorded(run) || testHadChanged(run, evidence));
  if (failures.length === 0) return null;
  const codeBefore = ({ changes }: RecordedRun) => changes.before.filter((file) => !evidence.testFiles.includes(file));
  return needOneRun(
    failures,
    (run) => codeBefore(run).length === 0,
    (last) => refusals.codeChangedFirst(last.proof, codeBefore(last)[0]),
  );
}

function nothingChangedAfterTheLastRun(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  const mustMatchTheCommit = [...proofUnder(TEST_PASSED.key, handoff.proof), ...proofUnder(GATES.key, handoff.proof)];
  return firstProblem(mustMatchTheCommit, (proof) =>
    needOneRun(provingRuns(proof, evidence), nothingChangedAfter, ({ changes }) =>
      refusals.commitDiffersFromRun(proof, changes.after[0]),
    ),
  );
}

function nothingWasLeftUncommitted(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(proofUnder(TEST_PASSED.key, handoff.proof), (proof) =>
    needOneRun(
      provingRuns(proof, evidence).filter((run) => !isRecorded(run) || nothingChangedAfter(run)),
      ({ changes }) => changes.leftBehind.length === 0,
      ({ changes }) => refusals.leftUncommitted(proof, changes.leftBehind[0]),
    ),
  );
}

function everyChoreTestPassedBeforeTheFirstChange(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  if (evidence.cardType !== 'chore') return null;
  return firstProblem(proofUnder(TEST_PASSED.key, handoff.proof), (proof) =>
    needOneRun(
      provingRuns(proof, evidence),
      ({ changes }) => changes.before.length === 0,
      // An earlier run may have passed before the last run's file changed, but none came before the first.
      (_last, first) => refusals.didNotPassBeforeChange(proof, first.changes.before[0]),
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
  const { command } = proof;
  return runs
    .filter((run) =>
      run.folder === null ? isSameApartFromFolder(command, run.command) : showsOwnResult(command, run, worktree),
    )
    .map((run) => ({ ...run, proof }));
}

function provingRuns(proof: CommandProof, evidence: Evidence): RunOfProof[] {
  return possibleRuns(proof, evidence).filter((run) => endedAsItMust(proof, run));
}

function gaveResult({ exit }: Run): boolean {
  return exit === 'passed' || exit === 'failed';
}

function endedAsItMust({ mustExit }: CommandProof, { exit }: Run): boolean {
  if (mustExit === 'any') return exit !== 'background';
  return exit === (mustExit === 'fail' ? 'failed' : 'passed');
}

function isRecorded(run: RunOfProof): run is RecordedRun {
  return 'changes' in run;
}

function nothingChangedAfter({ changes }: RecordedRun): boolean {
  return changes.after.length === 0;
}

function testHadChanged({ proof, changes }: RecordedRun, { testFiles, worktree }: Evidence): boolean {
  return testFilesIn(proof.command, testFiles, worktree).some((file) => changes.before.includes(file));
}
