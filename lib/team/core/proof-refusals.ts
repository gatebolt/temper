import type { CommandProof } from './types.ts';

const OPPOSITE_ENDING = { fail: 'passed', pass: 'failed' } as const;

function aboutProof({ key, command }: CommandProof, problem: string): string {
  return `${key}: ${command} ${problem}`;
}

export function skillNotLoaded(skill: string): string {
  return `the skill ${skill} was not loaded: load it, check your work against it, then hand over again`;
}

export function anotherCommandMayHaveFailed(proof: CommandProof): string {
  return aboutProof(proof, 'runs several commands, so another one may have failed: list the one that fails, alone');
}

export function resultHidden({ key, command }: CommandProof, logged: string): string {
  return `${key}: you ran "${logged}", which does not show the result of ${command}: run exactly ${command} in a call of its own`;
}

export function ranInAnotherFolder(proof: CommandProof, found: string, given: string): string {
  return aboutProof(proof, `ran in ${found}, not in ${given}: run it there, in a call of its own`);
}

export function ranInBackground(proof: CommandProof): string {
  return aboutProof(proof, 'ran in the background, so its result was not recorded: run it in the foreground');
}

export function gaveNoResult(proof: CommandProof): string {
  return aboutProof(proof, 'was stopped or blocked before it gave a result: run exactly that in a call of its own');
}

export function neverRan(proof: CommandProof): string {
  return aboutProof(proof, "is not in the session's log: run exactly that in a call of its own");
}

export function endedWrong(proof: CommandProof, mustExit: 'fail' | 'pass', everyRunGaveResult: boolean): string {
  const times = everyRunGaveResult ? 'every time' : 'every time it gave a result';
  return aboutProof(proof, `${OPPOSITE_ENDING[mustExit]} ${times}, but it must ${mustExit}`);
}

export function namesNoTestFile(proof: CommandProof, testFiles: readonly string[]): string {
  return aboutProof(proof, `names none of the task's test files: ${testFiles.join(', ')}`);
}

export function testNotWrittenFirst({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} had not changed when ${command} failed: write the test first, then run it`;
}

export function codeChangedFirst({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} had already changed when ${command} failed: undo the code, run the test so that it fails, then put the code back`;
}

export function changedAfterRun({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} changed after ${command} ran: run it again, then commit`;
}

export function leftUncommitted({ key, command }: CommandProof, file: string): string {
  return `${key}: ${file} was there when ${command} passed, but it is not committed: commit it or delete it, then run ${command} again`;
}

export function didNotPassBeforeChange(proof: CommandProof, file: string): string {
  return aboutProof(proof, `did not pass before ${file} changed: undo your changes, run it, then put them back`);
}

export function stuckCommandNeverRan(command: string): string {
  return `command: ${command} is not in the session's log: give the command that failed, exactly as you ran it`;
}
