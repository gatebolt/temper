import {
  inOneSpelling,
  runsATest,
  simpleCommandsIn,
  startedCommands,
  type StartedCommand,
} from '../../test-commands.ts';
import type { LoggedCommand, LoggedExit } from './logged-commands.ts';
import { hidesItsResult } from './own-result.ts';
import { testFilesIn } from './proof.ts';

export type TestRun = {
  at: number | null;
  command: string;
  result: 'passed' | 'failed' | 'timed-out' | 'no-result';
  isHidden: boolean;
};
export type KnownTests = {
  testFiles: readonly string[];
  proofCommands: readonly string[];
  gates: readonly string[];
  reportCommands: readonly string[];
  worktree: string;
};
// `isComplete`: every command could be followed, so no test run is missing for that reason.
export type FoundTestRuns = { runs: TestRun[]; isComplete: boolean };
type Parts = readonly (readonly string[])[];
type Followed<T> = { found: T[]; isComplete: boolean };

// Naming a test file proves no test run for these, nor for a package script of the same name.
const HANDLES_FILES_WITHOUT_RUNNING_THEM = new Set(
  [
    'git gh temper-board cat nl head tail less wc ls stat file find grep rg jq sort diff cmp shasum',
    'read echo printf basename dirname sed awk perl tee touch cp mv ln rm mkdir chmod',
    'lint format eslint oxlint biome prettier tsc ruff black mypy rubocop gofmt',
    'for case test [ [[',
  ].flatMap((programs) => programs.split(' ')),
);

export function testRunsIn(commands: readonly LoggedCommand[], known: KnownTests): FoundTestRuns {
  const { proofCommands, gates, reportCommands } = known;
  const planned = followEach([...proofCommands, ...gates], commandsToMatch);
  const reported = followEach(reportCommands, (command) => (mayBeATest(command) ? commandsToMatch(command) : []));
  const written = [...planned.found, ...reported.found];
  const started = commands.filter(({ wasRefused }) => !wasRefused);
  const logged = followEach(started, (one) => (isTestRun(one.command, written, known) ? [asTestRun(one)] : []));
  return {
    runs: inStartOrder(logged.found.flat()),
    isComplete: [planned, reported, logged].every(({ isComplete }) => isComplete),
  };
}

// A command can be nested too deeply to follow, and must not hide the others.
function followEach<From, To>(all: readonly From[], follow: (one: From) => To): Followed<To> {
  const found = all.flatMap((one): { result: To }[] => {
    try {
      return [{ result: follow(one) }];
    } catch {
      return [];
    }
  });
  return { found: found.map(({ result }) => result), isComplete: found.length === all.length };
}

function isTestRun(command: string, written: readonly Parts[], { testFiles, worktree }: KnownTests): boolean {
  const started = startedCommands(command);
  return (
    runsATest(command) ||
    written.some((parts) => startsAllInOrder(started, parts)) ||
    started.some((one) => mayRunItsFiles(one) && testFilesIn(one.words.join(' '), testFiles, worktree).length > 0)
  );
}

// A report also names commands that only show something.
function mayBeATest(command: string): boolean {
  return startedCommands(command).some((one) => one.program !== 'cd' && mayRunItsFiles(one));
}

// The folder doesn't count: a call starts in the folder an earlier `cd` went to, which its text does not name.
function commandsToMatch(written: string): Parts {
  return simpleCommandsIn(written)
    .filter(([program]) => program !== 'cd')
    .map(inOneSpelling);
}

function startsAllInOrder(started: readonly StartedCommand[], parts: Parts): boolean {
  const missing = [...parts];
  for (const { words } of started) {
    if (missing.length && beginsWith(inOneSpelling(words), missing[0])) missing.shift();
  }
  return parts.length > 0 && !missing.length;
}

function beginsWith(words: readonly string[], start: readonly string[]): boolean {
  return start.every((word, index) => word === words[index]);
}

function mayRunItsFiles(started: StartedCommand): boolean {
  const { program, startsAnother } = started;
  return !startsAnother && !HANDLES_FILES_WITHOUT_RUNNING_THEM.has(program) && !onlyChecksSyntax(started);
}

// Node's own flags stand before the script: those after it are the script's.
function onlyChecksSyntax({ program, words }: StartedCommand): boolean {
  const args = words.slice(1);
  const script = args.findIndex((arg) => !arg.startsWith('-'));
  return program === 'node' && args.slice(0, script).some((arg) => arg === '-c' || arg === '--check');
}

function asTestRun({ startedAt, command, exit }: LoggedCommand): TestRun {
  return { at: startedAt, command, result: resultOf(exit), isHidden: hidesItsResult(command) };
}

function resultOf(exit: LoggedExit): TestRun['result'] {
  return exit === 'background' ? 'no-result' : exit;
}

function inStartOrder(runs: readonly TestRun[]): TestRun[] {
  let time = 0;
  const timed = runs.map((run) => {
    time = run.at ?? time;
    return { run, time };
  });
  return timed.sort((one, other) => one.time - other.time).map(({ run }) => run);
}
