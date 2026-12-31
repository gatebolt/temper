// Which commands a shell command starts, and which of them are tests.
import path from 'node:path';
import { Deny } from './guard/deny.ts';
import { parseShell, SHELLS, shellOptions, unwrap } from './guard/shell.ts';
import { checkWatcher, isPlace } from './guard/watcher.ts';

const RUNNERS = new Set(['vitest', 'jest', 'mocha', 'ava', 'pytest', 'py.test', 'rspec', 'phpunit', 'ctest']);
const TEST_SUBCOMMAND_OF = new Map([
  ['playwright', 'test'], ['cypress', 'run'], ['bun', 'test'], ['deno', 'test'], ['go', 'test'], ['cargo', 'test'],
  ['dotnet', 'test'], ['mix', 'test'],
]);
const NODES = new Set(['node', 'nodejs', 'tsx']);
const NODE_CODE = /^(-e|--eval|-p|--print)$/;
const COMMAND_LAUNCHERS = new Set(['uv run', 'poetry run', 'pipenv run', 'bundle exec', 'python -m', 'python3 -m']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const RUNS_SCRIPT = new Set(['run', 'run-script']);
const TEST_SCRIPT = /^(test|t|tst)$|^test:/;
const ONLY_INFORMS = new Set(['--help', '-h', '--version', '--list', '--listTests']);

const nameOf = (word: string) => path.basename(word.replace(/(?<=[^/])@[^/]*$/, ''));
const operands = (args: readonly string[]) => args.filter((arg) => !arg.startsWith('-'));

function onlyInforms(words: readonly string[]) {
  const lists = words.some((word, i) => nameOf(word) === 'vitest' && words[i + 1] === 'list');
  return lists || words.some((word) => ONLY_INFORMS.has(word));
}

// Node's `--test` counts only before the script, as after it the flag is the script's own.
function startsNodeTest(args: readonly string[]) {
  for (const [i, arg] of args.entries()) {
    if (arg === '--test') return true;
    if (NODE_CODE.test(arg)) return false;
    const before = args[i - 1];
    const mayBeAValue = before?.startsWith('-') && !before.includes('=') && !before.startsWith('--no-');
    if (!arg.startsWith('-') && !mayBeAValue) return false;
  }
  return false;
}

function startsTurboTest(args: readonly string[]) {
  const [first, second] = operands(args);
  return first === 'test' || (first === 'run' && second === 'test');
}

export function startsTest(words: readonly string[]): boolean {
  if (!words.length || onlyInforms(words)) return false;
  const program = nameOf(words[0]);
  const args = words.slice(1);
  if (COMMAND_LAUNCHERS.has(`${program} ${args[0]}`)) {
    const started = args.slice(1);
    return (args[0] === '-m' && started[0] === 'unittest') || startsTest(started);
  }
  if (NODES.has(program)) return startsNodeTest(args);
  if (program === 'turbo') return startsTurboTest(args);
  return RUNNERS.has(program) || (TEST_SUBCOMMAND_OF.has(program) && operands(args)[0] === TEST_SUBCOMMAND_OF.get(program));
}

function withoutLeadingFlags(program: string, args: readonly string[]) {
  let start = 0;
  while (args[start]?.startsWith('-')) start += isPlace(program, args[start]) ? 2 : 1;
  return args.slice(start);
}

// yarn workspace <name> [run] <script>
function withoutWorkspace(program: string, words: readonly string[]) {
  return program === 'yarn' && words[0] === 'workspace' ? words.slice(2) : words;
}

function packageCommand(program: string, args: readonly string[]) {
  const words = withoutWorkspace(program, withoutLeadingFlags(program, args));
  return RUNS_SCRIPT.has(words[0]) ? withoutLeadingFlags(program, words.slice(1)) : words;
}

export function startsPackageTest(program: string, args: readonly string[]): boolean {
  if (!PACKAGE_MANAGERS.has(program)) return false;
  const command = packageCommand(program, args);
  if (!command.length || onlyInforms(command)) return false;
  return TEST_SCRIPT.test(command[0]) || startsTest(command);
}

// `startsAnother` is true of a wrapper such as npx or `bash -c`, whose own command follows it in the list.
export type StartedCommand = { program: string; words: string[]; startsAnother: boolean };

// The parser keeps the line break of a line that goes on (`\` at its end) as part of a word, or as a word of its own.
function withoutContinuations(words: readonly string[]): string[] {
  return words.filter((word) => !/^\n+$/.test(word)).map((word) => word.replace(/^\n+|\n+$/g, ''));
}

// A text that can't be parsed starts nothing. One nested too deeply may be a good command, so that is thrown.
export function simpleCommandsIn(command: string): string[][] {
  try {
    return parseShell(command)
      .map(({ words }) => unwrap(withoutContinuations(words)).words)
      .filter((words) => words.length > 0);
  } catch (err) {
    if (err instanceof RangeError) throw err;
    return [];
  }
}

export function startedCommands(command: string): StartedCommand[] {
  return simpleCommandsIn(command).flatMap(withStarted);
}

function startedByWords(raw: readonly string[]): StartedCommand[] {
  const { words } = unwrap(raw);
  return words.length ? withStarted(words) : [];
}

function withStarted(words: string[]): StartedCommand[] {
  const program = nameOf(words[0]);
  const started = startedBy(program, words.slice(1));
  return [{ program, words, startsAnother: started.length > 0 }, ...started];
}

function startedBy(program: string, args: string[]): StartedCommand[] {
  if (SHELLS.has(program)) return startedByShell(args);
  const started = startedByRunner(program, args);
  if (started.length) return started;
  if (COMMAND_LAUNCHERS.has(`${program} ${args[0]}`)) return startedByWords(withoutLeadingFlags(program, args.slice(1)));
  return PACKAGE_MANAGERS.has(program) ? startedByWords(packageCommand(program, args)) : [];
}

function startedByShell(args: string[]): StartedCommand[] {
  const { takesScript, operand } = shellOptions(args);
  return takesScript && operand !== undefined ? startedCommands(operand) : [];
}

function startedByRunner(program: string, args: string[]): StartedCommand[] {
  const started: StartedCommand[] = [];
  try {
    checkWatcher(program, args, {
      script: (text) => void started.push(...startedCommands(text)),
      words: (words) => void started.push(...startedByWords(words)),
    });
  } catch (err) {
    // Caught here, so that a command the guard refuses hides none of the others.
    if (!(err instanceof Deny)) throw err;
  }
  return started;
}

export function runsATest(command: string): boolean {
  return startedCommands(command).some(
    ({ program, words }) => startsTest(words) || startsPackageTest(program, words.slice(1)),
  );
}

// For these, `run` can be left out before a script, unless the script has the name of a command of their own.
const RUN_CAN_BE_LEFT_OUT = new Set(['npm', 'pnpm', 'yarn']);
const OWN_COMMANDS = new Set(
  'install i ci add remove update up audit publish pack deploy link version exec dlx x'.split(' '),
);
const SILENT = new Set(['-s', '--silent']);

// Gives `pnpm run typecheck` and `pnpm --silent typecheck` as `pnpm typecheck`. A folder or workspace stays.
export function inOneSpelling(words: readonly string[]): readonly string[] {
  const program = nameOf(words[0]);
  if (!RUN_CAN_BE_LEFT_OUT.has(program)) return words;
  const args = words.slice(1);
  const command = packageCommand(program, args);
  const before = args.slice(0, args.length - command.length).filter((word) => !SILENT.has(word));
  const place = before.filter((word) => !RUNS_SCRIPT.has(word));
  const needsRun = place.length < before.length && OWN_COMMANDS.has(command[0]);
  return [program, ...place, ...(needsRun ? ['run'] : []), ...command];
}
