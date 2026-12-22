import {
  matchRun,
  RAN_IN_BACKGROUND,
  runsSeveralCommands,
  turnsResultRound,
  unclearOperator,
} from './conclusive-run.ts';
import { STUCK_COMMAND_KEY } from './handoff.ts';
import type { LoggedExit } from './logged-commands.ts';
import { commandLevels, type CommandLevel } from './nested-commands.ts';
import { testFilesIn } from './proof.ts';
import { ROLE_SPECS } from './role-table.ts';
import { GATES } from './roles/check.ts';
import { RED, TESTS } from './roles/engineer.ts';
import { VERDICT } from './roles/field-checks.ts';
import type { CardType, CommandProof, DoneHandoff, Refusal, StuckHandoff } from './types.ts';

// `before`: files the round had changed when the command ran. `after`: files that changed from then to the commit.
// `uncommitted`: files that were there when it ran, but in neither the start commit nor the last one.
type Changes = { before: readonly string[]; after: readonly string[]; uncommitted: readonly string[] };
export type Run = { command: string; exit: LoggedExit; changes: Changes | null };
export type Evidence = {
  runs: readonly Run[];
  skills: readonly string[];
  testFiles: readonly string[];
  cardType: CardType;
};
export type ProofProblem = Refusal | { brokenTool: string };

type Rule = (handoff: DoneHandoff, evidence: Evidence) => ProofProblem | null;
type FailedTest = Run & { tests: readonly string[]; written: string };
type Recorded<R extends Run> = R & { changes: Changes };

const RULES: readonly Rule[] = [
  everySkillWasLoaded,
  everyCommandIsWrittenToHaveOneResult,
  everyCommandHasAClearResult,
  everyFirstFailureHadItsTestWritten,
  oneTestFailedBeforeAnyCodeChanged,
  nothingChangedAfterTheLastPass,
  everyChoreTestPassedBeforeTheFirstChange,
];

const WHILE_CODE_IS_UNCHANGED = 'while the code is unchanged: undo your changes to it first, then put them back';
const FITTING_EXITS: Record<CommandProof['mustExit'], readonly LoggedExit[]> = {
  fail: ['failed'],
  pass: ['passed'],
  any: ['passed', 'failed'],
};

export function proofProblem(handoff: DoneHandoff | StuckHandoff, evidence: Evidence): ProofProblem | null {
  if (handoff.kind === 'stuck') return theStuckCommandRan(handoff, evidence);
  return firstProblem(RULES, (rule) => rule(handoff, evidence));
}

function theStuckCommandRan({ command }: StuckHandoff, { runs }: Evidence): ProofProblem | null {
  if (runs.some((run) => matchRun(command, run.command) !== 'other-command')) return null;
  return {
    refused: `${STUCK_COMMAND_KEY}: ${command} is not in the session's log. Give the command that failed, exactly as you ran it`,
  };
}

function everySkillWasLoaded({ role }: DoneHandoff, { skills }: Evidence): ProofProblem | null {
  const missing = ROLE_SPECS[role].skills.find((skill) => !skills.includes(skill));
  if (missing === undefined) return null;
  return {
    refused: `the skill ${missing} was not loaded. Load it and check your work against it, then hand over again`,
  };
}

function everyCommandIsWrittenToHaveOneResult({ proof }: DoneHandoff): ProofProblem | null {
  return firstProblem(proof, (claim) => {
    return firstProblem(commandLevels(claim.command), (level) => whyNoOneResult(claim, level));
  });
}

function whyNoOneResult({ key, command, mustExit }: CommandProof, { wrapper, commands }: CommandLevel): Refusal | null {
  const inWrapper = wrapper === null ? '' : ` in its ${wrapper}`;
  const cause = (sign: string) => (wrapper === null ? `its "${sign}"` : `the "${sign}"${inWrapper}`);
  const runIt = `If it never ran like that, run it${key === RED.key ? ` ${WHILE_CODE_IS_UNCHANGED}` : ''}`;
  if (turnsResultRound(commands)) {
    return {
      refused: `${key}: ${command} can't count: ${cause('!')} turns its result round, so a pass looks like a failure and a failure like a pass. List it without the "!", or list another command. ${runIt}`,
    };
  }
  if (mustExit === 'fail' && runsSeveralCommands(commands)) {
    const alone = `${key === RED.key ? 'the test' : 'the command that shows the bug'} alone${inWrapper}`;
    return {
      refused: `${key}: ${command} runs several commands, so the failure may be another one's. List ${alone}, with only "cd <folder> &&" or a setting before it. ${runIt}`,
    };
  }
  const operator = unclearOperator(commands);
  if (operator === null) return null;
  return {
    refused: `${key}: ${command} can't have one clear result, because of ${cause(operator)}. Change the line: list each command on its own line, and join a folder change to its command with &&. Then run each one as listed`,
  };
}

function everyCommandHasAClearResult({ proof }: DoneHandoff, { runs }: Evidence): ProofProblem | null {
  return firstProblem(proof, (claim) => {
    if (fittingRuns(claim, runs).length > 0) return null;
    return { refused: `${claim.key}: ${claim.command} ${whyNoRunCounts(claim, runs)}` };
  });
}

function everyFirstFailureHadItsTestWritten(
  { proof }: DoneHandoff,
  { runs, testFiles }: Evidence,
): ProofProblem | null {
  return firstProblem(claimsOf(proof, RED.key), (claim) => {
    const { key, command } = claim;
    if (testFiles.length === 0) {
      return { refused: `${key}: the plan gives this task no test files. Ask the Tech lead to add yours` };
    }
    const tests = testFilesIn(command, testFiles);
    if (tests.length === 0) {
      return {
        refused: `${key}: ${command} names none of the task's test files: ${testFiles.join(', ')}. Use one of them, or ask the Tech lead to add yours`,
      };
    }
    const failures = fittingRuns(claim, runs).map((run) => ({ ...run, tests, written: command }));
    return needOneRun(failures, hadItsTestWritten, () => {
      return `${key}: ${tests[0]} had not changed when ${command} failed. Write the test first, then run it ${WHILE_CODE_IS_UNCHANGED}`;
    });
  });
}

function oneTestFailedBeforeAnyCodeChanged({ proof }: DoneHandoff, { runs, testFiles }: Evidence): ProofProblem | null {
  const claims = claimsOf(proof, RED.key);
  if (claims.length === 0) return null;
  const codeFilesIn = (files: readonly string[]) => files.filter((file) => !testFiles.includes(file));
  const failures = runs.flatMap((run) => {
    const claim = claims.find((candidate) => fits(candidate, run));
    return claim === undefined
      ? []
      : [{ ...run, tests: testFilesIn(claim.command, testFiles), written: claim.command }];
  });
  const cameFirst = (run: Recorded<FailedTest>) =>
    hadItsTestWritten(run) && codeFilesIn(run.changes.before).length === 0;
  return needOneRun(failures, cameFirst, (recorded) => {
    const [{ changes, written }] = recorded.filter(hadItsTestWritten);
    const [code] = codeFilesIn(changes.before);
    return `${RED.key}: ${code} had already changed when ${written} failed. Undo your changes to the code, run ${written} so that it fails, then put the code back`;
  });
}

function nothingChangedAfterTheLastPass({ proof }: DoneHandoff, { runs }: Evidence): ProofProblem | null {
  return firstProblem(claimsOf(proof, TESTS.key, GATES.key), (claim) => {
    const { key, command } = claim;
    return needOneRun(
      fittingRuns(claim, runs),
      ({ changes }) => changes.after.length === 0,
      (recorded) => {
        const last = recorded[recorded.length - 1];
        const laterRuns = runs.slice(runs.indexOf(last) + 1);
        if (laterRuns.some((run) => hasClearResult(claim, run) && run.changes?.after.length === 0)) {
          return `${key}: ${command} does not count: ${wrongResult(claim)}`;
        }
        return `${key}: ${whyNotTheCommit(claim, last.changes)}`;
      },
    );
  });
}

function whyNotTheCommit({ key, command, mustExit }: CommandProof, { after, uncommitted }: Changes): string {
  const lastRun = `${command} last ${mustExit === 'any' ? 'ran' : 'passed'}`;
  // A Check commits nothing, so what differs from the commit is always an edit nobody committed.
  const isGate = key === GATES.key;
  if (uncommitted.length > 0) {
    const remedy = isGate ? 'Delete it' : 'Commit it or delete it';
    return `${uncommitted[0]} was there when ${lastRun}, but it is not in the last commit. ${remedy}, then run ${command} again`;
  }
  return isGate
    ? `${after[0]} was not as committed when ${lastRun}. Undo the change to it, then run ${command} again`
    : `${after[0]} changed after ${lastRun}. Run it again, then commit`;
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
      ([first]) =>
        `${claim.key}: run ${claim.command} before the first change too: ${first.changes.before[0]} had already changed when it first passed. Undo your changes, run it so that it passes, then put them back`,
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

function fits({ command, mustExit }: CommandProof, run: Run): boolean {
  return FITTING_EXITS[mustExit].includes(run.exit) && matchRun(command, run.command) === 'conclusive';
}

function hasClearResult(claim: CommandProof, run: Run): boolean {
  return fits({ ...claim, mustExit: 'any' }, run);
}

function fittingRuns(claim: CommandProof, runs: readonly Run[]): Run[] {
  return runs.filter((run) => fits(claim, run));
}

// A run with no snapshot might have been the one that settles it, so the role is not to blame.
function needOneRun<R extends Run>(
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

function hadItsTestWritten({ tests, changes }: Recorded<FailedTest>): boolean {
  return tests.some((file) => changes.before.includes(file));
}

function whyNoRunCounts(claim: CommandProof, runs: readonly Run[]): string {
  const runItAlone = `Run exactly that on its own${claim.key === RED.key ? ` ${WHILE_CODE_IS_UNCHANGED}` : ''}`;
  const reasons = runs
    .filter((run) => matchRun(claim.command, run.command) !== 'other-command')
    .map((run) => whyUnclear(claim, run));
  if (reasons.length === 0) return `is not in the session's log. ${runItAlone}`;
  const unclear = claim.mustExit === 'fail' ? firstUnclear(reasons) : reasons[reasons.length - 1];
  return `does not count: ${unclear === null ? wrongResult(claim) : `${unclear}. ${runItAlone}`}`;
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

function wrongResult({ key, mustExit }: CommandProof): string {
  if (mustExit === 'fail') {
    const next =
      key === RED.key
        ? `Write a test that fails ${WHILE_CODE_IS_UNCHANGED}`
        : 'Give a command that fails because of the bug, and run it';
    return `it passed, but it must fail. ${next}`;
  }
  const next =
    key === GATES.key
      ? `Give "${VERDICT.key}: blocking", with a finding that explains it`
      : 'Fix the cause and run it again, then commit';
  return `it failed, but it must pass. ${next}`;
}
