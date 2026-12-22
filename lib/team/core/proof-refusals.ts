import { STUCK_COMMAND_KEY } from './handoff.ts';
import type { CommandLevel } from './nested-commands.ts';
import { GATES } from './roles/check.ts';
import { RED } from './roles/engineer.ts';
import { VERDICT } from './roles/field-checks.ts';
import type { CommandProof } from './types.ts';

type Wrapper = CommandLevel['wrapper'];

const WHILE_CODE_IS_UNCHANGED = 'while the code is unchanged: undo your changes to it first, then put them back';

const isFirstFailure = ({ key }: CommandProof) => key === RED.key;
const isGate = ({ key }: CommandProof) => key === GATES.key;
const whenToRun = (claim: CommandProof) => (isFirstFailure(claim) ? ` ${WHILE_CODE_IS_UNCHANGED}` : '');
const runItAlone = (claim: CommandProof) => `Run exactly that on its own${whenToRun(claim)}`;
const runItIfItNeverRan = (claim: CommandProof) => `If it never ran like that, run it${whenToRun(claim)}`;
const inWrapper = (wrapper: Wrapper) => (wrapper === null ? '' : ` in its ${wrapper}`);
const signIn = (wrapper: Wrapper, sign: string) =>
  wrapper === null ? `its "${sign}"` : `the "${sign}"${inWrapper(wrapper)}`;

export function stuckCommandNeverRan(command: string): string {
  return `${STUCK_COMMAND_KEY}: ${command} is not in the session's log. Give the command that failed, exactly as you ran it`;
}

export function skillNotLoaded(skill: string): string {
  return `the skill ${skill} was not loaded. Load it and check your work against it, then hand over again`;
}

export function resultTurnedRound(claim: CommandProof, wrapper: Wrapper): string {
  return `${claim.key}: ${claim.command} can't count: ${signIn(wrapper, '!')} turns its result round, so a pass looks like a failure and a failure like a pass. List it without the "!", or list another command. ${runItIfItNeverRan(claim)}`;
}

export function severalCommandsMayFail(claim: CommandProof, wrapper: Wrapper): string {
  const theOne = isFirstFailure(claim) ? 'the test' : 'the command that shows the bug';
  return `${claim.key}: ${claim.command} runs several commands, so the failure may be another one's. List ${theOne} alone${inWrapper(wrapper)}, with only "cd <folder> &&" or a setting before it. ${runItIfItNeverRan(claim)}`;
}

export function noOneClearResult({ key, command }: CommandProof, wrapper: Wrapper, operator: string): string {
  return `${key}: ${command} can't have one clear result, because of ${signIn(wrapper, operator)}. Change the line: list each command on its own line, and join a folder change to its command with &&. Then run each one as listed`;
}

export function notInTheLog(claim: CommandProof): string {
  return `${claim.key}: ${claim.command} is not in the session's log. ${runItAlone(claim)}`;
}

export function resultUnclear(claim: CommandProof, reason: string): string {
  return `${claim.key}: ${claim.command} does not count: ${reason}. ${runItAlone(claim)}`;
}

export function wrongResult(claim: CommandProof): string {
  const { key, command, mustExit } = claim;
  const [ended, needed] = mustExit === 'fail' ? ['passed', 'fail'] : ['failed', 'pass'];
  return `${key}: ${command} does not count: it ${ended}, but it must ${needed}. ${remedyForWrongResult(claim)}`;
}

function remedyForWrongResult(claim: CommandProof): string {
  if (isFirstFailure(claim)) return `Write a test that fails ${WHILE_CODE_IS_UNCHANGED}`;
  if (claim.mustExit === 'fail') return 'Give a command that fails because of the bug, and run it';
  if (isGate(claim)) return `Give "${VERDICT.key}: blocking", with a finding that explains it`;
  return 'Fix the cause and run it again, then commit';
}

export function taskHasNoTestFiles({ key }: CommandProof): string {
  return `${key}: the plan gives this task no test files. Ask the Tech lead to add yours`;
}

export function namesNoTestFile({ key, command }: CommandProof, testFiles: readonly string[]): string {
  return `${key}: ${command} names none of the task's test files: ${testFiles.join(', ')}. Use one of them, or ask the Tech lead to add yours`;
}

export function testNotWrittenFirst({ key, command }: CommandProof, testFile: string): string {
  return `${key}: ${testFile} had not changed when ${command} failed. Write the test first, then run it ${WHILE_CODE_IS_UNCHANGED}`;
}

export function codeChangedFirst({ key, command }: CommandProof, codeFile: string): string {
  return `${key}: ${codeFile} had already changed when ${command} failed. Undo your changes to the code, run ${command} so that it fails, then put the code back`;
}

export function fileLeftUncommitted(claim: CommandProof, file: string): string {
  const remedy = isGate(claim) ? 'Delete it' : 'Commit it or delete it';
  return `${claim.key}: ${file} was there when ${lastRun(claim)}, but it is not in the last commit. ${remedy}, then run ${claim.command} again`;
}

export function fileChangedSince(claim: CommandProof, file: string): string {
  // A Check commits nothing, so what differs from the commit is always an edit nobody committed.
  return isGate(claim)
    ? `${claim.key}: ${file} was not as committed when ${lastRun(claim)}. Undo the change to it, then run ${claim.command} again`
    : `${claim.key}: ${file} changed after ${lastRun(claim)}. Run it again, then commit`;
}

function lastRun({ command, mustExit }: CommandProof): string {
  return `${command} last ${mustExit === 'any' ? 'ran' : 'passed'}`;
}

export function neverPassedBeforeTheChange({ key, command }: CommandProof, file: string): string {
  return `${key}: run ${command} before the first change too: ${file} had already changed when it first passed. Undo your changes, run it so that it passes, then put them back`;
}
