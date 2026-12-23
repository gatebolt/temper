import type { LoggedCommand } from './logged-commands.ts';
import { commandInFolder, joinsCommands, mentions, showsOwnResult } from './own-result.ts';
import { pathFrom } from './paths.ts';
import * as refusals from './proof-refusals.ts';
import { testFilesIn } from './proof.ts';
import { ROLE_SPECS } from './role-table.ts';
import { GATES } from './roles/check.ts';
import { TEST_FAILED, TEST_PASSED } from './roles/engineer.ts';
import type { CardType, CommandProof, DoneHandoff, Refusal, StuckHandoff } from './types.ts';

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
  everyFailedTestWasWrittenFirst,
  oneTestFailedBeforeTheCodeChanged,
  nothingChangedAfterTheLastRun,
  nothingWasLeftUncommitted,
  everyChoreTestPassedBeforeTheFirstChange,
];

export function proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): ProofProblem | null {
  if (handoff.kind === 'stuck') return stuckCommandProblem(handoff, evidence);
  return firstProblem(RULES, (rule) => rule(handoff, evidence));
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
    return { refused: refusals.endedWrong(proof, proof.mustExit, runs.every(gaveResult)) };
  });
}

function everyFailedTestWasWrittenFirst(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(proofUnder(TEST_FAILED.key, handoff), (proof) => {
    const [test] = testsNamedIn(proof, evidence);
    if (test === undefined) return { refused: refusals.namesNoTestFile(proof, evidence.testFiles) };
    return needOneRun(
      provingRuns(proof, evidence),
      (run) => testHadChanged(run, evidence),
      () => refusals.testNotWrittenFirst(proof, test),
    );
  });
}

function oneTestFailedBeforeTheCodeChanged(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  const failures = proofUnder(TEST_FAILED.key, handoff)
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
  const mustMatchTheCommit = [...proofUnder(TEST_PASSED.key, handoff), ...proofUnder(GATES.key, handoff)];
  return firstProblem(mustMatchTheCommit, (proof) =>
    needOneRun(provingRuns(proof, evidence), nothingChangedAfter, ({ changes }) =>
      refusals.changedAfterRun(proof, changes.after[0]),
    ),
  );
}

function nothingWasLeftUncommitted(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  return firstProblem(proofUnder(TEST_PASSED.key, handoff), (proof) =>
    needOneRun(
      provingRuns(proof, evidence).filter((run) => !isRecorded(run) || nothingChangedAfter(run)),
      ({ changes }) => changes.leftBehind.length === 0,
      ({ changes }) => refusals.leftUncommitted(proof, changes.leftBehind[0]),
    ),
  );
}

function everyChoreTestPassedBeforeTheFirstChange(handoff: DoneHandoff, evidence: Evidence): ProofProblem | null {
  if (evidence.cardType !== 'chore') return null;
  return firstProblem(proofUnder(TEST_PASSED.key, handoff), (proof) =>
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
  return { brokenTool: `nothing was saved about the files when ${unrecorded.proof.command} ran` };
}

function proofUnder(key: string, { proof }: DoneHandoff): CommandProof[] {
  return proof.filter((item) => item.key === key);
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

function testHadChanged({ proof, changes }: RecordedRun, evidence: Evidence): boolean {
  return testsNamedIn(proof, evidence).some((file) => changes.before.includes(file));
}

// A `cd` to a wrong folder fails before the test runs, so a test file outside that folder is not named.
function testsNamedIn({ command }: CommandProof, { testFiles, worktree }: Evidence): string[] {
  const { folder } = commandInFolder(command, worktree);
  return testFilesIn(command, testFiles).filter((file) => pathFrom(worktree, file).startsWith(`${folder}/`));
}
