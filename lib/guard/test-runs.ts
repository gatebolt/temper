// Says whether a command starts a test, and refuses one whose result would not be recorded as its own.
import path from 'node:path';
import { hidesItsResult, joinsCommands, NO_HIDING_SIGN } from '../team/core/own-result.ts';
import { deny } from './deny.ts';
import { isPlace } from './watcher.ts';

const RUNNERS = new Set(['vitest', 'jest', 'mocha', 'ava', 'pytest', 'py.test', 'rspec', 'phpunit', 'ctest']);
// Each of these starts a test only with this subcommand.
const SUBCOMMANDS = new Map([
  ['playwright', 'test'], ['cypress', 'run'], ['bun', 'test'], ['deno', 'test'], ['go', 'test'], ['cargo', 'test'],
  ['dotnet', 'test'], ['mix', 'test'],
]);
const NODES = new Set(['node', 'nodejs', 'tsx']);
const NODE_CODE = /^(-e|--eval|-p|--print)$/;
// The word after one of these starts the command.
const PREFIXES = new Set(['uv run', 'poetry run', 'pipenv run', 'bundle exec', 'python -m', 'python3 -m']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const RUNS_SCRIPT = new Set(['run', 'run-script']);
const TEST_SCRIPT = /^(test|t|tst)$|^test:/;
const ONLY_INFORMS = new Set(['--help', '-h', '--version', '--list', '--listTests']);

const REASON =
  `a test command runs by itself, so that its result is recorded: run it in a call of its own. Only \`cd <folder> &&\` before it and \`2>&1\` after it may go with it, and \`<folder>\` is a plain path with no variable or ~. The command itself has ${NO_HIDING_SIGN}. To run it in the background, use run_in_background`;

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
  if (PREFIXES.has(`${program} ${args[0]}`)) {
    const started = args.slice(1);
    return (args[0] === '-m' && started[0] === 'unittest') || startsTest(started);
  }
  if (NODES.has(program)) return startsNodeTest(args);
  if (program === 'turbo') return startsTurboTest(args);
  return RUNNERS.has(program) || (SUBCOMMANDS.has(program) && operands(args)[0] === SUBCOMMANDS.get(program));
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

export function refuseJoinedTest(call: string): void {
  if (hidesItsResult(call) || joinsCommands(call)) deny(REASON);
}
