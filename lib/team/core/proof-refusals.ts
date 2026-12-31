import type { CommandProof } from './types.ts';

const LONGEST_END = 200;
const MOST_FILES_NAMED = 5;
const WITH_THE_CODE_UNDONE = 'with your code undone if you wrote any';

const WHEN_NO_RUN_ENDED_AS_IT_MUST = {
  fail: `never failed, but it must fail: list a command that fails and shows the problem, run ${WITH_THE_CODE_UNDONE}`,
  pass: 'never passed, but it must pass: if the fix is yours, make it and run it again; if not, hand over the failure as a blocking finding, or as stuck when your handoff has no findings',
} as const;

function aboutProof({ key, command }: CommandProof, problem: string): string {
  return `${key}: ${command} ${problem}`;
}

export function skillNotLoaded(skill: string): string {
  return `the skill ${skill} was not loaded: load it, check your work against it, then hand over again`;
}

export function anotherCommandMayHaveFailed(proof: CommandProof): string {
  return aboutProof(proof, 'runs several commands, so another one may have failed: list the one that fails, alone');
}

function startAndEnd(text: string): string {
  if (text.length <= 2 * LONGEST_END) return text;
  return `${text.slice(0, LONGEST_END)} … cut to fit … ${text.slice(-LONGEST_END)}`;
}

// Cut to size here, so `logged` must be redacted already: half a secret would not be recognised.
export function resultHidden({ command, mustExit }: CommandProof, logged: string): string {
  return withTheCodeUndone(
    mustExit,
    `you ran "${startAndEnd(logged)}", which does not show the result of ${command}: run exactly ${command} in a call of its own`,
  );
}

function withTheCodeUndone(mustExit: CommandProof['mustExit'], runAgain: string): string {
  return mustExit === 'fail' ? `${runAgain}, ${WITH_THE_CODE_UNDONE}` : runAgain;
}

function firstFiles(files: readonly string[]): string {
  const named = files.slice(0, MOST_FILES_NAMED).join(', ');
  const others = files.length - MOST_FILES_NAMED;
  return others > 0 ? `${named} and ${others} more` : named;
}

export function filesChangedDuringRun({ command, mustExit }: CommandProof, files: readonly string[]): string {
  return withTheCodeUndone(
    mustExit,
    `${command} does not count, as ${firstFiles(files)} changed while it ran in the background: run it again and change no file until it ends. If the test itself writes them, delete them and run it in the foreground`,
  );
}

export function filesMayHaveChangedDuringRun({ command, mustExit }: CommandProof): string {
  return withTheCodeUndone(
    mustExit,
    `${command} does not count, as temper cannot tell whether files changed while it ran in the background: run it again and change no file until it ends`,
  );
}

export function ranInAnotherFolder({ command }: CommandProof, found: string, given: string): string {
  return `${command} ran in ${found}, not in ${given}: run it in ${given}, or, unless it is a gate, list it with the folder it ran in`;
}

export function noRunCounts({ key }: CommandProof, whyNot: string): string {
  return `${key}: ${whyNot}`;
}

export function endNotRecorded(proof: CommandProof): string {
  const runAgain = withTheCodeUndone(proof.mustExit, 'run it again');
  return aboutProof(
    proof,
    `ran in the background and its end was not recorded: ${runAgain}, and wait for it to end before you hand over`,
  );
}

export function gaveNoResult(proof: CommandProof): string {
  const runAlone = withTheCodeUndone(proof.mustExit, 'run exactly that yourself, in a call of its own');
  return aboutProof(
    proof,
    `has no result in the log, as when it is stopped, blocked or run by a helper agent: ${runAlone}`,
  );
}

export function neverRan(proof: CommandProof): string {
  return aboutProof(proof, "is not in the session's log: run exactly that in a call of its own");
}

export function endedWrong(
  proof: CommandProof,
  mustExit: 'fail' | 'pass',
  whyAnotherRunDoesNotCount: string | null,
): string {
  const problem = aboutProof(proof, WHEN_NO_RUN_ENDED_AS_IT_MUST[mustExit]);
  return whyAnotherRunDoesNotCount === null ? problem : `${problem}; ${whyAnotherRunDoesNotCount}`;
}

export function namesNoTestFile(proof: CommandProof, testFiles: readonly string[]): string {
  return aboutProof(
    proof,
    `names none of the task's test files (${testFiles.join(', ')}): with the code undone, run one of them so that it fails, then put the code back`,
  );
}

export function testNotWrittenFirst({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} had not changed when ${command} failed: write the test, run it with the code undone so that it fails, then put the code back`;
}

export function codeChangedFirst({ key, command }: CommandProof, files: readonly string[]): string {
  return `${key}: ${files.join(', ')} had already changed when ${command} failed: undo the code, run the test so that it fails, then put the code back`;
}

export function commitDiffersFromRun({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} is not the same in the commit as when ${command} ran: commit your work or undo that change, then run ${command} again`;
}

export function leftUncommitted({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} was there when ${command} passed, but it is not in the commit: commit it or delete it, then run ${command} again`;
}

export function didNotPassBeforeChange(proof: CommandProof, file: string): string {
  return aboutProof(
    proof,
    `did not pass before ${file} changed: undo your changes, run it, then put them back, or, when it needs a file you added, do that with an existing test or a command such as type checking`,
  );
}

export function stuckCommandNeverRan(command: string): string {
  return `command: ${command} is not in the session's log: give the command that failed, exactly as you ran it`;
}

export function neverRanByQa(id: string, command: string): string {
  return `criteria: ${id} ran: \`${command}\` is not in the log: name the whole command exactly as you gave it to Bash, or run it now`;
}

// Like in resultHidden, `logged` must be redacted already.
export function partOfAnotherCall(id: string, command: string, logged: string): string {
  return `criteria: ${id} ran: \`${command}\` is not in the log, but "${startAndEnd(logged)}" is: when you judged by that, name the whole call exactly as you gave it to Bash, or ${runAlone(command)}`;
}

export function partOfCallThatFitsNoLine(id: string, command: string, logged: string): string {
  return `criteria: ${id} ran: \`${command}\` is not in the log, but "${startAndEnd(logged)}" is, which has a line break or a backtick, so it can't stand in a line: ${runAlone(command)}`;
}

function runAlone(command: string): string {
  return `run \`${command}\` now in a call of its own`;
}

export function notSeenToEnd(id: string, command: string): string {
  return `criteria: ${id} pass: nobody saw \`${command}\` end, as it was cut off, or it ran in the background and no end was recorded: run it in the foreground, with a timeout that fits it. When it never ends by itself, name the command that showed what it did. When it should have ended, ${id} fails`;
}

export function screenshotNotThere(file: string): string {
  return `screenshots: ${file} is not there, or is empty: take it again, or leave it out`;
}

export function screenshotFromBefore(file: string): string {
  return `screenshots: ${file} is from an earlier round, so it does not show the product as it is now: take it again, or leave it out`;
}
