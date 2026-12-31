import { hidesItsResult, joinsCommands, NO_HIDING_SIGN } from './own-result.ts';
import type { PlanTask } from './plan.ts';
import { readProofItem, testFilesIn } from './proof.ts';
import type { Refusal } from './types.ts';

type ProvenTask = Pick<PlanTask, 'n' | 'tests' | 'proof'>;
// An accepted plan is read at the commit where it was accepted, so nobody can add the line to it.
export type PlanWithoutProof = Refusal & { tasksWithoutProof: readonly number[] };

// Not `/`, as a path that starts at the root would then be one in the repo.
const ANY_WORKTREE = '/worktree';
const IN_BACKTICKS = /^`.*`$/;

export const PROOF_LINE_RULE = [
  "The command on `- Proof:` runs one of the task's test files.",
  "The file's path is a word of its own in it, also inside a longer command such as `docker compose run`, and never inside a quoted command.",
  "Write the path from the folder where the tests run, which can be a package's folder.",
  'It is one command, and only `cd <folder> &&` may come before it.',
  `The command itself is written with ${NO_HIDING_SIGN}, and with no — or – between spaces.`,
  'The Engineer runs it before the code, to see it fail, and again after.',
  'On a chore it passes both times, so it names a test file that is there already.',
  'When the chore only adds new ones, write `- Tests: none` and list them under `- Files:`.',
  'With `- Tests: none`, write `- Proof: none`.',
  'Name a command that must fail first on this line only. Whole suites and gates may stand under what shows that the task is done.',
].join(' ');

export function planWithoutProof(tasks: readonly number[]): PlanWithoutProof {
  const which = tasks.length === 1 ? `task ${tasks[0]} has none` : `tasks ${tasks.join(', ')} have none`;
  const refused = `the plan was written before plans had a "- Proof:" line, and temper can't go on with it: ${which}`;
  return { refused, tasksWithoutProof: tasks };
}

export function proofLineProblems(tasks: readonly ProvenTask[]): string[] {
  return tasks.flatMap((task) => {
    const problem = proofLineProblem(task);
    return problem === null ? [] : [`task ${task.n}: ${problem}`];
  });
}

function proofLineProblem({ tests, proof }: ProvenTask): string | null {
  if (proof === null) {
    return tests.length === 0
      ? null
      : 'it has test files, so "- Proof:" needs the command that runs one of them, not none';
  }
  return tests.length === 0 ? 'it has "- Tests: none", so it needs "- Proof: none"' : commandProblem(proof, tests);
}

function commandProblem(command: string, tests: readonly string[]): string | null {
  if (IN_BACKTICKS.test(command)) return '"- Proof:" takes the plain command, with no backticks around it';
  if (hidesItsResult(command)) {
    return `"- Proof:" hides the result of its command: write it with ${NO_HIDING_SIGN}`;
  }
  if (isCutInReport(command)) {
    return '"- Proof:" has " — " or " – " in its command, which a report can\'t hold: leave it out';
  }
  if (joinsCommands(command)) {
    return '"- Proof:" takes one command, and only "cd <folder> &&" may come before it';
  }
  if (testFilesIn(command, tests, ANY_WORKTREE).length > 0) return null;
  return `"- Proof:" names none of the task's test files (${tests.join(', ')}): write a command that runs one of them, with its path as a word of its own: ${command}`;
}

function isCutInReport(command: string): boolean {
  const item = readProofItem(`${command} — it passes`);
  return 'refused' in item || item.command !== command;
}
