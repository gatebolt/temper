import { folderChangedTo } from './conclusive-run.ts';
import { DASH, LOCATION, repoPath } from './line-parts.ts';
import { pathFrom } from './paths.ts';
import { shellCommands, withoutQuotes } from './shell-commands.ts';
import type { Refusal } from './types.ts';

export const PROOF_ITEM_SHAPE = '<command> — <result>';
export const LOCATION_ITEM_SHAPE = '<file>:<line> — <what>';
export const BARE_COMMAND = 'bare, with no backticks and no pipe';

const PROOF_ITEM = new RegExp(`^(.*?) ${DASH} (.*)$`);
const LOCATION_ITEM = new RegExp(`^${LOCATION} ${DASH} .+$`);
const STARTS_WITH_LOCATION = new RegExp(`^${LOCATION}`);
// Only the shell knows where these are: an absolute folder, one in the home, or one it works out.
const FOLDER_OUTSIDE_THE_TEXT = /^[/~]|\$/;

export function readProofItem(item: string): { command: string; result: string } | Refusal {
  const match = PROOF_ITEM.exec(item.trim());
  if (!match) return { refused: `a proof item is ${PROOF_ITEM_SHAPE}: ${item}` };
  const [command, result] = [match[1].trim(), match[2].trim()];
  if (/[`|]/.test(command)) return { refused: `a proof command is written ${BARE_COMMAND}: ${command}` };
  return { command, result };
}

export function isLocationItem(item: string): boolean {
  return LOCATION_ITEM.test(item.trim());
}

export function startsLikeLocation(item: string): boolean {
  return STARTS_WITH_LOCATION.test(item.trim());
}

export function testFilesIn(command: string, changedFiles: readonly string[]): string[] {
  const folder = folderChangedTo(command);
  const paths = shellCommands(command).flatMap(({ words }) => words.flatMap(pathsIn));
  const named = paths.flatMap((path) => changedFiles.filter((file) => isNamedBy(path, folder, file)));
  return [...new Set(named)];
}

// A nested command is one word, as in sh -c "vitest a.test.ts", and so is a quoted path with a space in it.
function pathsIn(word: string): string[] {
  return [word, ...word.split(/\s+/)].map(withoutQuotes);
}

function isNamedBy(word: string, folder: string, file: string): boolean {
  if (folder === '') return repoPath(word) === file;
  const path = pathFrom(folder, word);
  return FOLDER_OUTSIDE_THE_TEXT.test(folder) ? path.endsWith(`/${file}`) : path === file;
}
