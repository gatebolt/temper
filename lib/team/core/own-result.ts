import type { LoggedCommand } from './logged-commands.ts';
import { pathFrom } from './paths.ts';

export const SHOWS_OWN_RESULT =
  'written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed)';
export const OWN_RESULT_RULE = [
  `Run each proof command in a Bash call of its own, ${SHOWS_OWN_RESULT}. In the handoff, write it exactly as you ran it, without the backticks shown here. Code finds it in the session log and reads its exit code. Only \`2>&1\` may come after it.`,
  '',
  'When it needs a folder, write that too, from the top of the worktree: `cd <folder> && <command>`. A call starts in the folder an earlier `cd` went to, so go back first: `cd <full path of the worktree> && <command>`.',
  '',
  '- Counts: `npm test`',
  '- Does not count: `npm test | tail -30` and `npm test; echo $?`. Each hides the result of `npm test`, and the handoff is refused.',
].join('\n');

const ERRORS_WITH_OUTPUT = /\s+2>&1$/;
// `cd -` goes to the folder before this one, which the text does not name.
const LEADING_CD = /^cd +(?!["']?-)(?:(["'])(?<quoted>[^"'`$\\!]+)\1|(?<plain>[^\s"'`$\\!&|;<>()*?[\]{}~#]+)) *&&\s*/;
const HIDING_SIGN = /[`|;&\n\r]|[$<>]\(/;
const NEGATED = /(?:^|&&|\()\s*!/;
const WORD_BEFORE = /[^\s;&|()<>`"']$/;
const WORD_AFTER = /^[^\s;&|()<>`"']/;

function withoutRedirect(command: string): string {
  return command.trim().replace(ERRORS_WITH_OUTPUT, '');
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

export function showsOwnResult(
  written: string,
  call: Pick<LoggedCommand, 'command' | 'folder'>,
  worktree: string,
): boolean {
  const listed = splitFolders(written);
  const logged = splitFolders(call.command);
  const sameFolder = listed.folders.reduce(pathFrom, worktree) === logged.folders.reduce(pathFrom, call.folder);
  return sameFolder && listed.text === logged.text;
}

export function mentions(written: string, logged: string): boolean {
  const around = logged.split(splitFolders(written).text);
  return around.slice(1).some((after, index) => !WORD_BEFORE.test(around[index]) && !WORD_AFTER.test(after));
}

export function hidesItsResult(written: string): boolean {
  const plain = withoutRedirect(written);
  return NEGATED.test(plain) || HIDING_SIGN.test(plain.replaceAll('&&', ''));
}

export function joinsCommands(written: string): boolean {
  return splitFolders(written).text.includes('&&');
}
