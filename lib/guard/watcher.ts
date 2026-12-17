// The watcher's own command: a card never stops, starts or sets it up, nor asks npm or node to.
import path from 'node:path';
import { deny } from './deny.ts';

// The second is from before the rename. A VM can still have it, in an old plugin folder.
const COMMANDS = new Set(['temper', 'temper-watch']);
// Flags that take no value, so what follows is the command.
const SWITCHES = /^(--|-y|--yes|--no|--no-install|-q|--quiet|-s|--silent|--offline|--prefer-offline|--parallel|-r|--no-.+)$/;
// Flags whose value is a folder or a workspace, which can have any name. Not -w, which for pnpm takes none.
const PLACES = /^(--prefix|-C|--dir|--cwd|-F|--filter|--workspace|--cache|--userconfig|--registry)$/;
const CALLS = /^(-c|--call)$/;
// The verbs after which a package manager starts another command. npx and its like have none.
const VERBS: Record<string, Set<string> | null> = {
  npx: null,
  pnpx: null,
  bunx: null,
  npm: new Set(['exec', 'x']),
  pnpm: new Set(['dlx', 'exec']),
  yarn: new Set(['dlx', 'exec', 'run']),
  bun: new Set(['x', 'run']),
};

// `@gatebolt/temper@0.17.0` and any path to the command are both `temper`.
const commandName = (word: string) => path.basename(word).replace(/(?!^)@.*$/, '');

function refuse(word: string) {
  const name = commandName(word);
  if (COMMANDS.has(name)) deny(`${name} is the watcher's, never a card session's`);
}

// Refuses the watcher in each word up to the one that is certainly the command, and gives the words after that one. A
// word after a flag this doesn't know can be the flag's value or the command.
function upToCommand(args: string[], runScript: (script: string) => void): { command?: string; rest: string[] } {
  for (let i = 0; i < args.length; i++) {
    const joined = /^(--?[a-z-]+)=(.*)$/s.exec(args[i]);
    const flag = joined?.[1] ?? args[i];
    const value = joined?.[2];
    if (PLACES.test(flag)) {
      if (value === undefined) i++;
    } else if (CALLS.test(flag)) {
      const script = value ?? args[++i];
      if (script !== undefined) runScript(script);
    } else if (flag.startsWith('-')) {
      if (value !== undefined) refuse(value);
    } else {
      refuse(args[i]);
      const before = args[i - 1];
      const isValue = before?.startsWith('-') && !before.includes('=') && !SWITCHES.test(before);
      if (!isValue) return { command: args[i], rest: args.slice(i + 1) };
    }
  }
  return { rest: [] };
}

// `runScript` checks a shell command line as the session's own.
export function checkWatcher(program: string, args: string[], runScript: (script: string) => void) {
  refuse(program);
  if (program === 'node') return checkNode(args);
  const verbs = VERBS[program];
  if (verbs === undefined) return;
  const { command, rest } = upToCommand(args, runScript);
  if (command !== undefined && verbs?.has(command)) upToCommand(rest, runScript);
}

function checkNode(args: string[]) {
  for (const [i, arg] of args.entries()) {
    if (/^(-e|--eval|-p|--print)$/.test(arg)) return;
    if (arg.startsWith('-')) continue;
    refuse(/(^|\/)bin\/temper\.[jt]s$/.test(arg) ? arg.replace(/\.[jt]s$/, '') : arg);
    // After a flag it can be the flag's value.
    const before = args[i - 1];
    if (!before?.startsWith('-') || before.includes('=') || before.startsWith('--no-')) return;
  }
}
