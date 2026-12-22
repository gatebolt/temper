import { DASH, LOCATION, repoPath } from './line-format.ts';
import type { Refusal } from './types.ts';

export const PROOF_ITEM_SHAPE = '<command> — <result>';
export const LOCATION_ITEM_SHAPE = '<file>:<line> — <what>';
export const BARE_COMMAND = 'bare, with no backticks and no pipe';

const PROOF_ITEM = new RegExp(`^(.*?) ${DASH} (.*)$`);
const LOCATION_ITEM = new RegExp(`^${LOCATION} ${DASH} .+$`);
const STARTS_WITH_LOCATION = new RegExp(`^${LOCATION}`);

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
  const named = new Set(command.split(/\s+/).map(repoPath));
  return [...named].filter((token) => changedFiles.includes(token));
}
