import { leadingFolder } from './conclusive-run.ts';
import { shellCommands, withoutQuotes, type ShellCommand } from './shell-commands.ts';

export type CommandLevel = { wrapper: string | null; folder: string; commands: readonly ShellCommand[] };

type Script = { wrapper: string; script: string };

const ROUND_GROUP = /^\(([^]*)\)/;
const CURLY_GROUP = /^\{\s([^]*?)\}?$/;
const SHELL = /(?:^|\/)(sh|bash|zsh)$/;
const OPTION = /^[-+]/;
const OPTION_WITH_A_NAME = /^[-+][a-zA-Z]*[oO]$/;
const SCRIPT_OPTION = /^-[a-zA-Z]*c/;

// The written line, then what each group and each shell's -c script in it runs, the outermost first.
export function commandLevels(source: string): CommandLevel[] {
  const levels = [levelOf(source, null, '')];
  for (const { commands, folder } of levels) {
    const scripts = commands.flatMap(({ words }) => [...groupsIn(words), ...shellScriptsIn(words)]);
    levels.push(...scripts.map(({ wrapper, script }) => levelOf(script, wrapper, folder)));
  }
  return levels;
}

function levelOf(source: string, wrapper: string | null, startFolder: string): CommandLevel {
  const commands = shellCommands(source);
  return { wrapper, folder: leadingFolder(commands, startFolder), commands };
}

function groupsIn(words: readonly string[]): Script[] {
  return words.flatMap((word) => {
    const round = ROUND_GROUP.exec(word);
    if (round !== null) return [{ wrapper: '( )', script: round[1] }];
    const curly = CURLY_GROUP.exec(word);
    return curly === null ? [] : [{ wrapper: '{ }', script: curly[1] }];
  });
}

function shellScriptsIn(words: readonly string[]): Script[] {
  const plainWords = words.map(withoutQuotes);
  return plainWords.flatMap((word, index) => {
    const [, shell] = SHELL.exec(word) ?? [];
    const script = shell === undefined ? null : scriptGivenTo(plainWords.slice(index + 1));
    return script === null ? [] : [{ wrapper: `${shell} -c`, script }];
  });
}

function scriptGivenTo(shellArguments: readonly string[]): string | null {
  const first = shellArguments.findIndex((word, index) => {
    const isOptionName = index > 0 && OPTION_WITH_A_NAME.test(shellArguments[index - 1]);
    return !OPTION.test(word) && !isOptionName;
  });
  const options = shellArguments.slice(0, Math.max(first, 0));
  return options.some((option) => SCRIPT_OPTION.test(option)) ? shellArguments[first] : null;
}
