import { matchRun, RAN_IN_BACKGROUND } from './conclusive-run.ts';
import { STUCK_COMMAND_KEY } from './handoff.ts';
import type { LoggedExit } from './logged-commands.ts';
import { testFilesIn } from './proof.ts';
import { ROLE_SPECS } from './role-table.ts';
import { GATES } from './roles/check.ts';
import { RED, TESTS } from './roles/engineer.ts';
import { VERDICT } from './roles/field-checks.ts';
import type { CardType, CommandProof, DoneHandoff, Refusal, StuckHandoff } from './types.ts';

// `before`: files that differ from the round's start when the command ran. `after`: from then to the commit.
type Changes = { before: readonly string[]; after: readonly string[] };
export type Run = { command: string; exit: LoggedExit; changes: Changes | null };
export type Evidence = {
  runs: readonly Run[];
  skills: readonly string[];
  testFiles: readonly string[];
  cardType: CardType;
};
export type ProofProblem = Refusal | { brokenTool: string };

type Rule = (handoff: DoneHandoff, evidence: Evidence) => ProofProblem | null;
type FailedTest = Run & { tests: readonly string[] };
type Recorded<R extends Run> = R & { changes: Changes };

const RULES: readonly Rule[] = [
  everySkillWasLoaded,
  everyCommandHasAClearResult,
  everyFirstFailureHadItsTestWritten,
  oneTestFailedBeforeAnyCodeChanged,
  nothingChangedAfterTheLastPass,
  everyChoreTestPassedBeforeTheFirstChange,
];

const BEFORE_THE_CODE = 'before you change any code';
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
    const tests = testFilesIn(command, testFiles);
    if (tests.length === 0) {
      return {
        refused: `${key}: ${command} names none of the task's test files: ${testFiles.join(', ')}. Use one of them, or ask the Tech lead to add yours`,
      };
    }
    const failures = fittingRuns(claim, runs).map((run) => ({ ...run, tests }));
    return needOneRun(failures, hadItsTestWritten, () => {
      return `${key}: ${tests[0]} had not changed when ${command} failed. Write the test first, then run it ${BEFORE_THE_CODE}`;
    });
  });
}

function oneTestFailedBeforeAnyCodeChanged({ proof }: DoneHandoff, { runs, testFiles }: Evidence): ProofProblem | null {
  const claims = claimsOf(proof, RED.key);
  if (claims.length === 0) return null;
  const codeFilesIn = (files: readonly string[]) => files.filter((file) => !testFiles.includes(file));
  const failures = runs.flatMap((run) => {
    const claim = claims.find((candidate) => fits(candidate, run));
    return claim === undefined ? [] : [{ ...run, tests: testFilesIn(claim.command, testFiles) }];
  });
  const cameFirst = (run: Recorded<FailedTest>) =>
    hadItsTestWritten(run) && codeFilesIn(run.changes.before).length === 0;
  return needOneRun(failures, cameFirst, (recorded) => {
    const [{ changes, tests }] = recorded.filter(hadItsTestWritten);
    const [code] = codeFilesIn(changes.before);
    const test = tests.find((file) => changes.before.includes(file));
    return `${RED.key}: ${code} had already changed when ${test} first failed. Write the test and run it before changing ${code}`;
  });
}

function nothingChangedAfterTheLastPass({ proof }: DoneHandoff, { runs }: Evidence): ProofProblem | null {
  return firstProblem(claimsOf(proof, TESTS.key, GATES.key), (claim) => {
    const { key, command, mustExit } = claim;
    return needOneRun(
      fittingRuns(claim, runs),
      ({ changes }) => changes.after.length === 0,
      (recorded) => {
        const [changed] = recorded[recorded.length - 1].changes.after;
        const ended = mustExit === 'any' ? 'ran' : 'passed';
        return `${key}: ${changed} changed after ${command} last ${ended}. Run it again, then commit`;
      },
    );
  });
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
        `${claim.key}: run ${claim.command} before the first change too: ${first.changes.before[0]} had already changed when it first passed`,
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
  const runItAlone = `Run exactly that on its own${claim.key === RED.key ? `, ${BEFORE_THE_CODE}` : ''}`;
  const latest = runs.findLast((run) => matchRun(claim.command, run.command) !== 'other-command');
  if (latest === undefined) return `is not in the session's log. ${runItAlone}`;
  const unclear = whyUnclear(claim, latest);
  return `does not count: ${unclear === null ? wrongResult(claim) : `${unclear}. ${runItAlone}`}`;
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
        ? `Write a test that fails without the code, and run it ${BEFORE_THE_CODE}`
        : 'Give a command that fails because of the bug, and run it';
    return `it passed, but it must fail. ${next}`;
  }
  const next =
    key === GATES.key
      ? `Give "${VERDICT.key}: blocking", with a finding that explains it`
      : 'Fix the cause and run it again, then commit';
  return `it failed, but it must pass. ${next}`;
}
