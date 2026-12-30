// A card never stops, starts or sets up the watcher, itself or through npm, node and the like. A temper-board started
// through them is rechecked, so the board's rules apply to it too.
import path from 'node:path';
import { deny } from './deny.ts';
import { SHELLS } from './shell.ts';

// The second is from before the rename. A VM can still have it, in an old plugin folder.
const COMMANDS = new Set(['temper', 'temper-watch']);
// The repo or the package as npm takes it: owner/repo, a git or tarball URL.
const SOURCE = /^(?![.~/])(.*[/:@])?gatebolt\/temper(\.git)?([/#@]|$)/i;
const NODES = new Set(['node', 'nodejs', 'tsx', 'ts-node']);

// How each package manager starts another program: after one of `starts`, or with null as its own first word. After
// `scripts`, and for `bins` as a verb of its own, it can be a script or a setting too. npm has `bins` because a flag
// this doesn't know takes `exec` or `x` for its value, which leaves the program as the first word.
type Runner = { starts: Set<string> | null; scripts?: Set<string>; bins?: boolean };
const FIRST: Runner = { starts: null };
const RUNNERS: Record<string, Runner> = {
  npx: FIRST,
  pnpx: FIRST,
  pnx: FIRST,
  bunx: FIRST,
  npm: { starts: new Set(['exec', 'x']), scripts: new Set(['run', 'run-script']), bins: true },
  pnpm: { starts: new Set(['dlx', 'exec']), scripts: new Set(['run', 'run-script']), bins: true },
  yarn: { starts: new Set(['dlx', 'exec']), scripts: new Set(['run']), bins: true },
  bun: { starts: new Set(['x']), scripts: new Set(['run']), bins: true },
  corepack: { starts: new Set(), bins: true },
};
// What starts yet another program, so that its own words count.
const LAUNCHERS = new Set([...NODES, ...SHELLS, ...Object.keys(RUNNERS), 'env', 'cross-env', 'cross-env-shell']);

// Flags that take no value, so what follows is the command.
const SWITCHES = /^(--|-y|--yes|--no|--no-install|-q|--quiet|-s|--silent|--offline|--prefer-offline|--parallel|-r|--recursive|--workspaces|--if-present|--no-.+)$/;
// Flags whose value is a folder or a workspace, which can have any name.
const PLACES = /^(--prefix|-C|--dir|--cwd|-F|--filter|--workspace|--cache|--userconfig|--registry)$/;
const CALLS = /^(-c|--call)$/;
// For pnpm it takes no value.
const isPlace = (program: string, flag: string) =>
  PLACES.test(flag) || (flag === '-w' && (program === 'npm' || program === 'npx'));
const PNPM_ROOT = /^(-w|--workspace-root)$/;
// For bun, -r names a module to preload.
const isSwitch = (program: string, flag: string) =>
  (SWITCHES.test(flag) && !(flag === '-r' && program === 'bun')) || (PNPM_ROOT.test(flag) && program === 'pnpm');
// npm takes one of these words after a switch as its value.
const isValueOfSwitch = (program: string, word: string, before: string | undefined) =>
  /^(true|false)$/.test(word) && before !== undefined && isSwitch(program, before);

// Node's flags whose value is neither run nor loaded.
const NODE_VALUES =
  /^(-C|--conditions|--title|--env-file|--env-file-if-exists|--test-(name-pattern|skip-pattern|reporter|reporter-destination|concurrency|timeout|shard))$/;

const withoutVersion = (word: string) => word.replace(/(?<=[^/])@[^/]*$/, '');
// Any path to the command is the command, and so is the file behind it.
const nameOf = (word: string) =>
  path.basename(withoutVersion(/(^|\/)bin\/temper\.[jt]s$/.test(word) ? word.slice(0, -3) : word));

// Unlike temper.ts, temper-board.ts counts in any folder, as a repo is unlikely to have its own.
export const isBoardCommand = (word: string) => /^temper-board(\.[jt]s)?$/.test(nameOf(word));

const refuseName = (name: string) => deny(`${name} is the watcher's, never a card session's`);

function refuse(word: string) {
  if (COMMANDS.has(nameOf(word))) refuseName(nameOf(word));
}

function refusePackage(word: string) {
  refuse(word);
  if (SOURCE.test(word)) refuseName('temper');
}

// Checks, as the session's own, a shell command line, the words of a simple command, and those a package manager runs as
// a script or a program.
export type Recheck = {
  script: (text: string) => void;
  words: (words: string[]) => void;
  packageCommand: (words: string[]) => void;
};

// Refuses the watcher in each word up to the one that is certainly the command, and gives the words from that one on. A
// word after a flag this doesn't know can be the flag's value or the command, so a temper-board there is rechecked as
// the command and the scan goes on.
function fromCommand(program: string, args: string[], recheck: Recheck): string[] {
  for (let i = 0; i < args.length; i++) {
    const joined = /^(--?[a-z-]+)=(.*)$/s.exec(args[i]);
    const flag = joined?.[1] ?? args[i];
    const value = joined?.[2];
    if (isPlace(program, flag)) {
      if (value === undefined) i++;
    } else if (CALLS.test(flag)) {
      const script = value ?? args[++i];
      if (script !== undefined) recheck.script(script);
    } else if (flag.startsWith('-')) {
      if (value !== undefined) refusePackage(value);
    } else if (!isValueOfSwitch(program, args[i], args[i - 1])) {
      refusePackage(args[i]);
      const before = args[i - 1];
      const isValue = before?.startsWith('-') && !before.includes('=') && !isSwitch(program, before);
      const command = [withoutVersion(args[i]), ...args.slice(i + 1)];
      if (!isValue) return command;
      if (isBoardCommand(args[i])) recheck.words(command);
    }
  }
  return [];
}

export function checkWatcher(program: string, args: string[], recheck: Recheck) {
  refuse(program);
  if (NODES.has(program)) return checkNode(program, args, recheck);
  if (program === 'cross-env-shell') return recheck.script(args.join(' '));
  const runner = RUNNERS[program];
  if (!runner) return;
  const words = fromCommand(program, args, recheck);
  if (!words.length) return;
  if (!runner.starts) return recheck.words(words);
  const [verb, ...rest] = words;
  if (runner.starts.has(verb)) {
    const started = fromCommand(program, rest, recheck);
    if (started.length) recheck.words(started);
    return;
  }
  // `pnpm install` is pnpm's own, not the system's install.
  const named = runner.scripts?.has(verb) ? fromCommand(program, rest, recheck) : runner.bins ? words : [];
  recheck.packageCommand(named);
  if (named.length && (LAUNCHERS.has(path.basename(named[0])) || isBoardCommand(named[0]))) recheck.words(named);
}

function checkNode(program: string, given: string[], recheck: Recheck) {
  const args = program === 'tsx' && given[0] === 'watch' ? given.slice(1) : given;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // No script of its own follows: code, or files with tests.
    if (/^(-e|--eval|-p|--print|--test)$/.test(arg)) return;
    if (NODE_VALUES.test(arg)) i++;
    else if (!arg.startsWith('-')) {
      refuse(arg);
      if (isBoardCommand(arg)) recheck.words(args.slice(i));
      // After a flag it can be the flag's value.
      const before = args[i - 1];
      if (!before?.startsWith('-') || before.includes('=') || before.startsWith('--no-')) return;
    }
  }
}
