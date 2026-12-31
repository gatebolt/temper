import { GATE_TIMEOUT_MS } from '../../temper-md.ts';
import { pathFrom } from './paths.ts';

const TIMEOUT_LONG_ENOUGH = `long enough for it to finish (at most ${GATE_TIMEOUT_MS})`;
export const NO_HIDING_SIGN = 'no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes';
export const OWN_RESULT_WORDING = `written with ${NO_HIDING_SIGN} (&& is allowed)`;
export const OWN_RESULT_RULE = [
  `Run each proof command on its own, never joined to another command: one Bash call for each. Only a \`cd <folder> &&\` before it and a \`2>&1\` after it may go with it. Code reads the session log and counts only a command that ran alone, by its exit code. The command itself is ${OWN_RESULT_WORDING}. Give it a \`timeout\` ${TIMEOUT_LONG_ENOUGH}, or run it with \`run_in_background\`. A background run counts only when you wait to be told that it ended, and no file changes until then. Run it yourself: a run by a helper agent may not count.`,
  '',
  'When it needs a folder, run `cd <folder> && <command>` from the top of the worktree. `<folder>` is a plain path, not a variable. A call starts in the folder an earlier `cd` went to, so go back first: `cd <full path of the worktree> && <command>`.',
  '',
  'In the handoff, write it exactly as you ran it, but leave out the backticks shown here, and the `cd` to the worktree and the `2>&1` if you added them.',
  '',
  '- Counts: `npm test`',
  '- Does not count: `npm test | tail -30` and `npm test; echo $?`. Each hides the result of `npm test`, and the handoff is refused.',
].join('\n');

// To a shell only these are blanks: \s and trim() also take others, such as a non-breaking space.
const OUTER_BLANKS = /^[ \t\n]+|[ \t\n]+$/g;
const ERRORS_WITH_OUTPUT = /[ \t]+2>&1$/;
// `cd -` goes to the folder before this one, which the text does not name.
const LEADING_CD =
  /^cd +(?!["']?-)(?:(["'])(?<quoted>[^"'`$\\!]+)\1|(?<plain>[^\s"'`$\\!&|;<>()*?[\]{}~#]+)) *&&[ \t\n]*/;
const HIDING_SIGN = /[`|;&\n\r]|[$<>]\(/;
const ENDS_IN_BACKGROUND = /(?:^|[^&\\])&\s*$/;
const NEGATED = /(?:^|&&|\()\s*!/;
const WORD_BEFORE = /[^\s;&|()<>`"']$/;
const QUOTED = /\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g;
// A quote left over is still open, so what follows it is text.
const COMMAND_COMES_NEXT = /^(?:[^"']*[;&|(\n])?[ \t]*(?:\w+=[^\s"']*[ \t]+)*$/;
const WORD_AFTER = /^[^\s;&|()<>`"']/;

function withoutRedirect(command: string): string {
  return command.replace(OUTER_BLANKS, '').replace(ERRORS_WITH_OUTPUT, '');
}

function splitFolders(command: string): { folders: string[]; text: string } {
  const folders: string[] = [];
  let text = withoutRedirect(command);
  for (let cd = LEADING_CD.exec(text); cd !== null; cd = LEADING_CD.exec(text)) {
    folders.push(cd.groups?.quoted ?? cd.groups?.plain ?? '');
    text = text.slice(cd[0].length);
  }
  return { folders, text };
}

export function commandInFolder(command: string, startFolder: string): { folder: string; text: string } {
  const { folders, text } = splitFolders(command);
  return { folder: folders.reduce(pathFrom, startFolder), text };
}

export function isSameApartFromFolder(written: string, logged: string): boolean {
  return splitFolders(written).text === splitFolders(logged).text;
}

type CallInFolder = { command: string; folder: string };

export function showsOwnResult(written: string, call: CallInFolder, worktree: string): boolean {
  const listed = commandInFolder(written, worktree);
  const logged = commandInFolder(call.command, call.folder);
  return listed.folder === logged.folder && listed.text === logged.text;
}

export function mentions(written: string, logged: string): boolean {
  const around = logged.split(splitFolders(written).text);
  return around.slice(1).some((after, index) => !WORD_BEFORE.test(around[index]) && !WORD_AFTER.test(after));
}

export function runsAsCommand(written: string, logged: string): boolean {
  const { text } = splitFolders(written);
  const around = logged.split(text);
  return around.slice(1).some((after, index) => {
    const before = around.slice(0, index + 1).join(text);
    return COMMAND_COMES_NEXT.test(before.replace(QUOTED, 'quoted')) && !WORD_AFTER.test(after);
  });
}

export function hidesItsResult(written: string): boolean {
  const plain = withoutRedirect(written);
  return NEGATED.test(plain) || HIDING_SIGN.test(plain.replaceAll('&&', ''));
}

export function endsInBackground(command: string): boolean {
  return ENDS_IN_BACKGROUND.test(command);
}

export function joinsCommands(written: string): boolean {
  return splitFolders(written).text.includes('&&');
}
