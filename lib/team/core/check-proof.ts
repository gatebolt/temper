import type { LoggedCommand } from './logged-commands.ts';
import { commandInFolder, joinsCommands, mentions, showsOwnResult } from './own-result.ts';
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
export type Run = Pick<LoggedCommand, 'command' | 'folder' | 'exit'> & { changes: Changes | null };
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
type ProvingRun = { proof: CommandProof; changes: Changes | null };
type RecordedRun = { proof: CommandProof; changes: Changes };

// Order matters: a later rule takes for granted that every command has a run that ended as it must.
const RULES: readonly Rule[] = [
  everySkillWasLoaded,
  everyCommandThatMustFailIsOneCommand,
  everyCommandShowedItsOwnResult,
  everyCommandEndedAsItMust,
  everyFailedTestNamesATestFile,
  everyFailedTestWasWrittenFirst,
  oneTestFailedBeforeTheCodeChanged,
  nothingChangedAfterTheLastRun,
  nothingWasLeftUncommitted,
  everyChoreTestPassedBeforeTheFirstChange,
];
const RULES_NO_LOST_RUN_CAN_MEET: ReadonlySet<Rule> = new Set([
  everySkillWasLoaded,
  everyCommandThatMustFailIsOneCommand,
  everyFailedTestNamesATestFile,
]);

export function proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): ProofProblem | null {
  if (handoff.kind === 'stuck') return unlessRunsWereLost(stuckCommandProblem(handoff, evidence), evidence);
  return firstProblem(RULES, (rule) => {
    const problem = rule(handoff, evidence);
    return RULES_NO_LOST_RUN_CAN_MEET.has(rule) ? problem : unlessRunsWereLost(problem, evidence);
  });
}

function unlessRunsWereLost(problem: ProofProblem | null, { lostRuns }: Evidence): ProofProblem | null {
  return problem !== null && 'refused' in problem && lostRuns !== null ? { brokenTool: lostRuns } : problem;
}

export function isRunOf(
  proof: readonly CommandProof[],
  call: Pick<LoggedCommand, 'command' | 'folder'>,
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
    const runs = ownRuns(proof, evidence);
    const last = runs.at(-1);
    if (last === undefined) return { refused: whyNotFound(proof, evidence) };
    if (runs.some((run) => gaveResult(run) || endedAsItMust(proof, run))) return null;
    return { refused: last.exit === 'background' ? refusals.ranInBackground(proof) : refusals.gaveNoResult(proof) };
  });
}

function whyNotFound(proof: CommandProof, { runs, worktree }: Evidence): string {
  const closest = runs.findLast((run) => mentions(proof.command, run.command));
  if (closest === undefined) return refusals.neverRan(proof);
  const given = commandInFolder(proof.command, worktree);
  const found = commandInFolder(closest.command, closest.folder);
  return found.text === given.text
    ? refusals.ranInAnotherFolder(proof, found.folder, given.folder)
    : refusals.resultHidden(proof, closest.command);
}

function everyCommandEndedAsItMust(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(handoff.proof, (proof) => {
    const runs = ownRuns(proof, evidence);
    if (proof.mustExit === 'any' || runs.some((run) => endedAsItMust(proof, run))) return null;
    return { refused: refusals.endedWrong(proof, proof.mustExit) };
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
  runs: readonly ProvingRun[],
  settlesIt: (run: RecordedRun) => boolean,
  refusalFor: (last: RecordedRun, first: RecordedRun) => string,
): ProofProblem | null {
  const recorded = runs.filter(isRecorded);
  if (recorded.some(settlesIt)) return null;
  const unrecorded = runs.find((run) => !isRecorded(run));
  if (unrecorded === undefined) return { refused: refusalFor(recorded[recorded.length - 1], recorded[0]) };
  const { command } = unrecorded.proof;
  return {
    brokenTool: `nothing was saved about the files when ${command} ran: the snapshot hook failed or did not run`,
  };
}

function ownRuns({ command }: CommandProof, { runs, worktree }: Evidence): Run[] {
  return runs.filter((run) => showsOwnResult(command, run, worktree));
}

function provingRuns(proof: CommandProof, evidence: Evidence): ProvingRun[] {
  return ownRuns(proof, evidence)
    .filter((run) => endedAsItMust(proof, run))
    .map(({ changes }) => ({ proof, changes }));
}

function gaveResult({ exit }: Run): boolean {
  return exit === 'passed' || exit === 'failed';
}

function endedAsItMust({ mustExit }: CommandProof, { exit }: Run): boolean {
  if (mustExit === 'any') return exit !== 'background';
  return exit === (mustExit === 'fail' ? 'failed' : 'passed');
}

function isRecorded(run: ProvingRun): run is RecordedRun {
  return run.changes !== null;
}

function nothingChangedAfter({ changes }: RecordedRun): boolean {
  return changes.after.length === 0;
}

function testHadChanged({ proof, changes }: RecordedRun, { testFiles, worktree }: Evidence): boolean {
  return testFilesIn(proof.command, testFiles, worktree).some((file) => changes.before.includes(file));
}
