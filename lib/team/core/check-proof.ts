import {
  fittingRuns,
  fits,
  hasClearResult,
  needOneRun,
  whyNoRunCounts,
  type Changes,
  type ProofProblem,
  type Recorded,
  type Run,
} from './claimed-runs.ts';
import { matchRun, runsSeveralCommands, turnsResultRound, unclearOperator } from './conclusive-run.ts';
import { commandLevels, type CommandLevel } from './nested-commands.ts';
import { testFilesIn } from './proof.ts';
import {
  codeChangedFirst,
  fileChangedSince,
  fileLeftUncommitted,
  namesNoTestFile,
  neverPassedBeforeTheChange,
  noOneClearResult,
  resultTurnedRound,
  severalCommandsMayFail,
  skillNotLoaded,
  stuckCommandNeverRan,
  taskHasNoTestFiles,
  testNotWrittenFirst,
  wrongResult,
} from './proof-refusals.ts';
import { ROLE_SPECS } from './role-table.ts';
import { GATES } from './roles/check.ts';
import { RED, TESTS } from './roles/engineer.ts';
import type { CardType, CommandProof, DoneHandoff, Refusal, StuckHandoff } from './types.ts';

export type Evidence = {
  runs: readonly Run[];
  skills: readonly string[];
  testFiles: readonly string[];
  cardType: CardType;
};

type Rule = (handoff: DoneHandoff, evidence: Evidence) => ProofProblem | null;
type FailedTest = Run & { tests: readonly string[]; claim: CommandProof };

// Order matters: later rules take for granted what earlier ones checked, such as that every command has a run.
const RULES: readonly Rule[] = [
  everySkillWasLoaded,
  everyCommandIsWrittenToHaveOneResult,
  everyCommandHasAClearResult,
  everyFirstFailureHadItsTestWritten,
  oneTestFailedBeforeAnyCodeChanged,
  nothingChangedAfterTheLastPass,
  everyChoreTestPassedBeforeTheFirstChange,
];

export function proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): ProofProblem | null {
  if (handoff.kind === 'stuck') return theStuckCommandRan(handoff, evidence);
  return firstProblem(RULES, (rule) => rule(handoff, evidence));
}

function theStuckCommandRan({ command }: StuckHandoff, { runs }: Evidence): ProofProblem | null {
  if (runs.some((run) => matchRun(command, run.command) !== 'other-command')) return null;
  return { refused: stuckCommandNeverRan(command) };
}

function everySkillWasLoaded({ role }: DoneHandoff, { skills }: Evidence): ProofProblem | null {
  const missing = ROLE_SPECS[role].skills.find((skill) => !skills.includes(skill));
  return missing === undefined ? null : { refused: skillNotLoaded(missing) };
}

function everyCommandIsWrittenToHaveOneResult({ proof }: DoneHandoff): ProofProblem | null {
  return firstProblem(proof, (claim) => {
    return firstProblem(commandLevels(claim.command), (level) => whyNoOneResult(claim, level));
  });
}

function whyNoOneResult(claim: CommandProof, { wrapper, commands }: CommandLevel): Refusal | null {
  if (turnsResultRound(commands)) return { refused: resultTurnedRound(claim, wrapper) };
  if (claim.mustExit === 'fail' && runsSeveralCommands(commands)) {
    return { refused: severalCommandsMayFail(claim, wrapper) };
  }
  const operator = unclearOperator(commands);
  return operator === null ? null : { refused: noOneClearResult(claim, wrapper, operator) };
}

function everyCommandHasAClearResult({ proof }: DoneHandoff, { runs }: Evidence): ProofProblem | null {
  return firstProblem(proof, (claim) => {
    return fittingRuns(claim, runs).length > 0 ? null : { refused: whyNoRunCounts(claim, runs) };
  });
}

function everyFirstFailureHadItsTestWritten(
  { proof }: DoneHandoff,
  { runs, testFiles }: Evidence,
): ProofProblem | null {
  return firstProblem(claimsOf(proof, RED.key), (claim) => {
    if (testFiles.length === 0) return { refused: taskHasNoTestFiles(claim) };
    const tests = testFilesIn(claim.command, testFiles);
    if (tests.length === 0) return { refused: namesNoTestFile(claim, testFiles) };
    const failures = fittingRuns(claim, runs).map((run) => ({ ...run, tests, claim }));
    return needOneRun(failures, hadItsTestWritten, () => testNotWrittenFirst(claim, tests[0]));
  });
}

function oneTestFailedBeforeAnyCodeChanged({ proof }: DoneHandoff, { runs, testFiles }: Evidence): ProofProblem | null {
  const claims = claimsOf(proof, RED.key);
  if (claims.length === 0) return null;
  const codeFilesIn = (files: readonly string[]) => files.filter((file) => !testFiles.includes(file));
  const failures = runs.flatMap((run) => {
    const claim = claims.find((candidate) => fits(candidate, run));
    return claim === undefined ? [] : [{ ...run, tests: testFilesIn(claim.command, testFiles), claim }];
  });
  const cameFirst = (run: Recorded<FailedTest>) =>
    hadItsTestWritten(run) && codeFilesIn(run.changes.before).length === 0;
  return needOneRun(failures, cameFirst, (recorded) => {
    const [{ changes, claim }] = recorded.filter(hadItsTestWritten);
    return codeChangedFirst(claim, codeFilesIn(changes.before)[0]);
  });
}

function nothingChangedAfterTheLastPass({ proof }: DoneHandoff, { runs }: Evidence): ProofProblem | null {
  return firstProblem(claimsOf(proof, TESTS.key, GATES.key), (claim) => {
    return needOneRun(
      fittingRuns(claim, runs),
      ({ changes }) => changes.after.length === 0,
      (recorded) => {
        const last = recorded[recorded.length - 1];
        const laterRuns = runs.slice(runs.indexOf(last) + 1);
        const endedOtherwiseOnTheCommit = laterRuns.some(
          (run) => hasClearResult(claim, run) && run.changes?.after.length === 0,
        );
        return endedOtherwiseOnTheCommit ? wrongResult(claim) : whyNotTheCommit(claim, last.changes);
      },
    );
  });
}

function whyNotTheCommit(claim: CommandProof, { after, uncommitted }: Changes): string {
  return uncommitted.length > 0 ? fileLeftUncommitted(claim, uncommitted[0]) : fileChangedSince(claim, after[0]);
}

function everyChoreTestPassedBeforeTheFirstChange(
  { proof }: DoneHandoff,
  { runs, cardType }: Evidence,
): ProofProblem | null {
  if (cardType !== 'chore') return null;
  return firstProblem(claimsOf(proof, TESTS.key), (claim) => {
    return needOneRun(
      fittingRuns(claim, runs),
      ({ changes }) => changes.before.length === 0,
      ([first]) => neverPassedBeforeTheChange(claim, first.changes.before[0]),
    );
  });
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

function claimsOf(proof: readonly CommandProof[], ...keys: readonly string[]): CommandProof[] {
  return proof.filter(({ key }) => keys.includes(key));
}

function hadItsTestWritten({ tests, changes }: Recorded<FailedTest>): boolean {
  return tests.some((file) => changes.before.includes(file));
}
