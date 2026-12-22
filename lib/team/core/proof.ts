import { DASH, LOCATION, repoPath } from './line-parts.ts';
import { commandLevels } from './nested-commands.ts';
import { pathFrom } from './paths.ts';
import { withoutQuotes } from './shell-commands.ts';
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

export function testFilesIn(command: string, candidateFiles: readonly string[]): string[] {
  const named = commandLevels(command).flatMap(({ commands, folder }) => {
    const paths = commands.flatMap(({ words }) => words.map(withoutQuotes));
    return paths.flatMap((path) => candidateFiles.filter((file) => isNamedBy(path, folder, file)));
  });
  return [...new Set(named)];
}

function isNamedBy(word: string, folder: string, file: string): boolean {
  if (folder === '') return repoPath(word) === file;
  const path = pathFrom(folder, word);
  return FOLDER_OUTSIDE_THE_TEXT.test(folder) ? path.endsWith(`/${file}`) : path === file;
}
