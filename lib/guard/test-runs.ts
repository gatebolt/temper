// Says whether a command starts a test, and refuses one whose result would not be recorded as its own.
import path from 'node:path';
import { hidesItsResult, joinsCommands, NO_HIDING_SIGN } from '../team/core/own-result.ts';
import { deny } from './deny.ts';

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
const PYTHON_MODULE = new Set(['python -m', 'python3 -m']);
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
  const prefix = `${program} ${args[0]}`;
  if (PREFIXES.has(prefix)) {
    const started = args.slice(1);
    return (PYTHON_MODULE.has(prefix) && started[0] === 'unittest') || startsTest(started);
  }
  if (NODES.has(program)) return startsNodeTest(args);
  if (program === 'turbo') return startsTurboTest(args);
  return RUNNERS.has(program) || (SUBCOMMANDS.has(program) && operands(args)[0] === SUBCOMMANDS.get(program));
}

// `yarn workspace <name>` only says where, and `run` can follow it.
function withoutWorkspace(words: readonly string[]) {
  if (words[0] !== 'workspace') return words;
  return words.slice(words[2] === 'run' ? 3 : 2);
}

export function startsPackageTest(words: readonly string[]): boolean {
  const started = withoutWorkspace(words);
  if (!started.length || onlyInforms(started)) return false;
  return TEST_SCRIPT.test(started[0]) || startsTest(started);
}

export function refuseJoinedTest(call: string): void {
  if (hidesItsResult(call) || joinsCommands(call)) deny(REASON);
}
